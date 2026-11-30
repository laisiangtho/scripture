package org.laisiangtho.speech

import android.app.Activity
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.Locale
import java.util.UUID

@InvokeArg
class SpeakArgs {
    lateinit var text: String
    var lang: String? = null
    var voice: String? = null
    var rate: Float = 1f
    var pitch: Float = 1f
}

/**
 * The system's own speech, for a webview that has none.
 *
 * `speak` answers when the text has been spoken ({ done: true }) or was cut
 * off by `stop` or a later `speak` ({ done: false }), and fails when the
 * engine reports an error — the page's stand-in for speechSynthesis
 * (targets/tauri/speech.js) turns those into an utterance's end and error.
 *
 * The engine starts asynchronously; anything asked before it is ready waits
 * for it, and fails if it never becomes ready.
 */
@TauriPlugin
class SpeechPlugin(private val activity: Activity) : Plugin(activity) {
    private var tts: TextToSpeech? = null

    /** null while starting, then whether the engine started. */
    private var ready: Boolean? = null
    private val waiting = mutableListOf<() -> Unit>()

    /** Utterance id → the speak call waiting for it to end. */
    private val speaking = mutableMapOf<String, Invoke>()

    override fun load(webView: WebView) {
        super.load(webView)
        tts = TextToSpeech(activity) { status ->
            val started = status == TextToSpeech.SUCCESS
            val queued: List<() -> Unit>
            synchronized(this) {
                ready = started
                queued = waiting.toList()
                waiting.clear()
            }
            queued.forEach { it() }
        }
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) {}

            override fun onDone(utteranceId: String) = finish(utteranceId, true)

            override fun onStop(utteranceId: String, interrupted: Boolean) = finish(utteranceId, false)

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String) = fail(utteranceId, "the speech engine reported an error")

            override fun onError(utteranceId: String, errorCode: Int) = fail(utteranceId, "the speech engine reported error $errorCode")
        })
    }

    private fun finish(id: String, done: Boolean) {
        val invoke = synchronized(this) { speaking.remove(id) } ?: return
        invoke.resolve(JSObject().put("done", done))
    }

    private fun fail(id: String, why: String) {
        val invoke = synchronized(this) { speaking.remove(id) } ?: return
        invoke.reject(why)
    }

    /** Run `action` once the engine is ready, or reject `invoke` if it never will be. */
    private fun whenReady(invoke: Invoke, action: (TextToSpeech) -> Unit) {
        val state = synchronized(this) {
            if (ready == null) waiting.add { whenReady(invoke, action) }
            ready
        }
        when (state) {
            null -> return
            false -> invoke.reject("this device has no speech engine, or it did not start")
            true -> action(tts!!)
        }
    }

    @Command
    fun voices(invoke: Invoke) = whenReady(invoke) { engine ->
        val list = JSArray()
        val fallback = engine.defaultVoice?.name
        for (voice in engine.voices.orEmpty().sortedBy { it.name }) {
            if (voice.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) == true) continue
            list.put(
                JSObject()
                    .put("name", voice.name)
                    .put("lang", voice.locale.toLanguageTag())
                    .put("local", !voice.isNetworkConnectionRequired)
                    .put("isDefault", voice.name == fallback),
            )
        }
        invoke.resolve(JSObject().put("voices", list))
    }

    @Command
    fun speak(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakArgs::class.java)
        whenReady(invoke) { engine ->
            val voice = args.voice?.let { name -> engine.voices.orEmpty().firstOrNull { it.name == name } }
            if (voice != null) {
                engine.voice = voice
            } else if (!args.lang.isNullOrBlank()) {
                engine.language = Locale.forLanguageTag(args.lang!!)
            }
            engine.setSpeechRate(args.rate.coerceIn(0.1f, 4f))
            engine.setPitch(args.pitch.coerceIn(0.1f, 4f))
            val id = UUID.randomUUID().toString()
            synchronized(this) { speaking[id] = invoke }
            // QUEUE_FLUSH: a new verse replaces whatever was being read.
            if (engine.speak(args.text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) {
                fail(id, "the speech engine refused the text")
            }
        }
    }

    @Command
    fun stop(invoke: Invoke) {
        tts?.stop()
        val cut = synchronized(this) { speaking.values.toList().also { speaking.clear() } }
        cut.forEach { it.resolve(JSObject().put("done", false)) }
        invoke.resolve()
    }

    override fun onDestroy() {
        tts?.stop()
        tts?.shutdown()
        tts = null
        super.onDestroy()
    }
}
