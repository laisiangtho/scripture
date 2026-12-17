package org.laisiangtho.speech

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.util.Base64
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Channel
import app.tauri.plugin.JSObject
import java.util.Locale
import java.util.TreeMap

@InvokeArg
class VerseArg {
    var n: Int = 0
    var text: String = ""
    var title: String = ""
}

@InvokeArg
class ChapterArg {
    var book: Int = 0
    var chapter: Int = 0
    var album: String = ""
    var artist: String = ""
    var intro: String = ""
    var verses: List<VerseArg> = listOf()
    var art: String = ""
}

@InvokeArg
class ReadArgs {
    var chapters: List<ChapterArg> = listOf()
    var book: Int = 0
    var chapter: Int = 0
    var at: Int = 0
    var voice: String? = null
    var lang: String? = null
    var rate: Float = 1f
    var end: String = "stop"
    var stopAt: Double = 0.0
    var stopAtChapterEnd: Boolean = false
    lateinit var onEvent: Channel
}

@InvokeArg
class QueueArgs {
    var chapters: List<ChapterArg> = listOf()
}

@InvokeArg
class ControlArgs {
    var action: String = ""
    var at: Int = -1
}

@InvokeArg
class TuneArgs {
    var rate: Float? = null
    var end: String? = null
    var stopAt: Double? = null
    var stopAtChapterEnd: Boolean? = null
}

/**
 * Reading aloud by the phone itself: whole chapters, a verse at a time, with
 * the screen off, on the lock screen and in the notification shade, and from
 * the buttons of headphones, a car or a watch (Android's MediaSession).
 *
 * Only what Android has of its own is used: TextToSpeech, MediaSession,
 * Notification.MediaStyle, a foreground service (ReadingService), audio
 * focus and a wake lock. No library.
 *
 * The page hands over a window of chapters (the one before, the one being
 * read, and the next few when reading goes on), keyed by their place in the
 * canon; next and previous move within it, so they work while the page is
 * held still in the background. Whatever happens is told to the page on the
 * channel given to `read`: verse, chapter, state, error.
 *
 * Everything here runs on the main thread; the engine's callbacks are posted
 * to it.
 */
class Reader(private val activity: Activity, private val engine: () -> TextToSpeech?) {
    private class Verse(val text: String, val title: String)

    private class Chapter(
        val book: Int, val chapter: Int, val album: String, val artist: String, val intro: String,
        val verses: List<Verse>, var art: Bitmap?,
    ) {
        /** Where each verse starts, in letters, and the chapter's length. */
        val starts: IntArray = IntArray(verses.size)
        val letters: Int

        init {
            var total = 0
            verses.forEachIndexed { i, v -> starts[i] = total; total += v.text.length }
            letters = total
        }
    }

    private val context: Context = activity.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val chapters = TreeMap<Int, Chapter>()
    private var channel: Channel? = null

    private var key = 0
    private var at = 0
    private var introFirst = false
    private var state = "stopped"
    private var voice: String? = null
    private var lang: String? = null
    private var rate = 1f
    private var end = "stop"
    private var stopAt = 0L
    private var stopAtChapterEnd = false

    /** Each utterance's id ends in this; a callback for an older one is not news. */
    private var turn = 0L
    private var speaking: String? = null

    /** Letters a second, as this voice has been reading: a first guess, then measured. */
    private var pace = 14.0
    private var verseBegan = 0L

    private var session: MediaSession? = null
    private var focus: AudioFocusRequest? = null
    private var pausedByFocus = false
    private var wake: PowerManager.WakeLock? = null
    private var noisyWatch: BroadcastReceiver? = null
    private val sleepCheck = Runnable { if (state != "stopped" && stopAt > 0 && System.currentTimeMillis() >= stopAt) stop("sleep") }

    private fun keyOf(book: Int, chapter: Int) = book * 1000 + chapter

    // ---- what the page asks ----------------------------------------------------

    fun read(args: ReadArgs) {
        stopQuietly()
        channel = args.onEvent
        chapters.clear()
        take(args.chapters)
        val first = chapters[keyOf(args.book, args.chapter)] ?: throw IllegalArgumentException("read: the chapter to read was not handed over")
        key = keyOf(first.book, first.chapter)
        at = args.at.coerceIn(0, maxOf(0, first.verses.size - 1))
        introFirst = false
        voice = args.voice
        lang = args.lang
        rate = args.rate
        end = args.end
        stopAt = args.stopAt.toLong()
        stopAtChapterEnd = args.stopAtChapterEnd
        start()
        tell("chapter", JSObject().put("book", first.book).put("chapter", first.chapter))
        speakHere()
    }

