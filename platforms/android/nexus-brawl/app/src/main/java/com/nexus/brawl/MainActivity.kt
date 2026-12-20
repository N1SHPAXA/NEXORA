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
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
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
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: BrawlPrefs
    private lateinit var updateChecker: BrawlUpdateChecker
    private lateinit var serverInput: EditText
    private lateinit var consentBox: CheckBox
    private lateinit var statusText: TextView

    private lateinit var topBar: LinearLayout
    private lateinit var topDivider: View
    private lateinit var expandBarPill: Button
    private lateinit var webTabButton: Button
    private lateinit var orbTabButton: Button
    private lateinit var webContainer: FrameLayout
    private lateinit var orbScrollContainer: ScrollView
    private lateinit var webView: WebView
    private lateinit var webProgress: ProgressBar
    private lateinit var offlineCard: LinearLayout
    private lateinit var offlineReasonText: TextView

    private var activeTab: Int = TAB_NEXUS
    private var topBarCollapsed: Boolean = false
    private var lastLoadedUrl: String = ""
    private var pendingScreenCaptureAfterNotif = false
    private var isPageInErrorState = false
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallbackRegistered = false
    private var appVersionLabel: String = "2.3.1"

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread {
                if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
                if (isPageInErrorState) {
                    isPageInErrorState = false
                    offlineCard.visibility = View.GONE
                    loadNexusUrl(lastLoadedUrl.ifEmpty { prefs.load().serverUrl })
                } else {
                    // Notify the live web app so WebSocket multiplayer reconnects immediately
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('online'));",
                        null
                    )
                }
            }
        }
    }

    companion object {
        private const val TAB_NEXUS = 0
        private const val TAB_ORB = 1
        private const val STATE_ACTIVE_TAB = "active_tab"
        private const val STATE_BAR_COLLAPSED = "bar_collapsed"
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

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileChooserCallback
        fileChooserCallback = null
        if (callback == null) return@registerForActivityResult
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            callback.onReceiveValue(uris)
        } else {
            callback.onReceiveValue(null)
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

    private fun resolveVersionName(): String {
        return runCatching {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            pkgInfo.versionName ?: "2.3.1"
        }.getOrDefault("2.3.1")
    }

    private fun isActiveMatchRoute(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val path = runCatching { Uri.parse(url).path ?: "" }.getOrDefault("").lowercase()
        return path.startsWith("/chess-void") ||
            path.startsWith("/play") ||
            path.startsWith("/engine-brawl") ||
            path.startsWith("/puzzles")
    }

    private fun syncKeepScreenOn(url: String?) {
        if (activeTab == TAB_NEXUS && isActiveMatchRoute(url)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_NexusBrawl)
        super.onCreate(savedInstanceState)

        appVersionLabel = resolveVersionName()

        // Keep dark system bar icons legible against the NEXUS void background
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        prefs = BrawlPrefs(this)
        updateChecker = BrawlUpdateChecker(this)
        val saved = prefs.load()
        val bots = BrawlChessCore.loadBotsFromAssets(this)
        activeTab = savedInstanceState?.getInt(STATE_ACTIVE_TAB, TAB_NEXUS) ?: TAB_NEXUS
        topBarCollapsed = savedInstanceState?.getBoolean(STATE_BAR_COLLAPSED, false) ?: false

        val dp = resources.displayMetrics.density

        val shell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(6, 7, 16))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // Respect status bar, display cutout, IME, and navigation bar insets
        ViewCompat.setOnApplyWindowInsetsListener(shell) { view, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomPad = maxOf(sysBars.bottom, ime.bottom)
            view.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad)
            insets
        }

        // Slim native bar with instant toggle to full-screen mode so NEXUS gets max screen height
        topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.rgb(9, 11, 22))
            setPadding((10 * dp).toInt(), (6 * dp).toInt(), (10 * dp).toInt(), (6 * dp).toInt())
        }

        val iconView = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams((26 * dp).toInt(), (26 * dp).toInt()).apply {
                rightMargin = (7 * dp).toInt()
            }
        }
        val brandCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        brandCol.addView(TextView(this).apply {
            text = "NEXUS"
            textSize = 13f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            maxLines = 1
        })
        brandCol.addView(TextView(this).apply {
            text = "v$appVersionLabel"
            textSize = 9.5f
            setTextColor(Color.rgb(192, 132, 252))
            maxLines = 1
        })

        webTabButton = buildTabButton("NEXUS") { selectTab(TAB_NEXUS) }
        orbTabButton = buildTabButton("Orb") { selectTab(TAB_ORB) }
        val reloadBtn = buildCompactIconButton("↻", "Reload NEXUS") {
            if (activeTab != TAB_NEXUS) selectTab(TAB_NEXUS)
            isPageInErrorState = false
            offlineCard.visibility = View.GONE
            if (::webView.isInitialized) {
                val curUrl = webView.url
                if (!curUrl.isNullOrBlank() && curUrl.startsWith("https://")) {
                    webView.reload()
                } else {
                    loadNexusUrl(lastLoadedUrl.ifEmpty { prefs.load().serverUrl })
                }
            }
        }
        val hideBarBtn = buildCompactIconButton("▲", "Full screen") {
            setTopBarCollapsed(true)
        }

        topBar.addView(iconView)
        topBar.addView(brandCol)
        topBar.addView(webTabButton)
        topBar.addView(orbTabButton)
        topBar.addView(reloadBtn)
        topBar.addView(hideBarBtn)

        topDivider = View(this).apply {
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

        // Subtle pill to reveal the native bar whenever user collapses it for full-screen gameplay
        expandBarPill = Button(this).apply {
            text = "▾ Controls"
            isAllCaps = false
            textSize = 10f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.rgb(226, 232, 240))
            setPadding((10 * dp).toInt(), (2 * dp).toInt(), (10 * dp).toInt(), (2 * dp).toInt())
            minimumHeight = (24 * dp).toInt()
            minHeight = (24 * dp).toInt()
            minimumWidth = 0
            minWidth = 0
            visibility = View.GONE
            background = GradientDrawable().apply {
                cornerRadius = 999f * dp
                setColor(Color.argb(185, 11, 14, 28))
                setStroke((1 * dp).toInt(), Color.argb(110, 168, 85, 247))
            }
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                (26 * dp).toInt(),
                Gravity.BOTTOM or Gravity.END
            ).apply {
                rightMargin = (10 * dp).toInt()
                bottomMargin = (10 * dp).toInt()
            }
            setOnClickListener { setTopBarCollapsed(false) }
        }

        contentFrame.addView(webContainer)
        contentFrame.addView(orbScrollContainer)
        contentFrame.addView(expandBarPill)

        shell.addView(topBar)
        shell.addView(topDivider)
        shell.addView(contentFrame)
        setContentView(shell)

        // Smart Back button: navigates WebView history, switches tabs, and protects active matches
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (activeTab == TAB_ORB) {
                    selectTab(TAB_NEXUS)
                    return
                }
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                if (::webView.isInitialized && isActiveMatchRoute(webView.url)) {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Leave active match?")
                        .setMessage("You are currently in a NEXUS match screen. Are you sure you want to exit the app?")
                        .setPositiveButton("Exit") { _, _ -> finish() }
                        .setNegativeButton("Stay", null)
                        .show()
                    return
                }
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        })

        registerNetworkCallback()
        selectTab(activeTab, animate = false)
        setTopBarCollapsed(topBarCollapsed)
        updateStatusLabel()

        val deepLink = sanitizeIncomingIntentUrl(intent)
        val restored = deepLink == null && savedInstanceState != null && webView.restoreState(savedInstanceState) != null
        if (deepLink != null) {
            loadNexusUrl(deepLink)
        } else if (!restored) {
            loadNexusUrl(saved.serverUrl)
        } else {
            lastLoadedUrl = webView.url ?: saved.serverUrl
            syncKeepScreenOn(lastLoadedUrl)
        }

        // Automatically check for newer signed NEXUS APK releases in the background
        updateChecker.checkForUpdate(saved.serverUrl, manual = false)
    }

    private fun setTopBarCollapsed(collapsed: Boolean) {
        topBarCollapsed = collapsed
        val hide = collapsed && activeTab == TAB_NEXUS
        topBar.visibility = if (hide) View.GONE else View.VISIBLE
        topDivider.visibility = if (hide) View.GONE else View.VISIBLE
        expandBarPill.visibility = if (hide) View.VISIBLE else View.GONE
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val deepLink = sanitizeIncomingIntentUrl(intent)
        if (deepLink != null && ::webView.isInitialized) {
            selectTab(TAB_NEXUS)
            loadNexusUrl(deepLink)
        }
    }

    private fun sanitizeIncomingIntentUrl(intent: Intent?): String? {
        val data = intent?.data ?: return null
        if (data.scheme?.lowercase() != "https") return null
        val allowedHost = runCatching { Uri.parse(prefs.load().serverUrl).host }.getOrNull()
        val host = data.host ?: return null
        return if (host.equals(allowedHost, ignoreCase = true)) data.toString() else null
    }

    private fun isDeviceOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val active = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(active) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun registerNetworkCallback() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            connectivityManager = cm
            cm.registerDefaultNetworkCallback(networkCallback)
            networkCallbackRegistered = true
        } catch (_: Exception) {
            // Device may restrict default network callbacks in rare states
        }
    }

    private fun unregisterNetworkCallback() {
        if (networkCallbackRegistered) {
            try {
                connectivityManager?.unregisterNetworkCallback(networkCallback)
            } catch (_: Exception) {
                // Already unregistered
            }
            networkCallbackRegistered = false
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(target: WebView) {
        target.apply {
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
                allowFileAccess = false
                allowContentAccess = false
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = false
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = false
                setSupportMultipleWindows(true)
                javaScriptCanOpenWindowsAutomatically = true
                val baseUa = userAgentString ?: ""
                if (!baseUa.contains("NexusAndroidApp/")) {
                    userAgentString = "$baseUa NexusAndroidApp/$appVersionLabel".trim()
                }
            }

            val cookieManager = CookieManager.getInstance()
            cookieManager.setAcceptCookie(true)
            cookieManager.setAcceptThirdPartyCookies(this, true)

            setDownloadListener { url, _, _, _, _ ->
                if (!url.isNullOrBlank() && prefs.isAllowedServerUrl(url)) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    if (newProgress in 1..99) {
                        webProgress.visibility = View.VISIBLE
                        webProgress.progress = newProgress
                    } else {
                        webProgress.visibility = View.GONE
                    }
                }

                override fun onJsAlert(
                    view: WebView?,
                    url: String?,
                    message: String?,
                    result: JsResult?
                ): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setMessage(message ?: "")
                        .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                        .setOnCancelListener { result?.cancel() }
                        .show()
                    return true
                }

                override fun onJsConfirm(
                    view: WebView?,
                    url: String?,
                    message: String?,
                    result: JsResult?
                ): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setMessage(message ?: "")
                        .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                        .setNegativeButton(android.R.string.cancel) { _, _ -> result?.cancel() }
                        .setOnCancelListener { result?.cancel() }
                        .show()
                    return true
                }

                override fun onJsPrompt(
                    view: WebView?,
                    url: String?,
                    message: String?,
                    defaultValue: String?,
                    result: JsPromptResult?
                ): Boolean {
                    val input = EditText(this@MainActivity).apply {
                        setText(defaultValue ?: "")
                    }
                    AlertDialog.Builder(this@MainActivity)
                        .setMessage(message ?: "")
                        .setView(input)
                        .setPositiveButton(android.R.string.ok) { _, _ ->
                            result?.confirm(input.text.toString())
                        }
                        .setNegativeButton(android.R.string.cancel) { _, _ -> result?.cancel() }
                        .setOnCancelListener { result?.cancel() }
                        .show()
                    return true
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent()
                            ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "*/*"
                            }
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        fileChooserCallback?.onReceiveValue(null)
                        fileChooserCallback = null
                        false
                    }
                }

                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?
                ): Boolean {
                    val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                    val popupWebView = WebView(this@MainActivity).apply {
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(
                                pv: WebView?,
                                request: WebResourceRequest?
                            ): Boolean {
                                val targetUri = request?.url ?: return false
                                val scheme = targetUri.scheme?.lowercase() ?: return true
                                if (scheme == "https" || scheme == "http") {
                                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, targetUri)) }
                                }
                                pv?.destroy()
                                return true
                            }
                        }
                    }
                    transport.webView = popupWebView
                    resultMsg.sendToTarget()
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    syncKeepScreenOn(url)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    CookieManager.getInstance().flush()
                    if (!url.isNullOrBlank() && !isPageInErrorState && url.startsWith("https://")) {
                        lastLoadedUrl = url
                    }
                    syncKeepScreenOn(url)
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
                            targetHost?.endsWith(".run.app", ignoreCase = true) == true ||
                            targetHost?.endsWith("firebaseapp.com", ignoreCase = true) == true ||
                            targetHost?.endsWith("web.app", ignoreCase = true) == true ||
                            targetHost?.endsWith("googleapis.com", ignoreCase = true) == true ||
                            targetHost?.endsWith("googleusercontent.com", ignoreCase = true) == true
                    if (isNexusOrAuth && prefs.isAllowedServerUrl(uri.toString())) {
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
                        isPageInErrorState = true
                        offlineReasonText.text =
                            "Could not reach NEXUS (${error?.description ?: "offline"}). We'll reconnect automatically when you're back online — or open the offline Floating Orb with local Stockfish 17.1."
                        offlineCard.visibility = View.VISIBLE
                    }
                }

                override fun onReceivedHttpError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    errorResponse: WebResourceResponse?
                ) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    val code = errorResponse?.statusCode ?: return
                    if (request?.isForMainFrame == true && code >= 500) {
                        isPageInErrorState = true
                        offlineReasonText.text =
                            "NEXUS server returned HTTP $code. Tap Retry Connection or switch to the offline Floating Orb."
                        offlineCard.visibility = View.VISIBLE
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?
                ): Boolean {
                    if (view != null && view === webView) {
                        val parent = view.parent as? ViewGroup
                        val index = parent?.indexOfChild(view) ?: 0
                        parent?.removeView(view)
                        view.destroy()
                        val recreated = WebView(this@MainActivity).apply {
                            layoutParams = FrameLayout.LayoutParams(
                                FrameLayout.LayoutParams.MATCH_PARENT,
                                FrameLayout.LayoutParams.MATCH_PARENT
                            )
                        }
                        configureWebView(recreated)
                        webView = recreated
                        parent?.addView(recreated, index)
                        loadNexusUrl(lastLoadedUrl.ifEmpty { prefs.load().serverUrl })
                    }
                    return true
                }
            }
        }
    }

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
        }
        configureWebView(webView)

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
                isPageInErrorState = false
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
            text = "NEXUS Platform & Engine Server URL (HTTPS required)"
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

        col.addView(styledButton("Check for App Update", Color.rgb(26, 36, 68)) {
            persistInputs()
            updateChecker.checkForUpdate(prefs.load().serverUrl, manual = true) { msg ->
                statusText.text = msg
            }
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
            textSize = 11f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setPadding((9 * dp).toInt(), 0, (9 * dp).toInt(), 0)
            minimumHeight = (30 * dp).toInt()
            minHeight = (30 * dp).toInt()
            minimumWidth = 0
            minWidth = 0
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                (30 * dp).toInt()
            ).apply {
                leftMargin = (5 * dp).toInt()
            }
            setOnClickListener { onClick() }
        }
    }

    private fun buildCompactIconButton(symbol: String, description: String, onClick: () -> Unit): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = symbol
            contentDescription = description
            isAllCaps = false
            textSize = 12f
            setTextColor(Color.rgb(203, 213, 225))
            setPadding(0, 0, 0, 0)
            minimumHeight = (30 * dp).toInt()
            minHeight = (30 * dp).toInt()
            minimumWidth = (30 * dp).toInt()
            minWidth = (30 * dp).toInt()
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(Color.rgb(18, 22, 38))
                setStroke((1 * dp).toInt(), Color.argb(70, 148, 163, 255))
            }
            layoutParams = LinearLayout.LayoutParams(
                (30 * dp).toInt(),
                (30 * dp).toInt()
            ).apply {
                leftMargin = (5 * dp).toInt()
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
            incoming.animate().alpha(1.0f).setDuration(150L).start()
        } else {
            incoming.alpha = 1.0f
        }

        webTabButton.setTextColor(if (isWeb) Color.WHITE else Color.rgb(148, 163, 184))
        webTabButton.background = GradientDrawable().apply {
            cornerRadius = 8 * dp
            setColor(if (isWeb) Color.rgb(109, 40, 217) else Color.rgb(18, 22, 38))
            setStroke((1 * dp).toInt(), if (isWeb) Color.rgb(167, 139, 250) else Color.argb(70, 148, 163, 255))
        }

        orbTabButton.setTextColor(if (!isWeb) Color.WHITE else Color.rgb(148, 163, 184))
        orbTabButton.background = GradientDrawable().apply {
            cornerRadius = 8 * dp
            setColor(if (!isWeb) Color.rgb(109, 40, 217) else Color.rgb(18, 22, 38))
            setStroke((1 * dp).toInt(), if (!isWeb) Color.rgb(167, 139, 250) else Color.argb(70, 148, 163, 255))
        }

        setTopBarCollapsed(topBarCollapsed)
        syncKeepScreenOn(if (::webView.isInitialized) webView.url else null)
    }

    private fun loadNexusUrl(rawUrl: String) {
        val trimmed = rawUrl.trim().trimEnd('/')
        val safeUrl = if (prefs.isAllowedServerUrl(trimmed)) trimmed else BrawlPrefs.DEFAULT_SERVER_URL
        lastLoadedUrl = safeUrl
        if (!isDeviceOnline()) {
            isPageInErrorState = true
            offlineReasonText.text =
                "No internet connection detected. We'll reconnect automatically when you're back online — or use the offline Floating Orb with local Stockfish 17.1."
            offlineCard.visibility = View.VISIBLE
            return
        }
        isPageInErrorState = false
        offlineCard.visibility = View.GONE
        webView.loadUrl(safeUrl)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt(STATE_ACTIVE_TAB, activeTab)
        outState.putBoolean(STATE_BAR_COLLAPSED, topBarCollapsed)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            webView.onResume()
            webView.evaluateJavascript("window.dispatchEvent(new Event('online'));", null)
        }
        if (::updateChecker.isInitialized && ::prefs.isInitialized) {
            updateChecker.checkForUpdate(prefs.load().serverUrl, manual = false)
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

    override fun onStop() {
        CookieManager.getInstance().flush()
        super.onStop()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL && ::webView.isInitialized) {
            webView.clearCache(false)
        }
    }

    override fun onDestroy() {
        if (::updateChecker.isInitialized) {
            updateChecker.destroy()
        }
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        unregisterNetworkCallback()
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
        val safeUrl = if (prefs.isAllowedServerUrl(url)) url else cur.serverUrl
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
        val online = isDeviceOnline()
        statusText.text = buildString {
            append("Connection:         ${if (online) "ONLINE" else "OFFLINE"}\n")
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
