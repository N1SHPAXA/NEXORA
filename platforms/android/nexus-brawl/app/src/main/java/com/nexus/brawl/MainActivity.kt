package com.nexus.brawl

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: BrawlPrefs
    private lateinit var serverInput: EditText
    private lateinit var consentBox: CheckBox
    private lateinit var statusText: TextView

    private val overlayLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { updateStatusLabel() }

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            startOverlayService(result.resultCode, result.data)
        } else {
            statusText.text = "Screen capture permission denied. You can still use Manual FEN Mode below."
        }
    }

    private var pendingScreenCaptureAfterNotif = false

    private val notifLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        updateStatusLabel()
        if (pendingScreenCaptureAfterNotif) {
            pendingScreenCaptureAfterNotif = false
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            projectionLauncher.launch(mgr.createScreenCaptureIntent())
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = BrawlPrefs(this)
        val saved = prefs.load()
        val bots = BrawlChessCore.loadBotsFromAssets(this)

        val dp = resources.displayMetrics.density
        val root = ScrollView(this).apply { setBackgroundColor(Color.rgb(6, 7, 16)) }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((20 * dp).toInt(), (32 * dp).toInt(), (20 * dp).toInt(), (28 * dp).toInt())
        }

        col.addView(TextView(this).apply {
            text = "NEXUS BRAWL"
            textSize = 24f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
        })
        col.addView(TextView(this).apply {
            text = "Standalone Android Chess Assistant · ${bots.size} NEXUS Bots · On-Device Stockfish + Kotlin Rules"
            textSize = 12.5f
            setTextColor(Color.rgb(125, 211, 252))
            setPadding(0, (6 * dp).toInt(), 0, (16 * dp).toInt())
        })

        statusText = TextView(this).apply {
            textSize = 12f
            setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.rgb(216, 180, 254))
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(Color.rgb(14, 15, 32))
                setStroke((1 * dp).toInt(), Color.argb(110, 148, 163, 255))
            }
        }
        col.addView(statusText)

        // Fair-Play Consent Checkbox
        consentBox = CheckBox(this).apply {
            text = "I consent to local Screen Vision capture and agree to use BRAWL only in permitted analysis boards, puzzles, studies, and bot games (no live competitive PvP)."
            isChecked = saved.screenVisionConsentAccepted
            setTextColor(Color.rgb(226, 232, 240))
            textSize = 12f
            setPadding((4 * dp).toInt(), (14 * dp).toInt(), 0, (10 * dp).toInt())
            setOnCheckedChangeListener { _, checked ->
                prefs.save(prefs.load().copy(screenVisionConsentAccepted = checked))
                updateStatusLabel()
            }
        }
        col.addView(consentBox)

        col.addView(styledButton("1. Allow Display Over Other Apps", Color.rgb(30, 41, 59)) {
            if (!Settings.canDrawOverlays(this)) {
                startActivityOrLaunchOverlay()
            } else {
                updateStatusLabel()
            }
        })

        col.addView(styledButton("2. Activate BRAWL + Screen Vision", Color.rgb(109, 40, 217)) {
            persistInputs()
            if (!Settings.canDrawOverlays(this)) {
                statusText.text = "Step 1 required: Grant 'Display over other apps' first."
                return@styledButton
            }
            if (!consentBox.isChecked) {
                statusText.text = "Please accept the Screen Vision & Fair-Play disclosure checkbox above."
                return@styledButton
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                pendingScreenCaptureAfterNotif = true
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return@styledButton
            }
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            projectionLauncher.launch(mgr.createScreenCaptureIntent())
        })

        col.addView(styledButton("Launch Floating Orb (Manual FEN Only)", Color.rgb(20, 24, 52)) {
            persistInputs()
            if (!Settings.canDrawOverlays(this)) {
                statusText.text = "Step 1 required: Grant 'Display over other apps' first."
                return@styledButton
            }
            startOverlayService(Activity.RESULT_CANCELED, null)
        })

        col.addView(styledButton("Disable Floating BRAWL", Color.rgb(65, 18, 36)) {
            val stopIntent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_DISABLE
            }
            startService(stopIntent)
            statusText.text = "BRAWL service stopped cleanly."
        })

        col.addView(TextView(this).apply {
            text = "Optional Remote NEXUS Engine Server URL (fallback only)"
            textSize = 11.5f
            setTextColor(Color.rgb(148, 163, 184))
            setPadding(0, (18 * dp).toInt(), 0, (6 * dp).toInt())
        })

        serverInput = EditText(this).apply {
            setText(saved.serverUrl)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(Color.rgb(14, 15, 32))
                setStroke((1 * dp).toInt(), Color.rgb(99, 102, 241))
            }
        }
        col.addView(serverInput)

        col.addView(TextView(this).apply {
            text = "Battery & Privacy: Frames are analyzed locally on-device with Stockfish 17.1 WASM & Kotlin chess rules, and scanning automatically suspends whenever your screen turns off."
            textSize = 11f
            setTextColor(Color.rgb(148, 163, 184))
            setPadding(0, (14 * dp).toInt(), 0, 0)
        })

        root.addView(col)
        setContentView(root)
        updateStatusLabel()
    }

    override fun onResume() {
        super.onResume()
        updateStatusLabel()
    }

    private fun startActivityOrLaunchOverlay() {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:$packageName")
        )
        overlayLauncher.launch(intent)
    }

    private fun persistInputs() {
        val url = serverInput.text.toString().trim().trimEnd('/')
        val cur = prefs.load()
        prefs.save(
            cur.copy(
                serverUrl = url.ifEmpty { cur.serverUrl },
                screenVisionConsentAccepted = consentBox.isChecked
            )
        )
    }

    private fun startOverlayService(resultCode: Int, data: Intent?) {
        val intent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_START
            if (resultCode == Activity.RESULT_OK && data != null) {
                putExtra(BrawlOverlayService.EXTRA_RESULT_CODE, resultCode)
                putExtra(BrawlOverlayService.EXTRA_RESULT_DATA, data)
            }
        }
        ContextCompat.startForegroundService(this, intent)
        updateStatusLabel()
        moveTaskToBack(true)
    }

    private fun updateStatusLabel() {
        val hasOverlay = Settings.canDrawOverlays(this)
        val hasConsent = consentBox.isChecked
        statusText.text = buildString {
            append("Overlay Permission: ${if (hasOverlay) "GRANTED" else "REQUIRED"}\n")
            append("Fair-Play Consent:  ${if (hasConsent) "ACCEPTED" else "PENDING"}\n")
            append("Offline Engine:     Stockfish WASM + Kotlin Core")
        }
    }

    private fun styledButton(label: String, bgColor: Int, onClick: () -> Unit): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = label
            isAllCaps = false
            gravity = Gravity.CENTER
            minimumHeight = (48 * dp).toInt()
            setTextColor(Color.WHITE)
            textSize = 13.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (10 * dp).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), Color.argb(140, 168, 85, 247))
            }
            setOnClickListener { onClick() }
        }
    }
}
