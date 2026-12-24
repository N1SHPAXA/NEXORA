package com.nexus.brawl

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * Transparent Dual-Launch trampoline wired to the app's launcher icon:
 *  - 1st tap (Floating BRAWL not visible): starts the native Floating BRAWL bubble
 *    and finishes immediately so the user stays right on their home screen.
 *  - 2nd tap (Floating BRAWL already visible): opens the full NEXORA BRAWL app
 *    while keeping the floating bubble active with zero duplicates.
 */
class DualLaunchActivity : AppCompatActivity() {

    companion object {
        const val ACTION_ACTIVATE_FLOATING = "com.nexus.brawl.ACTIVATE_FLOATING"
    }

    private var waitingForOverlayPermission = false

    private val overlayPermLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        waitingForOverlayPermission = false
        if (Settings.canDrawOverlays(this)) {
            activateFloatingAndExit()
        } else {
            openFullAppAndExit()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val prefs = BrawlPrefs(this)
        val saved = prefs.load()
        val forceFloatingOnly = intent?.action == ACTION_ACTIVATE_FLOATING

        // If the user explicitly turned off Dual-Launch mode in settings, open full app normally
        if (!saved.dualLaunchEnabled && !forceFloatingOnly) {
            openFullAppAndExit()
            return
        }

        // Second tap: Floating BRAWL is already visible on screen -> open full NEXORA app
        if (!forceFloatingOnly && BrawlOverlayService.isBubbleVisible && BrawlOverlayService.isServiceRunning) {
            openFullAppAndExit()
            return
        }

        // First tap requires overlay permission (never bypass Android OS permissions)
        if (!Settings.canDrawOverlays(this)) {
            promptOverlayPermission()
            return
        }

        activateFloatingAndExit()
    }

    private fun activateFloatingAndExit() {
        val prefs = BrawlPrefs(this)
        prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            // Best-effort notice only; service still runs smoothly and user can grant inside settings
            Toast.makeText(
                this,
                "NEXORA Floating BRAWL active · Tap icon again for full app",
                Toast.LENGTH_SHORT
            ).show()
        } else {
            Toast.makeText(
                this,
                "NEXORA BRAWL active · Tap icon again to open full app",
                Toast.LENGTH_SHORT
            ).show()
        }

        val serviceIntent = Intent(this, BrawlOverlayService::class.java).apply {
            action = if (BrawlOverlayService.isServiceRunning) {
                BrawlOverlayService.ACTION_RESTORE
            } else {
                BrawlOverlayService.ACTION_START
            }
        }
        val started = runCatching { ContextCompat.startForegroundService(this, serviceIntent) }.isSuccess
        if (!started) {
            // Fallback to opening full app if OS strictly blocked service startup
            openFullAppAndExit()
            return
        }

        finishSilently()
    }

    private fun openFullAppAndExit() {
        val fullIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        }
        runCatching { startActivity(fullIntent) }
        finishSilently()
    }

    private fun promptOverlayPermission() {
        waitingForOverlayPermission = true
        AlertDialog.Builder(this)
            .setTitle("Enable NEXORA Floating BRAWL")
            .setMessage(
                "To show the persistent floating NEXORA logo on your home screen and over other apps, please grant \"Display over other apps\".\n\n" +
                    "After that: 1st tap starts Floating BRAWL, 2nd tap opens the full app."
            )
            .setPositiveButton("Allow Overlay") { _, _ ->
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                runCatching { overlayPermLauncher.launch(permIntent) }
                    .onFailure { openFullAppAndExit() }
            }
            .setNegativeButton("Open Full App") { _, _ ->
                waitingForOverlayPermission = false
                openFullAppAndExit()
            }
            .setOnCancelListener {
                waitingForOverlayPermission = false
                finishSilently()
            }
            .show()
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

    override fun onDestroy() {
        super.onDestroy()
        if (waitingForOverlayPermission) {
            waitingForOverlayPermission = false
        }
    }
}
