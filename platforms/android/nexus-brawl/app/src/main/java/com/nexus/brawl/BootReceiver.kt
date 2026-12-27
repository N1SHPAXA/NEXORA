package com.nexus.brawl

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Restores the persistent NEXORA Floating Logo after device reboot or app update,
 * strictly respecting user preferences and Android overlay permission.
 */
class BootReceiver : BroadcastReceiver() {

    companion object {
        private const val RESTORE_CHANNEL_ID = "nexus_brawl_overlay_channel"
        private const val RESTORE_NOTIF_ID = 7072
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }

        val prefs = BrawlPrefs(context)
        val saved = prefs.load()
        if (!saved.floatingLogoEnabled) return
        if (!Settings.canDrawOverlays(context)) return

        val serviceIntent = Intent(context, BrawlOverlayService::class.java).apply {
            this.action = if (saved.floatingLogoTempHidden) {
                BrawlOverlayService.ACTION_HIDE_TEMP
            } else {
                BrawlOverlayService.ACTION_START
            }
        }

        // Android 15+ restricts launching dataSync foreground services directly from BOOT_COMPLETED.
        if (action == Intent.ACTION_BOOT_COMPLETED && Build.VERSION.SDK_INT >= 35) {
            postRestoreNotification(context)
            return
        }

        try {
            ContextCompat.startForegroundService(context, serviceIntent)
        } catch (_: Exception) {
            // Android 12+ may restrict starting a foreground service directly from background boot.
            // Gracefully post a quiet tap-to-restore notification instead of crashing.
            postRestoreNotification(context)
        }
    }

    private fun postRestoreNotification(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(
                    RESTORE_CHANNEL_ID,
                    "NEXORA Floating Logo",
                    NotificationManager.IMPORTANCE_LOW
                )
            )
        }
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(MainActivity.EXTRA_RESTORE_FLOATING_LOGO, true)
        }
        val pi = PendingIntent.getActivity(
            context,
            7072,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(context, RESTORE_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_nexus_brawl)
            .setContentTitle("NEXORA Floating Logo ready")
            .setContentText("Tap to restore your floating NEXORA logo.")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(RESTORE_NOTIF_ID, notif) }
    }
}
