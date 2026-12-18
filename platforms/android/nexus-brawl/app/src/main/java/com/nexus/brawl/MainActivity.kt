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
    private lateinit var statusText: TextView

    private val overlayLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        updateStatusLabel()
    }

    private val projectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            startOverlayService(result.resultCode, result.data)
        } else {
            statusText.text = "Screen capture permission is required for live board vision."
        }
    }

    private val notifLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        updateStatusLabel()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = BrawlPrefs(this)
        val saved = prefs.load()

        val dp = resources.displayMetrics.density
        val root = ScrollView(this).apply {
            setBackgroundColor(Color.rgb(7, 5, 13))
        }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((20 * dp).toInt(), (36 * dp).toInt(), (20 * dp).toInt(), (28 * dp).toInt())
        }

        val title = TextView(this).apply {
            text = "NEXUS BRAWL"
            textSize = 24f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        val subtitle = TextView(this).apply {
            text = "Floating Android Assistant · Works over Chrome, Chess.com, and home screen."
            textSize = 13f
            setTextColor(Color.rgb(196, 181, 253))
            setPadding(0, (6 * dp).toInt(), 0, (20 * dp).toInt())
        }

        statusText = TextView(this).apply {
            textSize = 12f
            setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.rgb(216, 180, 254))
            setPadding(0, 0, 0, (16 * dp).toInt())
        }

        val serverLabel = TextView(this).apply {
            text = "NEXUS Engine Server URL"
            textSize = 12f
            setTextColor(Color.rgb(161, 161, 170))
            setPadding(0, 0, 0, (6 * dp).toInt())
        }

        serverInput = EditText(this).apply {
            setText(saved.serverUrl)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
            setPadding((14 * dp).toInt(), (12 * dp).toInt(), (14 * dp).toInt(), (12 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(Color.rgb(20, 14, 34))
                setStroke((1 * dp).toInt(), Color.rgb(126, 34, 206))
            }
        }

        val grantOverlayBtn = styledButton("1. Allow Display Over Other Apps", Color.rgb(39, 24, 69)) {
            if (!Settings.canDrawOverlays(this)) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                overlayLauncher.launch(intent)
            } else {
                updateStatusLabel()
            }
        }

        val activateBtn = styledButton("2. Activate Floating BRAWL", Color.rgb(126, 34, 206)) {
            persistServerUrl()
            if (!Settings.canDrawOverlays(this)) {
                statusText.text = "Grant Display Over Other Apps first."
                return@styledButton
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            projectionLauncher.launch(mgr.createScreenCaptureIntent())
        }

        val disableBtn = styledButton("Disable Floating BRAWL", Color.rgb(30, 20, 42)) {
            val stopIntent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_DISABLE
            }
            startService(stopIntent)
            statusText.text = "BRAWL deactivated."
        }

        val disclosure = TextView(this).apply {
            text = "Android background rules: A persistent foreground notification keeps BRAWL active across apps and automatically pauses capture when the screen turns off."
            textSize = 11f
            setTextColor(Color.rgb(148, 163, 184))
            setPadding(0, (14 * dp).toInt(), 0, 0)
        }

        col.addView(title)
        col.addView(subtitle)
        col.addView(statusText)
        col.addView(serverLabel)
        col.addView(serverInput)
        col.addView(grantOverlayBtn)
        col.addView(activateBtn)
        col.addView(disableBtn)
        col.addView(disclosure)

        root.addView(col)
        setContentView(root)
        updateStatusLabel()
    }

    override fun onResume() {
        super.onResume()
        updateStatusLabel()
    }

    private fun persistServerUrl() {
        val url = serverInput.text.toString().trim().trimEnd('/')
        if (url.isNotEmpty()) {
            prefs.save(prefs.load().copy(serverUrl = url))
        }
    }

    private fun startOverlayService(resultCode: Int, data: Intent?) {
        val intent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_START
            putExtra(BrawlOverlayService.EXTRA_RESULT_CODE, resultCode)
            putExtra(BrawlOverlayService.EXTRA_RESULT_DATA, data)
        }
        ContextCompat.startForegroundService(this, intent)
        updateStatusLabel()
        moveTaskToBack(true)
    }

    private fun updateStatusLabel() {
        val hasOverlay = Settings.canDrawOverlays(this)
        statusText.text = if (hasOverlay) {
            "Overlay permission: GRANTED · Ready for Chess.com & Chrome"
        } else {
            "Overlay permission: REQUIRED · Tap step 1 below"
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
            textSize = 14f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (12 * dp).toInt()
            }
            layoutParams = lp
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), Color.argb(140, 192, 132, 252))
            }
            setOnClickListener { onClick() }
        }
    }
}