    fun queue(args: QueueArgs) = take(args.chapters)

    fun control(args: ControlArgs) {
        when (args.action) {
            "pause" -> pause()
            "resume" -> resume()
            "stop" -> stop("user")
            "next" -> move(1)
            "previous" -> move(-1)
            "verse" -> verse(args.at)
            else -> throw IllegalArgumentException("control: no action ${args.action}")
        }
    }

    fun tune(args: TuneArgs) {
        args.end?.let { end = it }
        args.stopAt?.let { stopAt = it.toLong(); scheduleSleep() }
        args.stopAtChapterEnd?.let { stopAtChapterEnd = it }
        args.rate?.let {
            if (it != rate) {
                pace *= (it / rate).toDouble()
                rate = it
                if (state == "playing") speakHere()
            }
        }
    }

    // ---- the chapters held ---------------------------------------------------------

    private fun take(list: List<ChapterArg>) {
        for (c in list) {
            val art = c.art.takeIf { it.isNotEmpty() }?.let { decode(it) }
            val k = keyOf(c.book, c.chapter)
            val had = chapters[k]
            if (had != null && c.verses.isEmpty()) {
                if (art != null) had.art = art
                continue
            }
            chapters[k] = Chapter(c.book, c.chapter, c.album, c.artist, c.intro, c.verses.map { Verse(it.text, it.title) }, art ?: had?.art)
        }
        if (state != "stopped") show()
    }

    private fun decode(base64: String): Bitmap? = try {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    } catch (bad: IllegalArgumentException) {
        null
    }

    /** The chapters well behind the reading are let go. */
    private fun prune() {
        val before = chapters.lowerKey(key) ?: return
        chapters.headMap(before, false).clear()
    }

    // ---- reading -----------------------------------------------------------------------

