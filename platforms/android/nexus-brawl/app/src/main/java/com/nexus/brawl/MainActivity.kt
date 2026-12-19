package com.nexus.brawl

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ComponentCallbacks2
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
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: BrawlPrefs
    private lateinit var serverInput: EditText
    private lateinit var consentBox: CheckBox
    private lateinit var statusText: TextView

    private lateinit var webTabButton: Button
    private lateinit var orbTabButton: Button
    private lateinit var webContainer: FrameLayout
    private lateinit var orbScrollContainer: ScrollView
    private lateinit var webView: WebView
    private lateinit var webProgress: ProgressBar
    private lateinit var offlineCard: LinearLayout
    private lateinit var offlineReasonText: TextView

    private var activeTab: Int = TAB_NEXUS
    private var lastLoadedUrl: String = ""
    private var pendingScreenCaptureAfterNotif = false

    companion object {
        private const val TAB_NEXUS = 0
        private const val TAB_ORB = 1
        private const val STATE_ACTIVE_TAB = "active_tab"
    }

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
        setTheme(R.style.Theme_NexusBrawl)
        super.onCreate(savedInstanceState)

        prefs = BrawlPrefs(this)
        val saved = prefs.load()
        val bots = BrawlChessCore.loadBotsFromAssets(this)
        activeTab = savedInstanceState?.getInt(STATE_ACTIVE_TAB, TAB_NEXUS) ?: TAB_NEXUS

        val dp = resources.displayMetrics.density

        val shell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(6, 7, 16))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // Compact mobile header + 2-tab switcher
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.rgb(9, 11, 22))
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
        }

        val iconView = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams((32 * dp).toInt(), (32 * dp).toInt()).apply {
                rightMargin = (8 * dp).toInt()
            }
        }
        val brandCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        brandCol.addView(TextView(this).apply {
            text = "NEXUS"
            textSize = 15f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            maxLines = 1
        })
        brandCol.addView(TextView(this).apply {
            text = "v2.3.0"
            textSize = 10f
            setTextColor(Color.rgb(192, 132, 252))
            maxLines = 1
        })

        webTabButton = buildTabButton("NEXUS") { selectTab(TAB_NEXUS) }
        orbTabButton = buildTabButton("Floating Orb") { selectTab(TAB_ORB) }

        topBar.addView(iconView)
        topBar.addView(brandCol)
        topBar.addView(webTabButton)
        topBar.addView(orbTabButton)

        val divider = View(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (1 * dp).toInt().coerceAtLeast(1)
            )
            setBackgroundColor(Color.argb(60, 148, 163, 255))
        }

        val contentFrame = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }

        // Tab 1: Full existing NEXUS platform experience in a responsive WebView
        webContainer = buildWebContainer(dp, saved.serverUrl)
        // Tab 2: Native Floating Orb overlay & transparent permissions hub
        orbScrollContainer = buildOrbControlContainer(dp, saved.serverUrl, saved.screenVisionConsentAccepted, bots.size)

        contentFrame.addView(webContainer)
        contentFrame.addView(orbScrollContainer)

        shell.addView(topBar)
        shell.addView(divider)
        shell.addView(contentFrame)
        setContentView(shell)

        // Back button navigates inside NEXUS WebView before exiting app
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (activeTab == TAB_NEXUS && ::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else if (activeTab == TAB_ORB) {
                    selectTab(TAB_NEXUS)
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })

        selectTab(activeTab, animate = false)
        updateStatusLabel()
        val restored = savedInstanceState != null && webView.restoreState(savedInstanceState) != null
        if (!restored) {
            loadNexusUrl(saved.serverUrl)
        } else {
            lastLoadedUrl = webView.url ?: saved.serverUrl
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildWebContainer(dp: Float, initialUrl: String): FrameLayout {
        val container = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.rgb(6, 7, 16))
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.rgb(6, 7, 16))
            isVerticalScrollBarEnabled = true
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                loadWithOverviewMode = true
                useWideViewPort = true
                textZoom = 100
                builtInZoomControls = false
                displayZoomControls = false
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                mediaPlaybackRequiresUserGesture = false
            }

            val cookieManager = CookieManager.getInstance()
            cookieManager.setAcceptCookie(true)
            cookieManager.setAcceptThirdPartyCookies(this, true)

            webChromeClient = object : WebChromeClient() {
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    if (newProgress in 1..99) {
                        webProgress.visibility = View.VISIBLE
                        webProgress.progress = newProgress
                    } else {
                        webProgress.visibility = View.GONE
                    }
                }
            }

            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    CookieManager.getInstance().flush()
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val scheme = uri.scheme?.lowercase() ?: return false
                    if (scheme != "http" && scheme != "https") {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                        return true
                    }
                    val allowedHost = runCatching { Uri.parse(prefs.load().serverUrl).host }.getOrNull()
                    val targetHost = uri.host
                    val isNexusOrAuth =
                        targetHost.equals(allowedHost, ignoreCase = true) ||
                            targetHost?.endsWith("run.app", ignoreCase = true) == true ||
                            targetHost?.endsWith("firebaseapp.com", ignoreCase = true) == true ||
                            targetHost?.endsWith("google.com", ignoreCase = true) == true ||
                            targetHost?.endsWith("googleusercontent.com", ignoreCase = true) == true
                    if (isNexusOrAuth) {
                        return false
                    }
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    return true
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    super.onReceivedError(view, request, error)
                    if (request?.isForMainFrame == true) {
                        offlineReasonText.text =
                            "Could not reach NEXUS (${error?.description ?: "offline"}). You can retry or switch to the offline Floating Orb with local Stockfish 17.1."
                        offlineCard.visibility = View.VISIBLE
                    }
                }
            }
        }

        webProgress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                (3 * dp).toInt().coerceAtLeast(3),
                Gravity.TOP
            )
        }

        offlineReasonText = TextView(this).apply {
            textSize = 13f
            gravity = Gravity.CENTER
            setTextColor(Color.rgb(203, 213, 225))
            setLineSpacing(0f, 1.3f)
            setPadding(0, (8 * dp).toInt(), 0, (16 * dp).toInt())
        }

        offlineCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            visibility = View.GONE
            setBackgroundColor(Color.rgb(6, 7, 16))
            setPadding((24 * dp).toInt(), (32 * dp).toInt(), (24 * dp).toInt(), (32 * dp).toInt())
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            addView(TextView(context).apply {
                text = "NEXUS Offline"
                textSize = 20f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
            })
            addView(offlineReasonText)
            addView(styledButton("Retry Connection", Color.rgb(109, 40, 217)) {
                offlineCard.visibility = View.GONE
                loadNexusUrl(lastLoadedUrl.ifEmpty { initialUrl })
            })
            addView(styledButton("Open Floating Orb (Offline Engine)", Color.rgb(20, 24, 52)) {
                selectTab(TAB_ORB)
            })
        }

        container.addView(webView)
        container.addView(webProgress)
        container.addView(offlineCard)
        return container
    }

    private fun buildOrbControlContainer(
        dp: Float,
        initialServerUrl: String,
        consentAccepted: Boolean,
        botCount: Int
    ): ScrollView {
        val scroll = ScrollView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.rgb(6, 7, 16))
            visibility = View.GONE
        }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((18 * dp).toInt(), (20 * dp).toInt(), (18 * dp).toInt(), (28 * dp).toInt())
        }

        col.addView(TextView(this).apply {
            text = "Floating BRAWL Logo"
            textSize = 22f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
        })
        col.addView(TextView(this).apply {
            text = "$botCount NEXUS Bots · Offline Stockfish 17.1 WASM + Kotlin Rules"
            textSize = 12f
            setTextColor(Color.rgb(125, 211, 252))
            setPadding(0, (4 * dp).toInt(), 0, (14 * dp).toInt())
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

        col.addView(TextView(this).apply {
            text = "Permissions Needed (and Why):\n" +
                "• Display Over Other Apps: Shows the draggable floating BRAWL orb above other Android apps even when NEXUS is minimized.\n" +
                "• Notifications / Foreground Service: Keeps the floating orb responsive with quick Pause and Disable controls.\n" +
                "• Screen Capture (optional): Requested only when you tap Activate Screen Vision — frames stay strictly on-device."
            textSize = 11.5f
            setLineSpacing(0f, 1.25f)
            setTextColor(Color.rgb(203, 213, 225))
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (12 * dp).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(Color.rgb(11, 14, 28))
                setStroke((1 * dp).toInt(), Color.argb(95, 56, 189, 248))
            }
        })

        consentBox = CheckBox(this).apply {
            text = "I consent to local Screen Vision capture and agree to use BRAWL only in permitted analysis boards, puzzles, studies, and bot games (no live competitive PvP)."
            isChecked = consentAccepted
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
                statusText.text = "Opening Android settings: enable 'Allow display over other apps' for NEXUS."
                startActivityOrLaunchOverlay()
            } else {
                updateStatusLabel()
            }
        })

        col.addView(styledButton("2. Activate Floating Orb + Screen Vision", Color.rgb(109, 40, 217)) {
            persistInputs()
            if (!Settings.canDrawOverlays(this)) {
                statusText.text = "Step 1 required: Grant 'Display over other apps' first so the floating orb can appear."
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
                statusText.text = "Step 1 required: Grant 'Display over other apps' first so the floating orb can appear."
                return@styledButton
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            startOverlayService(Activity.RESULT_CANCELED, null)
        })

        col.addView(styledButton("Disable Floating BRAWL", Color.rgb(65, 18, 36)) {
            val stopIntent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_DISABLE
            }
            startService(stopIntent)
            statusText.text = "BRAWL floating orb stopped cleanly."
        })

        col.addView(TextView(this).apply {
            text = "NEXUS Platform & Engine Server URL"
            textSize = 11.5f
            setTextColor(Color.rgb(148, 163, 184))
            setPadding(0, (18 * dp).toInt(), 0, (6 * dp).toInt())
        })

        serverInput = EditText(this).apply {
            setText(initialServerUrl)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
            setSingleLine(true)
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(Color.rgb(14, 15, 32))
                setStroke((1 * dp).toInt(), Color.rgb(99, 102, 241))
            }
        }
        col.addView(serverInput)

        col.addView(styledButton("Save & Reload NEXUS", Color.rgb(24, 34, 62)) {
            persistInputs()
            val updated = prefs.load().serverUrl
            loadNexusUrl(updated)
            selectTab(TAB_NEXUS)
        })

        col.addView(TextView(this).apply {
            text = "Battery & Privacy: Frames are analyzed locally on-device with Stockfish 17.1 WASM & Kotlin chess rules, and scanning automatically suspends whenever your screen turns off. If your phone aggressively stops background apps, allow unrestricted battery usage for NEXUS in Android App Info."
            textSize = 11f
            setLineSpacing(0f, 1.2f)
            setTextColor(Color.rgb(148, 163, 184))
            setPadding(0, (14 * dp).toInt(), 0, 0)
        })

        scroll.addView(col)
        return scroll
    }

    private fun buildTabButton(label: String, onClick: () -> Unit): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 11.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setPadding((10 * dp).toInt(), 0, (10 * dp).toInt(), 0)
            minimumHeight = (34 * dp).toInt()
            minHeight = (34 * dp).toInt()
            minimumWidth = 0
            minWidth = 0
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                (34 * dp).toInt()
            ).apply {
                leftMargin = (6 * dp).toInt()
            }
            setOnClickListener { onClick() }
        }
    }

    private fun selectTab(tab: Int, animate: Boolean = true) {
        activeTab = tab
        val dp = resources.displayMetrics.density
        val isWeb = tab == TAB_NEXUS
        val incoming = if (isWeb) webContainer else orbScrollContainer
        val outgoing = if (isWeb) orbScrollContainer else webContainer

        outgoing.visibility = View.GONE
        incoming.visibility = View.VISIBLE
        if (animate) {
            incoming.alpha = 0.0f
            incoming.animate().alpha(1.0f).setDuration(160L).start()
        } else {
            incoming.alpha = 1.0f
        }

        webTabButton.setTextColor(if (isWeb) Color.WHITE else Color.rgb(148, 163, 184))
        webTabButton.background = GradientDrawable().apply {
            cornerRadius = 10 * dp
            setColor(if (isWeb) Color.rgb(109, 40, 217) else Color.rgb(18, 22, 38))
            setStroke((1 * dp).toInt(), if (isWeb) Color.rgb(167, 139, 250) else Color.argb(70, 148, 163, 255))
        }

        orbTabButton.setTextColor(if (!isWeb) Color.WHITE else Color.rgb(148, 163, 184))
        orbTabButton.background = GradientDrawable().apply {
            cornerRadius = 10 * dp
            setColor(if (!isWeb) Color.rgb(109, 40, 217) else Color.rgb(18, 22, 38))
            setStroke((1 * dp).toInt(), if (!isWeb) Color.rgb(167, 139, 250) else Color.argb(70, 148, 163, 255))
        }
    }

    private fun loadNexusUrl(rawUrl: String) {
        val trimmed = rawUrl.trim().trimEnd('/')
        val safeUrl = if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
            trimmed
        } else {
            BrawlState().serverUrl
        }
        lastLoadedUrl = safeUrl
        offlineCard.visibility = View.GONE
        webView.loadUrl(safeUrl)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt(STATE_ACTIVE_TAB, activeTab)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            webView.onResume()
        }
        updateStatusLabel()
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        if (::webView.isInitialized) {
            webView.onPause()
        }
        super.onPause()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE && ::webView.isInitialized) {
            webView.clearCache(false)
        }
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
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
        val safeUrl = if (url.startsWith("https://") || url.startsWith("http://")) url else cur.serverUrl
        prefs.save(
            cur.copy(
                serverUrl = safeUrl,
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
        if (!::statusText.isInitialized || !::consentBox.isInitialized) return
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
            minimumHeight = (46 * dp).toInt()
            setTextColor(Color.WHITE)
            textSize = 13f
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
