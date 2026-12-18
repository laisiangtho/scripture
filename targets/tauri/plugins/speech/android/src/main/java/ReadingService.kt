package org.laisiangtho.speech

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps the app running while it reads aloud with the screen off: a
 * foreground service of the media-playback kind, showing the reading's
 * notification (Reader). It holds nothing of its own; the notification's
 * buttons come back here and are passed to the reading under way.
 */
class ReadingService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val note = Reader.note
        if (note == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Reader.NOTE, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(Reader.NOTE, note)
        }
        intent?.action?.let { action -> Reader.current?.press(action) }
        // Not brought back by the system after being stopped: a reading starts only from the app.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        Reader.serviceOn = false
        super.onDestroy()
    }

    companion object {
        const val PLAY = "org.laisiangtho.speech.PLAY"
        const val PAUSE = "org.laisiangtho.speech.PAUSE"
        const val NEXT = "org.laisiangtho.speech.NEXT"
        const val PREVIOUS = "org.laisiangtho.speech.PREVIOUS"
        const val STOP = "org.laisiangtho.speech.STOP"
    }
}
