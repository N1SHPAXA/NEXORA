package com.nexus.brawl

import android.animation.ValueAnimator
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
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

class BrawlOverlayService : Service(), BrawlPanelViewHelper.Callbacks {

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
        private const val CHANNEL_ID = "nexus_brawl_overlay_channel"
        private const val NOTIF_ID = 7071
        private const val HOLD_TO_DEACTIVATE_MS = 5000L
        @Volatile
        var isServiceRunning: Boolean = false
        @Volatile
        var isBubbleVisible: Boolean = false
    }

    private lateinit var windowManager: WindowManager
    private lateinit var prefs: BrawlPrefs
    private lateinit var state: BrawlState
    private lateinit var stockfishBridge: BrawlStockfishBridge
    private val apiClient = BrawlApiClient()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    private var orbView: BrawlOrbView? = null
    private var orbParams: WindowManager.LayoutParams? = null
    private var toastView: TextView? = null
    private var quickMenuContainer: FrameLayout? = null
    private var quickMenuBackdrop: View? = null
    private var panelContainer: FrameLayout? = null
    private var panelParams: WindowManager.LayoutParams? = null
    private var outsideDismissView: View? = null
    private var moveOverlayView: PurpleMoveOverlayView? = null
    private var edgeSnapAnimator: ValueAnimator? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var lastProjCode: Int = Activity.RESULT_CANCELED
    private var lastProjData: Intent? = null
    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            mainHandler.post {
                virtualDisplay?.release()
                virtualDisplay = null
                imageReader?.close()
                imageReader = null
                mediaProjection = null
                if (state.scanning) {
                    stopAutoScanLoop()
                    statusMessage = "Screen capture stopped by system."
                    if (panelOpen) rebuildPanelControls()
                }
            }
        }
    }

    private var bots: List<BrawlBotInfo> = BrawlChessCore.DEFAULT_BOTS

    private var panelOpen = false
    private var activeTab = "analysis"
    private var expandedDrawer = "none"
    private var lastPositionSig: String? = null
    private var lastBoardStatus = "STANDBY"
    private var statusMessage = "Tap SCAN SCREEN or enter a FEN below."
    private var recognitionSource = "On-Device Core"
    private var currentFen = ""
    private var currentOrientation = 'w'
    private var currentTurn = 'w'
    private var currentConfidence = 0
    private var currentLegalMoves = 0
    private var fenError: String? = null
    private var activeSuggestion: BrawlSuggestion? = null
    private var activeBoard: DetectedBoard? = null
    private var scanTimerRunning = false
    private var lastToastSig = ""

    // Panel drag & resize tracking
    private var dragStartX = 0f
    private var dragStartY = 0f
    private var dragOrigX = 0
    private var dragOrigY = 0
    private var resizeStartX = 0f
    private var resizeStartY = 0f
    private var resizeOrigW = 0
    private var resizeOrigH = 0

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    scanTimerRunning = false
                    mainHandler.removeCallbacks(scanRunnable)
                    stockfishBridge.suspend()
                }
                Intent.ACTION_SCREEN_ON -> {
                    if (state.active && state.scanning && !scanTimerRunning) {
                        startAutoScanLoop()
                    }
                }
            }
        }
    }

    private val scanRunnable = object : Runnable {
        override fun run() {
            if (!state.scanning || !state.active) {
                scanTimerRunning = false
                return
            }
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (pm.isInteractive) {
                captureAndAnalyzeOnce(forceRescan = false)
            }
            mainHandler.postDelayed(this, state.timeLoopMs.coerceIn(300L, 5000L))
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        prefs = BrawlPrefs(this)
        state = prefs.load().copy(active = true, floatingLogoEnabled = true)
        prefs.save(state)

        bots = BrawlChessCore.loadBotsFromAssets(this)
        stockfishBridge = BrawlStockfishBridge(this)

        createNotificationChannel()
        startForegroundCompat()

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

        if (state.serverFallbackEnabled) {
            worker.execute {
                val remote = apiClient.fetchBots(state.serverUrl)
                if (remote.size >= 10) {
                    bots = remote
                    mainHandler.post { if (panelOpen) rebuildPanelControls() }
                }
            }
        }
    }

    private fun startForegroundCompat() {
        val notif = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val fgType = if (lastProjData != null) {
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
                dismissQuickMenu(animate = false)
                val targetRoute = intent.getStringExtra(MainActivity.EXTRA_START_ROUTE) ?: "/"
                launchMainNexusApp(targetRoute)
                return START_STICKY
            }
            ACTION_OPEN_PANEL -> {
                restoreFloatingLogo()
                openCompactPanel()
                return START_STICKY
            }
            ACTION_TOGGLE_SCAN -> {
                onToggleScan()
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
        @Suppress("DEPRECATION")
        val resultData: Intent? = intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        if (resultCode == Activity.RESULT_OK && resultData != null) {
            lastProjCode = resultCode
            lastProjData = resultData
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runCatching {
                    startForeground(
                        NOTIF_ID,
                        buildNotification(),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                    )
                }
            }
            setupMediaProjection(resultCode, resultData)
            restoreFloatingLogo()
        }

        if (state.scanning && !scanTimerRunning) {
            startAutoScanLoop()
        }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        repositionOrbForCurrentScreen()
        if (panelOpen) {
            clampPanelLayout()
            rebuildPanelControls()
        }
        if (mediaProjection != null && virtualDisplay != null) {
            recreateOrResizeVirtualDisplay()
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_RUNNING_LOW) {
            stockfishBridge.suspend()
        }
    }

    override fun onDestroy() {
        isServiceRunning = false
        isBubbleVisible = false
        edgeSnapAnimator?.cancel()
        edgeSnapAnimator = null
        super.onDestroy()
        runCatching { unregisterReceiver(screenReceiver) }
        stopAutoScanLoop()
        teardownMediaProjection()
        detachAllOverlays()
        stockfishBridge.destroy()
        worker.shutdownNow()
    }

    private fun getRealMetrics(): DisplayMetrics {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        return metrics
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

    private fun teardownMediaProjection() {
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        runCatching { imageReader?.close() }
        imageReader = null
        runCatching { mediaProjection?.unregisterCallback(projectionCallback) }
        runCatching { mediaProjection?.stop() }
        mediaProjection = null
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
        move: BrawlSuggestion?,
        enabled: Boolean,
        overlayOpacity: Float
    ) {
        if (!enabled || detectedBoard == null || move == null || state.floatingLogoTempHidden) {
            detachMoveOverlay()
            return
        }
        attachPurpleMoveOverlay()
        moveOverlayView?.updateOverlay(detectedBoard, move, enabled, overlayOpacity)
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
                        dismissQuickMenu(animate = false)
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
                        if (panelOpen) minimizePanel() else toggleQuickMenu()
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
        dismissQuickMenu(animate = false)
    }

    private fun toggleQuickMenu() {
        if (quickMenuContainer != null) dismissQuickMenu(animate = true) else openQuickMenu()
    }

    private fun openQuickMenu() {
        if (quickMenuContainer != null || panelOpen) return
        val metrics = getRealMetrics()
        val dp = metrics.density
        val orbLp = orbParams

        val backdrop = View(this).apply {
            setBackgroundColor(Color.argb(72, 2, 4, 12))
            setOnClickListener { dismissQuickMenu(animate = true) }
        }
        val backdropLp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        )
        quickMenuBackdrop = backdrop
        runCatching { windowManager.addView(backdrop, backdropLp) }

        val cardWidth = min((276 * dp).toInt(), (metrics.widthPixels * 0.9f).toInt())
        val container = FrameLayout(this)
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((14 * dp).toInt(), (14 * dp).toInt(), (14 * dp).toInt(), (12 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 22 * dp
                setColor(Color.argb(246, 8, 10, 20))
                setStroke((1.5f * dp).toInt(), Color.argb(185, 139, 92, 246))
            }
            alpha = 0f
            scaleX = 0.86f
            scaleY = 0.86f
        }

        // Header: Official NEXUS logo + live status + minimize + close
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, (10 * dp).toInt())
        }
        val logo = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams((34 * dp).toInt(), (34 * dp).toInt()).apply {
                rightMargin = (10 * dp).toInt()
            }
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleCol.addView(TextView(this).apply {
            text = "NEXUS BRAWL"
            textSize = 14.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
        })
        titleCol.addView(TextView(this).apply {
            text = if (state.scanning) "SCANNING · Live Vision" else "READY · Mini Control"
            textSize = 10f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(if (state.scanning) Color.rgb(110, 231, 183) else Color.rgb(125, 211, 252))
        })
        val minBtn = TextView(this).apply {
            text = "−"
            textSize = 18f
            setTextColor(Color.rgb(203, 213, 225))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams((28 * dp).toInt(), (28 * dp).toInt()).apply {
                rightMargin = (4 * dp).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(Color.argb(40, 148, 163, 184))
            }
            setOnClickListener { dismissQuickMenu(animate = true) }
        }
        val closeX = TextView(this).apply {
            text = "✕"
            textSize = 13.5f
            setTextColor(Color.rgb(148, 163, 184))
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams((28 * dp).toInt(), (28 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 8 * dp
                setColor(Color.argb(40, 148, 163, 184))
            }
            setOnClickListener { dismissQuickMenu(animate = true) }
        }
        header.addView(logo)
        header.addView(titleCol)
        header.addView(minBtn)
        header.addView(closeX)
        card.addView(header)

        // Divider
        card.addView(View(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (1 * dp).toInt().coerceAtLeast(1)
            ).apply {
                bottomMargin = (10 * dp).toInt()
            }
            setBackgroundColor(Color.argb(55, 148, 163, 255))
        })

        // 2x2 Quick Actions Grid (Chess VOID, 25 Bots, Analysis / FEN, Profile / Wallet)
        val gridRow1 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        gridRow1.addView(
            quickTileButton("Chess VOID", "Live Play", Color.rgb(32, 20, 68), Color.rgb(167, 139, 250)) {
                dismissQuickMenu(animate = false)
                launchMainNexusApp("/chess-void")
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = (5 * dp).toInt()
            }
        )
        gridRow1.addView(
            quickTileButton("25 Bots", "AI Arena", Color.rgb(16, 30, 56), Color.rgb(56, 189, 248)) {
                dismissQuickMenu(animate = false)
                launchMainNexusApp("/bots")
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                leftMargin = (5 * dp).toInt()
            }
        )
        card.addView(gridRow1)

        val gridRow2 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (8 * dp).toInt()
            }
        }
        gridRow2.addView(
            quickTileButton("Analysis / FEN", "Stockfish 17.1", Color.rgb(20, 26, 48), Color.rgb(129, 140, 248)) {
                dismissQuickMenu(animate = false)
                openCompactPanel()
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = (5 * dp).toInt()
            }
        )
        gridRow2.addView(
            quickTileButton("Profile / Wallet", "Same Account", Color.rgb(18, 36, 42), Color.rgb(52, 211, 153)) {
                dismissQuickMenu(animate = false)
                launchMainNexusApp("/profile")
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                leftMargin = (5 * dp).toInt()
            }
        )
        card.addView(gridRow2)

        // Live Pause / Scan toggle (only shown when Screen Vision projection is active)
        if (mediaProjection != null) {
            val scanLabel = if (state.scanning) "Pause Live Screen Scan" else "Resume Live Screen Scan"
            val scanBg = if (state.scanning) Color.rgb(22, 62, 52) else Color.rgb(28, 38, 68)
            val scanStroke = if (state.scanning) Color.rgb(52, 211, 153) else Color.rgb(125, 211, 252)
            card.addView(quickMenuButton(scanLabel, scanBg, scanStroke) {
                onToggleScan()
                updateNotification()
                dismissQuickMenu(animate = false)
                openQuickMenu()
            })
        }

        // Primary CTA: Expand Full NEXUS BRAWL
        card.addView(quickMenuButton("Expand Full NEXUS BRAWL", Color.rgb(109, 40, 217), Color.rgb(196, 181, 253)) {
            dismissQuickMenu(animate = false)
            launchMainNexusApp("/")
        })

        // Footer row: Hide Bubble & Disable
        val footerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (8 * dp).toInt()
            }
        }
        footerRow.addView(
            compactFooterButton("Hide Bubble", Color.rgb(24, 30, 48), Color.argb(110, 148, 163, 255)) {
                hideTemporarily()
            },
            LinearLayout.LayoutParams(0, (34 * dp).toInt(), 1f).apply {
                rightMargin = (5 * dp).toInt()
            }
        )
        footerRow.addView(
            compactFooterButton("Disable", Color.rgb(65, 18, 36), Color.argb(145, 244, 63, 94)) {
                dismissQuickMenu(animate = false)
                deactivateCompletely()
            },
            LinearLayout.LayoutParams(0, (34 * dp).toInt(), 1f).apply {
                leftMargin = (5 * dp).toInt()
            }
        )
        card.addView(footerRow)

        container.addView(card, FrameLayout.LayoutParams(cardWidth, FrameLayout.LayoutParams.WRAP_CONTENT))

        val estHeight = if (mediaProjection != null) (348 * dp).toInt() else (302 * dp).toInt()
        val posX = if (orbLp != null && orbLp.x < metrics.widthPixels / 2) {
            (orbLp.x + (10 * dp).toInt()).coerceIn(12, max(12, metrics.widthPixels - cardWidth - 12))
        } else {
            (metrics.widthPixels - cardWidth - (14 * dp).toInt()).coerceAtLeast(12)
        }
        val posY = if (orbLp != null) {
            (orbLp.y - estHeight / 3).coerceIn(
                (40 * dp).toInt(),
                max((40 * dp).toInt(), metrics.heightPixels - estHeight - (56 * dp).toInt())
            )
        } else {
            (metrics.heightPixels - estHeight) / 2
        }

        val lp = WindowManager.LayoutParams(
            cardWidth,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = posX
            y = posY
        }

        quickMenuContainer = container
        runCatching {
            windowManager.addView(container, lp)
            card.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(180L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        }
    }

    private fun dismissQuickMenu(animate: Boolean) {
        val container = quickMenuContainer ?: return
        val backdrop = quickMenuBackdrop
        quickMenuContainer = null
        quickMenuBackdrop = null
        if (animate && container.childCount > 0) {
            val card = container.getChildAt(0)
            card.animate()
                .alpha(0f)
                .scaleX(0.86f)
                .scaleY(0.86f)
                .setDuration(130L)
                .withEndAction {
                    runCatching { windowManager.removeView(container) }
                    backdrop?.let { runCatching { windowManager.removeView(it) } }
                }
                .start()
        } else {
            runCatching { windowManager.removeView(container) }
            backdrop?.let { runCatching { windowManager.removeView(it) } }
        }
    }

    private fun quickTileButton(
        title: String,
        subtitle: String,
        bgColor: Int,
        strokeColor: Int,
        onClick: () -> Unit
    ): LinearLayout {
        val dp = resources.displayMetrics.density
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding((10 * dp).toInt(), (9 * dp).toInt(), (10 * dp).toInt(), (9 * dp).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 13 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), strokeColor)
            }
            addView(TextView(context).apply {
                text = title
                textSize = 11.5f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
                maxLines = 1
            })
            addView(TextView(context).apply {
                text = subtitle
                textSize = 9.5f
                setTextColor(Color.rgb(203, 213, 225))
                maxLines = 1
            })
            setOnClickListener { onClick() }
        }
    }

    private fun compactFooterButton(
        label: String,
        bgColor: Int,
        strokeColor: Int,
        onClick: () -> Unit
    ): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = label
            isAllCaps = false
            gravity = Gravity.CENTER
            textSize = 11f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 0)
            minimumHeight = (34 * dp).toInt()
            background = GradientDrawable().apply {
                cornerRadius = 10 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), strokeColor)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun quickMenuButton(label: String, bgColor: Int, strokeColor: Int, onClick: () -> Unit): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = label
            isAllCaps = false
            gravity = Gravity.CENTER
            textSize = 12f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            minimumHeight = (38 * dp).toInt()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                (38 * dp).toInt()
            ).apply {
                topMargin = (9 * dp).toInt()
            }
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), strokeColor)
            }
            setOnClickListener { onClick() }
        }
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
        dismissQuickMenu(animate = false)
        minimizePanel()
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
                openCompactPanel()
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
        mainHandler.postDelayed({ dismissMiniToast() }, 2700L)
    }

    private fun dismissMiniToast() {
        toastView?.let { runCatching { windowManager.removeView(it) } }
        toastView = null
    }

    private fun toggleCompactPanel() {
        if (panelOpen) minimizePanel() else openCompactPanel()
    }

    private fun openCompactPanel() {
        if (panelOpen) return
        panelOpen = true
        dismissMiniToast()

        val backdrop = View(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setOnClickListener { minimizePanel() }
        }
        val backdropLp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        )
        outsideDismissView = backdrop
        windowManager.addView(backdrop, backdropLp)

        val metrics = getRealMetrics()
        val dp = metrics.density
        val widthPx = min((state.panelWidthDp * dp).toInt(), (metrics.widthPixels * 0.94f).toInt())
        val heightPx = min((state.panelHeightDp * dp).toInt(), (metrics.heightPixels * 0.78f).toInt())

        val container = FrameLayout(this)
        val lp = WindowManager.LayoutParams(
            widthPx,
            heightPx,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = ((metrics.widthPixels - widthPx) / 2).coerceAtLeast(8)
            y = ((metrics.heightPixels - heightPx) / 2).coerceAtLeast(16)
        }

        panelContainer = container
        panelParams = lp
        windowManager.addView(container, lp)
        rebuildPanelControls()
    }

    private fun clampPanelLayout() {
        val lp = panelParams ?: return
        val container = panelContainer ?: return
        val metrics = getRealMetrics()
        val dp = metrics.density
        val minW = (280 * dp).toInt()
        val minH = (340 * dp).toInt()
        val maxW = (metrics.widthPixels * 0.95f).toInt()
        val maxH = (metrics.heightPixels * 0.85f).toInt()
        lp.width = lp.width.coerceIn(minW, max(minW, maxW))
        lp.height = lp.height.coerceIn(minH, max(minH, maxH))
        lp.x = lp.x.coerceIn(8, max(8, metrics.widthPixels - lp.width - 8))
        lp.y = lp.y.coerceIn(8, max(8, metrics.heightPixels - lp.height - 8))
        runCatching { windowManager.updateViewLayout(container, lp) }
    }

    private fun minimizePanel() {
        if (!panelOpen) return
        panelOpen = false
        panelContainer?.let { runCatching { windowManager.removeView(it) } }
        outsideDismissView?.let { runCatching { windowManager.removeView(it) } }
        panelContainer = null
        outsideDismissView = null
        panelParams = null
    }

    private fun rebuildPanelControls() {
        val container = panelContainer ?: return
        val fpEval = BrawlFairPlayGuard.evaluate(
            state = state,
            hasMediaProjection = mediaProjection != null,
            isManualFen = currentFen.isNotEmpty()
        )
        val badgeColor = when {
            fpEval.locked -> Color.rgb(253, 230, 138)
            state.scanning -> Color.rgb(216, 180, 254)
            activeSuggestion != null -> Color.rgb(125, 211, 252)
            else -> Color.rgb(148, 163, 184)
        }
        val ui = BrawlPanelViewHelper.PanelUiState(
            state = state,
            bots = bots,
            activeTab = activeTab,
            expandedDrawer = expandedDrawer,
            statusBadge = if (fpEval.locked) "FAIR-PLAY LOCK" else lastBoardStatus,
            statusColor = badgeColor,
            statusMessage = statusMessage,
            recognitionSource = recognitionSource,
            currentFen = currentFen,
            orientation = currentOrientation,
            turn = currentTurn,
            confidence = currentConfidence,
            legalMovesCount = currentLegalMoves,
            fenError = fenError,
            suggestion = activeSuggestion,
            fairPlay = fpEval
        )
        BrawlPanelViewHelper.buildPanelContent(this, container, ui, this)
    }

    // --- BrawlPanelViewHelper.Callbacks ---
    override fun onMinimize() = minimizePanel()
    override fun onDisableService() = deactivateCompletely()
    override fun onSelectTab(tab: String) {
        activeTab = tab
        rebuildPanelControls()
    }
    override fun onToggleDrawer(drawer: String) {
        expandedDrawer = drawer
        rebuildPanelControls()
    }
    override fun onSelectWhichPlay(wp: WhichPlay) {
        state = state.copy(whichPlay = wp)
        prefs.save(state)
        lastPositionSig = null
        if (currentFen.isNotEmpty()) {
            val parts = currentFen.split(Regex("\\s+")).toMutableList()
            if (parts.size >= 4 && wp != WhichPlay.AUTO_SIDE) {
                parts[1] = if (wp == WhichPlay.WHICH_BLACK) "b" else "w"
                runManualAnalysis(parts.joinToString(" "))
                return
            }
        }
        rebuildPanelControls()
    }
    override fun onToggleScan() {
        if (state.scanning) stopAutoScanLoop() else startAutoScanLoop()
        orbView?.setScanning(state.scanning)
        updateNotification()
        rebuildPanelControls()
    }
    override fun onAnalyzeOnce() {
        captureAndAnalyzeOnce(forceRescan = true)
    }
    override fun onRunManualFen(fen: String) {
        fenError = null
        runManualAnalysis(fen)
    }
    override fun onRequestFenFocus(editText: EditText, focused: Boolean) {
        val lp = panelParams ?: return
        val container = panelContainer ?: return
        lp.flags = if (focused) {
            lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
        } else {
            lp.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        }
        runCatching { windowManager.updateViewLayout(container, lp) }
        if (focused) editText.requestFocus()
    }
    override fun onSelectBot(botId: String) {
        state = state.copy(botId = botId)
        expandedDrawer = "none"
        prefs.save(state)
        lastPositionSig = null
        if (currentFen.isNotEmpty()) analyzeValidFenAsync(currentFen, null)
        else rebuildPanelControls()
    }
    override fun onSelectPersonality(personality: String) {
        state = state.copy(personality = personality)
        prefs.save(state)
        lastPositionSig = null
        if (currentFen.isNotEmpty()) analyzeValidFenAsync(currentFen, null)
        else rebuildPanelControls()
    }
    override fun onSelectTimeLoop(ms: Long) {
        state = state.copy(timeLoopMs = ms)
        prefs.save(state)
        rebuildPanelControls()
    }
    override fun onSelectFairPlayContext(ctx: String) {
        state = state.copy(fairPlayContext = ctx)
        prefs.save(state)
        if (ctx == "pvp_live") {
            activeSuggestion = null
            lastBoardStatus = "FAIR-PLAY LOCK"
            updateMoveOverlaySafely(null, null, state.overlayEnabled, state.overlayOpacity)
        } else if (currentFen.isNotEmpty()) {
            analyzeValidFenAsync(currentFen, activeBoard)
        }
        rebuildPanelControls()
    }
    override fun onToggleOverlayEnabled(enabled: Boolean) {
        state = state.copy(overlayEnabled = enabled)
        prefs.save(state)
        updateMoveOverlaySafely(activeBoard, activeSuggestion, state.overlayEnabled, state.overlayOpacity)
    }
    override fun onChangeOverlayOpacity(opacity: Float) {
        state = state.copy(overlayOpacity = opacity)
        prefs.save(state)
        updateMoveOverlaySafely(activeBoard, activeSuggestion, state.overlayEnabled, state.overlayOpacity)
    }
    override fun onToggleStrictFairPlay(strict: Boolean) {
        state = state.copy(strictFairPlay = strict)
        prefs.save(state)
        rebuildPanelControls()
    }
    override fun onToggleServerFallback(enabled: Boolean) {
        state = state.copy(serverFallbackEnabled = enabled)
        prefs.save(state)
        rebuildPanelControls()
    }
    override fun onPanelDrag(action: Int, rawX: Float, rawY: Float): Boolean {
        val lp = panelParams ?: return false
        val container = panelContainer ?: return false
        when (action) {
            MotionEvent.ACTION_DOWN -> {
                dragStartX = rawX; dragStartY = rawY
                dragOrigX = lp.x; dragOrigY = lp.y
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                lp.x = dragOrigX + (rawX - dragStartX).toInt()
                lp.y = dragOrigY + (rawY - dragStartY).toInt()
                clampPanelLayout()
                return true
            }
        }
        return false
    }
    override fun onPanelResize(action: Int, rawX: Float, rawY: Float): Boolean {
        val lp = panelParams ?: return false
        val metrics = getRealMetrics()
        val dp = metrics.density
        when (action) {
            MotionEvent.ACTION_DOWN -> {
                resizeStartX = rawX; resizeStartY = rawY
                resizeOrigW = lp.width; resizeOrigH = lp.height
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                lp.width = resizeOrigW + (rawX - resizeStartX).toInt()
                lp.height = resizeOrigH + (rawY - resizeStartY).toInt()
                clampPanelLayout()
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                val wDp = (lp.width / dp).toInt()
                val hDp = (lp.height / dp).toInt()
                state = state.copy(panelWidthDp = wDp, panelHeightDp = hDp)
                prefs.savePanelSize(wDp, hDp)
                return true
            }
        }
        return false
    }

    private fun startAutoScanLoop() {
        val fp = BrawlFairPlayGuard.evaluate(state, mediaProjection != null, isManualFen = false)
        if (fp.needsConsent) {
            state = state.copy(scanning = false)
            prefs.save(state)
            lastBoardStatus = "CONSENT REQUIRED"
            statusMessage = fp.reason ?: "Open NEXUS BRAWL app to grant Screen Capture permission."
            return
        }
        state = state.copy(scanning = true)
        prefs.save(state)
        lastBoardStatus = if (fp.locked) "FAIR-PLAY LOCK" else "SCANNING"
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
        stockfishBridge.stop()
        stockfishBridge.suspend()
        activeSuggestion = null
        activeBoard = null
        lastPositionSig = null
        lastBoardStatus = "STANDBY"
        updateMoveOverlaySafely(null, null, state.overlayEnabled, state.overlayOpacity)
    }

    private fun runManualAnalysis(rawFen: String) {
        val v = BrawlChessCore.validateFen(rawFen)
        if (!v.valid || v.fen == null) {
            fenError = v.reason ?: "Invalid FEN string."
            rebuildPanelControls()
            return
        }
        fenError = null
        currentFen = v.fen
        currentTurn = v.turn
        currentLegalMoves = v.legalMovesCount
        currentConfidence = 100
        recognitionSource = "Manual FEN"
        activeBoard = null
        updateMoveOverlaySafely(null, null, state.overlayEnabled, state.overlayOpacity)
        analyzeValidFenAsync(v.fen, null)
    }

    private fun analyzeValidFenAsync(fen: String, board: DetectedBoard?) {
        val fp = BrawlFairPlayGuard.evaluate(
            state = state,
            hasMediaProjection = mediaProjection != null,
            isManualFen = board == null
        )
        if (fp.locked) {
            activeSuggestion = null
            lastBoardStatus = "FAIR-PLAY LOCK"
            statusMessage = fp.reason ?: "Paused under Fair-Play."
            updateMoveOverlaySafely(null, null, state.overlayEnabled, state.overlayOpacity)
            if (panelOpen) rebuildPanelControls()
            return
        }

        val bot = bots.firstOrNull { it.id == state.botId } ?: bots.first()
        val sig = "$fen|${bot.id}|${state.personality}"
        lastPositionSig = sig
        lastBoardStatus = "ANALYZING"
        if (panelOpen) rebuildPanelControls()

        worker.execute {
            var suggestion = stockfishBridge.analyzeBlocking(
                fen = fen,
                bot = bot,
                personality = state.personality,
                movetimeMs = (state.timeLoopMs - 140L).coerceIn(300L, 2500L)
            )
            if (suggestion == null && state.serverFallbackEnabled) {
                val sideHint = when (state.whichPlay) {
                    WhichPlay.WHICH_WHITE -> "white"
                    WhichPlay.WHICH_BLACK -> "black"
                    WhichPlay.AUTO_SIDE -> "auto"
                }
                suggestion = apiClient.requestSuggestion(
                    baseUrl = state.serverUrl,
                    fen = fen,
                    botId = bot.id,
                    personality = state.personality,
                    sideHint = sideHint
                )
            }

            mainHandler.post {
                activeBoard = board
                activeSuggestion = suggestion
                lastBoardStatus = if (suggestion != null) {
                    "LOCKED · ${suggestion.san}"
                } else {
                    "NO MOVE"
                }
                if (suggestion != null) {
                    statusMessage = suggestion.explanation
                    val toastKey = "$fen|${suggestion.uci}|${bot.id}"
                    if (!panelOpen && toastKey != lastToastSig) {
                        lastToastSig = toastKey
                        showMiniToast("${suggestion.san}  ${suggestion.from}→${suggestion.to}  ${suggestion.evaluationText}")
                    }
                }
                updateMoveOverlaySafely(board, suggestion, state.overlayEnabled, state.overlayOpacity)
                if (panelOpen) rebuildPanelControls()
            }
        }
    }

    private fun captureAndAnalyzeOnce(forceRescan: Boolean) {
        val fp = BrawlFairPlayGuard.evaluate(state, mediaProjection != null, isManualFen = false)
        if (!fp.allowed) {
            lastBoardStatus = if (fp.locked) "FAIR-PLAY LOCK" else "CONSENT REQUIRED"
            statusMessage = fp.reason ?: "Capture paused."
            updateMoveOverlaySafely(null, null, state.overlayEnabled, state.overlayOpacity)
            if (panelOpen) rebuildPanelControls()
            return
        }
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

            worker.execute {
                val res = BrawlBoardVision.detectBoard(cropped, state.whichPlay)
                cropped.recycle()
                val detected = res.board
                if (!res.found || detected == null) {
                    mainHandler.post {
                        lastBoardStatus = if (res.found) "UNCERTAIN" else "NO BOARD"
                        statusMessage = res.reason ?: "No chessboard detected on screen."
                        currentConfidence = res.confidence
                        activeSuggestion = null
                        activeBoard = null
                        updateMoveOverlaySafely(null, null, state.overlayEnabled, state.overlayOpacity)
                        if (panelOpen) rebuildPanelControls()
                    }
                    return@execute
                }

                val screenBounds = RectF(
                    detected.bounds.left * scaleX,
                    detected.bounds.top * scaleY,
                    detected.bounds.right * scaleX,
                    detected.bounds.bottom * scaleY
                )
                val scaledBoard = detected.copy(bounds = screenBounds)
                val fullSig = "${scaledBoard.positionSignature}|${state.botId}|${state.personality}"
                if (!forceRescan && fullSig == lastPositionSig && activeSuggestion != null) {
                    mainHandler.post {
                        activeBoard = scaledBoard
                        updateMoveOverlaySafely(scaledBoard, activeSuggestion, state.overlayEnabled, state.overlayOpacity)
                    }
                    return@execute
                }

                mainHandler.post {
                    recognitionSource = "On-Device Screen Vision"
                    currentFen = scaledBoard.fen
                    currentOrientation = scaledBoard.orientation
                    currentTurn = scaledBoard.turn
                    currentConfidence = scaledBoard.confidence
                    currentLegalMoves = scaledBoard.legalMovesCount
                    analyzeValidFenAsync(scaledBoard.fen, scaledBoard)
                }
            }
        } catch (_: Exception) {
            // ignore transient frame read errors
        } finally {
            image.close()
        }
    }

    private fun deactivateCompletely() {
        stopAutoScanLoop()
        state = state.copy(active = false, scanning = false, floatingLogoEnabled = false, floatingLogoTempHidden = false)
        prefs.save(state)
        dismissQuickMenu(animate = false)
        dismissMiniToast()
        detachAllOverlays()
        isBubbleVisible = false
        isServiceRunning = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun detachAllOverlays() {
        dismissQuickMenu(animate = false)
        minimizePanel()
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
        val openAppIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_OPEN_NEXUS }
        val openAppPi = PendingIntent.getService(
            this, 0, openAppIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val disableIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_DISABLE }
        val disablePi = PendingIntent.getService(
            this, 2, disableIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_nexus_brawl)
            .setContentIntent(openAppPi)
            .setOngoing(true)

        if (state.floatingLogoTempHidden) {
            val restoreIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_RESTORE }
            val restorePi = PendingIntent.getService(
                this, 3, restoreIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder
                .setContentTitle("NEXUS Floating Logo Hidden")
                .setContentText("Temporarily hidden · Tap Restore Logo to show it again")
                .addAction(android.R.drawable.ic_menu_view, "Restore Logo", restorePi)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disable", disablePi)
        } else {
            val hideIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_HIDE_TEMP }
            val hidePi = PendingIntent.getService(
                this, 4, hideIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder
                .setContentTitle("NEXUS Floating Logo Active")
                .setContentText(if (state.scanning) "Auto-scan active · Tap to open NEXUS" else "Floating over apps · Drag to move")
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

        // Deep void circular backdrop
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

        // Official NEXUS app icon clipped neatly inside the circular bubble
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

        // Violet / cyan luminous outer rim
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
    private var suggestion: BrawlSuggestion? = null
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
        move: BrawlSuggestion?,
        enabled: Boolean,
        overlayOpacity: Float
    ) {
        board = detectedBoard
        suggestion = move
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

        val move = suggestion ?: return
        val fromRect = squareRect(b, move.from) ?: return
        val toRect = squareRect(b, move.to) ?: return

        // Layer 1: Light purple travel arrow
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

        // Layer 2: Dark purple exact origin square + electric blue corner reticles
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

        // Layer 3: Luminous purple destination square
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