    private fun speakHere() {
        val chapter = chapters[key] ?: return stop("window")
        val tts = engine() ?: return fail("the speech engine is not ready")
        if (stopAt > 0 && System.currentTimeMillis() >= stopAt) return stop("sleep")
        setState("playing")
        val text: String
        val id: String
        turn += 1
        if (introFirst && chapter.intro.isNotEmpty()) {
            text = chapter.intro
            id = "r:i:$turn"
        } else {
            introFirst = false
            if (chapter.verses.isEmpty()) return chapterEnded()
            text = chapter.verses[at].text
            id = "r:$at:$turn"
            verseBegan = SystemClock.elapsedRealtime()
            tell("verse", JSObject().put("book", chapter.book).put("chapter", chapter.chapter).put("at", at))
        }
        val chosen = voice?.let { name -> tts.voices.orEmpty().firstOrNull { it.name == name } }
        if (chosen != null) tts.voice = chosen else if (!lang.isNullOrBlank()) tts.language = Locale.forLanguageTag(lang!!)
        tts.setSpeechRate(rate.coerceIn(0.1f, 4f))
        speaking = id
        show()
        keepAwake()
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) fail("the speech engine refused the text")
    }

    /** The engine has finished an utterance (posted from its thread). */
    fun done(id: String) = main.post {
        if (id != speaking || state != "playing") return@post
        speaking = null
        if (id.startsWith("r:i:")) {
            introFirst = false
            speakHere()
            return@post
        }
        val chapter = chapters[key] ?: return@post stop("window")
        // How fast this voice reads, for the bar.
        val seconds = (SystemClock.elapsedRealtime() - verseBegan) / 1000.0
        val letters = chapter.verses.getOrNull(at)?.text?.length ?: 0
        if (seconds > 0.3 && letters > 8) pace = (pace * 0.6 + (letters / seconds) * 0.4).coerceIn(4.0, 40.0)
        at += 1
        if (at >= chapter.verses.size) chapterEnded() else speakHere()
    }

    fun failed(id: String, why: String) = main.post { if (id == speaking) fail(why) }

    private fun chapterEnded() {
        if (stopAtChapterEnd) return stop("sleep")
        when (end) {
            "stop" -> stop("ended")
            "again" -> { at = 0; introFirst = false; speakHere() }
            else -> {
                val next = chapters.higherKey(key) ?: return stop("window")
                enter(next)
                speakHere()
            }
        }
    }

    private fun enter(next: Int) {
        key = next
        at = 0
        introFirst = true
        val c = chapters[key]!!
        prune()
        tell("chapter", JSObject().put("book", c.book).put("chapter", c.chapter))
    }

    private fun quiet() {
        turn += 1
        speaking = null
        engine()?.stop()
    }

    private fun pause() {
        if (state != "playing") return
        // Android's engine cannot stop mid-sentence and carry on: the verse is read again from its start.
        quiet()
        introFirst = false
        setState("paused")
        show()
        letGoOfWake()
    }

    private fun resume() {
        if (state != "paused") return
        speakHere()
    }

    private fun verse(index: Int) {
        val chapter = chapters[key] ?: return
        if (state == "stopped") return
        quiet()
        at = index.coerceIn(0, maxOf(0, chapter.verses.size - 1))
        introFirst = false
        speakHere()
    }

    /** Next: the chapter after. Previous: this chapter's start, or the one before once at its start. */
    private fun move(by: Int) {
        if (state == "stopped") return
        quiet()
        if (by > 0) {
            val next = chapters.higherKey(key) ?: return speakHere()
            enter(next)
        } else if (at >= 2) {
            at = 0
            introFirst = false
        } else {
            val before = chapters.lowerKey(key)
            if (before != null) enter(before) else at = 0
        }
        speakHere()
    }

    private fun fail(why: String) {
        tell("error", JSObject().put("message", why))
        stop("error")
    }

    fun stop(why: String) {
        if (state == "stopped") return
        quiet()
        setState("stopped", why)
        finish()
    }

    /** Stopped for a new reading: nothing told. */
    private fun stopQuietly() {
        if (state == "stopped") return
        quiet()
        state = "stopped"
        finish()
    }

    private fun setState(now: String, why: String? = null) {
        if (now == state && why == null) return
        state = now
        val event = JSObject().put("state", now)
        if (why != null) event.put("why", why)
        tell("state", event)
    }

    private fun tell(type: String, data: JSObject) {
        try {
            channel?.send(data.put("type", type))
        } catch (gone: Exception) {
            // The page is gone: the reading goes on without it.
        }
    }

    // ---- the system's player ------------------------------------------------------------

    private fun start() {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        engine()?.setAudioAttributes(attributes)
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener { change -> main.post { onFocus(change) } }
            .build()
        focus = request
        audio.requestAudioFocus(request)

        if (session == null) {
            session = MediaSession(context, "LaiSiangtho").apply {
                setCallback(object : MediaSession.Callback() {
                    override fun onPlay() = resume()
                    override fun onPause() = pause()
                    override fun onStop() = stop("user")
                    override fun onSkipToNext() = move(1)
                    override fun onSkipToPrevious() = move(-1)
                    override fun onSeekTo(position: Long) {
                        val c = chapters[key] ?: return
                        val letter = position / 1000.0 * pace
                        var i = 0
                        while (i + 1 < c.starts.size && c.starts[i + 1] <= letter) i += 1
                        verse(i)
                    }
                })
                setSessionActivity(openApp())
            }
        }
        session?.isActive = true

        if (noisyWatch == null) {
            // Headphones pulled out: stop talking to the room.
            val watch = object : BroadcastReceiver() {
                override fun onReceive(c: Context, intent: Intent) {
                    if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) pause()
                }
            }
            val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(watch, filter, Context.RECEIVER_NOT_EXPORTED)
            else context.registerReceiver(watch, filter)
            noisyWatch = watch
        }
        scheduleSleep()
        current = this
    }

    private fun onFocus(change: Int) {
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> pause()
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                if (state == "playing") { pausedByFocus = true; pause() }
            }
            AudioManager.AUDIOFOCUS_GAIN -> if (pausedByFocus) { pausedByFocus = false; resume() }
        }
    }

    private fun scheduleSleep() {
        main.removeCallbacks(sleepCheck)
        if (stopAt > 0) main.postDelayed(sleepCheck, maxOf(0L, stopAt - System.currentTimeMillis()) + 500)
    }

    private fun finish() {
        main.removeCallbacks(sleepCheck)
        letGoOfWake()
        focus?.let { (context.getSystemService(Context.AUDIO_SERVICE) as AudioManager).abandonAudioFocusRequest(it) }
        focus = null
        pausedByFocus = false
        noisyWatch?.let { try { context.unregisterReceiver(it) } catch (unknown: IllegalArgumentException) { /* already let go */ } }
        noisyWatch = null
        session?.setPlaybackState(PlaybackState.Builder().setState(PlaybackState.STATE_STOPPED, 0, 0f).build())
        session?.isActive = false
        serviceOn = false
        context.stopService(Intent(context, ReadingService::class.java))
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTE)
    }

    private fun keepAwake() {
        if (wake == null) {
            wake = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LaiSiangtho:reading").apply { setReferenceCounted(false) }
        }
        // Renewed at every verse; a verse never takes ten minutes.
        wake?.acquire(10 * 60 * 1000L)
    }

    private fun letGoOfWake() {
        wake?.let { if (it.isHeld) it.release() }
    }

    /** The lock screen, the shade and the car: what is read, the chapter's art, the bar, the buttons. */
    private fun show() {
        val c = chapters[key] ?: return
        val s = session ?: return
        val verse = c.verses.getOrNull(at)
        val duration = (c.letters / pace * 1000).toLong().coerceAtLeast(1000)
        val position = ((c.starts.getOrNull(at) ?: c.letters) / pace * 1000).toLong().coerceIn(0, duration)
        val playing = state == "playing"
        s.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, verse?.title ?: c.album)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, c.artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, c.album)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, duration)
                .apply { c.art?.let { putBitmap(MediaMetadata.METADATA_KEY_ART, it) } }
                .build(),
        )
        s.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_STOP or PlaybackState.ACTION_SKIP_TO_NEXT or
                        PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO,
                )
                .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (playing) 1f else 0f)
                .build(),
        )
        note = notification(c, verse?.title ?: c.album, playing, s)
        if (!serviceOn) {
            serviceOn = true
            context.startForegroundService(Intent(context, ReadingService::class.java))
        } else {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTE, note)
        }
    }

    private fun openApp(): PendingIntent {
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: Intent().setPackage(context.packageName)
        launch.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun button(action: String, code: Int): PendingIntent =
        PendingIntent.getService(
            context, code, Intent(context, ReadingService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun notification(c: Chapter, title: String, playing: Boolean, s: MediaSession): Notification {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL) == null) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, "Reading aloud", NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                    description = "The chapter being read aloud, with its buttons"
                },
            )
        }
        val toggle = if (playing) {
            Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_pause), "Pause", button(ReadingService.PAUSE, 2)).build()
        } else {
            Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_play), "Play", button(ReadingService.PLAY, 2)).build()
        }
        return Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.lai_speech_note)
            .setContentTitle(title)
            .setContentText(c.artist)
            .setLargeIcon(c.art)
            .setContentIntent(openApp())
            .setDeleteIntent(button(ReadingService.STOP, 4))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing(playing)
            .addAction(Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_previous), "Previous chapter", button(ReadingService.PREVIOUS, 1)).build())
            .addAction(toggle)
            .addAction(Notification.Action.Builder(Icon.createWithResource(context, android.R.drawable.ic_media_next), "Next chapter", button(ReadingService.NEXT, 3)).build())
            .setStyle(Notification.MediaStyle().setMediaSession(s.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
    }

    /** A button in the notification (ReadingService passes it on). */
    fun press(action: String) {
        when (action) {
            ReadingService.PLAY -> resume()
            ReadingService.PAUSE -> pause()
            ReadingService.NEXT -> move(1)
            ReadingService.PREVIOUS -> move(-1)
            ReadingService.STOP -> stop("user")
        }
    }

    fun release() {
        stop("user")
        session?.release()
        session = null
        if (current === this) current = null
    }

    companion object {
        const val CHANNEL = "reading"
        const val NOTE = 7301

        /** The reading under way, for the service and its buttons. */
        @Volatile var current: Reader? = null

        /** The notification the service shows while it is in the foreground. */
        @Volatile var note: Notification? = null

        @Volatile var serviceOn = false
    }
}
