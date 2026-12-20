package com.nexus.brawl

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * Transparent permission trampoline launched when the user taps SCAN BOARD inside Floating BRAWL.
 * Explains why Android screen capture is needed, requests official MediaProjection consent,
 * and hands the token strictly to the local on-device BrawlOverlayService (never uploaded).
 */
class ScreenCaptureRequestActivity : AppCompatActivity() {

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val prefs = BrawlPrefs(this)
            val cur = prefs.load()
            prefs.save(cur.copy(screenVisionConsentAccepted = true, active = true, floatingLogoEnabled = true))

            val intent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_START
                putExtra(BrawlOverlayService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(BrawlOverlayService.EXTRA_RESULT_DATA, result.data)
                putExtra(BrawlOverlayService.EXTRA_AUTO_SCAN_ONCE, true)
            }
            runCatching { ContextCompat.startForegroundService(this, intent) }
            Toast.makeText(this, "Screen scan authorized — detecting chessboard...", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(
                this,
                "Screen capture denied. Tap Scan anytime to allow permission.",
                Toast.LENGTH_SHORT
            ).show()
            notifyOverlayScanCancelled()
        }
        finishSilently()
    }

    private fun notifyOverlayScanCancelled() {
        val notifyIntent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_OPEN_PANEL
            putExtra(BrawlOverlayService.EXTRA_SCAN_CANCELLED, true)
        }
        if (BrawlOverlayService.isServiceRunning) {
            runCatching { startService(notifyIntent) }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(
                this,
                "Please allow 'Display over other apps' first so Floating BRAWL can appear.",
                Toast.LENGTH_SHORT
            ).show()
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
                "NEXUS BRAWL needs Android screen-capture permission to detect the chessboard currently visible on your screen.\n\n" +
                    "• Frames are processed strictly on your device to read squares & pieces.\n" +
                    "• Nothing is recorded, stored, or uploaded.\n" +
                    "• Use only in permitted analysis, puzzles, studies, and bot games."
            )
            .setPositiveButton("Allow & Scan") { _, _ ->
                prefs.save(prefs.load().copy(screenVisionConsentAccepted = true))
                launchSystemCaptureDialog()
            }
            .setNegativeButton("Cancel") { _, _ ->
                notifyOverlayScanCancelled()
                finishSilently()
            }
            .setOnCancelListener {
                notifyOverlayScanCancelled()
                finishSilently()
            }
            .show()
    }

    private fun launchSystemCaptureDialog() {
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        runCatching { projectionLauncher.launch(mgr.createScreenCaptureIntent()) }
            .onFailure {
                Toast.makeText(this, "Could not open Android screen-capture prompt.", Toast.LENGTH_SHORT).show()
                finishSilently()
            }
    }

    private fun finishSilently() {
        finish()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }
}
