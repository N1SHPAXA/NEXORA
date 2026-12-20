package com.nexus.brawl

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Floating BRAWL Service — hosts the EXACT SAME internal NEXUS BRAWL React interface
 * (`https://appassets.androidplatform.net/floating-brawl`), engine (Stockfish 17.1 WASM + sharedCore),
 * 25 official bots (+ INFINIT), and response-time logic inside a transparent floating Android WebView.
 *
 * Native Android responsibilities are strictly limited to:
 *  - Persistent draggable edge-snapping floating orb (`BrawlOrbView`)
 *  - Official Android `MediaProjection` screen capture + `BrawlBoardVision` frame reading
 *  - Pass-through 3-layer purple board move highlight (`PurpleMoveOverlayView`)
 *  - WindowManager overlay sizing, dragging, minimize/restore state preservation, and sync notifications
 */
class BrawlOverlayService : Service() {

    companion object {
        const val ACTION_START = "com.nexus.brawl.START"
        const val ACTION_OPEN_PANEL = "com.nexus.brawl.OPEN_PANEL"
        const val ACTION_TOGGLE_SCAN = "com.nexus.brawl.TOGGLE_SCAN"
        const val ACTION_HIDE_TEMP = "com.nexus.brawl.HIDE_TEMP"
        const val ACTION_RESTORE = "com.nexus.brawl.RESTORE"
        const val ACTION_OPEN_NEXUS = "com.nexus.brawl.OPEN_NEXUS"
        const val ACTION_DISABLE = "com.nexus.brawl.DISABLE"
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_RESULT_DATA = "resultData"
        const val EXTRA_AUTO_SCAN_ONCE = "autoScanOnce"
        const val EXTRA_SCAN_CANCELLED = "scanCancelled"
        private const val TAG = "NexusFloatingBrawl"
        private const val CHANNEL_ID = "nexus_brawl_overlay_channel"
        private const val NOTIF_ID = 7071
        private const val HOLD_TO_DEACTIVATE_MS = 3000L
        private const val SCAN_POLL_INTERVAL_MS = 480L
        private const val TRACK_POLL_INTERVAL_MS = 180L
        private const val MIN_BOARD_CONFIDENCE = 75
        private const val PANEL_WIDTH_DP = 328
        private const val DEFAULT_PANEL_HEIGHT_DP = 410
        private const val MIN_PANEL_HEIGHT_DP = 240

        @Volatile
        var isServiceRunning: Boolean = false
        @Volatile
        var isBubbleVisible: Boolean = false
        @Volatile
        var onStateSynced: (() -> Unit)? = null
        @Volatile
        private var instance: BrawlOverlayService? = null

        fun applyExternalSettings(newState: BrawlState) {
            val svc = instance ?: return
            svc.mainHandler.post {
                if (newState.updatedAtMs > 0L && svc.state.updatedAtMs > 0L && newState.updatedAtMs < svc.state.updatedAtMs) {
                    return@post
                }
                svc.state = svc.state.copy(
                    sessionId = newState.sessionId.ifBlank { svc.state.sessionId },
                    updatedAtMs = if (newState.updatedAtMs > 0L) newState.updatedAtMs else System.currentTimeMillis(),
                    botId = newState.botId,
                    personality = newState.personality,
                    whichPlay = svc.prefs.normalizeWhichPlay(newState.whichPlay),
                    responseDelayMs = BrawlPrefs.clampResponseDelayMs(newState.responseDelayMs),
                    timeLoopMs = newState.timeLoopMs.coerceIn(250L, 5000L),
                    overlayEnabled = newState.overlayEnabled,
                    overlayOpacity = newState.overlayOpacity.coerceIn(0.25f, 1.0f)
                )
                svc.prefs.save(svc.state)
                svc.notifyFloatingWebStateSync()
                svc.updateMoveOverlaySafely(
                    svc.activeBoard,
                    svc.activeOverlayFrom,
                    svc.activeOverlayTo,
                    svc.state.overlayEnabled,
                    svc.state.overlayOpacity
                )
            }
        }
    }

