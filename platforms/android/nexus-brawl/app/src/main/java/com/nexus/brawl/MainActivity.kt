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
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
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
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: BrawlPrefs
    private lateinit var updateChecker: BrawlUpdateChecker
    private lateinit var serverInput: EditText
    private lateinit var consentBox: CheckBox
    private lateinit var statusText: TextView

    private lateinit var webContainer: FrameLayout
    private lateinit var orbScrollContainer: ScrollView
    private lateinit var webView: WebView
    private lateinit var webProgress: ProgressBar
    private lateinit var offlineCard: LinearLayout
    private lateinit var offlineReasonText: TextView
    private var scanIntervalLabel: TextView? = null
    private var scanIntervalSeek: SeekBar? = null

    private var orbOverlayOpen: Boolean = false
    private var lastLoadedUrl: String = ""
    private var pendingScreenCaptureAfterNotif = false
    private var isPageInErrorState = false
    private var hasBundledWebApp = false
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallbackRegistered = false
    private var appVersionLabel: String = "1.404.02"

    companion object {
        const val EXTRA_RESTORE_FLOATING_LOGO = "com.nexus.brawl.RESTORE_FLOATING_LOGO"
        const val EXTRA_START_ROUTE = "com.nexus.brawl.START_ROUTE"
        private const val ASSET_HOST = NexusAssetServer.ASSET_HOST
        private const val BUNDLED_START_URL = NexusAssetServer.BUNDLED_START_URL
        private const val STATE_ORB_OPEN = "orb_open"
        private const val VOID_BG_RED = 7
        private const val VOID_BG_GREEN = 9
        private const val VOID_BG_BLUE = 16
        private val ALLOWED_START_ROUTES = setOf(
            "/",
            "/chess",
            "/chess-void",
            "/bots",
            "/play",
            "/puzzles",
            "/friends",
            "/wallet",
            "/profile",
            "/download",
            "/android",
            "/analysis",
            "/infinit-analysis",
            "/engine-brawl",
            "/history",
            "/leaderboard",
            "/customize",
            "/settings",
            "/openings",
            "/custom-board",
            "/brawl-boom"
        )
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread {
                if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
                if (isPageInErrorState) {
                    isPageInErrorState = false
                    offlineCard.visibility = View.GONE
                    loadStartExperience()
                } else {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('online'));",
                        null
                    )
                }
            }
        }
    }

    private inner class NexusNativeBridge {
        @JavascriptInterface
        fun openOrbSettings() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    showOrbSettings(true)
                }
            }
        }

        @JavascriptInterface
        fun enableFloatingLogo() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    enableFloatingLogoNative()
                }
            }
        }

        @JavascriptInterface
        fun disableFloatingLogo() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    disableFloatingLogoNative()
                }
            }
        }

        @JavascriptInterface
        fun hideFloatingLogoTemporarily() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    hideFloatingLogoTempNative()
                }
            }
        }

        @JavascriptInterface
        fun restoreFloatingLogo() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    restoreFloatingLogoNative()
                }
            }
        }

        @JavascriptInterface
        fun setDualLaunchEnabled(enabled: Boolean) {
            runOnUiThread {
                if (!isFinishing && !isDestroyed && ::prefs.isInitialized) {
                    prefs.setDualLaunchEnabled(enabled)
                    notifyWebNativeStatus()
                }
            }
        }

        @JavascriptInterface
        fun openOverlayPermissionSettings() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    startActivityOrLaunchOverlay()
                }
            }
        }

        @JavascriptInterface
        fun openBatteryOptimizationSettings() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    openBatterySettingsNative()
                }
            }
        }

        @JavascriptInterface
        fun getFloatingLogoStatus(): String {
            return buildFloatingLogoStatusJson()
        }

        @JavascriptInterface
        fun checkForUpdate() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed && ::updateChecker.isInitialized && ::prefs.isInitialized) {
                    updateChecker.checkForUpdate(prefs.load().serverUrl, manual = true) { msg ->
                        if (::statusText.isInitialized) {
                            statusText.text = msg
                        }
                    }
                }
            }
        }

        @JavascriptInterface
        fun downloadAndInstallUpdate(payloadJson: String) {
            runOnUiThread {
                if (!isFinishing && !isDestroyed && ::updateChecker.isInitialized && ::prefs.isInitialized) {
                    updateChecker.downloadFromJsonPayload(prefs.load().serverUrl, payloadJson)
                }
            }
        }

        @JavascriptInterface
        fun getAppVersion(): String = appVersionLabel

        @JavascriptInterface
        fun openBrawlPanel() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    startActivityOrLaunchOverlay()
                    return@runOnUiThread
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
                    requestNotificationPermissionOnce()
                }
                prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)
                val intent = Intent(this@MainActivity, BrawlOverlayService::class.java).apply {
                    action = BrawlOverlayService.ACTION_OPEN_PANEL
                }
                runCatching { ContextCompat.startForegroundService(this@MainActivity, intent) }
                notifyWebNativeStatus()
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                requestNotificationPermissionOnce()
            }
        }

        @JavascriptInterface
        fun openAppNotificationSettings() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                openNotificationSettingsNative()
            }
        }

        @JavascriptInterface
        fun requestScreenCapturePermission() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    startActivityOrLaunchOverlay()
                    return@runOnUiThread
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
                    if (!isNotificationDeniedPermanently()) {
                        pendingScreenCaptureAfterNotif = true
                        requestNotificationPermissionOnce()
                        return@runOnUiThread
                    }
                }
                prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)
                val req = Intent(this@MainActivity, ScreenCaptureRequestActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                runCatching { startActivity(req) }
            }
        }

        @JavascriptInterface
        fun activateBrawlBoom() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    startActivityOrLaunchOverlay()
                    return@runOnUiThread
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    !hasNotificationPermission() &&
                    !isNotificationDeniedPermanently()
                ) {
                    markNotificationRequested()
                    pendingScreenCaptureAfterNotif = !BrawlOverlayService.hasActiveProjection()
                    notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)
                val startIntent = Intent(this@MainActivity, BrawlOverlayService::class.java).apply {
                    action = BrawlOverlayService.ACTION_START
                }
                runCatching { ContextCompat.startForegroundService(this@MainActivity, startIntent) }
                if (!BrawlOverlayService.hasActiveProjection() && !pendingScreenCaptureAfterNotif) {
                    val req = Intent(this@MainActivity, ScreenCaptureRequestActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    runCatching { startActivity(req) }
                }
                notifyWebNativeStatus()
            }
        }

        @JavascriptInterface
        fun stopBrawlBoom() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                pendingScreenCaptureAfterNotif = false
                disableFloatingLogoNative()
            }
        }

        @JavascriptInterface
        fun toggleBrawlBoomScan() {
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    startActivityOrLaunchOverlay()
                    return@runOnUiThread
                }
                if (!BrawlOverlayService.hasActiveProjection()) {
                    val req = Intent(this@MainActivity, ScreenCaptureRequestActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    runCatching { startActivity(req) }
                    return@runOnUiThread
                }
                val intent = Intent(this@MainActivity, BrawlOverlayService::class.java).apply {
                    action = BrawlOverlayService.ACTION_TOGGLE_SCAN
                }
                runCatching { ContextCompat.startForegroundService(this@MainActivity, intent) }
                notifyWebNativeStatus()
            }
        }

        @JavascriptInterface
        fun minimizeToBackground() {
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    runCatching { moveTaskToBack(true) }
                }
            }
        }

        @JavascriptInterface
        fun getBrawlSyncState(): String {
            return runCatching {
                val saved = prefs.load()
                val lastRaw = prefs.loadLastAnalysisJson()
                val obj = JSONObject().apply {
                    put("sessionId", saved.sessionId)
                    put("updatedAt", saved.updatedAtMs)
                    put("selectedBotId", saved.botId)
                    put("personality", saved.personality)
                    put("whichPlay", saved.whichPlay.name)
                    put("responseDelayMs", BrawlPrefs.clampResponseDelayMs(saved.responseDelayMs))
                    put("timeLoopMs", saved.timeLoopMs)
                    put("overlayEnabled", saved.overlayEnabled)
                    put("overlayOpacity", saved.overlayOpacity.toDouble())
                    if (!lastRaw.isNullOrBlank()) {
                        runCatching { put("lastAnalysis", JSONObject(lastRaw)) }
                    }
                }
                obj.toString()
            }.getOrDefault("{}")
        }

        @JavascriptInterface
        fun syncBrawlSettingsFromWeb(json: String) {
            runCatching {
                val obj = JSONObject(json)
                val cur = prefs.load()
                val incomingUpdatedAt = if (obj.has("updatedAt")) obj.optLong("updatedAt", 0L) else 0L
                if (incomingUpdatedAt > 0L && cur.updatedAtMs > 0L && incomingUpdatedAt < cur.updatedAtMs) {
                    return@runCatching
                }
                val nextSessionId = if (obj.has("sessionId")) {
                    obj.optString("sessionId", cur.sessionId).ifBlank { cur.sessionId }
                } else cur.sessionId
                val nextBotId = if (obj.has("selectedBotId")) {
                    obj.optString("selectedBotId", cur.botId).ifBlank { cur.botId }
                } else cur.botId
                val nextPersonality = if (obj.has("personality")) {
                    obj.optString("personality", cur.personality).ifBlank { cur.personality }
                } else cur.personality
                val nextWhich = if (obj.has("whichPlay")) {
                    when (obj.optString("whichPlay").lowercase()) {
                        "b", "black", "which_black" -> WhichPlay.WHICH_BLACK
                        else -> WhichPlay.WHICH_WHITE
                    }
                } else prefs.normalizeWhichPlay(cur.whichPlay)
                val nextDelay = if (obj.has("responseDelayMs")) {
                    BrawlPrefs.clampResponseDelayMs(obj.optLong("responseDelayMs", cur.responseDelayMs))
                } else cur.responseDelayMs
                val nextLoop = if (obj.has("timeLoopMs")) {
                    BrawlPrefs.clampScanIntervalMs(obj.optLong("timeLoopMs", cur.timeLoopMs))
                } else BrawlPrefs.clampScanIntervalMs(cur.timeLoopMs)
                val nextOverlayEnabled = if (obj.has("overlayEnabled")) {
                    obj.optBoolean("overlayEnabled", cur.overlayEnabled)
                } else cur.overlayEnabled
                val nextOverlayOpacity = if (obj.has("overlayOpacity")) {
                    obj.optDouble("overlayOpacity", cur.overlayOpacity.toDouble()).toFloat().coerceIn(0.25f, 1.0f)
                } else cur.overlayOpacity

                val updated = cur.copy(
                    sessionId = nextSessionId,
                    updatedAtMs = if (incomingUpdatedAt > 0L) incomingUpdatedAt else System.currentTimeMillis(),
                    botId = nextBotId,
                    personality = nextPersonality,
                    whichPlay = nextWhich,
                    responseDelayMs = nextDelay,
                    timeLoopMs = nextLoop,
                    overlayEnabled = nextOverlayEnabled,
                    overlayOpacity = nextOverlayOpacity
                )
                prefs.save(updated)
                BrawlOverlayService.applyExternalSettings(updated)
            }
        }

        @JavascriptInterface
        fun syncLastAnalysisFromWeb(json: String) {
            if (json.isNotBlank()) {
                runCatching { prefs.saveLastAnalysisJson(json) }
            }
        }

        @JavascriptInterface
        fun evaluatePositionNative(fen: String, botId: String, personality: String): String {
            return runCatching {
                val bots = BrawlChessCore.loadBotsFromAssets(this@MainActivity)
                val bot = bots.firstOrNull { it.id == botId }
                    ?: BrawlChessCore.DEFAULT_BOTS.firstOrNull { it.id == "bot_strategist_1800" }
                    ?: bots.first()
                val raw = BrawlChessCore.evaluateLocally(fen, bot, personality.ifBlank { "balanced" })
                    ?: return@runCatching ""
                val enriched = BrawlChessCore.enrichSuggestion(fen, raw, bot)
                JSONObject().apply {
                    put("uci", enriched.uci)
                    put("san", enriched.san)
                    put("from", enriched.from)
                    put("to", enriched.to)
                    put("evaluationText", enriched.evaluationText)
                    put("depth", enriched.depth)
                    put("computeMs", enriched.computeMs)
                    put("engineSource", enriched.engineSource)
                    put("explanation", enriched.explanation)
                    put("pieceName", enriched.pieceName)
                    put("pieceSymbol", enriched.pieceSymbol)
                    put("moveCategory", enriched.moveCategory)
                    put("consequence", enriched.consequence)
                    put("legalMovesCount", enriched.legalMovesCount)
                }.toString()
            }.getOrDefault("")
        }
    }

    private val overlayLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        notifyWebNativeStatus()
    }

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
        notifyWebNativeStatus()
        if (pendingScreenCaptureAfterNotif) {
            pendingScreenCaptureAfterNotif = false
            if (!Settings.canDrawOverlays(this)) return@registerForActivityResult
            val req = Intent(this, ScreenCaptureRequestActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            if (runCatching { startActivity(req) }.isFailure) {
                val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                projectionLauncher.launch(mgr.createScreenCaptureIntent())
            }
        }
    }

    private fun checkBundledWebApp(): Boolean = NexusAssetServer.hasBundledWebApp(this)

    private fun resolveVersionName(): String {
        return runCatching {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            pkgInfo.versionName ?: "1.404.02"
        }.getOrDefault("1.404.02")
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
        if (!orbOverlayOpen && isActiveMatchRoute(url)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_NexusBrawl)
        super.onCreate(savedInstanceState)

        appVersionLabel = resolveVersionName()
        hasBundledWebApp = checkBundledWebApp()

        // Match the exact #070910 void background & keep system icons crisp white
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        prefs = BrawlPrefs(this)
        updateChecker = BrawlUpdateChecker(this)
        // Ensure Web Worker subresource requests (Stockfish .wasm) are intercepted on all WebViews
        NexusAssetServer.ensureServiceWorkerInterception(this, prefs)
        val saved = prefs.load()
        val bots = BrawlChessCore.loadBotsFromAssets(this)
        orbOverlayOpen = savedInstanceState?.getBoolean(STATE_ORB_OPEN, false) ?: false

        val dp = resources.displayMetrics.density
        val voidColor = Color.rgb(VOID_BG_RED, VOID_BG_GREEN, VOID_BG_BLUE)

        val root = FrameLayout(this).apply {
            setBackgroundColor(voidColor)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // Respect status bar, notch/cutout, keyboard (IME), and navigation bar cleanly
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomPad = maxOf(sysBars.bottom, ime.bottom)
            view.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad)
            if (::webView.isInitialized) {
                webView.requestLayout()
            }
            insets
        }

        // 100% full-screen exact NEXORA website (no native header clutter)
        webContainer = buildWebContainer(dp)
        // Optional native Floating Orb & update settings (hidden unless opened on demand)
        orbScrollContainer = buildOrbControlContainer(dp, saved.serverUrl, saved.screenVisionConsentAccepted, bots.size)

        root.addView(webContainer)
        root.addView(orbScrollContainer)
        setContentView(root)

        showOrbSettings(orbOverlayOpen)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (orbOverlayOpen) {
                    showOrbSettings(false)
                    return
                }
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                if (::webView.isInitialized && isActiveMatchRoute(webView.url)) {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Leave active match?")
                        .setMessage("You are currently in a NEXORA match screen. Are you sure you want to exit the app?")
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
        updateStatusLabel()

        val requestedRoute = sanitizeRoutePath(intent?.getStringExtra(EXTRA_START_ROUTE))
        val deepLinkPath = extractDeepLinkPath(intent)
        val initialRoute = requestedRoute ?: deepLinkPath
        val restored = initialRoute == null && savedInstanceState != null && webView.restoreState(savedInstanceState) != null
        if (initialRoute != null) {
            loadStartExperience(initialRoute)
        } else if (!restored) {
            loadStartExperience("/")
        } else {
            lastLoadedUrl = webView.url ?: BUNDLED_START_URL
            syncKeepScreenOn(lastLoadedUrl)
        }

        // Automatic background update check (tries configured server, falls back to public GitHub Releases)
        updateChecker.checkForUpdate(saved.serverUrl, manual = false)

        // Keep Main BRAWL & Floating BRAWL synced in real time
        BrawlOverlayService.onStateSynced = {
            runOnUiThread {
                if (!isFinishing && !isDestroyed && ::webView.isInitialized) {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new Event('nexus-brawl-native-sync'));window.dispatchEvent(new Event('nexus-native-status-changed'));",
                        null
                    )
                }
            }
        }

        // Restore persistent Floating Logo automatically if enabled & permitted
        if (intent?.getBooleanExtra(EXTRA_RESTORE_FLOATING_LOGO, false) == true ||
            (saved.floatingLogoEnabled && !saved.floatingLogoTempHidden && !BrawlOverlayService.isServiceRunning)
        ) {
            if (Settings.canDrawOverlays(this)) {
                restoreFloatingLogoNative()
            }
        }
    }

    private fun showOrbSettings(open: Boolean) {
        orbOverlayOpen = open
        if (open) {
            webContainer.visibility = View.GONE
            orbScrollContainer.visibility = View.VISIBLE
            updateStatusLabel()
        } else {
            orbScrollContainer.visibility = View.GONE
            webContainer.visibility = View.VISIBLE
        }
        syncKeepScreenOn(if (::webView.isInitialized) webView.url else null)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val requestedRoute = sanitizeRoutePath(intent.getStringExtra(EXTRA_START_ROUTE))
        val deepLinkPath = extractDeepLinkPath(intent)
        val targetRoute = requestedRoute ?: deepLinkPath
        if (targetRoute != null && ::webView.isInitialized) {
            showOrbSettings(false)
            navigateToRouteWarm(targetRoute)
        }
    }

    private fun sanitizeRoutePath(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()
        val pathOnly = trimmed.substringBefore('?').substringBefore('#')
        val normalized = if (pathOnly.length > 1) pathOnly.trimEnd('/') else pathOnly
        return if (normalized in ALLOWED_START_ROUTES) normalized else null
    }

    private fun navigateToRouteWarm(route: String) {
        val currentHost = runCatching { Uri.parse(webView.url ?: "").host }.getOrNull()
        if (hasBundledWebApp && currentHost.equals(ASSET_HOST, ignoreCase = true) && !isPageInErrorState) {
            val quoted = JSONObject.quote(route)
            webView.evaluateJavascript(
                "window.history.pushState({}, '', $quoted);window.dispatchEvent(new PopStateEvent('popstate'));",
                null
            )
            lastLoadedUrl = "https://$ASSET_HOST$route"
            syncKeepScreenOn(lastLoadedUrl)
        } else {
            loadStartExperience(route)
        }
    }

    private fun extractDeepLinkPath(intent: Intent?): String? {
        val data = intent?.data ?: return null
        if (data.scheme?.lowercase() != "https") return null
        val allowedHost = runCatching { Uri.parse(prefs.load().serverUrl).host }.getOrNull()
        val host = data.host ?: return null
        if (!host.equals(allowedHost, ignoreCase = true) && !host.equals(ASSET_HOST, ignoreCase = true)) {
            return null
        }
        val path = data.encodedPath?.takeIf { it.startsWith("/") } ?: "/"
        val query = data.encodedQuery?.let { "?$it" } ?: ""
        return "$path$query"
    }

    private fun loadStartExperience(routePath: String = "/") {
        isPageInErrorState = false
        offlineCard.visibility = View.GONE
        val cleanPath = if (routePath.startsWith("/")) routePath else "/$routePath"
        if (hasBundledWebApp) {
            val target = "https://$ASSET_HOST$cleanPath"
            lastLoadedUrl = target
            webView.loadUrl(target)
        } else {
            val remoteBase = prefs.load().serverUrl.trim().trimEnd('/')
            val target = "$remoteBase$cleanPath"
            lastLoadedUrl = target
            webView.loadUrl(target)
        }
    }

    private fun serveBundledAsset(uri: Uri): WebResourceResponse? =
        NexusAssetServer.serveBundledAsset(this, prefs, uri)

    private fun isDeviceOnline(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val active = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(active) ?: return false
        return caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun registerNetworkCallback() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
            connectivityManager = cm
            cm.registerDefaultNetworkCallback(networkCallback)
            networkCallbackRegistered = true
        } catch (_: Exception) {
            // Ignore in restricted states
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
            setBackgroundColor(Color.rgb(VOID_BG_RED, VOID_BG_GREEN, VOID_BG_BLUE))
            isVerticalScrollBarEnabled = true
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isNestedScrollingEnabled = true
            isScrollContainer = true
            isFocusable = true
            isFocusableInTouchMode = true
            scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY
            addJavascriptInterface(NexusNativeBridge(), "NexusAndroid")

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                loadWithOverviewMode = true
                useWideViewPort = true
                layoutAlgorithm = WebSettings.LayoutAlgorithm.TEXT_AUTOSIZING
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

            setDownloadListener { url, _, contentDisposition, mimeType, _ ->
                if (url.isNullOrBlank()) return@setDownloadListener
                val looksLikeApk =
                    url.lowercase().contains(".apk") ||
                        url.lowercase().contains("/api/brawl/download/") ||
                        (contentDisposition?.lowercase()?.contains(".apk") == true) ||
                        mimeType.equals("application/vnd.android.package-archive", ignoreCase = true)
                if (looksLikeApk && ::updateChecker.isInitialized && ::prefs.isInitialized) {
                    updateChecker.downloadLatestNow(prefs.load().serverUrl)
                    return@setDownloadListener
                }
                if (url.startsWith("https://") || url.startsWith("http://")) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    if (consoleMessage != null) {
                        when (consoleMessage.messageLevel()) {
                            ConsoleMessage.MessageLevel.ERROR ->
                                Log.e("NexusWebView", "[${consoleMessage.sourceId()}:${consoleMessage.lineNumber()}] ${consoleMessage.message()}")
                            ConsoleMessage.MessageLevel.WARNING ->
                                Log.w("NexusWebView", "[${consoleMessage.sourceId()}:${consoleMessage.lineNumber()}] ${consoleMessage.message()}")
                            else -> Unit
                        }
                    }
                    return false
                }

                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    if (newProgress in 1..99 && !hasBundledWebApp) {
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
                    popupWebView.postDelayed({ runCatching { popupWebView.destroy() } }, 15_000L)
                    transport.webView = popupWebView
                    resultMsg.sendToTarget()
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (hasBundledWebApp && uri.scheme.equals("https", ignoreCase = true) &&
                        uri.host.equals(ASSET_HOST, ignoreCase = true)
                    ) {
                        return serveBundledAsset(uri)
                    }
                    return super.shouldInterceptRequest(view, request)
                }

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
                    val targetHost = uri.host
                    if (targetHost.equals(ASSET_HOST, ignoreCase = true)) {
                        return false
                    }
                    val allowedHost = runCatching { Uri.parse(prefs.load().serverUrl).host }.getOrNull()
                    val isNexusOrAuth =
                        targetHost.equals(allowedHost, ignoreCase = true) ||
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
                    val isAssetHost = request?.url?.host.equals(ASSET_HOST, ignoreCase = true)
                    if (request?.isForMainFrame == true && !isAssetHost) {
                        if (hasBundledWebApp) {
                            loadStartExperience("/")
                            return
                        }
                        isPageInErrorState = true
                        offlineReasonText.text =
                            "Could not reach NEXORA (${error?.description ?: "offline"}). We'll reconnect automatically when you're back online."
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
                    val isAssetHost = request?.url?.host.equals(ASSET_HOST, ignoreCase = true)
                    if (request?.isForMainFrame == true && !isAssetHost && code >= 400) {
                        if (hasBundledWebApp) {
                            loadStartExperience("/")
                            return
                        }
                        isPageInErrorState = true
                        offlineReasonText.text =
                            "NEXORA server returned HTTP $code. Tap Retry Connection to try again."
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
                        runCatching { view.removeJavascriptInterface("NexusAndroid") }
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
                        loadStartExperience("/")
                    }
                    return true
                }
            }
        }
    }

    private fun buildWebContainer(dp: Float): FrameLayout {
        val voidColor = Color.rgb(VOID_BG_RED, VOID_BG_GREEN, VOID_BG_BLUE)
        val container = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(voidColor)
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
            setBackgroundColor(voidColor)
            setPadding((24 * dp).toInt(), (32 * dp).toInt(), (24 * dp).toInt(), (32 * dp).toInt())
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            addView(TextView(context).apply {
                text = "NEXORA Offline"
                textSize = 20f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
            })
            addView(offlineReasonText)
            addView(styledButton("Retry Connection", Color.rgb(109, 40, 217)) {
                isPageInErrorState = false
                offlineCard.visibility = View.GONE
                loadStartExperience("/")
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
            setBackgroundColor(Color.rgb(VOID_BG_RED, VOID_BG_GREEN, VOID_BG_BLUE))
            visibility = View.GONE
        }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((18 * dp).toInt(), (18 * dp).toInt(), (18 * dp).toInt(), (28 * dp).toInt())
        }

        col.addView(styledButton("← Back to NEXORA", Color.rgb(20, 24, 52)) {
            showOrbSettings(false)
        })

        col.addView(TextView(this).apply {
            text = "Floating BRAWL Orb"
            textSize = 22f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(0, (16 * dp).toInt(), 0, 0)
        })
        col.addView(TextView(this).apply {
            text = "$botCount NEXORA Bots · Offline Stockfish 17.1 WASM · v$appVersionLabel"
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
                statusText.text = "Opening Android settings: enable 'Allow display over other apps' for NEXORA."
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

        col.addView(styledButton("Enable Floating Logo", Color.rgb(109, 40, 217)) {
            enableFloatingLogoNative()
        })

        col.addView(styledButton("Hide Temporarily", Color.rgb(30, 41, 59)) {
            hideFloatingLogoTempNative()
        })

        col.addView(styledButton("Restore Floating Logo", Color.rgb(20, 42, 62)) {
            restoreFloatingLogoNative()
        })

        col.addView(styledButton("Disable Floating Logo", Color.rgb(65, 18, 36)) {
            disableFloatingLogoNative()
        })

        col.addView(styledButton("Battery Optimization Settings", Color.rgb(26, 36, 68)) {
            openBatterySettingsNative()
        })

        col.addView(styledButton("Check for App Update", Color.rgb(26, 36, 68)) {
            persistInputs()
            updateChecker.checkForUpdate(prefs.load().serverUrl, manual = true) { msg ->
                statusText.text = msg
            }
        })

        col.addView(styledButton("Developer Scan Diagnostics (Preview)", Color.rgb(30, 27, 75)) {
            runCatching { startActivity(Intent(this, ScanDiagnosticsActivity::class.java)) }
        })

        val initialLoopMs = BrawlPrefs.clampScanIntervalMs(prefs.load().timeLoopMs)
        val intervalTitle = TextView(this).apply {
            text = "Scan Interval: ${String.format(java.util.Locale.US, "%.2fs", initialLoopMs / 1000.0)} (0.25s – 15.00s)"
            textSize = 12f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.rgb(216, 180, 254))
            setPadding(0, (16 * dp).toInt(), 0, (4 * dp).toInt())
        }
        scanIntervalLabel = intervalTitle
        col.addView(intervalTitle)

        val intervalSeek = SeekBar(this).apply {
            max = ((BrawlPrefs.MAX_SCAN_INTERVAL_MS - BrawlPrefs.MIN_SCAN_INTERVAL_MS) / BrawlPrefs.SCAN_INTERVAL_STEP_MS).toInt()
            progress = ((initialLoopMs - BrawlPrefs.MIN_SCAN_INTERVAL_MS) / BrawlPrefs.SCAN_INTERVAL_STEP_MS).toInt().coerceIn(0, max)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, value: Int, fromUser: Boolean) {
                    val ms = BrawlPrefs.clampScanIntervalMs(
                        BrawlPrefs.MIN_SCAN_INTERVAL_MS + value * BrawlPrefs.SCAN_INTERVAL_STEP_MS
                    )
                    intervalTitle.text = "Scan Interval: ${String.format(java.util.Locale.US, "%.2fs", ms / 1000.0)} (0.25s – 15.00s)"
                    if (fromUser) {
                        val updated = prefs.load().copy(
                            timeLoopMs = ms,
                            updatedAtMs = System.currentTimeMillis()
                        )
                        prefs.save(updated)
                        BrawlOverlayService.applyExternalSettings(updated)
                        updateStatusLabel()
                    }
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) = Unit
                override fun onStopTrackingTouch(seekBar: SeekBar?) = Unit
            })
        }
        scanIntervalSeek = intervalSeek
        col.addView(intervalSeek)

        col.addView(TextView(this).apply {
            text = "Optional Live Backend Server URL (HTTPS)"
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

        col.addView(styledButton("Save Server URL & Reload", Color.rgb(24, 34, 62)) {
            persistInputs()
            loadStartExperience("/")
            showOrbSettings(false)
        })

        scroll.addView(col)
        return scroll
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STATE_ORB_OPEN, orbOverlayOpen)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            webView.onResume()
            webView.evaluateJavascript(
                "window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('nexus-native-status-changed'));",
                null
            )
        }
        if (::updateChecker.isInitialized && ::prefs.isInitialized) {
            updateChecker.onResume()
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
        BrawlOverlayService.onStateSynced = null
        if (::updateChecker.isInitialized) {
            updateChecker.destroy()
        }
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        unregisterNetworkCallback()
        if (::webView.isInitialized) {
            runCatching { webView.removeJavascriptInterface("NexusAndroid") }
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun isBatteryUnrestricted(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pm.isIgnoringBatteryOptimizations(packageName)
        } else {
            true
        }
    }

    private fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun notifyWebNativeStatus() {
        if (::webView.isInitialized) {
            webView.evaluateJavascript(
                "window.dispatchEvent(new Event('nexus-native-status-changed'));",
                null
            )
        }
        updateStatusLabel()
    }

    private fun markNotificationRequested() {
        getSharedPreferences("nexus_brawl_ui_flags", Context.MODE_PRIVATE)
            .edit()
            .putBoolean("notif_requested_once", true)
            .apply()
    }

    private fun wasNotificationRequestedOnce(): Boolean {
        return getSharedPreferences("nexus_brawl_ui_flags", Context.MODE_PRIVATE)
            .getBoolean("notif_requested_once", false)
    }

    private fun isNotificationDeniedPermanently(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
        if (hasNotificationPermission()) return false
        return wasNotificationRequestedOnce() &&
            !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun requestNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (hasNotificationPermission()) {
            notifyWebNativeStatus()
            return
        }
        if (isNotificationDeniedPermanently()) {
            openNotificationSettingsNative()
            return
        }
        markNotificationRequested()
        notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun openNotificationSettingsNative() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            }
        } else {
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:$packageName")
            )
        }
        if (runCatching { startActivity(intent) }.isFailure) {
            runCatching {
                startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName")
                    )
                )
            }
        }
    }

    private fun buildFloatingLogoStatusJson(): String {
        val saved = prefs.load()
        val live = BrawlOverlayService.getLiveSnapshotJson()
        return JSONObject().apply {
            put("enabled", saved.floatingLogoEnabled)
            put("tempHidden", saved.floatingLogoTempHidden)
            put("dualLaunchEnabled", saved.dualLaunchEnabled)
            put("hasOverlayPermission", Settings.canDrawOverlays(this@MainActivity))
            put("hasNotificationPermission", hasNotificationPermission())
            put("notificationRequired", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
            put("notificationDeniedPermanently", isNotificationDeniedPermanently())
            put("batteryUnrestricted", isBatteryUnrestricted())
            put("androidSdkInt", Build.VERSION.SDK_INT)
            put("serviceRunning", live.optBoolean("serviceRunning", BrawlOverlayService.isServiceRunning))
            put("bubbleVisible", live.optBoolean("bubbleVisible", BrawlOverlayService.isBubbleVisible))
            put("hasMediaProjection", live.optBoolean("hasMediaProjection", false))
            put("scanning", live.optBoolean("scanning", false))
            put("active", live.optBoolean("active", saved.active))
            put("boardDetected", live.optBoolean("boardDetected", false))
            put("boardConfidence", live.optInt("boardConfidence", 0))
            put("detectedTurn", live.optString("detectedTurn", ""))
            put("suggestedMoveSan", live.optString("suggestedMoveSan", ""))
            put("suggestedPiece", live.optString("suggestedPiece", ""))
            put("evalLabel", live.optString("evalLabel", ""))
            put("lastReason", live.optString("lastReason", ""))
            put("sessionId", saved.sessionId)
            put("updatedAt", saved.updatedAtMs)
            put("responseDelayMs", BrawlPrefs.clampResponseDelayMs(saved.responseDelayMs))
            put("version", appVersionLabel)
        }.toString()
    }

    private fun enableFloatingLogoNative() {
        if (!Settings.canDrawOverlays(this)) {
            AlertDialog.Builder(this)
                .setTitle("Allow Display Over Other Apps")
                .setMessage(
                    "To keep the NEXORA Floating Logo visible on your home screen and over other apps, please enable \"Allow display over other apps\" for NEXORA."
                )
                .setPositiveButton("Open Settings") { _, _ -> startActivityOrLaunchOverlay() }
                .setNegativeButton("Cancel", null)
                .show()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
            notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)
        val intent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_START
        }
        runCatching { ContextCompat.startForegroundService(this, intent) }
        notifyWebNativeStatus()
    }

    private fun hideFloatingLogoTempNative() {
        prefs.setFloatingLogoPrefs(enabled = prefs.load().floatingLogoEnabled, tempHidden = true)
        if (BrawlOverlayService.isServiceRunning) {
            val intent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_HIDE_TEMP
            }
            runCatching { startService(intent) }
        }
        notifyWebNativeStatus()
    }

    private fun restoreFloatingLogoNative() {
        if (!Settings.canDrawOverlays(this)) {
            enableFloatingLogoNative()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission()) {
            notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)
        val intent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_RESTORE
        }
        runCatching { ContextCompat.startForegroundService(this, intent) }
        notifyWebNativeStatus()
    }

    private fun disableFloatingLogoNative() {
        prefs.setFloatingLogoPrefs(enabled = false, tempHidden = false)
        if (BrawlOverlayService.isServiceRunning) {
            val stopIntent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_DISABLE
            }
            runCatching { startService(stopIntent) }
        }
        if (::statusText.isInitialized) {
            statusText.text = "NEXORA Floating Logo disabled and removed everywhere."
        }
        notifyWebNativeStatus()
    }

    @SuppressLint("BatteryLife")
    private fun openBatterySettingsNative() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !isBatteryUnrestricted()) {
            val req = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:$packageName")
            )
            if (runCatching { startActivity(req) }.isSuccess) return
        }
        val listIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        if (runCatching { startActivity(listIntent) }.isFailure) {
            runCatching {
                startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName")
                    )
                )
            }
        }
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
        prefs.setFloatingLogoPrefs(enabled = true, tempHidden = false)
        val hasProjectionGrant = resultCode == Activity.RESULT_OK && data != null
        val intent = Intent(this, BrawlOverlayService::class.java).apply {
            action = BrawlOverlayService.ACTION_START
            if (hasProjectionGrant) {
                putExtra(BrawlOverlayService.EXTRA_RESULT_CODE, resultCode)
                putExtra(BrawlOverlayService.EXTRA_RESULT_DATA, data)
                putExtra(BrawlOverlayService.EXTRA_AUTO_SCAN_ONCE, true)
            }
        }
        if (hasProjectionGrant) {
            if (::statusText.isInitialized) {
                statusText.text = "Starting foreground screen capture service..."
            }
            var ackHandled = false
            val fallbackRunnable = Runnable {
                if (!ackHandled && !isFinishing && !isDestroyed) {
                    ackHandled = true
                    BrawlOverlayService.clearProjectionAckCallback()
                    notifyWebNativeStatus()
                    moveTaskToBack(true)
                }
            }
            BrawlOverlayService.setProjectionAckCallback { success, errorReason ->
                runOnUiThread {
                    if (ackHandled) return@runOnUiThread
                    ackHandled = true
                    window.decorView.removeCallbacks(fallbackRunnable)
                    BrawlOverlayService.clearProjectionAckCallback()
                    notifyWebNativeStatus()
                    if (success) {
                        moveTaskToBack(true)
                    } else if (::statusText.isInitialized) {
                        statusText.text = errorReason ?: "Screen capture could not start. Please try again."
                    }
                }
            }
            val started = runCatching { ContextCompat.startForegroundService(this, intent) }
            if (started.isFailure) {
                ackHandled = true
                BrawlOverlayService.clearProjectionAckCallback()
                if (::statusText.isInitialized) {
                    statusText.text = "Failed to start BRAWL service: ${started.exceptionOrNull()?.localizedMessage ?: "OS blocked startup"}"
                }
                return
            }
            window.decorView.postDelayed(fallbackRunnable, 2800L)
        } else {
            runCatching { ContextCompat.startForegroundService(this, intent) }
            notifyWebNativeStatus()
            moveTaskToBack(true)
        }
    }

    private fun updateStatusLabel() {
        if (!::statusText.isInitialized || !::consentBox.isInitialized) return
        val saved = prefs.load()
        val hasOverlay = Settings.canDrawOverlays(this)
        val hasConsent = consentBox.isChecked
        val online = isDeviceOnline()
        val logoState = when {
            !saved.floatingLogoEnabled -> "DISABLED"
            saved.floatingLogoTempHidden -> "HIDDEN TEMPORARILY"
            else -> "ACTIVE"
        }
        val safeLoopMs = BrawlPrefs.clampScanIntervalMs(saved.timeLoopMs)
        scanIntervalLabel?.text = "Scan Interval: ${String.format(java.util.Locale.US, "%.2fs", safeLoopMs / 1000.0)} (0.25s – 15.00s)"
        val expectedProgress = ((safeLoopMs - BrawlPrefs.MIN_SCAN_INTERVAL_MS) / BrawlPrefs.SCAN_INTERVAL_STEP_MS).toInt()
        if (scanIntervalSeek != null && scanIntervalSeek!!.progress != expectedProgress) {
            scanIntervalSeek!!.progress = expectedProgress.coerceIn(0, scanIntervalSeek!!.max)
        }
        statusText.text = buildString {
            append("Floating Logo:      $logoState\n")
            append("Dual-Launch Icon:   ${if (saved.dualLaunchEnabled) "ON" else "OFF"}\n")
            append("Overlay Permission: ${if (hasOverlay) "GRANTED" else "REQUIRED"}\n")
            append("Notifications:      ${if (hasNotificationPermission()) "GRANTED" else "RECOMMENDED"}\n")
            append("Battery Mode:       ${if (isBatteryUnrestricted()) "UNRESTRICTED" else "OPTIMIZED"}\n")
            append("Scan Interval:      ${String.format(java.util.Locale.US, "%.2fs", safeLoopMs / 1000.0)}\n")
            append("Response Delay:     ${String.format(java.util.Locale.US, "%.2fs", saved.responseDelayMs / 1000.0)}\n")
            append("Connection:         ${if (online) "ONLINE" else "OFFLINE"}\n")
            append("Fair-Play Consent:  ${if (hasConsent) "ACCEPTED" else "PENDING"}")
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
