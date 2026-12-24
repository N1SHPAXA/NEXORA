package com.nexus.brawl

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * Transparent permission trampoline launched when the user taps SCAN BOARD inside Floating BRAWL.
 * Explains why Android screen capture is needed, requests official MediaProjection consent,
 * keeps itself alive until BrawlOverlayService finishes promoting to FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
 * and creating the VirtualDisplay (required for reliable Android 14+ handoff), and handles
 * denial/cancellation/errors with clear stage feedback.
 */
class ScreenCaptureRequestActivity : AppCompatActivity() {

    private val handler = Handler(Looper.getMainLooper())
    private var finishing = false
    private var waitingForHandoffAck = false
    private var dialogShown = false

    private val handoffTimeoutRunnable = Runnable {
        if (waitingForHandoffAck) {
            waitingForHandoffAck = false
            BrawlOverlayService.clearProjectionAckCallback()
            finishSilently()
        }
    }

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val prefs = BrawlPrefs(this)
            val cur = prefs.load()
            prefs.save(cur.copy(screenVisionConsentAccepted = true, active = true, floatingLogoEnabled = true))

            BrawlScanDiagnostics.update {
                it.copy(
                    permissionStatus = "Granted",
                    captureSessionStatus = "Starting foreground service...",
                    lastErrorStage = "",
                    lastErrorDetail = ""
                )
            }
            BrawlOverlayService.reportStageStatus(
                scanning = true,
                hasPermission = true,
                reason = "Starting screen capture..."
            )

            waitingForHandoffAck = true
            BrawlOverlayService.setProjectionAckCallback { success, errorReason ->
                handler.post {
                    if (!waitingForHandoffAck) return@post
                    waitingForHandoffAck = false
                    handler.removeCallbacks(handoffTimeoutRunnable)
                    BrawlOverlayService.clearProjectionAckCallback()
                    if (!success && !errorReason.isNullOrBlank()) {
                        Toast.makeText(this, errorReason, Toast.LENGTH_LONG).show()
                    }
                    finishSilently()
                }
            }

            val intent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_START
                putExtra(BrawlOverlayService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(BrawlOverlayService.EXTRA_RESULT_DATA, result.data)
                putExtra(BrawlOverlayService.EXTRA_AUTO_SCAN_ONCE, true)
            }
            val startRes = runCatching { ContextCompat.startForegroundService(this, intent) }
            if (startRes.isFailure) {
                waitingForHandoffAck = false
                BrawlOverlayService.clearProjectionAckCallback()
                val msg = "Starting screen capture failed: ${startRes.exceptionOrNull()?.localizedMessage ?: "service could not start"}"
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                BrawlOverlayService.reportStageStatus(
                    scanning = false,
                    hasPermission = false,
                    reason = msg
                )
                finishSilently()
                return@registerForActivityResult
            }

            // Safety timeout in case service ack is delayed on heavily loaded devices
            handler.postDelayed(handoffTimeoutRunnable, 3000L)
        } else {
            BrawlScanDiagnostics.update {
                it.copy(
                    permissionStatus = "Denied / Cancelled",
                    captureSessionStatus = "Stopped",
                    lastErrorStage = "permission",
                    lastErrorDetail = "User denied or cancelled MediaProjection prompt."
                )
            }
            Toast.makeText(
                this,
                "Screen capture denied. Tap Scan anytime to allow permission.",
                Toast.LENGTH_SHORT
            ).show()
            notifyOverlayScanCancelled("Screen capture permission was denied or cancelled. Tap Scan to try again.")
            finishSilently()
        }
    }

    private fun notifyOverlayScanCancelled(reason: String) {
        val notifyIntent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_OPEN_PANEL
            putExtra(BrawlOverlayService.EXTRA_SCAN_CANCELLED, true)
            putExtra(BrawlOverlayService.EXTRA_SCAN_REASON, reason)
        }
        if (BrawlOverlayService.isServiceRunning) {
            runCatching { startService(notifyIntent) }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (savedInstanceState != null) {
            dialogShown = savedInstanceState.getBoolean(KEY_DIALOG_SHOWN, false)
            if (dialogShown) {
                // System permission prompt is already in flight; do not launch a duplicate dialog.
                return
            }
        }

        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(
                this,
                "Please allow 'Display over other apps' first so Floating BRAWL can appear.",
                Toast.LENGTH_SHORT
            ).show()
            finishSilently()
            return
        }

        // Avoid re-requesting MediaProjection if a valid capture session is already running.
        if (BrawlOverlayService.hasActiveProjection()) {
            val resumeIntent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_START
                putExtra(BrawlOverlayService.EXTRA_AUTO_SCAN_ONCE, true)
            }
            if (BrawlOverlayService.isServiceRunning) {
                runCatching { startService(resumeIntent) }
            }
            finishSilently()
            return
        }

        val prefs = BrawlPrefs(this)
        val alreadyConsented = prefs.load().screenVisionConsentAccepted

        if (alreadyConsented) {
            launchSystemCaptureDialog()
            return
        }

        AlertDialog.Builder(this)
            .setTitle("Scan Chessboard Permission")
            .setMessage(
                "NEXORA BRAWL needs Android screen-capture permission to detect the chessboard currently visible on your screen.\n\n" +
                    "• Frames are processed strictly on your device to read squares & pieces.\n" +
                    "• Nothing is recorded, stored, or uploaded.\n" +
                    "• Use only in permitted analysis, puzzles, studies, and bot games."
            )
            .setPositiveButton("Allow & Scan") { _, _ ->
                prefs.save(prefs.load().copy(screenVisionConsentAccepted = true))
                launchSystemCaptureDialog()
            }
            .setNegativeButton("Cancel") { _, _ ->
                notifyOverlayScanCancelled("Screen capture permission cancelled. Tap Scan to try again.")
                finishSilently()
            }
            .setOnCancelListener {
                notifyOverlayScanCancelled("Screen capture permission cancelled. Tap Scan to try again.")
                finishSilently()
            }
            .show()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_DIALOG_SHOWN, dialogShown)
    }

    override fun onDestroy() {
        handler.removeCallbacks(handoffTimeoutRunnable)
        if (waitingForHandoffAck) {
            waitingForHandoffAck = false
            BrawlOverlayService.clearProjectionAckCallback()
        }
        super.onDestroy()
    }

    private fun launchSystemCaptureDialog() {
        if (dialogShown) return
        dialogShown = true
        BrawlOverlayService.reportStageStatus(
            scanning = true,
            hasPermission = false,
            reason = "Requesting screen permission..."
        )
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        runCatching { projectionLauncher.launch(mgr.createScreenCaptureIntent()) }
            .onFailure { err ->
                dialogShown = false
                val msg = "Could not open Android screen-capture prompt: ${err.localizedMessage ?: "unknown error"}"
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                notifyOverlayScanCancelled(msg)
                finishSilently()
            }
    }

    private fun finishSilently() {
        if (finishing) return
        finishing = true
        handler.removeCallbacks(handoffTimeoutRunnable)
        finish()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }

    companion object {
        private const val KEY_DIALOG_SHOWN = "nexus_projection_dialog_shown"
    }
}
