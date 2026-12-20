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
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.Executors
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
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
        private const val CHANNEL_ID = "nexus_brawl_overlay_channel"
        private const val NOTIF_ID = 7071
        private const val HOLD_TO_DEACTIVATE_MS = 5000L
        private const val PANEL_WIDTH_DP = 344
        private const val DEFAULT_PANEL_HEIGHT_DP = 390
        private const val MIN_PANEL_HEIGHT_DP = 220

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
                svc.state = svc.state.copy(
                    botId = newState.botId,
                    personality = newState.personality,
                    whichPlay = newState.whichPlay,
                    responseDelayMs = BrawlPrefs.snapResponseDelayMs(newState.responseDelayMs),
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
    private var edgeSnapAnimator: ValueAnimator? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            mainHandler.post {
                releaseCaptureResourcesOnly()
                if (state.scanning) {
                    stopAutoScanLoop()
                    pushBoardResultToWeb(
                        JSONObject().apply {
                            put("found", false)
                            put("scanning", false)
                            put("hasPermission", false)
                            put("reason", "Screen capture stopped by Android. Tap Scan to resume.")
                        }
                    )
                }
            }
        }
    }

    private var panelOpen = false
    private var webViewReady = false
    private var scanTimerRunning = false
    private var activeBoard: DetectedBoard? = null
    private var activeOverlayFrom: String? = null
    private var activeOverlayTo: String? = null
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

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    scanTimerRunning = false
                    mainHandler.removeCallbacks(scanRunnable)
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
            }
            mainHandler.postDelayed(this, state.timeLoopMs.coerceIn(300L, 5000L))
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
            mainHandler.post { stopAutoScanLoop() }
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

                    if (from.length == 2 && to.length == 2) {
                        activeOverlayFrom = from
                        activeOverlayTo = to
                        updateMoveOverlaySafely(
                            activeBoard,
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
        fun getFloatingState(): String {
            val saved = prefs.load()
            return JSONObject().apply {
                put("selectedBotId", saved.botId)
                put("personality", saved.personality)
                put("whichPlay", saved.whichPlay.name)
                put("responseDelayMs", BrawlPrefs.snapResponseDelayMs(saved.responseDelayMs))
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
                    val nextBotId = if (obj.has("selectedBotId")) {
                        obj.optString("selectedBotId", cur.botId).ifBlank { cur.botId }
                    } else cur.botId
                    val nextPersonality = if (obj.has("personality")) {
                        obj.optString("personality", cur.personality).ifBlank { cur.personality }
                    } else cur.personality
                    val nextWhich = if (obj.has("whichPlay")) {
                        when (obj.optString("whichPlay").lowercase()) {
                            "w", "white", "which_white" -> WhichPlay.WHICH_WHITE
                            "b", "black", "which_black" -> WhichPlay.WHICH_BLACK
                            "auto", "auto_side" -> WhichPlay.AUTO_SIDE
                            else -> cur.whichPlay
                        }
                    } else cur.whichPlay
                    val nextDelay = if (obj.has("responseDelayMs")) {
                        BrawlPrefs.snapResponseDelayMs(obj.optLong("responseDelayMs", cur.responseDelayMs))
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
                return START_STICKY
            }
            ACTION_TOGGLE_SCAN -> {
                if (state.scanning) stopAutoScanLoop() else handleStartScanRequest()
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

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val autoScanOnce = intent?.getBooleanExtra(EXTRA_AUTO_SCAN_ONCE, false) == true
        @Suppress("DEPRECATION")
        val resultData: Intent? = intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        if (resultCode == Activity.RESULT_OK && resultData != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runCatching { startForegroundCompat(hasProjection = true) }
            }
            setupMediaProjection(resultCode, resultData)
            restoreFloatingLogo()
            showFloatingPanel()
            if (autoScanOnce) {
                startAutoScanLoop()
                mainHandler.postDelayed({ captureBoardFrameOnce() }, 280L)
            }
        }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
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
        stopAutoScanLoop()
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
            val req = Intent(this, ScreenCaptureRequestActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            runCatching { startActivity(req) }
            return
        }
        startAutoScanLoop()
        captureBoardFrameOnce()
    }

    private fun startAutoScanLoop() {
        if (mediaProjection == null) {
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

    private fun stopAutoScanLoop() {
        state = state.copy(scanning = false)
        prefs.save(state)
        scanTimerRunning = false
        mainHandler.removeCallbacks(scanRunnable)
        teardownMediaProjection()
        activeBoard = null
        activeOverlayFrom = null
        activeOverlayTo = null
        orbView?.setScanning(false)
        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
        updateNotification()
        lastBoardPayloadJson = JSONObject().apply {
            put("found", false)
            put("scanning", false)
            put("hasPermission", false)
            put("reason", "Auto-scan paused. Overlays cleared.")
        }.toString()
        notifyFloatingWebStateSync()
    }

    private fun setupMediaProjection(resultCode: Int, data: Intent) {
        teardownMediaProjection()
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mgr.getMediaProjection(resultCode, data) ?: return
        projection.registerCallback(projectionCallback, mainHandler)
        mediaProjection = projection
        recreateOrResizeVirtualDisplay()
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
                        activeBoard = null
                        activeOverlayFrom = null
                        activeOverlayTo = null
                        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                        val uncertain = res.found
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
                                        res.reason ?: "Board detection is uncertain. Align the chessboard clearly and retry."
                                    } else {
                                        "No chessboard detected. Open a chessboard and try again."
                                    }
                                )
                            }
                        )
                        return@post
                    }

                    val screenBounds = RectF(
                        detected.bounds.left * scaleX,
                        detected.bounds.top * scaleY,
                        detected.bounds.right * scaleX,
                        detected.bounds.bottom * scaleY
                    )
                    val scaledBoard = detected.copy(bounds = screenBounds)
                    activeBoard = scaledBoard
                    updateMoveOverlaySafely(
                        scaledBoard,
                        activeOverlayFrom,
                        activeOverlayTo,
                        state.overlayEnabled,
                        state.overlayOpacity
                    )

                    val isUncertain = scaledBoard.confidence < 78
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

        val container = FrameLayout(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
        }

        val wv = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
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

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (uri.scheme.equals("https", ignoreCase = true) &&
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
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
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
        wv.loadUrl(NexusAssetServer.FLOATING_BRAWL_URL)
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
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        )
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
                    deactivateCompletely()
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
    }

    private fun restoreFloatingLogo() {
        state = state.copy(active = true, floatingLogoEnabled = true, floatingLogoTempHidden = false)
        prefs.save(state)
        if (orbView == null && Settings.canDrawOverlays(this)) {
            attachFloatingOrb()
        }
        updateNotification()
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

    private fun deactivateCompletely() {
        stopAutoScanLoop()
        state = state.copy(active = false, scanning = false, floatingLogoEnabled = false, floatingLogoTempHidden = false)
        prefs.save(state)
        dismissMiniToast()
        detachAllOverlays(destroyWebView = true)
        isBubbleVisible = false
        isServiceRunning = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun detachAllOverlays(destroyWebView: Boolean) {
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
    private var opacity = 0.92f

    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4f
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
    private val reticlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
        strokeCap = Paint.Cap.ROUND
    }
    private val trailPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 10f
        strokeCap = Paint.Cap.ROUND
        pathEffect = DashPathEffect(floatArrayOf(18f, 12f), 0f)
    }
    private val headPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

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
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (!enabledFlag) return
        val b = board ?: return
        val a = (opacity * 255).toInt().coerceIn(40, 255)

        borderPaint.color = Color.argb((a * 0.55f).toInt(), 168, 85, 247)
        canvas.drawRect(b.bounds, borderPaint)

        val f = fromSq ?: return
        val t = toSq ?: return
        val fromRect = squareRect(b, f) ?: return
        val toRect = squareRect(b, t) ?: return

        val x1 = fromRect.centerX()
        val y1 = fromRect.centerY()
        val x2 = toRect.centerX()
        val y2 = toRect.centerY()
        trailPaint.shader = LinearGradient(
            x1, y1, x2, y2,
            Color.argb((a * 0.78f).toInt(), 192, 132, 252),
            Color.argb(a, 243, 232, 255),
            Shader.TileMode.CLAMP
        )
        canvas.drawLine(x1, y1, x2, y2, trailPaint)

        val angle = atan2((y2 - y1).toDouble(), (x2 - x1).toDouble())
        val headLen = b.bounds.width() / 20f
        headPaint.color = Color.argb(a, 243, 232, 255)
        val headPath = Path().apply {
            moveTo(x2, y2)
            lineTo((x2 - headLen * cos(angle - Math.PI / 6)).toFloat(), (y2 - headLen * sin(angle - Math.PI / 6)).toFloat())
            lineTo((x2 - headLen * cos(angle + Math.PI / 6)).toFloat(), (y2 - headLen * sin(angle + Math.PI / 6)).toFloat())
            close()
        }
        canvas.drawPath(headPath, headPaint)

        originFillPaint.color = Color.argb((a * 0.56f).toInt(), 88, 28, 135)
        originStrokePaint.color = Color.argb(a, 147, 51, 234)
        canvas.drawRoundRect(fromRect, 10f, 10f, originFillPaint)
        canvas.drawRoundRect(fromRect, 10f, 10f, originStrokePaint)

        reticlePaint.color = Color.argb(a, 56, 189, 248)
        val cl = fromRect.width() * 0.24f
        canvas.drawLine(fromRect.left, fromRect.top + cl, fromRect.left, fromRect.top, reticlePaint)
        canvas.drawLine(fromRect.left, fromRect.top, fromRect.left + cl, fromRect.top, reticlePaint)
        canvas.drawLine(fromRect.right - cl, fromRect.top, fromRect.right, fromRect.top, reticlePaint)
        canvas.drawLine(fromRect.right, fromRect.top, fromRect.right, fromRect.top + cl, reticlePaint)

        destFillPaint.color = Color.argb((a * 0.52f).toInt(), 192, 132, 252)
        destStrokePaint.color = Color.argb(a, 233, 213, 255)
        canvas.drawRoundRect(toRect, 12f, 12f, destFillPaint)
        canvas.drawRoundRect(toRect, 12f, 12f, destStrokePaint)
    }

    private fun squareRect(b: DetectedBoard, sq: String): RectF? {
        if (sq.length != 2) return null
        val fileIdx = sq[0].lowercaseChar() - 'a'
        val rankNum = sq[1] - '0'
        if (fileIdx !in 0..7 || rankNum !in 1..8) return null
        val col = if (b.orientation == 'w') fileIdx else 7 - fileIdx
        val row = if (b.orientation == 'w') 8 - rankNum else rankNum - 1
        val sqSize = b.bounds.width() / 8f
        val left = b.bounds.left + col * sqSize
        val top = b.bounds.top + row * sqSize
        return RectF(left, top, left + sqSize, top + sqSize)
    }
}
