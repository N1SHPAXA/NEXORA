package com.nexus.brawl

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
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
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

class BrawlOverlayService : Service() {

    companion object {
        const val ACTION_START = "com.nexus.brawl.START"
        const val ACTION_DISABLE = "com.nexus.brawl.DISABLE"
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_RESULT_DATA = "resultData"
        private const val CHANNEL_ID = "nexus_brawl_overlay_channel"
        private const val NOTIF_ID = 7071
        private const val HOLD_TO_DEACTIVATE_MS = 5000L
    }

    private lateinit var windowManager: WindowManager
    private lateinit var prefs: BrawlPrefs
    private lateinit var state: BrawlState
    private val apiClient = BrawlApiClient()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    private var orbView: BrawlOrbView? = null
    private var orbParams: WindowManager.LayoutParams? = null
    private var panelView: LinearLayout? = null
    private var panelParams: WindowManager.LayoutParams? = null
    private var outsideDismissView: View? = null
    private var moveOverlayView: PurpleMoveOverlayView? = null

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    private var bots: List<BrawlBotInfo> = listOf(
        BrawlBotInfo("nexus-tactician", "Tactician", 2150, "Aggressive"),
        BrawlBotInfo("nexus-balanced", "Balanced", 1850, "Universal"),
        BrawlBotInfo("nexus-gm", "Grandmaster", 2500, "Deep Positional")
    )

    private var panelOpen = false
    private var lastPositionSig: String? = null
    private var lastBoardStatus = "STANDBY"
    private var activeSuggestion: BrawlSuggestion? = null
    private var activeBoard: DetectedBoard? = null
    private var scanTimerRunning = false