    private lateinit var windowManager: WindowManager
    private lateinit var prefs: BrawlPrefs
    private lateinit var state: BrawlState
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    private var orbView: BrawlOrbView? = null
    private var orbParams: WindowManager.LayoutParams? = null
    private var toastView: TextView? = null
    private var panelContainer: FrameLayout? = null
    private var panelWebView: WebView? = null
    private var panelParams: WindowManager.LayoutParams? = null
    private var moveOverlayView: PurpleMoveOverlayView? = null
    private var confirmOverlayView: View? = null
    private var edgeSnapAnimator: ValueAnimator? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            mainHandler.post {
                releaseCaptureResourcesOnly()
                activeBoard = null
                activeOverlayFrom = null
                activeOverlayTo = null
                lastSentBoardSig = ""
                updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                if (state.scanning) {
                    stopAutoScanLoop(releaseProjection = true)
                } else {
                    updateNotification()
                }
                pushBoardResultToWeb(
                    JSONObject().apply {
                        put("found", false)
                        put("scanning", false)
                        put("hasPermission", false)
                        put("reason", "Screen capture permission ended. Tap Scan to resume.")
                    }
                )
            }
        }
    }

    private var panelOpen = false
    private var webViewReady = false
    private var scanTimerRunning = false
    private var activeBoard: DetectedBoard? = null
    private var activeOverlayFen: String? = null
    private var activeOverlayFrom: String? = null
    private var activeOverlayTo: String? = null
    private var lastSentBoardSig: String = ""
    private var lastBoardPayloadJson: String = JSONObject().apply {
        put("found", false)
        put("scanning", false)
        put("hasPermission", false)
        put("reason", "Tap Scan to detect a chessboard on screen.")
    }.toString()
    private var lastToastSig = ""

    // Floating WebView window drag state
    private var dragOrigX = 0
    private var dragOrigY = 0

    private fun clearBoardAndOverlayNow(reason: String? = null) {
        activeBoard = null
        activeOverlayFen = null
        activeOverlayFrom = null
        activeOverlayTo = null
        lastSentBoardSig = ""
        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
        if (reason != null) {
            pushBoardResultToWeb(
                JSONObject().apply {
                    put("found", false)
                    put("scanning", state.scanning && mediaProjection != null)
                    put("hasPermission", mediaProjection != null)
                    put("reason", reason)
                }
            )
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    scanTimerRunning = false
                    mainHandler.removeCallbacks(scanRunnable)
                    clearBoardAndOverlayNow("Screen turned off. Waiting to re-recognize board.")
                }
                Intent.ACTION_SCREEN_ON -> {
                    if (state.active && state.scanning && mediaProjection != null && !scanTimerRunning) {
                        startAutoScanLoop()
                    }
                }
            }
        }
    }

    private val scanRunnable = object : Runnable {
        override fun run() {
            if (!state.scanning || !state.active || mediaProjection == null) {
                scanTimerRunning = false
                return
            }
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (pm.isInteractive) {
                captureBoardFrameOnce()
            } else {
                clearBoardAndOverlayNow()
            }
            val nextDelay = if (activeBoard != null) TRACK_POLL_INTERVAL_MS else SCAN_POLL_INTERVAL_MS
            mainHandler.postDelayed(this, nextDelay)
        }
    }

    /**
     * JS <-> Native bridge consumed strictly by `/floating-brawl` (`FloatingBrawlShell.tsx`).
     */
    private inner class FloatingBridge {
        @JavascriptInterface
        fun startScreenScan() {
            mainHandler.post { handleStartScanRequest() }
        }

        @JavascriptInterface
        fun stopScreenScan() {
            mainHandler.post { stopAutoScanLoop(releaseProjection = false) }
        }

        @JavascriptInterface
        fun minimizePanel() {
            mainHandler.post { hideFloatingPanel(keepAlive = true) }
        }

        @JavascriptInterface
        fun requestPanelFocus(focused: Boolean) {
            mainHandler.post {
                val lp = panelParams ?: return@post
                val container = panelContainer ?: return@post
                lp.flags = if (focused) {
                    lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
                } else {
                    lp.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                }
                runCatching { windowManager.updateViewLayout(container, lp) }
            }
        }

        @JavascriptInterface
        fun onHeaderDrag(phase: String, deltaX: Int, deltaY: Int) {
            mainHandler.post {
                val lp = panelParams ?: return@post
                val container = panelContainer ?: return@post
                when (phase) {
                    "start" -> {
                        dragOrigX = lp.x
                        dragOrigY = lp.y
                    }
                    "move", "end" -> {
                        lp.x = dragOrigX + deltaX
                        lp.y = dragOrigY + deltaY
                        clampPanelLayout()
                        runCatching { windowManager.updateViewLayout(container, lp) }
                    }
                }
            }
        }

        @JavascriptInterface
        fun onPanelHeightChanged(heightCssPx: Int) {
            mainHandler.post {
                val lp = panelParams ?: return@post
                val container = panelContainer ?: return@post
                val metrics = getRealMetrics()
                val dp = metrics.density
                val minH = (MIN_PANEL_HEIGHT_DP * dp).toInt()
                val maxH = (metrics.heightPixels * 0.82f).toInt()
                val nextH = (heightCssPx * dp).toInt().coerceIn(minH, max(minH, maxH))
                if (kotlin.math.abs(lp.height - nextH) > (4 * dp).toInt()) {
                    lp.height = nextH
                    clampPanelLayout()
                    runCatching { windowManager.updateViewLayout(container, lp) }
                }
            }
        }

        @JavascriptInterface
        fun onSuggestionUpdated(json: String) {
            mainHandler.post {
                if (json.isBlank()) {
                    activeOverlayFen = null
                    activeOverlayFrom = null
                    activeOverlayTo = null
                    updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                    return@post
                }
                runCatching {
                    val obj = JSONObject(json)
                    val from = obj.optString("from", "")
                    val to = obj.optString("to", "")
                    val san = obj.optString("san", "")
                    val evalLabel = obj.optString("evalLabel", "")
                    val fen = obj.optString("fen", "")
                    val uci = obj.optString("uci", "")

                    val curBoard = activeBoard
                    // Never anchor a move recommendation onto a missing or mismatched board position
                    if (curBoard == null || (fen.isNotBlank() && curBoard.fen.substringBefore(" ") != fen.substringBefore(" "))) {
                        activeOverlayFen = null
                        activeOverlayFrom = null
                        activeOverlayTo = null
                        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                        return@post
                    }

                    if (from.length == 2 && to.length == 2) {
                        activeOverlayFen = fen
                        activeOverlayFrom = from
                        activeOverlayTo = to
                        updateMoveOverlaySafely(
                            curBoard,
                            from,
                            to,
                            state.overlayEnabled,
                            state.overlayOpacity
                        )
                        if (!panelOpen && san.isNotBlank()) {
                            val key = "$fen|$uci|${obj.optString("botId")}"
                            if (key != lastToastSig) {
                                lastToastSig = key
                                showMiniToast("$san  $from→$to  $evalLabel".trim())
                            }
                        }
                    }
                }
            }
        }

        @JavascriptInterface
        fun requestDisableFloating() {
            mainHandler.post { showDisableConfirmOverlay() }
        }

        @JavascriptInterface
        fun confirmDisableFloating() {
            mainHandler.post {
                dismissDisableConfirmOverlay()
                deactivateCompletely()
            }
        }

        @JavascriptInterface
        fun cancelDisableFloating() {
            mainHandler.post { dismissDisableConfirmOverlay() }
        }

        @JavascriptInterface
        fun getFloatingState(): String {
            val saved = prefs.load()
            return JSONObject().apply {
                put("sessionId", saved.sessionId)
                put("updatedAt", saved.updatedAtMs)
                put("selectedBotId", saved.botId)
                put("personality", saved.personality)
                put("whichPlay", saved.whichPlay.name)
                put("responseDelayMs", BrawlPrefs.clampResponseDelayMs(saved.responseDelayMs))
                put("timeLoopMs", saved.timeLoopMs)
                put("overlayEnabled", saved.overlayEnabled)
                put("overlayOpacity", saved.overlayOpacity.toDouble())
                put("scanning", state.scanning && mediaProjection != null)
                put("hasPermission", mediaProjection != null)
            }.toString()
        }

        @JavascriptInterface
        fun getDetectedBoardState(): String = lastBoardPayloadJson

        @JavascriptInterface
        fun syncSettingsFromFloating(json: String) {
            mainHandler.post {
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
                        obj.optLong("timeLoopMs", cur.timeLoopMs).coerceIn(250L, 5000L)
                    } else cur.timeLoopMs
                    val nextOverlayEnabled = if (obj.has("overlayEnabled")) {
                        obj.optBoolean("overlayEnabled", cur.overlayEnabled)
                    } else cur.overlayEnabled
                    val nextOverlayOpacity = if (obj.has("overlayOpacity")) {
                        obj.optDouble("overlayOpacity", cur.overlayOpacity.toDouble()).toFloat().coerceIn(0.25f, 1.0f)
                    } else cur.overlayOpacity

                    state = cur.copy(
                        sessionId = nextSessionId,
                        updatedAtMs = if (incomingUpdatedAt > 0L) incomingUpdatedAt else System.currentTimeMillis(),
                        active = true,
                        floatingLogoEnabled = true,
                        scanning = state.scanning,
                        botId = nextBotId,
                        personality = nextPersonality,
                        whichPlay = nextWhich,
                        responseDelayMs = nextDelay,
                        timeLoopMs = nextLoop,
                        overlayEnabled = nextOverlayEnabled,
                        overlayOpacity = nextOverlayOpacity
                    )
                    prefs.save(state)
                    updateMoveOverlaySafely(
                        activeBoard,
                        activeOverlayFrom,
                        activeOverlayTo,
                        state.overlayEnabled,
                        state.overlayOpacity
                    )
                    onStateSynced?.invoke()
                }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        isServiceRunning = true
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        prefs = BrawlPrefs(this)
        state = prefs.load().copy(active = true, floatingLogoEnabled = true, scanning = false)
        prefs.save(state)

        createNotificationChannel()
        startForegroundCompat(hasProjection = false)

        if (!Settings.canDrawOverlays(this)) {
            isServiceRunning = false
            stopSelf()
            return
        }

        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        if (!state.floatingLogoTempHidden) {
            attachFloatingOrb()
        }
    }

    private fun startForegroundCompat(hasProjection: Boolean) {
        val notif = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val fgType = if (hasProjection) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            }
            startForeground(NOTIF_ID, notif, fgType)
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!Settings.canDrawOverlays(this)) {
            deactivateCompletely()
            return START_NOT_STICKY
        }

        when (intent?.action) {
            ACTION_DISABLE -> {
                deactivateCompletely()
                return START_NOT_STICKY
            }
            ACTION_HIDE_TEMP -> {
                hideTemporarily()
                return START_STICKY
            }
            ACTION_RESTORE -> {
                restoreFloatingLogo()
                return START_STICKY
            }
            ACTION_OPEN_NEXUS -> {
                hideFloatingPanel(keepAlive = true)
                val targetRoute = intent.getStringExtra(MainActivity.EXTRA_START_ROUTE) ?: "/"
                launchMainNexusApp(targetRoute)
                return START_STICKY
            }
            ACTION_OPEN_PANEL -> {
                restoreFloatingLogo()
                showFloatingPanel()
                if (intent.getBooleanExtra(EXTRA_SCAN_CANCELLED, false)) {
                    state = state.copy(scanning = false)
                    prefs.save(state)
                    orbView?.setScanning(false)
                    updateNotification()
                    pushBoardResultToWeb(
                        JSONObject().apply {
                            put("found", false)
                            put("scanning", false)
                            put("hasPermission", mediaProjection != null)
                            put("reason", "Screen capture permission was not granted. Tap Scan to try again.")
                        }
                    )
                    notifyFloatingWebStateSync()
                }
                return START_STICKY
            }
            ACTION_TOGGLE_SCAN -> {
                if (state.scanning) stopAutoScanLoop(releaseProjection = false) else handleStartScanRequest()
                updateNotification()
                return START_STICKY
            }
        }

        state = state.copy(active = true, floatingLogoEnabled = true)
        prefs.save(state)
        if (!state.floatingLogoTempHidden && orbView == null) {
            attachFloatingOrb()
        }
        updateNotification()
        onStateSynced?.invoke()

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val autoScanOnce = intent?.getBooleanExtra(EXTRA_AUTO_SCAN_ONCE, false) == true
        @Suppress("DEPRECATION")
        val resultData: Intent? = intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        if (resultCode == Activity.RESULT_OK && resultData != null) {
            val fgOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runCatching { startForegroundCompat(hasProjection = true) }
                    .onFailure { Log.w(TAG, "Foreground mediaProjection start failed", it) }
                    .isSuccess
            } else {
                true
            }
            val projOk = fgOk && runCatching { setupMediaProjection(resultCode, resultData) }
                .onFailure { Log.w(TAG, "setupMediaProjection failed", it) }
                .getOrDefault(false)
            restoreFloatingLogo()
            showFloatingPanel()
            if (!projOk) {
                state = state.copy(scanning = false)
                prefs.save(state)
                orbView?.setScanning(false)
                updateNotification()
                pushBoardResultToWeb(
                    JSONObject().apply {
                        put("found", false)
                        put("scanning", false)
                        put("hasPermission", false)
                        put("reason", "Screen capture could not start on this device. Tap Scan to try again.")
                    }
                )
                notifyFloatingWebStateSync()
            } else if (autoScanOnce) {
                startAutoScanLoop()
                mainHandler.postDelayed({ captureBoardFrameOnce() }, 280L)
            } else {
                notifyFloatingWebStateSync()
            }
        }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Orientation or window size changed: immediately drop stale overlay until board is re-recognized
        clearBoardAndOverlayNow("Screen orientation changed. Re-scanning chessboard...")
        repositionOrbForCurrentScreen()
        panelContainer?.let { container ->
            panelParams?.let { lp ->
                val metrics = getRealMetrics()
                lp.width = min((PANEL_WIDTH_DP * metrics.density).toInt(), (metrics.widthPixels * 0.94f).toInt())
                clampPanelLayout()
                runCatching { windowManager.updateViewLayout(container, lp) }
            }
        }
        if (mediaProjection != null && virtualDisplay != null) {
            recreateOrResizeVirtualDisplay()
            if (state.scanning) {
                mainHandler.postDelayed({ captureBoardFrameOnce() }, 180L)
            }
        }
    }

    override fun onDestroy() {
        instance = null
        isServiceRunning = false
        isBubbleVisible = false
        edgeSnapAnimator?.cancel()
        edgeSnapAnimator = null
        super.onDestroy()
        runCatching { unregisterReceiver(screenReceiver) }
        stopAutoScanLoop(releaseProjection = true)
        detachAllOverlays(destroyWebView = true)
        worker.shutdownNow()
    }

    private fun getRealMetrics(): DisplayMetrics {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        return metrics
    }

    private fun handleStartScanRequest() {
        if (mediaProjection == null || !state.screenVisionConsentAccepted) {
            // Temporarily hide floating panel so it never covers Android's screen-capture permission dialog
            hideFloatingPanel(keepAlive = true)
            val req = Intent(this, ScreenCaptureRequestActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            runCatching { startActivity(req) }
                .onFailure {
                    Log.w(TAG, "Failed to launch ScreenCaptureRequestActivity", it)
                    showFloatingPanel()
                    pushBoardResultToWeb(
                        JSONObject().apply {
                            put("found", false)
                            put("scanning", false)
                            put("hasPermission", false)
                            put("reason", "Could not open screen-capture permission dialog. Tap Scan again.")
                        }
                    )
                }
            return
        }
        startAutoScanLoop()
        captureBoardFrameOnce()
    }

    private fun startAutoScanLoop() {
        if (mediaProjection == null) {
            state = state.copy(scanning = false)
            prefs.save(state)
            orbView?.setScanning(false)
            pushBoardResultToWeb(
                JSONObject().apply {
                    put("found", false)
                    put("scanning", false)
                    put("hasPermission", false)
                    put("reason", "Screen capture permission required to scan boards.")
                }
            )
            return
        }
        state = state.copy(scanning = true)
        prefs.save(state)
        orbView?.setScanning(true)
        updateNotification()
        notifyFloatingWebStateSync()
        if (!scanTimerRunning) {
            scanTimerRunning = true
            mainHandler.post(scanRunnable)
        }
    }

    private fun stopAutoScanLoop(releaseProjection: Boolean = false) {
        state = state.copy(scanning = false)
        prefs.save(state)
        scanTimerRunning = false
        mainHandler.removeCallbacks(scanRunnable)
        if (releaseProjection) {
            teardownMediaProjection()
        }
        activeBoard = null
        activeOverlayFen = null
        activeOverlayFrom = null
        activeOverlayTo = null
        lastSentBoardSig = ""
        orbView?.setScanning(false)
        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
        updateNotification()
        val hasPerm = mediaProjection != null
        lastBoardPayloadJson = JSONObject().apply {
            put("found", false)
            put("scanning", false)
            put("hasPermission", hasPerm)
            put("reason", "Auto-scan paused. Overlays cleared.")
        }.toString()
        notifyFloatingWebStateSync()
        pushBoardResultToWeb(JSONObject(lastBoardPayloadJson))
    }

    private fun setupMediaProjection(resultCode: Int, data: Intent): Boolean {
        teardownMediaProjection()
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mgr.getMediaProjection(resultCode, data) ?: return false
        projection.registerCallback(projectionCallback, mainHandler)
        mediaProjection = projection
        recreateOrResizeVirtualDisplay()
        return virtualDisplay != null
    }

    private fun recreateOrResizeVirtualDisplay() {
        val projection = mediaProjection ?: return
        val metrics = getRealMetrics()
        val maxDim = max(metrics.widthPixels, metrics.heightPixels).coerceAtLeast(1)
        val scale = min(1f, 960f / maxDim.toFloat())
        val w = max(240, (metrics.widthPixels * scale).toInt())
        val h = max(240, (metrics.heightPixels * scale).toInt())
        val dpi = metrics.densityDpi

        val nextReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        val existingDisplay = virtualDisplay
        if (existingDisplay != null) {
            runCatching {
                existingDisplay.resize(w, h, dpi)
                existingDisplay.surface = nextReader.surface
                imageReader?.close()
                imageReader = nextReader
                return
            }
        }

        runCatching { virtualDisplay?.release() }
        imageReader?.close()
        imageReader = nextReader
        virtualDisplay = projection.createVirtualDisplay(
            "NexusBrawlVision",
            w,
            h,
            dpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            nextReader.surface,
            null,
            null
        )
    }

    private fun releaseCaptureResourcesOnly() {
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        runCatching { imageReader?.close() }
        imageReader = null
        mediaProjection = null
    }

    private fun teardownMediaProjection() {
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        runCatching { imageReader?.close() }
        imageReader = null
        runCatching { mediaProjection?.unregisterCallback(projectionCallback) }
        runCatching { mediaProjection?.stop() }
        mediaProjection = null
    }

    private fun captureBoardFrameOnce() {
        if (!state.scanning || mediaProjection == null) return
        val reader = imageReader ?: return
        val image = reader.acquireLatestImage() ?: return
        try {
            val plane = image.planes[0]
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val rowPadding = rowStride - pixelStride * image.width
            val rawBitmap = Bitmap.createBitmap(
                image.width + rowPadding / pixelStride,
                image.height,
                Bitmap.Config.ARGB_8888
            )
            rawBitmap.copyPixelsFromBuffer(buffer)
            val cropped = Bitmap.createBitmap(rawBitmap, 0, 0, image.width, image.height)
            rawBitmap.recycle()

            val metrics = getRealMetrics()
            val scaleX = metrics.widthPixels.toFloat() / cropped.width.toFloat()
            val scaleY = metrics.heightPixels.toFloat() / cropped.height.toFloat()
            val sideHint = state.whichPlay

            worker.execute {
                val res = BrawlBoardVision.detectBoard(cropped, sideHint)
                cropped.recycle()
                val detected = res.board
                mainHandler.post {
                    if (!state.scanning) return@post
                    if (!res.found || detected == null) {
                        val uncertain = res.found
                        val emptySig = "none|$uncertain|${res.confidence}"
                        if (emptySig != lastSentBoardSig) {
                            lastSentBoardSig = emptySig
                            activeBoard = null
                            activeOverlayFen = null
                            activeOverlayFrom = null
                            activeOverlayTo = null
                            updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                            pushBoardResultToWeb(
                                JSONObject().apply {
                                    put("found", uncertain)
                                    put("uncertain", uncertain)
                                    put("confidence", res.confidence)
                                    put("scanning", true)
                                    put("hasPermission", true)
                                    put(
                                        "reason",
                                        if (uncertain) {
                                            res.reason ?: "Board confidence is low. Align the full 8×8 board clearly and scan again."
                                        } else {
                                            "No chessboard detected. Open a chessboard and try again."
                                        }
                                    )
                                }
                            )
                        }
                        return@post
                    }

                    val screenBounds = RectF(
                        detected.bounds.left * scaleX,
                        detected.bounds.top * scaleY,
                        detected.bounds.right * scaleX,
                        detected.bounds.bottom * scaleY
                    )
                    val scaledBoard = detected.copy(bounds = screenBounds)
                    val isUncertain = scaledBoard.confidence < MIN_BOARD_CONFIDENCE

                    if (isUncertain) {
                        clearBoardAndOverlayNow()
                    } else {
                        val prevBoard = activeBoard
                        val positionChanged = prevBoard != null &&
                            (prevBoard.fen.substringBefore(" ") != scaledBoard.fen.substringBefore(" ") ||
                                prevBoard.orientation != scaledBoard.orientation)
                        if (positionChanged) {
                            activeOverlayFen = null
                            activeOverlayFrom = null
                            activeOverlayTo = null
                        }
                        activeBoard = scaledBoard
                        val overlayMatchesBoard =
                            !activeOverlayFrom.isNullOrBlank() &&
                                !activeOverlayTo.isNullOrBlank() &&
                                (activeOverlayFen.isNullOrBlank() ||
                                    activeOverlayFen!!.substringBefore(" ") == scaledBoard.fen.substringBefore(" "))
                        updateMoveOverlaySafely(
                            scaledBoard,
                            if (overlayMatchesBoard) activeOverlayFrom else null,
                            if (overlayMatchesBoard) activeOverlayTo else null,
                            state.overlayEnabled,
                            state.overlayOpacity
                        )
                    }

                    val boardSig = buildString {
                        append(scaledBoard.fen).append('|')
                        append(scaledBoard.orientation).append('|')
                        append(scaledBoard.turn).append('|')
                        append(isUncertain).append('|')
                        append((screenBounds.left / 12f).toInt()).append(',')
                        append((screenBounds.top / 12f).toInt()).append(',')
                        append((screenBounds.width() / 12f).toInt()).append(',')
                        append((screenBounds.height() / 12f).toInt())
                    }
                    if (boardSig == lastSentBoardSig) {
                        return@post
                    }
                    lastSentBoardSig = boardSig

                    pushBoardResultToWeb(
                        JSONObject().apply {
                            put("found", true)
                            put("uncertain", isUncertain)
                            put("fen", scaledBoard.fen)
                            put("orientation", scaledBoard.orientation.toString())
                            put("turn", scaledBoard.turn.toString())
                            put("confidence", scaledBoard.confidence)
                            put("legalMovesCount", scaledBoard.legalMovesCount)
                            put("scanning", true)
                            put("hasPermission", true)
                            if (isUncertain) {
                                put("reason", "Low confidence (${scaledBoard.confidence}%). Ensure the full 8×8 board is visible.")
                            }
                            put("rect", JSONObject().apply {
                                put("left", (screenBounds.left / metrics.density).toDouble())
                                put("top", (screenBounds.top / metrics.density).toDouble())
                                put("width", (screenBounds.width() / metrics.density).toDouble())
                                put("height", (screenBounds.height() / metrics.density).toDouble())
                            })
                        }
                    )
                }
            }
        } catch (_: Exception) {
            // ignore transient frame read errors
        } finally {
            image.close()
        }
    }

    private fun pushBoardResultToWeb(payload: JSONObject) {
        val json = payload.toString()
        lastBoardPayloadJson = json
        val wv = panelWebView ?: return
        if (!webViewReady) return
        val quoted = JSONObject.quote(json)
        wv.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('nexus-floating-board-update',{detail:JSON.parse($quoted)}));",
            null
        )
    }

    private fun notifyFloatingWebStateSync() {
        val wv = panelWebView ?: return
        if (!webViewReady) return
        wv.evaluateJavascript("window.dispatchEvent(new Event('nexus-brawl-native-sync'));", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureFloatingPanelAttached() {
        if (panelContainer != null && panelWebView != null) return
        val metrics = getRealMetrics()
        val dp = metrics.density
        val widthPx = min((PANEL_WIDTH_DP * dp).toInt(), (metrics.widthPixels * 0.94f).toInt())
        val heightPx = min((DEFAULT_PANEL_HEIGHT_DP * dp).toInt(), (metrics.heightPixels * 0.78f).toInt())

        val container = object : FrameLayout(this) {
            override fun dispatchKeyEvent(event: android.view.KeyEvent?): Boolean {
                if (event?.keyCode == android.view.KeyEvent.KEYCODE_BACK && event.action == android.view.KeyEvent.ACTION_UP && panelOpen) {
                    hideFloatingPanel(keepAlive = true)
                    return true
                }
                return super.dispatchKeyEvent(event)
            }
        }.apply {
            setBackgroundColor(Color.TRANSPARENT)
        }

        val wv = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            isFocusable = true
            isFocusableInTouchMode = true
            isClickable = true
            overScrollMode = View.OVER_SCROLL_NEVER
            addJavascriptInterface(FloatingBridge(), "NexusFloatingBridge")

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                allowFileAccess = false
                allowContentAccess = false
                mediaPlaybackRequiresUserGesture = true
                textZoom = 100
                val baseUa = userAgentString ?: ""
                if (!baseUa.contains("NexusFloatingBrawl/")) {
                    userAgentString = "$baseUa NexusFloatingBrawl/2.7.0".trim()
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    if (consoleMessage != null && consoleMessage.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                        Log.w(TAG, "JS[${consoleMessage.lineNumber()}]: ${consoleMessage.message()}")
                    }
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (NexusAssetServer.hasBundledWebApp(this@BrawlOverlayService) &&
                        uri.scheme.equals("https", ignoreCase = true) &&
                        uri.host.equals(NexusAssetServer.ASSET_HOST, ignoreCase = true)
                    ) {
                        return NexusAssetServer.serveBundledAsset(this@BrawlOverlayService, prefs, uri)
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    webViewReady = true
                    notifyFloatingWebStateSync()
                    if (lastBoardPayloadJson.isNotBlank()) {
                        runCatching { pushBoardResultToWeb(JSONObject(lastBoardPayloadJson)) }
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?
                ): Boolean {
                    mainHandler.post {
                        destroyFloatingWebView()
                        if (panelOpen) {
                            showFloatingPanel()
                        }
                    }
                    return true
                }
            }
        }

        container.addView(
            wv,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        val lp = WindowManager.LayoutParams(
            widthPx,
            heightPx,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = ((metrics.widthPixels - widthPx) / 2).coerceAtLeast(8)
            y = ((metrics.heightPixels - heightPx) / 2).coerceAtLeast(24)
        }

        panelContainer = container
        panelWebView = wv
        panelParams = lp
        webViewReady = false

        runCatching { windowManager.addView(container, lp) }
        val targetUrl = if (NexusAssetServer.hasBundledWebApp(this)) {
            NexusAssetServer.FLOATING_BRAWL_URL
        } else {
            "${prefs.load().serverUrl.trim().trimEnd('/')}/floating-brawl"
        }
        wv.loadUrl(targetUrl)
    }

    private fun toggleFloatingPanel() {
        if (panelOpen) hideFloatingPanel(keepAlive = true) else showFloatingPanel()
    }

    private fun showFloatingPanel() {
        dismissMiniToast()
        ensureFloatingPanelAttached()
        val container = panelContainer ?: return
        container.visibility = View.VISIBLE
        panelOpen = true
        panelWebView?.requestFocus()
        notifyFloatingWebStateSync()
    }

    private fun hideFloatingPanel(keepAlive: Boolean) {
        panelOpen = false
        if (keepAlive) {
            panelContainer?.visibility = View.GONE
        } else {
            destroyFloatingWebView()
        }
    }

    private fun destroyFloatingWebView() {
        webViewReady = false
        panelWebView?.let { wv ->
            runCatching { wv.removeJavascriptInterface("NexusFloatingBridge") }
            runCatching { wv.stopLoading() }
            runCatching { (wv.parent as? ViewGroup)?.removeView(wv) }
            runCatching { wv.destroy() }
        }
        panelContainer?.let { runCatching { windowManager.removeView(it) } }
        panelWebView = null
        panelContainer = null
        panelParams = null
    }

    private fun clampPanelLayout() {
        val lp = panelParams ?: return
        val metrics = getRealMetrics()
        val dp = metrics.density
        val minW = (280 * dp).toInt()
        val maxW = (metrics.widthPixels * 0.96f).toInt()
        val minH = (MIN_PANEL_HEIGHT_DP * dp).toInt()
        val maxH = (metrics.heightPixels * 0.85f).toInt()
        lp.width = lp.width.coerceIn(minW, max(minW, maxW))
        lp.height = lp.height.coerceIn(minH, max(minH, maxH))
        lp.x = lp.x.coerceIn(8, max(8, metrics.widthPixels - lp.width - 8))
        lp.y = lp.y.coerceIn((24 * dp).toInt(), max((24 * dp).toInt(), metrics.heightPixels - lp.height - (20 * dp).toInt()))
    }

    private fun attachPurpleMoveOverlay() {
        if (moveOverlayView != null) return
        val view = PurpleMoveOverlayView(this)
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        moveOverlayView = view
        runCatching { windowManager.addView(view, lp) }
    }

    private fun detachMoveOverlay() {
        moveOverlayView?.let { runCatching { windowManager.removeView(it) } }
        moveOverlayView = null
    }

    private fun updateMoveOverlaySafely(
        detectedBoard: DetectedBoard?,
        fromSq: String?,
        toSq: String?,
        enabled: Boolean,
        overlayOpacity: Float
    ) {
        if (!enabled || detectedBoard == null || fromSq.isNullOrBlank() || toSq.isNullOrBlank() || state.floatingLogoTempHidden) {
            detachMoveOverlay()
            return
        }
        attachPurpleMoveOverlay()
        moveOverlayView?.updateOverlay(detectedBoard, fromSq, toSq, enabled, overlayOpacity)
    }

    private fun attachFloatingOrb() {
        if (orbView != null) return
        val metrics = getRealMetrics()
        val dp = metrics.density
        val sizePx = (56 * dp).toInt()
        val edgeMargin = (10 * dp).toInt()
        val safeTop = (32 * dp).toInt()
        val safeBottom = (48 * dp).toInt()
        val screenW = metrics.widthPixels
        val screenH = metrics.heightPixels
        val maxX = max(edgeMargin, screenW - sizePx - edgeMargin)
        val maxY = max(safeTop, screenH - sizePx - safeBottom)

        val initialX = if (state.buttonXPercent >= 0f) {
            val raw = (state.buttonXPercent * maxX).toInt()
            if (raw < screenW / 2) edgeMargin else maxX
        } else {
            maxX
        }
        val initialY = if (state.buttonYPercent >= 0f) {
            (state.buttonYPercent * (screenH - sizePx)).toInt().coerceIn(safeTop, maxY)
        } else {
            (screenH * 0.56f).toInt().coerceIn(safeTop, maxY)
        }

        val lp = WindowManager.LayoutParams(
            sizePx,
            sizePx,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = initialX.coerceIn(edgeMargin, maxX)
            y = initialY
        }

        val orb = BrawlOrbView(this)
        orb.setScanning(state.scanning)
        orb.alpha = 0f
        orb.scaleX = 0.65f
        orb.scaleY = 0.65f

        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f; var downRawY = 0f
        var startX = 0; var startY = 0
        var moved = false
        var holdStart = 0L

        val holdRunnable = object : Runnable {
            override fun run() {
                if (holdStart == 0L || moved) return
                val elapsed = System.currentTimeMillis() - holdStart
                val progress = (elapsed.toFloat() / HOLD_TO_DEACTIVATE_MS.toFloat()).coerceIn(0f, 1f)
                orb.setHoldProgress(progress)
                if (progress >= 1f) {
                    holdStart = 0L
                    orb.setHoldProgress(0f)
                    showDisableConfirmOverlay()
                } else {
                    mainHandler.postDelayed(this, 32L)
                }
            }
        }

        orb.setOnTouchListener { _, event ->
            val curMetrics = getRealMetrics()
            val curEdge = (10 * curMetrics.density).toInt()
            val curTop = (32 * curMetrics.density).toInt()
            val curBottom = (48 * curMetrics.density).toInt()
            val curMaxX = max(curEdge, curMetrics.widthPixels - sizePx - curEdge)
            val curMaxY = max(curTop, curMetrics.heightPixels - sizePx - curBottom)

            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    edgeSnapAnimator?.cancel()
                    downRawX = event.rawX; downRawY = event.rawY
                    startX = lp.x; startY = lp.y
                    moved = false
                    holdStart = System.currentTimeMillis()
                    mainHandler.postDelayed(holdRunnable, 280L)
                    orb.animate().scaleX(0.92f).scaleY(0.92f).setDuration(90L).start()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!moved && sqrt(dx * dx + dy * dy) > touchSlop) {
                        moved = true
                        holdStart = 0L
                        orb.setHoldProgress(0f)
                        mainHandler.removeCallbacks(holdRunnable)
                    }
                    if (moved) {
                        lp.x = (startX + dx.toInt()).coerceIn(0, max(0, curMetrics.widthPixels - sizePx))
                        lp.y = (startY + dy.toInt()).coerceIn(curTop, curMaxY)
                        runCatching { windowManager.updateViewLayout(orb, lp) }
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    mainHandler.removeCallbacks(holdRunnable)
                    orb.setHoldProgress(0f)
                    holdStart = 0L
                    orb.animate().scaleX(1f).scaleY(1f).setDuration(120L).start()
                    if (moved) {
                        val center = lp.x + sizePx / 2
                        val targetX = if (center < curMetrics.widthPixels / 2) curEdge else curMaxX
                        val startSnapX = lp.x
                        edgeSnapAnimator?.cancel()
                        edgeSnapAnimator = ValueAnimator.ofInt(startSnapX, targetX).apply {
                            duration = 220L
                            interpolator = DecelerateInterpolator()
                            addUpdateListener { anim ->
                                val curOrb = orbView ?: return@addUpdateListener
                                lp.x = anim.animatedValue as Int
                                runCatching { windowManager.updateViewLayout(curOrb, lp) }
                            }
                            start()
                        }
                        val xp = if (curMaxX > 0) targetX.toFloat() / curMaxX.toFloat() else 1f
                        val yp = if (curMetrics.heightPixels - sizePx > 0) {
                            lp.y.toFloat() / (curMetrics.heightPixels - sizePx).toFloat()
                        } else 0.56f
                        state = state.copy(buttonXPercent = xp, buttonYPercent = yp)
                        prefs.saveOrbPercent(xp, yp)
                    } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                        toggleFloatingPanel()
                    }
                    true
                }
                else -> false
            }
        }

        orbView = orb
        orbParams = lp
        runCatching {
            windowManager.addView(orb, lp)
            isBubbleVisible = true
            orb.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(180L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        }.onFailure {
            orbView = null
            orbParams = null
            isBubbleVisible = false
        }
    }

    private fun repositionOrbForCurrentScreen() {
        val orb = orbView ?: return
        val lp = orbParams ?: return
        val metrics = getRealMetrics()
        val dp = metrics.density
        val sizePx = (56 * dp).toInt()
        val edgeMargin = (10 * dp).toInt()
        val safeTop = (32 * dp).toInt()
        val safeBottom = (48 * dp).toInt()
        val maxX = max(edgeMargin, metrics.widthPixels - sizePx - edgeMargin)
        val maxY = max(safeTop, metrics.heightPixels - sizePx - safeBottom)
        if (state.buttonXPercent >= 0f && state.buttonYPercent >= 0f) {
            lp.x = if (state.buttonXPercent < 0.5f) edgeMargin else maxX
            lp.y = (state.buttonYPercent * (metrics.heightPixels - sizePx)).toInt().coerceIn(safeTop, maxY)
        } else {
            lp.x = maxX
            lp.y = lp.y.coerceIn(safeTop, maxY)
        }
        runCatching { windowManager.updateViewLayout(orb, lp) }
    }

    private fun launchMainNexusApp(route: String = "/") {
        val launch = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            putExtra(MainActivity.EXTRA_START_ROUTE, route)
        }
        runCatching { startActivity(launch) }
    }

    private fun hideTemporarily() {
        hideFloatingPanel(keepAlive = true)
        dismissMiniToast()
        detachMoveOverlay()
        state = state.copy(floatingLogoTempHidden = true)
        prefs.save(state)
        orbView?.let { runCatching { windowManager.removeView(it) } }
        orbView = null
        orbParams = null
        isBubbleVisible = false
        updateNotification()
        onStateSynced?.invoke()
    }

    private fun restoreFloatingLogo() {
        state = state.copy(active = true, floatingLogoEnabled = true, floatingLogoTempHidden = false)
        prefs.save(state)
        if (orbView == null && Settings.canDrawOverlays(this)) {
            attachFloatingOrb()
        }
        updateNotification()
        onStateSynced?.invoke()
    }

    private fun showMiniToast(text: String) {
        if (panelOpen || text.isEmpty()) return
        dismissMiniToast()
        val metrics = getRealMetrics()
        val dp = metrics.density
        val orbLp = orbParams ?: return

        val tv = TextView(this).apply {
            this.text = text
            textSize = 11.5f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding((10 * dp).toInt(), (6 * dp).toInt(), (10 * dp).toInt(), (6 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(Color.argb(242, 6, 7, 16))
                setStroke((1.2f * dp).toInt(), Color.argb(180, 168, 85, 247))
            }
            setOnClickListener {
                dismissMiniToast()
                showFloatingPanel()
            }
        }

        val onLeft = orbLp.x > metrics.widthPixels * 0.48f
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = if (onLeft) max(12, orbLp.x - (168 * dp).toInt()) else orbLp.x + (62 * dp).toInt()
            y = (orbLp.y + (10 * dp).toInt()).coerceIn(12, max(12, metrics.heightPixels - (48 * dp).toInt()))
        }
        toastView = tv
        runCatching { windowManager.addView(tv, lp) }
        mainHandler.postDelayed({ dismissMiniToast() }, 2600L)
    }

    private fun dismissMiniToast() {
        toastView?.let { runCatching { windowManager.removeView(it) } }
        toastView = null
    }

    private fun showDisableConfirmOverlay() {
        if (confirmOverlayView != null) return
        val metrics = getRealMetrics()
        val dp = metrics.density

        val backdrop = FrameLayout(this).apply {
            setBackgroundColor(Color.argb(170, 3, 2, 10))
            setOnClickListener { dismissDisableConfirmOverlay() }
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            val pad = (20 * dp).toInt()
            setPadding(pad, pad, pad, pad)
            isClickable = true
            background = GradientDrawable().apply {
                cornerRadius = 18 * dp
                setColor(Color.argb(250, 11, 9, 22))
                setStroke((1.5f * dp).toInt(), Color.argb(165, 168, 85, 247))
            }
        }

        val title = TextView(this).apply {
            text = "Disable Floating BRAWL?"
            textSize = 15f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        }
        val subtitle = TextView(this).apply {
            text = "All settings, bot selection, and internal BRAWL are preserved. You can re-enable it anytime in NEXUS."
            textSize = 12f
            setTextColor(Color.rgb(180, 185, 205))
            gravity = Gravity.CENTER
            setPadding(0, (8 * dp).toInt(), 0, (16 * dp).toInt())
        }

        val disableBtn = Button(this).apply {
            text = "Disable Floating BRAWL"
            isAllCaps = false
            textSize = 13f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.rgb(255, 228, 232))
            minimumHeight = (44 * dp).toInt()
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(Color.argb(72, 244, 63, 94))
                setStroke((1 * dp).toInt(), Color.argb(160, 251, 113, 133))
            }
            setOnClickListener {
                dismissDisableConfirmOverlay()
                deactivateCompletely()
            }
        }

        val cancelBtn = Button(this).apply {
            text = "Cancel"
            isAllCaps = false
            textSize = 13f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.rgb(226, 232, 240))
            minimumHeight = (42 * dp).toInt()
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(Color.argb(28, 255, 255, 255))
                setStroke((1 * dp).toInt(), Color.argb(45, 255, 255, 255))
            }
            setOnClickListener { dismissDisableConfirmOverlay() }
        }

        card.addView(title)
        card.addView(subtitle)
        card.addView(
            disableBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )
        card.addView(
            cancelBtn,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (8 * dp).toInt() }
        )

        val cardW = min((300 * dp).toInt(), (metrics.widthPixels * 0.88f).toInt())
        backdrop.addView(
            card,
            FrameLayout.LayoutParams(cardW, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        )

        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        )
        confirmOverlayView = backdrop
        runCatching { windowManager.addView(backdrop, lp) }
    }

    private fun dismissDisableConfirmOverlay() {
        confirmOverlayView?.let { runCatching { windowManager.removeView(it) } }
        confirmOverlayView = null
    }

    private fun deactivateCompletely() {
        dismissDisableConfirmOverlay()
        stopAutoScanLoop(releaseProjection = true)
        state = state.copy(
            active = false,
            scanning = false,
            floatingLogoEnabled = false,
            floatingLogoTempHidden = false,
            updatedAtMs = System.currentTimeMillis()
        )
        prefs.save(state)
        dismissMiniToast()
        detachAllOverlays(destroyWebView = true)
        isBubbleVisible = false
        isServiceRunning = false
        onStateSynced?.invoke()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun detachAllOverlays(destroyWebView: Boolean) {
        dismissDisableConfirmOverlay()
        hideFloatingPanel(keepAlive = !destroyWebView)
        edgeSnapAnimator?.cancel()
        edgeSnapAnimator = null
        orbView?.let { runCatching { windowManager.removeView(it) } }
        detachMoveOverlay()
        orbView = null
        orbParams = null
        isBubbleVisible = false
    }

    private fun overlayWindowType(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                "NEXUS BRAWL Floating Assistant",
                NotificationManager.IMPORTANCE_LOW
            )
            nm.createNotificationChannel(ch)
        }
    }

    private fun updateNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val openPanelIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_OPEN_PANEL }
        val openPanelPi = PendingIntent.getService(
            this, 0, openPanelIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val disableIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_DISABLE }
        val disablePi = PendingIntent.getService(
            this, 2, disableIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_nexus_brawl)
            .setContentIntent(openPanelPi)
            .setOngoing(true)

        if (state.floatingLogoTempHidden) {
            val restoreIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_RESTORE }
            val restorePi = PendingIntent.getService(
                this, 3, restoreIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder
                .setContentTitle("NEXUS BRAWL Hidden")
                .setContentText("Temporarily hidden · Tap Restore to show Floating BRAWL")
                .addAction(android.R.drawable.ic_menu_view, "Restore", restorePi)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disable", disablePi)
        } else {
            val hideIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_HIDE_TEMP }
            val hidePi = PendingIntent.getService(
                this, 4, hideIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder
                .setContentTitle("NEXUS BRAWL Active")
                .setContentText(if (state.scanning) "Board scan active · Tap to open BRAWL" else "Floating BRAWL ready · Same engine & settings")
                .addAction(android.R.drawable.ic_menu_compass, "Open BRAWL", openPanelPi)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Hide", hidePi)
                .addAction(android.R.drawable.ic_delete, "Disable", disablePi)
        }
        return builder.build()
    }
}