    private val scanRunnable = object : Runnable {
        override fun run() {
            if (!state.scanning || !state.active) {
                scanTimerRunning = false
                return
            }
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (pm.isInteractive) {
                captureAndAnalyzeOnce()
            }
            mainHandler.postDelayed(this, state.timeLoopMs.coerceIn(400L, 4000L))
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        prefs = BrawlPrefs(this)
        state = prefs.load().copy(active = true)
        prefs.save(state)
        createNotificationChannel()
        startForeground(NOTIF_ID, buildNotification())
        attachPurpleMoveOverlay()
        attachFloatingOrb()
        worker.execute {
            bots = apiClient.fetchBots(state.serverUrl)
            mainHandler.post { if (panelOpen) rebuildPanelControls() }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISABLE) {
            deactivateCompletely()
            return START_NOT_STICKY
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        @Suppress("DEPRECATION")
        val resultData: Intent? = intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        if (resultCode == Activity.RESULT_OK && resultData != null) {
            setupMediaProjection(resultCode, resultData)
        }
        if (state.scanning && !scanTimerRunning) {
            startAutoScanLoop()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        super.onDestroy()
        stopAutoScanLoop()
        teardownMediaProjection()
        detachAllOverlays()
        worker.shutdownNow()
    }

    private fun setupMediaProjection(resultCode: Int, data: Intent) {
        teardownMediaProjection()
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mgr.getMediaProjection(resultCode, data) ?: return
        mediaProjection = projection

        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        val w = (metrics.widthPixels / 2).coerceAtLeast(360)
        val h = (metrics.heightPixels / 2).coerceAtLeast(640)
        val dpi = metrics.densityDpi

        imageReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        virtualDisplay = projection.createVirtualDisplay(
            "NexusBrawlVision",
            w,
            h,
            dpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader!!.surface,
            null,
            null
        )
    }

    private fun teardownMediaProjection() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
        mediaProjection?.stop()
        mediaProjection = null
    }

    private fun attachPurpleMoveOverlay() {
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
        windowManager.addView(view, lp)
    }

    private fun attachFloatingOrb() {
        val dp = resources.displayMetrics.density
        val sizePx = (56 * dp).toInt()
        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels

        val initialX = if (state.buttonX >= 0) state.buttonX else screenW - sizePx - (18 * dp).toInt()
        val initialY = if (state.buttonY >= 0) state.buttonY else (screenH * 0.62f).toInt()

        val lp = WindowManager.LayoutParams(
            sizePx,
            sizePx,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = initialX.coerceIn(0, (screenW - sizePx).coerceAtLeast(0))
            y = initialY.coerceIn(0, (screenH - sizePx).coerceAtLeast(0))
        }

        val orb = BrawlOrbView(this)
        orb.setScanning(state.scanning)

        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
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
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = lp.x
                    startY = lp.y
                    moved = false
                    holdStart = System.currentTimeMillis()
                    mainHandler.postDelayed(holdRunnable, 220L)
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
                        val maxW = (resources.displayMetrics.widthPixels - sizePx).coerceAtLeast(0)
                        val maxH = (resources.displayMetrics.heightPixels - sizePx).coerceAtLeast(0)
                        lp.x = (startX + dx.toInt()).coerceIn(0, maxW)
                        lp.y = (startY + dy.toInt()).coerceIn(0, maxH)
                        windowManager.updateViewLayout(orb, lp)
                    }
                    true
                }

                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    mainHandler.removeCallbacks(holdRunnable)
                    orb.setHoldProgress(0f)
                    holdStart = 0L
                    if (moved) {
                        state = state.copy(buttonX = lp.x, buttonY = lp.y)
                        prefs.savePosition(lp.x, lp.y)
                    } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                        toggleCompactPanel()
                    }
                    true
                }

                else -> false
            }
        }

        orbView = orb
        orbParams = lp
        windowManager.addView(orb, lp)
    }

    private fun toggleCompactPanel() {
        if (panelOpen) {
            minimizePanel()
        } else {
            openCompactPanel()
        }
    }

    private fun openCompactPanel() {
        if (panelOpen) return
        panelOpen = true

        // Outside-tap backdrop minimizes panel while preserving auto-scan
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

        val dp = resources.displayMetrics.density
        val panelWidth = (288 * dp).toInt().coerceAtMost((resources.displayMetrics.widthPixels * 0.92f).toInt())
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((14 * dp).toInt(), (14 * dp).toInt(), (14 * dp).toInt(), (14 * dp).toInt())
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 18 * dp
                setColor(Color.argb(242, 11, 8, 18))
                setStroke((1.5f * dp).toInt(), Color.argb(170, 168, 85, 247))
            }
        }

        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels
        val lp = WindowManager.LayoutParams(
            panelWidth,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = ((screenW - panelWidth) / 2).coerceAtLeast((10 * dp).toInt())
            y = (screenH * 0.56f).toInt().coerceAtLeast((40 * dp).toInt())
        }

        panelView = container
        panelParams = lp
        windowManager.addView(container, lp)
        rebuildPanelControls()
    }

    private fun minimizePanel() {
        if (!panelOpen) return
        panelOpen = false
        panelView?.let { runCatching { windowManager.removeView(it) } }
        outsideDismissView?.let { runCatching { windowManager.removeView(it) } }
        panelView = null
        outsideDismissView = null
        panelParams = null
    }

    private fun rebuildPanelControls() {
        val root = panelView ?: return
        root.removeAllViews()
        val dp = resources.displayMetrics.density

        // Header status only (NO minimize / delete / extra buttons)
        val header = TextView(this).apply {
            text = "BRAWL · $lastBoardStatus"
            textSize = 11f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.rgb(216, 180, 254))
            setPadding(0, 0, 0, (10 * dp).toInt())
        }
        root.addView(header)

        // 1. WHICH PLAY?
        root.addView(
            makeControlButton(
                label = "WHICH PLAY?",
                value = when (state.whichPlay) {
                    WhichPlay.WHICH_WHITE -> "WHITE"
                    WhichPlay.WHICH_BLACK -> "BLACK"
                    WhichPlay.AUTO_SIDE -> "AUTO"
                }
            ) {
                val next = when (state.whichPlay) {
                    WhichPlay.AUTO_SIDE -> WhichPlay.WHICH_WHITE
                    WhichPlay.WHICH_WHITE -> WhichPlay.WHICH_BLACK
                    WhichPlay.WHICH_BLACK -> WhichPlay.AUTO_SIDE
                }
                state = state.copy(whichPlay = next)
                prefs.save(state)
                lastPositionSig = null
                rebuildPanelControls()
            }
        )

        // 2. SWITCH (Engine / Bot)
        val activeBot = bots.firstOrNull { it.id == state.botId } ?: bots.first()
        root.addView(
            makeControlButton(
                label = "SWITCH",
                value = "${activeBot.name.uppercase()} (${activeBot.elo})"
            ) {
                val idx = bots.indexOfFirst { it.id == state.botId }
                val nextBot = bots[(idx + 1).coerceAtLeast(0) % bots.size]
                state = state.copy(botId = nextBot.id)
                prefs.save(state)
                lastPositionSig = null
                rebuildPanelControls()
            }
        )

        // 3. TIME LOOP
        root.addView(
            makeControlButton(
                label = "TIME LOOP",
                value = String.format("%.1fs", state.timeLoopMs / 1000f)
            ) {
                val intervals = longArrayOf(500L, 1000L, 1800L, 3000L)
                val idx = intervals.indexOfFirst { it >= state.timeLoopMs }
                val nextMs = intervals[(idx + 1).coerceAtLeast(0) % intervals.size]
                state = state.copy(timeLoopMs = nextMs)
                prefs.save(state)
                rebuildPanelControls()
            }
        )

        // 4. SCAN / STOP
        root.addView(
            makeControlButton(
                label = if (state.scanning) "STOP" else "SCAN",
                value = if (state.scanning) "ACTIVE" else "READY",
                highlight = state.scanning
            ) {
                if (state.scanning) {
                    stopAutoScanLoop()
                } else {
                    startAutoScanLoop()
                }
                orbView?.setScanning(state.scanning)
                rebuildPanelControls()
            }
        )
    }

    private fun makeControlButton(
        label: String,
        value: String,
        highlight: Boolean = false,
        onClick: () -> Unit
    ): LinearLayout {
        val dp = resources.displayMetrics.density
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = (46 * dp).toInt()
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = (8 * dp).toInt()
            }
            layoutParams = lp
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 11 * dp
                setColor(
                    if (highlight) Color.argb(235, 88, 28, 135)
                    else Color.argb(225, 24, 16, 40)
                )
                setStroke(
                    (1 * dp).toInt(),
                    if (highlight) Color.rgb(192, 132, 252) else Color.argb(115, 139, 92, 246)
                )
            }

            val leftText = TextView(this@BrawlOverlayService).apply {
                text = label
                textSize = 12f
                setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            val rightText = TextView(this@BrawlOverlayService).apply {
                text = value
                textSize = 11f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(Color.rgb(216, 180, 254))
            }
            addView(leftText)
            addView(rightText)
            setOnClickListener { onClick() }
        }
    }

    private fun startAutoScanLoop() {
        state = state.copy(scanning = true)
        prefs.save(state)
        lastBoardStatus = if (mediaProjection == null) "GRANT CAPTURE" else "SCANNING"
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
        activeSuggestion = null
        activeBoard = null
        lastPositionSig = null
        lastBoardStatus = "STANDBY"
        moveOverlayView?.updateOverlay(null, null)
    }

    private fun captureAndAnalyzeOnce() {
        val reader = imageReader ?: run {
            lastBoardStatus = "CAPTURE REQUIRED"
            return
        }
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

            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            windowManager.defaultDisplay.getRealMetrics(metrics)
            val scaleX = metrics.widthPixels.toFloat() / cropped.width.toFloat()
            val scaleY = metrics.heightPixels.toFloat() / cropped.height.toFloat()

            worker.execute {
                val detected = BrawlBoardVision.detectBoard(cropped, state.whichPlay)
                cropped.recycle()
                if (detected == null) {
                    mainHandler.post {
                        lastBoardStatus = "BOARD NOT FOUND"
                        activeSuggestion = null
                        activeBoard = null
                        moveOverlayView?.updateOverlay(null, null)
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

                if (scaledBoard.positionSignature == lastPositionSig && activeSuggestion != null) {
                    mainHandler.post {
                        activeBoard = scaledBoard
                        moveOverlayView?.updateOverlay(scaledBoard, activeSuggestion)
                    }
                    return@execute
                }

                lastPositionSig = scaledBoard.positionSignature
                val sideHint = when (state.whichPlay) {
                    WhichPlay.WHICH_WHITE -> "white"
                    WhichPlay.WHICH_BLACK -> "black"
                    WhichPlay.AUTO_SIDE -> "auto"
                }
                val suggestion = apiClient.requestSuggestion(
                    baseUrl = state.serverUrl,
                    fen = scaledBoard.fen,
                    botId = state.botId,
                    sideHint = sideHint
                )
                mainHandler.post {
                    activeBoard = scaledBoard
                    activeSuggestion = suggestion
                    lastBoardStatus = if (suggestion != null) {
                        "LOCKED · ${suggestion.san.ifEmpty { suggestion.uci }}"
                    } else {
                        "BOARD LOCKED"
                    }
                    moveOverlayView?.updateOverlay(scaledBoard, suggestion)
                    if (panelOpen) rebuildPanelControls()
                }
            }
        } catch (_: Exception) {
            image.close()
            return
        }
        image.close()
    }

    private fun deactivateCompletely() {
        stopAutoScanLoop()
        state = state.copy(active = false, scanning = false)
        prefs.save(state)
        detachAllOverlays()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun detachAllOverlays() {
        minimizePanel()
        orbView?.let { runCatching { windowManager.removeView(it) } }
        moveOverlayView?.let { runCatching { windowManager.removeView(it) } }
        orbView = null
        moveOverlayView = null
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

    private fun buildNotification(): Notification {
        val disableIntent = Intent(this, BrawlOverlayService::class.java).apply {
            action = ACTION_DISABLE
        }
        val disablePi = PendingIntent.getService(
            this,
            1,
            disableIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentTitle("NEXUS BRAWL Active")
            .setContentText("Floating assistant ready over Chrome & Chess.com")
            .setOngoing(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disable BRAWL", disablePi)
            .build()
    }
}

private class BrawlOrbView(context: Context) : View(context) {
    private var scanning = false
    private var holdProgress = 0f

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
        color = Color.rgb(168, 85, 247)
    }
    private val glyphPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 5.5f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        color = Color.rgb(245, 243, 255)
    }
    private val holdPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 5f
        strokeCap = Paint.Cap.ROUND
        color = Color.rgb(239, 68, 68)
    }

    fun setScanning(value: Boolean) {
        scanning = value
        invalidate()
    }

    fun setHoldProgress(progress: Float) {
        holdProgress = progress.coerceIn(0f, 1f)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val r = (minOf(width, height) / 2f) - 4f

        bgPaint.shader = RadialGradient(
            cx - r * 0.25f,
            cy - r * 0.3f,
            r * 1.15f,
            intArrayOf(
                if (scanning) Color.rgb(109, 40, 217) else Color.rgb(46, 16, 101),
                Color.rgb(12, 8, 22),
                Color.rgb(4, 3, 9)
            ),
            floatArrayOf(0f, 0.58f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, r, bgPaint)

        ringPaint.color = if (scanning) Color.rgb(216, 180, 254) else Color.rgb(147, 51, 234)
        canvas.drawCircle(cx, cy, r - 1.5f, ringPaint)

        val d = r * 0.42f
        val path = Path().apply {
            moveTo(cx - d * 0.72f, cy + d * 0.75f)
            lineTo(cx - d * 0.72f, cy - d * 0.75f)
            lineTo(cx + d * 0.72f, cy + d * 0.75f)
            lineTo(cx + d * 0.72f, cy - d * 0.75f)
        }
        canvas.drawPath(path, glyphPaint)

        if (holdProgress > 0.01f) {
            val arcRect = RectF(4f, 4f, width - 4f, height - 4f)
            canvas.drawArc(arcRect, -90f, 360f * holdProgress, false, holdPaint)
        }
    }
}

private class PurpleMoveOverlayView(context: Context) : View(context) {
    private var board: DetectedBoard? = null
    private var suggestion: BrawlSuggestion? = null

    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 4f
        color = Color.argb(145, 168, 85, 247)
    }
    private val squarePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(95, 168, 85, 247)
    }
    private val arrowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 11f
        strokeCap = Paint.Cap.ROUND
        color = Color.argb(230, 192, 132, 252)
    }
    private val headPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.rgb(216, 180, 254)
    }

    fun updateOverlay(detectedBoard: DetectedBoard?, move: BrawlSuggestion?) {
        board = detectedBoard
        suggestion = move
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val b = board ?: return
        canvas.drawRect(b.bounds, borderPaint)

        val move = suggestion ?: return
        val fromCenter = squareRect(b, move.from) ?: return
        val toCenter = squareRect(b, move.to) ?: return

        canvas.drawRect(fromCenter, squarePaint)
        canvas.drawRect(toCenter, squarePaint)

        val x1 = fromCenter.centerX()
        val y1 = fromCenter.centerY()
        val x2 = toCenter.centerX()
        val y2 = toCenter.centerY()

        arrowPaint.shader = LinearGradient(
            x1, y1, x2, y2,
            Color.argb(215, 139, 92, 246),
            Color.argb(245, 216, 180, 254),
            Shader.TileMode.CLAMP
        )
        canvas.drawLine(x1, y1, x2, y2, arrowPaint)

        val angle = atan2((y2 - y1).toDouble(), (x2 - x1).toDouble())
        val headLen = b.bounds.width() / 22f
        val headPath = Path().apply {
            moveTo(x2, y2)
            lineTo(
                (x2 - headLen * cos(angle - Math.PI / 6)).toFloat(),
                (y2 - headLen * sin(angle - Math.PI / 6)).toFloat()
            )
            lineTo(
                (x2 - headLen * cos(angle + Math.PI / 6)).toFloat(),
                (y2 - headLen * sin(angle + Math.PI / 6)).toFloat()
            )
            close()
        }
        canvas.drawPath(headPath, headPaint)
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