private class BrawlOrbView(context: Context) : View(context) {
    private var scanning = false
    private var holdProgress = 0f
    private var orbitDeg = 0f
    private val logoDrawable = ContextCompat.getDrawable(context, R.mipmap.ic_launcher)
    private val clipPath = Path()

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3.6f
    }
    private val orbitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4.2f
        strokeCap = Paint.Cap.ROUND
        color = Color.rgb(56, 189, 248)
    }
    private val holdPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 5f
        strokeCap = Paint.Cap.ROUND
        color = Color.rgb(251, 113, 133)
    }

    private val animTick = object : Runnable {
        override fun run() {
            if (!scanning) return
            orbitDeg = (orbitDeg + 10f) % 360f
            invalidate()
            postDelayed(this, 32L)
        }
    }

    fun setScanning(value: Boolean) {
        if (scanning == value) return
        scanning = value
        removeCallbacks(animTick)
        if (scanning) post(animTick)
        invalidate()
    }

    fun setHoldProgress(progress: Float) {
        holdProgress = progress.coerceIn(0f, 1f)
        invalidate()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        removeCallbacks(animTick)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val r = (minOf(width, height) / 2f) - 4f

        bgPaint.shader = RadialGradient(
            cx - r * 0.25f,
            cy - r * 0.28f,
            r * 1.15f,
            intArrayOf(
                if (scanning) Color.rgb(76, 29, 149) else Color.rgb(24, 18, 54),
                Color.rgb(9, 10, 22),
                Color.rgb(4, 4, 10)
            ),
            floatArrayOf(0f, 0.6f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, r, bgPaint)

        logoDrawable?.let { icon ->
            val save = canvas.save()
            val inset = (r * 0.14f)
            val innerR = r - inset
            clipPath.reset()
            clipPath.addCircle(cx, cy, innerR, Path.Direction.CW)
            canvas.clipPath(clipPath)
            icon.setBounds(
                (cx - innerR).toInt(),
                (cy - innerR).toInt(),
                (cx + innerR).toInt(),
                (cy + innerR).toInt()
            )
            icon.draw(canvas)
            canvas.restoreToCount(save)
        }

        ringPaint.color = if (scanning) Color.rgb(216, 180, 254) else Color.rgb(139, 92, 246)
        canvas.drawCircle(cx, cy, r - 1.5f, ringPaint)

        if (scanning && holdProgress <= 0.01f) {
            val arcRect = RectF(3f, 3f, width - 3f, height - 3f)
            canvas.drawArc(arcRect, orbitDeg, 78f, false, orbitPaint)
        }

        if (holdProgress > 0.01f) {
            val arcRect = RectF(4f, 4f, width - 4f, height - 4f)
            canvas.drawArc(arcRect, -90f, 360f * holdProgress, false, holdPaint)
        }
    }
}

private class PurpleMoveOverlayView(context: Context) : View(context) {
    private var board: DetectedBoard? = null
    private var fromSq: String? = null
    private var toSq: String? = null
    private var enabledFlag = true
    private var opacity = 0.94f
    private var pulsePhase = 0f

    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3.5f
    }
    private val pathBoxFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val pathBoxStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.6f
    }
    private val originFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val originStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4.5f
    }
    private val destFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val destStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4.5f
    }
    private val destInnerStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.2f
    }
    private val reticlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3.4f
        strokeCap = Paint.Cap.ROUND
    }
    private val trailPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 7f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        pathEffect = DashPathEffect(floatArrayOf(16f, 12f), 0f)
    }
    private val headPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

    private val pulseTick = object : Runnable {
        override fun run() {
            if (!enabledFlag || board == null || fromSq == null || toSq == null) return
            pulsePhase = (pulsePhase + 0.14f) % (Math.PI.toFloat() * 2f)
            invalidate()
            postDelayed(this, 60L)
        }
    }

    fun updateOverlay(
        detectedBoard: DetectedBoard?,
        from: String?,
        to: String?,
        enabled: Boolean,
        overlayOpacity: Float
    ) {
        board = detectedBoard
        fromSq = from
        toSq = to
        enabledFlag = enabled
        opacity = overlayOpacity.coerceIn(0.25f, 1.0f)
        removeCallbacks(pulseTick)
        if (enabled && detectedBoard != null && !from.isNullOrBlank() && !to.isNullOrBlank()) {
            post(pulseTick)
        }
        invalidate()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        removeCallbacks(pulseTick)
    }

    private val viewScreenLoc = IntArray(2)

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (!enabledFlag) return
        val b = board ?: return
        val a = (opacity * 255).toInt().coerceIn(45, 255)
        val pulse = 0.85f + 0.15f * sin(pulsePhase)

        // Translate physical MediaProjection display coordinates into this overlay view's exact origin
        getLocationOnScreen(viewScreenLoc)
        val saveCount = canvas.save()
        canvas.translate(-viewScreenLoc[0].toFloat(), -viewScreenLoc[1].toFloat())

        try {
            borderPaint.color = Color.argb((a * 0.45f).toInt(), 168, 85, 247)
            canvas.drawRect(b.bounds, borderPaint)

            val f = fromSq ?: return
            val t = toSq ?: return
            val fromCoord = parseCoord(f) ?: return
            val toCoord = parseCoord(t) ?: return
            val fromRect = squareRect(b, f) ?: return
            val toRect = squareRect(b, t) ?: return

        // LAYER 1: MOVEMENT PATH — aligned purple light boxes (straight, diagonal, and knight L-path)
        val intermediates = computeIntermediateSquares(fromCoord, toCoord)
        val isKnight = (abs(toCoord.first - fromCoord.first) == 2 && abs(toCoord.second - fromCoord.second) == 1) ||
            (abs(toCoord.first - fromCoord.first) == 1 && abs(toCoord.second - fromCoord.second) == 2)

        for ((idx, sq) in intermediates.withIndex()) {
            val r = coordToRect(b, sq.first, sq.second)
            val inset = r.width() * 0.06f
            val box = RectF(r.left + inset, r.top + inset, r.right - inset, r.bottom - inset)
            val progress = (idx + 1).toFloat() / (intermediates.size + 1).toFloat()
            val fillA = (a * (0.22f + 0.12f * progress)).toInt().coerceIn(28, 130)
            pathBoxFillPaint.color = Color.argb(fillA, 168, 85, 247)
            pathBoxStrokePaint.color = Color.argb((fillA * 2).coerceAtMost(230), 216, 180, 254)
            canvas.drawRoundRect(box, 10f, 10f, pathBoxFillPaint)
            canvas.drawRoundRect(box, 10f, 10f, pathBoxStrokePaint)
        }

        // Animated connector trail
        val x1 = fromRect.centerX()
        val y1 = fromRect.centerY()
        val x2 = toRect.centerX()
        val y2 = toRect.centerY()
        val path = Path().apply {
            moveTo(x1, y1)
            if (isKnight && intermediates.size == 2) {
                val elbow = coordToRect(b, intermediates[1].first, intermediates[1].second)
                lineTo(elbow.centerX(), elbow.centerY())
            }
            lineTo(x2, y2)
        }
        trailPaint.shader = LinearGradient(
            x1, y1, x2, y2,
            Color.argb((a * 0.92f).toInt(), 243, 232, 255),
            Color.argb((a * 0.85f).toInt(), 168, 85, 247),
            Shader.TileMode.CLAMP
        )
        canvas.drawPath(path, trailPaint)

        val headStartX = if (isKnight && intermediates.size == 2) {
            coordToRect(b, intermediates[1].first, intermediates[1].second).centerX()
        } else x1
        val headStartY = if (isKnight && intermediates.size == 2) {
            coordToRect(b, intermediates[1].first, intermediates[1].second).centerY()
        } else y1
        val angle = atan2((y2 - headStartY).toDouble(), (x2 - headStartX).toDouble())
        val headLen = b.bounds.width() / 22f
        headPaint.color = Color.argb(a, 233, 213, 255)
        val headPath = Path().apply {
            moveTo(x2, y2)
            lineTo((x2 - headLen * cos(angle - Math.PI / 6)).toFloat(), (y2 - headLen * sin(angle - Math.PI / 6)).toFloat())
            lineTo((x2 - headLen * cos(angle + Math.PI / 6)).toFloat(), (y2 - headLen * sin(angle + Math.PI / 6)).toFloat())
            close()
        }
        canvas.drawPath(headPath, headPaint)

        // LAYER 2: DESTINATION SQUARE — darker, deeper, more intense royal purple
        destFillPaint.shader = LinearGradient(
            toRect.left, toRect.top, toRect.right, toRect.bottom,
            intArrayOf(
                Color.argb((a * 0.82f).toInt(), 59, 7, 100),
                Color.argb((a * 0.78f).toInt(), 88, 28, 135),
                Color.argb((a * 0.76f).toInt(), 107, 33, 168)
            ),
            null,
            Shader.TileMode.CLAMP
        )
        destStrokePaint.color = Color.argb(a, 147, 51, 234)
        destInnerStrokePaint.color = Color.argb((a * 0.88f).toInt(), 216, 180, 254)
        canvas.drawRoundRect(toRect, 10f, 10f, destFillPaint)
        canvas.drawRoundRect(toRect, 10f, 10f, destStrokePaint)
        val innerInset = toRect.width() * 0.09f
        canvas.drawRoundRect(
            RectF(toRect.left + innerInset, toRect.top + innerInset, toRect.right - innerInset, toRect.bottom - innerInset),
            7f, 7f, destInnerStrokePaint
        )

        // LAYER 3: STARTING PIECE — bright electric purple animated glow
        val glowAlpha = (a * 0.76f * pulse).toInt().coerceIn(70, 240)
        originFillPaint.shader = RadialGradient(
            fromRect.centerX(),
            fromRect.centerY(),
            fromRect.width() * 0.72f,
            intArrayOf(
                Color.argb((glowAlpha * 0.95f).toInt().coerceAtMost(255), 245, 243, 255),
                Color.argb(glowAlpha, 192, 132, 252),
                Color.argb((glowAlpha * 0.48f).toInt(), 168, 85, 247)
            ),
            floatArrayOf(0f, 0.48f, 1f),
            Shader.TileMode.CLAMP
        )
        originStrokePaint.color = Color.argb((a * pulse).toInt().coerceIn(140, 255), 243, 232, 255)
        canvas.drawRoundRect(fromRect, 12f, 12f, originFillPaint)
        canvas.drawRoundRect(fromRect, 12f, 12f, originStrokePaint)

        reticlePaint.color = Color.argb(a, 255, 255, 255)
        val cl = fromRect.width() * 0.22f
        val pad = fromRect.width() * 0.08f
        val lx = fromRect.left + pad
        val rx = fromRect.right - pad
        val ty = fromRect.top + pad
        val by = fromRect.bottom - pad
        canvas.drawLine(lx, ty + cl, lx, ty, reticlePaint)
        canvas.drawLine(lx, ty, lx + cl, ty, reticlePaint)
        canvas.drawLine(rx - cl, ty, rx, ty, reticlePaint)
        canvas.drawLine(rx, ty, rx, ty + cl, reticlePaint)
        canvas.drawLine(lx, by - cl, lx, by, reticlePaint)
        canvas.drawLine(lx, by, lx + cl, by, reticlePaint)
        canvas.drawLine(rx - cl, by, rx, by, reticlePaint)
        canvas.drawLine(rx, by, rx, by - cl, reticlePaint)
        } finally {
            canvas.restoreToCount(saveCount)
        }
    }

    private fun parseCoord(sq: String): Pair<Int, Int>? {
        if (sq.length != 2) return null
        val fileIdx = sq[0].lowercaseChar() - 'a'
        val rankNum = sq[1] - '0'
        if (fileIdx !in 0..7 || rankNum !in 1..8) return null
        return Pair(8 - rankNum, fileIdx)
    }

    private fun computeIntermediateSquares(from: Pair<Int, Int>, to: Pair<Int, Int>): List<Pair<Int, Int>> {
        val dr = to.first - from.first
        val dc = to.second - from.second
        val absR = abs(dr)
        val absC = abs(dc)
        val result = mutableListOf<Pair<Int, Int>>()
        if (absR == 2 && absC == 1) {
            result.add(Pair(from.first + sign(dr.toDouble()).toInt(), from.second))
            result.add(Pair(to.first, from.second))
        } else if (absR == 1 && absC == 2) {
            result.add(Pair(from.first, from.second + sign(dc.toDouble()).toInt()))
            result.add(Pair(from.first, to.second))
        } else if (dr == 0 || dc == 0 || absR == absC) {
            val steps = max(absR, absC)
            val sr = sign(dr.toDouble()).toInt()
            val sc = sign(dc.toDouble()).toInt()
            for (i in 1 until steps) {
                result.add(Pair(from.first + sr * i, from.second + sc * i))
            }
        }
        return result
    }

    private fun coordToRect(b: DetectedBoard, boardRow: Int, boardCol: Int): RectF {
        val col = if (b.orientation == 'w') boardCol else 7 - boardCol
        val row = if (b.orientation == 'w') boardRow else 7 - boardRow
        val sqW = b.bounds.width() / 8f
        val sqH = b.bounds.height() / 8f
        val left = b.bounds.left + col * sqW
        val top = b.bounds.top + row * sqH
        return RectF(left, top, left + sqW, top + sqH)
    }

    private fun squareRect(b: DetectedBoard, sq: String): RectF? {
        val coord = parseCoord(sq) ?: return null
        return coordToRect(b, coord.first, coord.second)
    }
}
