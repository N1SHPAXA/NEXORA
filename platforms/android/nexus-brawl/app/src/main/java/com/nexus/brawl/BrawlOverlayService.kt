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
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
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
import androidx.core.content.IntentCompat
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Floating BRAWL Service — hosts the EXACT SAME internal NEXORA BRAWL React interface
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
        const val ACTION_FORCE_RESCAN = "com.nexus.brawl.FORCE_RESCAN"
        const val ACTION_HIDE_TEMP = "com.nexus.brawl.HIDE_TEMP"
        const val ACTION_RESTORE = "com.nexus.brawl.RESTORE"
        const val ACTION_OPEN_NEXUS = "com.nexus.brawl.OPEN_NEXUS"
        const val ACTION_DISABLE = "com.nexus.brawl.DISABLE"
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_RESULT_DATA = "resultData"
        const val EXTRA_AUTO_SCAN_ONCE = "autoScanOnce"
        const val EXTRA_SCAN_CANCELLED = "scanCancelled"
        const val EXTRA_SCAN_REASON = "scanReason"
        private const val TAG = "NexusFloatingBrawl"
        private const val CHANNEL_ID = "nexus_brawl_overlay_channel"
        private const val NOTIF_ID = 7071
        private const val HOLD_TO_DEACTIVATE_MS = 3000L
        private const val CLEAN_HIDE_SETTLE_MS = 48L
        private const val CLEAN_CAPTURE_RETRY_DELAY_MS = 64L
        private const val CLEAN_RECHECK_MIN_MS = 950L
        private const val NATIVE_FALLBACK_DELAY_MS = 4500L
        private const val FRAME_WAIT_WARNING_MS = 1800L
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
        private var projectionAckCallback: ((Boolean, String?) -> Unit)? = null
        @Volatile
        private var instance: BrawlOverlayService? = null

        fun setProjectionAckCallback(cb: (Boolean, String?) -> Unit) {
            projectionAckCallback = cb
        }

        fun clearProjectionAckCallback() {
            projectionAckCallback = null
        }

        fun hasActiveProjection(): Boolean {
            val svc = instance ?: return false
            return svc.mediaProjection != null && svc.virtualDisplay != null
        }

        fun getLiveSnapshotJson(): JSONObject {
            val svc = instance
            return JSONObject().apply {
                put("serviceRunning", isServiceRunning)
                put("bubbleVisible", isBubbleVisible)
                put("hasMediaProjection", svc?.let { it.mediaProjection != null && it.virtualDisplay != null } ?: false)
                put("scanning", svc?.state?.scanning ?: false)
                put("active", svc?.state?.active ?: false)
                val board = svc?.activeBoard
                put("boardDetected", board != null)
                put("boardConfidence", board?.confidence ?: 0)
                put("detectedTurn", board?.turn?.toString() ?: "")
                put("suggestedMoveSan", svc?.activeOverlaySan ?: "")
                put("suggestedPiece", svc?.activeOverlayPiece ?: "")
                put("evalLabel", svc?.activeOverlayEval ?: "")
                val reason = runCatching {
                    svc?.lastBoardPayloadJson?.let { JSONObject(it).optString("reason", "") } ?: ""
                }.getOrDefault("")
                put("lastReason", reason)
            }
        }

        fun reportStageStatus(scanning: Boolean, hasPermission: Boolean, reason: String) {
            val svc = instance ?: return
            svc.mainHandler.post {
                svc.pushBoardResultToWeb(
                    JSONObject().apply {
                        put("found", false)
                        put("scanning", scanning)
                        put("hasPermission", hasPermission)
                        put("reason", reason)
                    }
                )
            }
        }

        fun applyExternalSettings(newState: BrawlState) {
            val svc = instance ?: return
            svc.mainHandler.post {
                if (newState.updatedAtMs > 0L && svc.state.updatedAtMs > 0L && newState.updatedAtMs < svc.state.updatedAtMs) {
                    return@post
                }
                val prevSide = svc.state.whichPlay
                val prevLoopMs = svc.state.timeLoopMs
                val nextSide = svc.prefs.normalizeWhichPlay(newState.whichPlay)
                val nextLoopMs = BrawlPrefs.clampScanIntervalMs(newState.timeLoopMs)
                svc.state = svc.state.copy(
                    sessionId = newState.sessionId.ifBlank { svc.state.sessionId },
                    updatedAtMs = if (newState.updatedAtMs > 0L) newState.updatedAtMs else System.currentTimeMillis(),
                    botId = newState.botId,
                    personality = newState.personality,
                    whichPlay = nextSide,
                    responseDelayMs = BrawlPrefs.clampResponseDelayMs(newState.responseDelayMs),
                    timeLoopMs = nextLoopMs,
                    overlayEnabled = newState.overlayEnabled,
                    overlayOpacity = newState.overlayOpacity.coerceIn(0.25f, 1.0f)
                )
                svc.prefs.save(svc.state)
                if (prevSide != nextSide) {
                    svc.handleSideChanged()
                }
                if (prevLoopMs != nextLoopMs && svc.scanTimerRunning) {
                    svc.rescheduleScanLoop()
                }
                svc.notifyFloatingWebStateSync()
                val curBoard = svc.activeBoard
                val expectedFen = curBoard?.let { svc.normalizedFenForCurrentSide(it.fen) }
                val overlayMatchesBoard =
                    curBoard != null &&
                        expectedFen != null &&
                        !svc.activeOverlayFrom.isNullOrBlank() &&
                        !svc.activeOverlayTo.isNullOrBlank() &&
                        svc.fenKey(svc.activeOverlayFen) != null &&
                        svc.fenKey(svc.activeOverlayFen) == svc.fenKey(expectedFen)
                svc.updateMoveOverlaySafely(
                    if (overlayMatchesBoard) curBoard else null,
                    if (overlayMatchesBoard) svc.activeOverlayFrom else null,
                    if (overlayMatchesBoard) svc.activeOverlayTo else null,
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
    private var orbHoldRunnable: Runnable? = null
    private val dismissMiniToastRunnable = Runnable { dismissMiniToast() }
    private val prewarmPanelRunnable = Runnable {
        if (isServiceRunning && state.active && panelContainer == null) {
            runCatching { ensureFloatingPanelAttached() }
        }
    }
    private val delayedCleanCaptureRunnable = Runnable {
        if (isServiceRunning && state.active && state.scanning && mediaProjection != null) {
            captureBoardFrameOnce(forceClean = true)
        }
    }
    private val delayedCaptureRunnable = Runnable {
        if (isServiceRunning && state.active && state.scanning && mediaProjection != null) {
            captureBoardFrameOnce()
        }
    }
    private val delayedForceRescanRunnable = Runnable {
        if (isServiceRunning && state.active && mediaProjection != null) {
            requestCleanCaptureWithoutOverlay()
        }
    }

    private var mediaProjection: MediaProjection? = null
    private var activeProjectionCallback: MediaProjection.Callback? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null

    private fun createProjectionCallback(target: MediaProjection): MediaProjection.Callback {
        return object : MediaProjection.Callback() {
            override fun onStop() {
                mainHandler.post {
                    // Ignore late callbacks from an older, already-replaced MediaProjection session.
                    if (!isServiceRunning || mediaProjection !== target) return@post
                    releaseCaptureResourcesOnly()
                    clearBoardAndOverlayNow("Screen capture permission ended. Tap Scan to resume.")
                    if (state.active) {
                        runCatching { startForegroundCompat(hasProjection = false) }
                    }
                    if (state.scanning) {
                        stopAutoScanLoop(releaseProjection = false)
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
                    onStateSynced?.invoke()
                }
            }
        }
    }

    private var panelOpen = false
    private var webViewReady = false
    private var scanTimerRunning = false
    private val isFrameProcessing = AtomicBoolean(false)
    private var lastFrameReceivedAtMs = 0L
    private var lastImageTriggerAtMs = 0L
    private var scanStartedAtMs = 0L
    private var lastStageReported = ""
    private var pendingInitialPanelReveal = false
    private val revealPanelFallbackRunnable = Runnable {
        if (pendingInitialPanelReveal) {
            pendingInitialPanelReveal = false
            showFloatingPanel()
        }
    }
    private var activeBoard: DetectedBoard? = null
    private var pendingStableFen: String = ""
    private var pendingStableCount: Int = 0
    private var activeOverlayFen: String? = null
    private var activeOverlayFrom: String? = null
    private var activeOverlayTo: String? = null
    private var activeOverlaySan: String = ""
    private var activeOverlayPiece: String = ""
    private var activeOverlayEval: String = ""
    private var lastSentBoardSig: String = ""
    private var lastBoardPayloadJson: String = JSONObject().apply {
        put("found", false)
        put("scanning", false)
        put("hasPermission", false)
        put("reason", "Tap Scan to detect a chessboard on screen.")
    }.toString()
    private var lastToastSig = ""
    private var lastCleanFrameSig: CleanFrameSignature? = null
    private var lastCleanScanAtMs = 0L
    private var lastOverlayExcludedSquares: Set<Int> = emptySet()
    private var awaitingCleanCapture = false
    private var cleanCaptureRetried = false
    private var lastDisplayW = 0
    private var lastDisplayH = 0
    private var lastDisplayRot = -1
    private val cleanCaptureRunnable = Runnable {
        if (awaitingCleanCapture && state.scanning && state.active && mediaProjection != null) {
            captureBoardFrameOnce(forceClean = true)
        } else {
            awaitingCleanCapture = false
            cleanCaptureRetried = false
            restoreMoveOverlayVisibilityIfActive()
        }
    }
    private var nativeFallbackRunnable: Runnable? = null
    private var pendingAnalysisFenKey: String = ""
    private var lastWebEngineFenKey: String = ""

    private fun sideCharForCurrentPlay(): Char =
        if (state.whichPlay == WhichPlay.WHICH_BLACK) 'b' else 'w'

    private fun normalizedFenForCurrentSide(rawFen: String): String? =
        BrawlChessCore.withTurn(rawFen, sideCharForCurrentPlay())

    private fun fenKey(fen: String?): String? {
        if (fen.isNullOrBlank()) return null
        val parts = fen.trim().split(Regex("\\s+"))
        if (parts.isEmpty() || parts[0].isBlank()) return null
        val turn = parts.getOrNull(1)?.takeIf { it == "w" || it == "b" } ?: return null
        return "${parts[0]} $turn"
    }

    private fun restoreMoveOverlayVisibilityIfActive() {
        val ov = moveOverlayView ?: return
        if (activeOverlayFrom != null && activeOverlayTo != null && activeBoard != null &&
            state.overlayEnabled && !state.floatingLogoTempHidden
        ) {
            if (ov.visibility != View.VISIBLE) ov.visibility = View.VISIBLE
        }
    }

    private fun cancelNativeFallback() {
        nativeFallbackRunnable?.let { mainHandler.removeCallbacks(it) }
        nativeFallbackRunnable = null
    }

    private fun clearOverlayStateOnly() {
        cancelNativeFallback()
        pendingAnalysisFenKey = ""
        activeOverlayFen = null
        activeOverlayFrom = null
        activeOverlayTo = null
        activeOverlaySan = ""
        activeOverlayPiece = ""
        activeOverlayEval = ""
        lastOverlayExcludedSquares = emptySet()
    }

    private fun handleSideChanged() {
        clearOverlayStateOnly()
        lastWebEngineFenKey = ""
        lastSentBoardSig = ""
        val curBoard = activeBoard
        if (curBoard != null) {
            val nextSide = sideCharForCurrentPlay()
            val updatedFen = BrawlChessCore.withTurn(curBoard.fen, nextSide)
            if (updatedFen != null) {
                val updatedBoard = curBoard.copy(fen = updatedFen, turn = nextSide)
                activeBoard = updatedBoard
                val metrics = getRealMetrics()
                pushBoardResultToWeb(
                    JSONObject().apply {
                        put("found", true)
                        put("uncertain", false)
                        put("fen", updatedBoard.fen)
                        put("orientation", updatedBoard.orientation.toString())
                        put("turn", updatedBoard.turn.toString())
                        put("confidence", updatedBoard.confidence)
                        put("legalMovesCount", updatedBoard.legalMovesCount)
                        put("scanning", state.scanning && mediaProjection != null)
                        put("hasPermission", mediaProjection != null)
                        put("rect", JSONObject().apply {
                            put("left", (updatedBoard.bounds.left / metrics.density).toDouble())
                            put("top", (updatedBoard.bounds.top / metrics.density).toDouble())
                            put("width", (updatedBoard.bounds.width() / metrics.density).toDouble())
                            put("height", (updatedBoard.bounds.height() / metrics.density).toDouble())
                        })
                    }
                )
                scheduleNativeFallback(updatedBoard)
            } else {
                clearBoardAndOverlayNow("Position is invalid for ${if (nextSide == 'w') "White" else "Black"} to move.")
            }
        }
        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
        if (state.scanning && mediaProjection != null) {
            mainHandler.postDelayed({ requestCleanCaptureWithoutOverlay() }, 60L)
        }
    }

    private fun computeExcludedVisualSquares(board: DetectedBoard, fromSq: String, toSq: String): Set<Int> {
        fun parse(sq: String): Pair<Int, Int>? {
            if (sq.length < 2) return null
            val col = "abcdefgh".indexOf(sq[0].lowercaseChar())
            val rank = sq[1].digitToIntOrNull() ?: return null
            if (col !in 0..7 || rank !in 1..8) return null
            return Pair(8 - rank, col)
        }
        val out = mutableSetOf<Int>()
        fun addLogical(r: Int, c: Int) {
            if (r !in 0..7 || c !in 0..7) return
            val vr = if (board.orientation == 'b') 7 - r else r
            val vc = if (board.orientation == 'b') 7 - c else c
            out.add(vr * 8 + vc)
        }
        val f = parse(fromSq) ?: return out
        val t = parse(toSq) ?: return out
        addLogical(f.first, f.second)
        addLogical(t.first, t.second)
        val dr = t.first - f.first
        val dc = t.second - f.second
        val isKnight = (abs(dr) == 2 && abs(dc) == 1) || (abs(dr) == 1 && abs(dc) == 2)
        if (!isKnight) {
            val steps = max(abs(dr), abs(dc))
            val sR = if (dr == 0) 0 else if (dr > 0) 1 else -1
            val sC = if (dc == 0) 0 else if (dc > 0) 1 else -1
            for (s in 1 until steps) {
                addLogical(f.first + sR * s, f.second + sC * s)
            }
        }
        return out
    }

    private fun scheduleNativeFallback(board: DetectedBoard) {
        cancelNativeFallback()
        val expectedFen = normalizedFenForCurrentSide(board.fen) ?: return
        val expectedKey = fenKey(expectedFen) ?: return
        if (lastWebEngineFenKey == expectedKey) return
        pendingAnalysisFenKey = expectedKey
        val botId = state.botId
        val personality = state.personality
        val delayMs = if (panelWebView == null || !webViewReady) 0L else NATIVE_FALLBACK_DELAY_MS

        val runnable = Runnable {
            val curBoard = activeBoard ?: return@Runnable
            if (!state.active || !state.scanning) return@Runnable
            val curKey = fenKey(normalizedFenForCurrentSide(curBoard.fen))
            if (curKey != expectedKey || lastWebEngineFenKey == expectedKey) return@Runnable

            worker.execute {
                val res = runCatching {
                    val bots = BrawlChessCore.loadBotsFromAssets(this@BrawlOverlayService)
                    val bot = bots.firstOrNull { it.id == botId }
                        ?: BrawlChessCore.DEFAULT_BOTS.firstOrNull { it.id == "bot_strategist_1800" }
                        ?: bots.first()
                    val raw = BrawlChessCore.evaluateLocally(expectedFen, bot, personality.ifBlank { "balanced" })
                        ?: return@runCatching null
                    BrawlChessCore.enrichSuggestion(expectedFen, raw, bot) to bot
                }.getOrNull() ?: return@execute

                mainHandler.post {
                    val latestBoard = activeBoard ?: return@post
                    if (!state.active || !state.scanning) return@post
                    val latestKey = fenKey(normalizedFenForCurrentSide(latestBoard.fen))
                    if (latestKey != expectedKey || lastWebEngineFenKey == expectedKey) return@post
                    val (enriched, bot) = res
                    applyValidatedMoveOverlay(
                        board = latestBoard,
                        expectedFen = expectedFen,
                        uci = enriched.uci,
                        from = enriched.from,
                        to = enriched.to,
                        san = enriched.san,
                        piece = "",
                        evalLabel = enriched.evaluationText,
                        botId = bot.id,
                        depth = enriched.depth,
                        sourceLabel = "android-kotlin-local"
                    )
                }
            }
        }
        nativeFallbackRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun applyValidatedMoveOverlay(
        board: DetectedBoard,
        expectedFen: String,
        uci: String,
        from: String,
        to: String,
        san: String,
        piece: String,
        evalLabel: String,
        botId: String,
        depth: Int,
        sourceLabel: String
    ): Boolean {
        val validation = BrawlChessCore.validateFen(expectedFen)
        val chessState = validation.state
        if (!validation.valid || chessState == null) {
            clearOverlayStateOnly()
            updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
            return false
        }
        val legalMoves = BrawlChessCore.generateLegalMoves(chessState)
        val matchedMove = legalMoves.firstOrNull { mv ->
            (uci.isNotBlank() && mv.toUci().equals(uci, ignoreCase = true)) ||
                (mv.fromSquare().equals(from, ignoreCase = true) &&
                    mv.toSquare().equals(to, ignoreCase = true))
        }
        if (matchedMove == null) {
            val errDetail = "Illegal move rejected: $from->$to ($uci) for $expectedFen"
            Log.w(TAG, errDetail)
            BrawlScanDiagnostics.update {
                it.copy(
                    engineAnalysisStatus = "Failed: engine returned illegal move",
                    recommendedMoveStatus = "None",
                    lastErrorStage = "move-validation",
                    lastErrorDetail = errDetail
                )
            }
            clearOverlayStateOnly()
            updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
            return false
        }
        val resolvedPiece = piece.ifBlank {
            chessState.board[matchedMove.fr][matchedMove.fc]?.type?.toString() ?: ""
        }
        val resolvedFrom = matchedMove.fromSquare()
        val resolvedTo = matchedMove.toSquare()
        activeOverlayFen = expectedFen
        activeOverlayFrom = resolvedFrom
        activeOverlayTo = resolvedTo
        activeOverlaySan = san
        activeOverlayPiece = resolvedPiece
        activeOverlayEval = evalLabel
        lastOverlayExcludedSquares = computeExcludedVisualSquares(board, resolvedFrom, resolvedTo)
        BrawlScanDiagnostics.logStage(
            "ENGINE_RESPONSE_RECEIVED",
            "${san.ifBlank { matchedMove.toUci() }} ($resolvedFrom->$resolvedTo) $evalLabel via $sourceLabel d=$depth"
        )
        BrawlScanDiagnostics.update {
            it.copy(
                engineAnalysisStatus = "Completed ($sourceLabel, bot=$botId, depth=$depth)",
                recommendedMoveStatus = "${san.ifBlank { matchedMove.toUci() }} ($resolvedFrom→$resolvedTo) $evalLabel".trim()
            )
        }
        updateMoveOverlaySafely(
            board,
            resolvedFrom,
            resolvedTo,
            state.overlayEnabled,
            state.overlayOpacity
        )
        BrawlScanDiagnostics.logStage(
            "MOVE_VISUALIZED",
            "$resolvedFrom->$resolvedTo on (${board.bounds.left.toInt()},${board.bounds.top.toInt()} ${board.bounds.width().toInt()}x${board.bounds.height().toInt()})"
        )
        if (!panelOpen && san.isNotBlank()) {
            val key = "$expectedFen|${matchedMove.toUci()}|$botId"
            if (key != lastToastSig) {
                lastToastSig = key
                showMiniToast("$san  $resolvedFrom→$resolvedTo  $evalLabel".trim())
            }
        }
        return true
    }

    private fun pushStageOnce(stageKey: String, scanning: Boolean, hasPermission: Boolean, reason: String) {
        if (stageKey == lastStageReported) return
        lastStageReported = stageKey
        pushBoardResultToWeb(
            JSONObject().apply {
                put("found", false)
                put("scanning", scanning)
                put("hasPermission", hasPermission)
                put("reason", reason)
            }
        )
    }

    private fun revealPanelIfPending() {
        if (pendingInitialPanelReveal) {
            pendingInitialPanelReveal = false
            mainHandler.removeCallbacks(revealPanelFallbackRunnable)
            showFloatingPanel()
        }
    }

    // Floating WebView window drag state
    private var dragOrigX = 0
    private var dragOrigY = 0

    private fun clearBoardAndOverlayNow(reason: String? = null) {
        mainHandler.removeCallbacks(cleanCaptureRunnable)
        awaitingCleanCapture = false
        activeBoard = null
        pendingStableFen = ""
        pendingStableCount = 0
        clearOverlayStateOnly()
        lastCleanFrameSig = null
        lastCleanScanAtMs = 0L
        lastWebEngineFenKey = ""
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

    private fun rescheduleScanLoop() {
        mainHandler.removeCallbacks(scanRunnable)
        if (scanTimerRunning && state.scanning && state.active && mediaProjection != null) {
            mainHandler.postDelayed(scanRunnable, BrawlPrefs.clampScanIntervalMs(state.timeLoopMs))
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
                val curMetrics = getRealMetrics()
                @Suppress("DEPRECATION")
                val curRot = windowManager.defaultDisplay.rotation
                if (lastDisplayW > 0 && lastDisplayH > 0 &&
                    (curMetrics.widthPixels != lastDisplayW || curMetrics.heightPixels != lastDisplayH || curRot != lastDisplayRot)
                ) {
                    clearBoardAndOverlayNow("Display geometry changed. Re-scanning chessboard...")
                    repositionOrbForCurrentScreen()
                    panelContainer?.let { container ->
                        panelParams?.let { lp ->
                            val density = curMetrics.density.coerceAtLeast(0.5f)
                            lp.width = min((PANEL_WIDTH_DP * density).toInt(), (curMetrics.widthPixels * 0.94f).toInt())
                            clampPanelLayout()
                            runCatching { windowManager.updateViewLayout(container, lp) }
                        }
                    }
                    recreateOrResizeVirtualDisplay()
                }
                if (!awaitingCleanCapture) {
                    captureBoardFrameOnce(forceClean = false)
                }
            } else {
                clearBoardAndOverlayNow()
            }
            val nextDelay = BrawlPrefs.clampScanIntervalMs(state.timeLoopMs)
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
                    clearOverlayStateOnly()
                    updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                    return@post
                }
                runCatching {
                    val obj = JSONObject(json)
                    val from = obj.optString("from", "")
                    val to = obj.optString("to", "")
                    val san = obj.optString("san", "")
                    val piece = obj.optString("piece", "")
                    val evalLabel = obj.optString("evalLabel", "")
                    val fen = obj.optString("fen", "")
                    val uci = obj.optString("uci", "")

                    val curBoard = activeBoard
                    val expectedFen = curBoard?.let { normalizedFenForCurrentSide(it.fen) }
                    val incomingKey = fenKey(fen)
                    val expectedKey = fenKey(expectedFen)
                    // Never anchor a move recommendation onto a missing, blank, or mismatched board/turn position
                    if (curBoard == null || expectedFen == null || expectedKey == null || incomingKey == null || incomingKey != expectedKey) {
                        clearOverlayStateOnly()
                        updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                        return@post
                    }

                    if (from.length == 2 && to.length == 2) {
                        val applied = applyValidatedMoveOverlay(
                            board = curBoard,
                            expectedFen = expectedFen,
                            uci = uci,
                            from = from,
                            to = to,
                            san = san,
                            piece = piece,
                            evalLabel = evalLabel,
                            botId = obj.optString("botId"),
                            depth = obj.optInt("depth"),
                            sourceLabel = "stockfish-wasm"
                        )
                        if (applied) {
                            cancelNativeFallback()
                            lastWebEngineFenKey = expectedKey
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
        fun evaluatePositionNative(fen: String, botId: String, personality: String): String {
            return runCatching {
                val valRes = BrawlChessCore.validateFen(fen)
                val validatedFen = valRes.fen
                if (!valRes.valid || validatedFen == null) {
                    val msg = "Invalid FEN passed to engine: ${valRes.reason}"
                    Log.w(TAG, msg)
                    BrawlScanDiagnostics.update {
                        it.copy(
                            engineAnalysisStatus = "Failed: invalid FEN",
                            lastErrorStage = "engine-native",
                            lastErrorDetail = msg
                        )
                    }
                    return@runCatching ""
                }
                BrawlScanDiagnostics.update {
                    it.copy(engineAnalysisStatus = "Started (android-kotlin-local, bot=$botId)")
                }
                val bots = BrawlChessCore.loadBotsFromAssets(this@BrawlOverlayService)
                val bot = bots.firstOrNull { it.id == botId }
                    ?: BrawlChessCore.DEFAULT_BOTS.firstOrNull { it.id == "bot_strategist_1800" }
                    ?: bots.first()
                val raw = BrawlChessCore.evaluateLocally(validatedFen, bot, personality.ifBlank { "balanced" })
                    ?: return@runCatching ""
                val enriched = BrawlChessCore.enrichSuggestion(validatedFen, raw, bot)
                BrawlScanDiagnostics.update {
                    it.copy(
                        engineAnalysisStatus = "Completed (android-kotlin-local, depth=${enriched.depth})",
                        recommendedMoveStatus = "${enriched.san} (${enriched.from}→${enriched.to}) ${enriched.evaluationText}".trim()
                    )
                }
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
            }.onFailure {
                Log.w(TAG, "evaluatePositionNative failed", it)
                BrawlScanDiagnostics.update { cur ->
                    cur.copy(
                        engineAnalysisStatus = "Failed: ${it.localizedMessage ?: it.javaClass.simpleName}",
                        lastErrorStage = "engine-native",
                        lastErrorDetail = it.localizedMessage ?: it.javaClass.simpleName
                    )
                }
            }.getOrDefault("")
        }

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
                    val prevSide = state.whichPlay
                    val prevLoopMs = state.timeLoopMs
                    val nextLoop = if (obj.has("timeLoopMs")) {
                        BrawlPrefs.clampScanIntervalMs(obj.optLong("timeLoopMs", cur.timeLoopMs))
                    } else BrawlPrefs.clampScanIntervalMs(cur.timeLoopMs)
                    val nextOverlayEnabled = if (obj.has("overlayEnabled")) {
                        obj.optBoolean("overlayEnabled", cur.overlayEnabled)
                    } else cur.overlayEnabled
                    val nextOverlayOpacity = if (obj.has("overlayOpacity")) {
                        obj.optDouble("overlayOpacity", cur.overlayOpacity.toDouble()).toFloat().coerceIn(0.25f, 1.0f)
                    } else cur.overlayOpacity

                    state = cur.copy(
                        sessionId = nextSessionId,
                        updatedAtMs = if (incomingUpdatedAt > 0L) incomingUpdatedAt else System.currentTimeMillis(),
                        active = cur.active,
                        floatingLogoEnabled = cur.floatingLogoEnabled,
                        scanning = if (cur.active) state.scanning else false,
                        botId = nextBotId,
                        personality = nextPersonality,
                        whichPlay = nextWhich,
                        responseDelayMs = nextDelay,
                        timeLoopMs = nextLoop,
                        overlayEnabled = nextOverlayEnabled,
                        overlayOpacity = nextOverlayOpacity
                    )
                    prefs.save(state)
                    if (prevSide != nextWhich) {
                        handleSideChanged()
                    }
                    if (prevLoopMs != nextLoop && scanTimerRunning) {
                        rescheduleScanLoop()
                    }
                    val curBoard = activeBoard
                    val expectedFen = curBoard?.let { normalizedFenForCurrentSide(it.fen) }
                    val overlayValid = curBoard != null && expectedFen != null &&
                        fenKey(activeOverlayFen) != null && fenKey(activeOverlayFen) == fenKey(expectedFen)
                    updateMoveOverlaySafely(
                        if (overlayValid) curBoard else null,
                        if (overlayValid) activeOverlayFrom else null,
                        if (overlayValid) activeOverlayTo else null,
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
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        prefs = BrawlPrefs(this)
        state = prefs.load()

        if (!Settings.canDrawOverlays(this)) {
            isServiceRunning = false
            stopSelf()
            return
        }

        instance = this
        isServiceRunning = true
        state = state.copy(active = true, floatingLogoEnabled = true, scanning = false)
        prefs.save(state)

        createNotificationChannel()
        val fgStarted = runCatching { startForegroundCompat(hasProjection = false) }
            .onFailure { Log.w(TAG, "Initial foreground start rejected by OS", it) }
            .isSuccess
        if (!fgStarted) {
            instance = null
            isServiceRunning = false
            state = state.copy(active = false, floatingLogoEnabled = false, scanning = false)
            prefs.save(state)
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
                    val cancelReason = intent.getStringExtra(EXTRA_SCAN_REASON)
                        ?.takeIf { it.isNotBlank() }
                        ?: "Screen capture permission was not granted. Tap Scan to try again."
                    state = state.copy(scanning = false)
                    prefs.save(state)
                    orbView?.setScanning(false)
                    lastStageReported = ""
                    updateNotification()
                    pushBoardResultToWeb(
                        JSONObject().apply {
                            put("found", false)
                            put("scanning", false)
                            put("hasPermission", mediaProjection != null)
                            put("reason", cancelReason)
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
            ACTION_FORCE_RESCAN -> {
                if (mediaProjection != null) {
                    lastSentBoardSig = ""
                    lastStageReported = ""
                    lastCleanFrameSig = null
                    lastCleanScanAtMs = 0L
                    if (!state.scanning) {
                        startAutoScanLoop()
                    }
                    mainHandler.removeCallbacks(delayedForceRescanRunnable)
                    mainHandler.postDelayed(delayedForceRescanRunnable, 100L)
                } else {
                    handleStartScanRequest()
                }
                return START_STICKY
            }
        }

        val persisted = prefs.load()
        state = state.copy(
            active = true,
            floatingLogoEnabled = true,
            screenVisionConsentAccepted = state.screenVisionConsentAccepted || persisted.screenVisionConsentAccepted,
            serverUrl = persisted.serverUrl,
            botId = persisted.botId,
            personality = persisted.personality,
            whichPlay = persisted.whichPlay,
            responseDelayMs = persisted.responseDelayMs,
            timeLoopMs = persisted.timeLoopMs,
            overlayEnabled = persisted.overlayEnabled,
            overlayOpacity = persisted.overlayOpacity
        )
        prefs.save(state)
        if (!state.floatingLogoTempHidden && orbView == null) {
            attachFloatingOrb()
        }
        updateNotification()
        onStateSynced?.invoke()

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val autoScanOnce = intent?.getBooleanExtra(EXTRA_AUTO_SCAN_ONCE, false) == true
        val resultData: Intent? = intent?.let {
            IntentCompat.getParcelableExtra(it, EXTRA_RESULT_DATA, Intent::class.java)
        }
        if (resultCode == Activity.RESULT_OK && resultData != null) {
            BrawlScanDiagnostics.update {
                it.copy(
                    permissionStatus = "Granted",
                    captureSessionStatus = "Starting foreground service...",
                    lastErrorStage = "",
                    lastErrorDetail = ""
                )
            }
            var errorMsg: String? = null
            val fgOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                runCatching { startForegroundCompat(hasProjection = true) }
                    .onFailure {
                        Log.w(TAG, "Foreground mediaProjection start failed", it)
                        errorMsg = "Starting screen capture failed (foreground service): ${it.localizedMessage ?: it.javaClass.simpleName}"
                    }
                    .isSuccess
            } else {
                true
            }
            val projOk = fgOk && runCatching { setupMediaProjection(resultCode, resultData) }
                .onFailure {
                    Log.w(TAG, "setupMediaProjection failed", it)
                    errorMsg = "Starting screen capture failed: ${it.localizedMessage ?: it.javaClass.simpleName}"
                }
                .getOrDefault(false)
            if (fgOk && !projOk && errorMsg == null) {
                errorMsg = "Starting screen capture failed: VirtualDisplay could not be created."
            }

            BrawlScanDiagnostics.update {
                it.copy(
                    captureSessionStatus = if (projOk) "Running" else "Failed: ${errorMsg ?: "unknown"}",
                    lastErrorStage = if (projOk) "" else "capture-session",
                    lastErrorDetail = if (projOk) "" else (errorMsg ?: "VirtualDisplay failed")
                )
            }

            // Acknowledge ScreenCaptureRequestActivity immediately after foreground + MediaProjection setup
            val ack = projectionAckCallback
            projectionAckCallback = null
            ack?.invoke(projOk, errorMsg)

            restoreFloatingLogo()
            if (!projOk) {
                if (fgOk && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    runCatching { startForegroundCompat(hasProjection = false) }
                }
                state = state.copy(scanning = false)
                prefs.save(state)
                orbView?.setScanning(false)
                lastStageReported = ""
                updateNotification()
                showFloatingPanel()
                pushBoardResultToWeb(
                    JSONObject().apply {
                        put("found", false)
                        put("scanning", false)
                        put("hasPermission", false)
                        put("reason", errorMsg ?: "Screen capture could not start on this device. Tap Scan to try again.")
                    }
                )
                notifyFloatingWebStateSync()
            } else if (autoScanOnce) {
                lastStageReported = ""
                pushStageOnce("starting", scanning = true, hasPermission = true, reason = "Starting screen capture...")
                // Keep the floating panel collapsed during auto-scan so it never covers Chess.com.
                pendingInitialPanelReveal = false
                mainHandler.removeCallbacks(revealPanelFallbackRunnable)
                showMiniToast("Scan active · Tap orb for controls")
                startAutoScanLoop()
                mainHandler.removeCallbacks(delayedCleanCaptureRunnable)
                mainHandler.postDelayed(delayedCleanCaptureRunnable, 220L)
            } else {
                showFloatingPanel()
                notifyFloatingWebStateSync()
            }
        } else if (autoScanOnce && mediaProjection != null) {
            restoreFloatingLogo()
            startAutoScanLoop()
            mainHandler.removeCallbacks(delayedCaptureRunnable)
            mainHandler.postDelayed(delayedCaptureRunnable, 180L)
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
                lp.width = min((PANEL_WIDTH_DP * metrics.density.coerceAtLeast(0.5f)).toInt(), (metrics.widthPixels * 0.94f).toInt())
                clampPanelLayout()
                runCatching { windowManager.updateViewLayout(container, lp) }
            }
        }
        if (mediaProjection != null && virtualDisplay != null) {
            recreateOrResizeVirtualDisplay()
            if (state.scanning) {
                mainHandler.removeCallbacks(delayedCaptureRunnable)
                mainHandler.postDelayed(delayedCaptureRunnable, 180L)
            }
        }
    }

    override fun onDestroy() {
        instance = null
        isServiceRunning = false
        isBubbleVisible = false
        projectionAckCallback = null
        mainHandler.removeCallbacks(revealPanelFallbackRunnable)
        mainHandler.removeCallbacks(cleanCaptureRunnable)
        mainHandler.removeCallbacks(prewarmPanelRunnable)
        mainHandler.removeCallbacks(delayedCleanCaptureRunnable)
        mainHandler.removeCallbacks(delayedCaptureRunnable)
        mainHandler.removeCallbacks(delayedForceRescanRunnable)
        mainHandler.removeCallbacks(dismissMiniToastRunnable)
        orbHoldRunnable?.let { mainHandler.removeCallbacks(it) }
        orbHoldRunnable = null
        cancelNativeFallback()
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
        val persistedConsent = prefs.load().screenVisionConsentAccepted
        if (persistedConsent && !state.screenVisionConsentAccepted) {
            state = state.copy(screenVisionConsentAccepted = true)
        }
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
        scanStartedAtMs = SystemClock.elapsedRealtime()
        lastStageReported = ""
        updateNotification()
        notifyFloatingWebStateSync()
        onStateSynced?.invoke()
        if (!scanTimerRunning) {
            scanTimerRunning = true
            mainHandler.post(scanRunnable)
        }
        // Silently pre-warm the floating WebView + Stockfish 17.1 WASM so full-strength analysis
        // runs immediately and opening the orb panel over other apps feels instant.
        if (panelContainer == null && panelWebView == null) {
            mainHandler.removeCallbacks(prewarmPanelRunnable)
            mainHandler.postDelayed(prewarmPanelRunnable, 350L)
        }
    }

    private fun stopAutoScanLoop(releaseProjection: Boolean = false) {
        state = state.copy(scanning = false)
        prefs.save(state)
        scanTimerRunning = false
        pendingInitialPanelReveal = false
        lastStageReported = ""
        mainHandler.removeCallbacks(scanRunnable)
        mainHandler.removeCallbacks(revealPanelFallbackRunnable)
        mainHandler.removeCallbacks(cleanCaptureRunnable)
        mainHandler.removeCallbacks(prewarmPanelRunnable)
        mainHandler.removeCallbacks(delayedCleanCaptureRunnable)
        mainHandler.removeCallbacks(delayedCaptureRunnable)
        mainHandler.removeCallbacks(delayedForceRescanRunnable)
        awaitingCleanCapture = false
        if (releaseProjection) {
            teardownMediaProjection()
        }
        activeBoard = null
        pendingStableFen = ""
        pendingStableCount = 0
        clearOverlayStateOnly()
        lastCleanFrameSig = null
        lastCleanScanAtMs = 0L
        lastWebEngineFenKey = ""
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
        onStateSynced?.invoke()
    }

    private fun setupMediaProjection(resultCode: Int, data: Intent): Boolean {
        teardownMediaProjection()
        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mgr.getMediaProjection(resultCode, data) ?: return false
        val cb = createProjectionCallback(projection)
        projection.registerCallback(cb, mainHandler)
        mediaProjection = projection
        activeProjectionCallback = cb
        recreateOrResizeVirtualDisplay()
        return virtualDisplay != null
    }

    private fun recreateOrResizeVirtualDisplay() {
        val projection = mediaProjection ?: return
        val metrics = getRealMetrics()
        @Suppress("DEPRECATION")
        val rawRot = windowManager.defaultDisplay.rotation
        val rotationDeg = when (rawRot) {
            android.view.Surface.ROTATION_90 -> 90
            android.view.Surface.ROTATION_180 -> 180
            android.view.Surface.ROTATION_270 -> 270
            else -> 0
        }
        lastDisplayW = metrics.widthPixels
        lastDisplayH = metrics.heightPixels
        lastDisplayRot = rawRot
        val maxDim = max(metrics.widthPixels, metrics.heightPixels).coerceAtLeast(1)
        // 1280px ceiling gives ~70px/square on 1080×2400 phones for crisper piece interior recognition.
        val scale = min(1f, 1280f / maxDim.toFloat())
        // Round capture dimensions down to even integers to avoid OEM GPU VirtualDisplay failures.
        val rawW = max(240, (metrics.widthPixels * scale).toInt())
        val rawH = max(240, (metrics.heightPixels * scale).toInt())
        val w = max(240, rawW and 1.inv())
        val h = max(240, rawH and 1.inv())
        val dpi = metrics.densityDpi

        BrawlScanDiagnostics.update {
            it.copy(
                captureModeHint = "MediaProjection (screen ${metrics.widthPixels}×${metrics.heightPixels}, capture ${w}×${h}, rot ${rotationDeg}°)"
            )
        }

        val nextReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        nextReader.setOnImageAvailableListener({
            val now = SystemClock.elapsedRealtime()
            lastFrameReceivedAtMs = now
            val minGap = BrawlPrefs.clampScanIntervalMs(state.timeLoopMs)
            if (state.scanning && state.active && !isFrameProcessing.get() && !awaitingCleanCapture &&
                now - lastImageTriggerAtMs >= minGap
            ) {
                lastImageTriggerAtMs = now
                captureBoardFrameOnce(forceClean = false)
            }
        }, mainHandler)

        val existingDisplay = virtualDisplay
        if (existingDisplay != null) {
            val oldReader = imageReader
            val resized = runCatching {
                existingDisplay.resize(w, h, dpi)
                existingDisplay.surface = nextReader.surface
                imageReader = nextReader
                oldReader?.setOnImageAvailableListener(null, null)
                if (oldReader != null && oldReader !== nextReader) {
                    mainHandler.postDelayed({ runCatching { oldReader.close() } }, 120L)
                }
                true
            }.getOrDefault(false)
            if (resized) {
                lastImageTriggerAtMs = 0L
                return
            }
        }

        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        imageReader?.setOnImageAvailableListener(null, null)
        runCatching { imageReader?.close() }
        imageReader = nextReader
        virtualDisplay = projection.createVirtualDisplay(
            "NexusBrawlVision",
            w,
            h,
            dpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            nextReader.surface,
            null,
            mainHandler
        )
    }

    private fun releaseCaptureResourcesOnly() {
        mainHandler.removeCallbacks(cleanCaptureRunnable)
        awaitingCleanCapture = false
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        imageReader?.setOnImageAvailableListener(null, null)
        runCatching { imageReader?.close() }
        imageReader = null
        activeProjectionCallback?.let { cb ->
            runCatching { mediaProjection?.unregisterCallback(cb) }
        }
        activeProjectionCallback = null
        mediaProjection = null
        lastFrameReceivedAtMs = 0L
        lastCleanFrameSig = null
        lastCleanScanAtMs = 0L
        isFrameProcessing.set(false)
    }

    private fun teardownMediaProjection() {
        mainHandler.removeCallbacks(cleanCaptureRunnable)
        awaitingCleanCapture = false
        runCatching { virtualDisplay?.release() }
        virtualDisplay = null
        imageReader?.setOnImageAvailableListener(null, null)
        runCatching { imageReader?.close() }
        imageReader = null
        activeProjectionCallback?.let { cb ->
            runCatching { mediaProjection?.unregisterCallback(cb) }
        }
        activeProjectionCallback = null
        runCatching { mediaProjection?.stop() }
        mediaProjection = null
        lastFrameReceivedAtMs = 0L
        lastCleanFrameSig = null
        lastCleanScanAtMs = 0L
        isFrameProcessing.set(false)
    }

    private fun copyImageToBitmap(image: android.media.Image): Bitmap? {
        val plane = image.planes.firstOrNull() ?: return null
        val buffer: ByteBuffer = plane.buffer
        buffer.rewind()
        val pixelStride = plane.pixelStride
        val rowStride = plane.rowStride
        val imgW = image.width
        val imgH = image.height
        val remaining = buffer.remaining()
        BrawlScanDiagnostics.update {
            it.copy(
                frameCount = it.frameCount + 1L,
                lastFrameAtMs = System.currentTimeMillis(),
                frameWidth = imgW,
                frameHeight = imgH,
                pixelStride = pixelStride,
                rowStride = rowStride,
                bufferRemaining = remaining,
                screenFrameStatus = "Received #${it.frameCount + 1L} (${imgW}×${imgH})"
            )
        }
        if (imgW <= 0 || imgH <= 0 || pixelStride <= 0 || rowStride < pixelStride * imgW) {
            BrawlScanDiagnostics.update {
                it.copy(
                    imageConversionStatus = "Failed: invalid image geometry (${imgW}×${imgH}, px=$pixelStride, row=$rowStride)",
                    lastErrorStage = "image-conversion",
                    lastErrorDetail = "Invalid strides or dimensions"
                )
            }
            return null
        }

        val rowPadding = rowStride - pixelStride * imgW
        val rawWidth = imgW + rowPadding / pixelStride
        val exactByteCount = rawWidth * imgH * 4
        if (rowPadding == 0 || (rowPadding % pixelStride == 0 && buffer.remaining() >= exactByteCount)) {
            val rawBitmap = Bitmap.createBitmap(rawWidth, imgH, Bitmap.Config.ARGB_8888)
            rawBitmap.copyPixelsFromBuffer(buffer)
            return if (rawWidth == imgW) {
                rawBitmap
            } else {
                val cropped = Bitmap.createBitmap(rawBitmap, 0, 0, imgW, imgH)
                rawBitmap.recycle()
                cropped
            }
        }

        // Safe row-by-row copy fallback when vendor buffers omit trailing row padding or misalign stride
        val pixels = IntArray(imgW * imgH)
        val rowBytes = ByteArray(rowStride)
        val limit = buffer.limit()
        for (y in 0 until imgH) {
            val rowStart = y * rowStride
            if (rowStart >= limit) break
            buffer.position(rowStart)
            val toRead = min(rowStride, limit - rowStart)
            buffer.get(rowBytes, 0, toRead)
            val dstRow = y * imgW
            for (x in 0 until imgW) {
                val off = x * pixelStride
                if (off + 3 >= toRead) break
                val r = rowBytes[off].toInt() and 0xFF
                val g = rowBytes[off + 1].toInt() and 0xFF
                val b = rowBytes[off + 2].toInt() and 0xFF
                val a = rowBytes[off + 3].toInt() and 0xFF
                pixels[dstRow + x] = Color.argb(a, r, g, b)
            }
        }
        return Bitmap.createBitmap(pixels, imgW, imgH, Bitmap.Config.ARGB_8888)
    }

    private fun mapFrameBoundsToScreen(bounds: RectF, frameW: Int, frameH: Int, metrics: DisplayMetrics): RectF {
        val screenW = metrics.widthPixels.toFloat().coerceAtLeast(1f)
        val screenH = metrics.heightPixels.toFloat().coerceAtLeast(1f)
        val fw = frameW.toFloat().coerceAtLeast(1f)
        val fh = frameH.toFloat().coerceAtLeast(1f)
        val frameAspect = fw / fh
        val screenAspect = screenW / screenH
        val aspectDelta = abs(frameAspect - screenAspect)
        if (aspectDelta < 0.08f) {
            val scaleX = screenW / fw
            val scaleY = screenH / fh
            return RectF(bounds.left * scaleX, bounds.top * scaleY, bounds.right * scaleX, bounds.bottom * scaleY)
        }
        // Single-app or rotated capture frame: preserve uniform fit inside screen metrics.
        val scale = min(screenW / fw, screenH / fh)
        val offsetX = (screenW - fw * scale) / 2f
        val offsetY = (screenH - fh * scale) / 2f
        return RectF(
            bounds.left * scale + offsetX,
            bounds.top * scale + offsetY,
            bounds.right * scale + offsetX,
            bounds.bottom * scale + offsetY
        )
    }

    private fun getOrbFrameRect(frameW: Int, frameH: Int, metrics: DisplayMetrics): RectF? {
        val orb = orbView ?: return null
        val lp = orbParams ?: return null
        if (!isBubbleVisible || orb.visibility != View.VISIBLE) return null
        val pad = (4f * metrics.density.coerceAtLeast(1f))
        val sizeW = if (orb.width > 0) orb.width.toFloat() else (56f * metrics.density.coerceAtLeast(1f))
        val sizeH = if (orb.height > 0) orb.height.toFloat() else sizeW
        val sx0 = lp.x.toFloat() - pad
        val sy0 = lp.y.toFloat() - pad
        val sx1 = lp.x.toFloat() + sizeW + pad
        val sy1 = lp.y.toFloat() + sizeH + pad

        val screenW = metrics.widthPixels.toFloat().coerceAtLeast(1f)
        val screenH = metrics.heightPixels.toFloat().coerceAtLeast(1f)
        val fw = frameW.toFloat().coerceAtLeast(1f)
        val fh = frameH.toFloat().coerceAtLeast(1f)
        val aspectDelta = abs((fw / fh) - (screenW / screenH))
        return if (aspectDelta < 0.08f) {
            RectF(
                (sx0 * fw / screenW).coerceIn(0f, fw),
                (sy0 * fh / screenH).coerceIn(0f, fh),
                (sx1 * fw / screenW).coerceIn(0f, fw),
                (sy1 * fh / screenH).coerceIn(0f, fh)
            )
        } else {
            val scale = min(screenW / fw, screenH / fh).coerceAtLeast(0.0001f)
            val offsetX = (screenW - fw * scale) / 2f
            val offsetY = (screenH - fh * scale) / 2f
            RectF(
                ((sx0 - offsetX) / scale).coerceIn(0f, fw),
                ((sy0 - offsetY) / scale).coerceIn(0f, fh),
                ((sx1 - offsetX) / scale).coerceIn(0f, fw),
                ((sy1 - offsetY) / scale).coerceIn(0f, fh)
            )
        }
    }

    private fun requestCleanCaptureWithoutOverlay() {
        if (!state.scanning || !state.active || mediaProjection == null) return
        if (moveOverlayView?.visibility == View.VISIBLE && activeOverlayFrom != null) {
            if (awaitingCleanCapture) return
            awaitingCleanCapture = true
            moveOverlayView?.visibility = View.INVISIBLE
            mainHandler.removeCallbacks(cleanCaptureRunnable)
            mainHandler.postDelayed(cleanCaptureRunnable, CLEAN_HIDE_SETTLE_MS)
        } else {
            captureBoardFrameOnce(forceClean = true)
        }
    }

    private fun captureBoardFrameOnce(forceClean: Boolean = false) {
        if (!state.scanning || mediaProjection == null) {
            awaitingCleanCapture = false
            restoreMoveOverlayVisibilityIfActive()
            return
        }
        val reader = imageReader ?: run {
            awaitingCleanCapture = false
            restoreMoveOverlayVisibilityIfActive()
            pushStageOnce("no_reader", scanning = false, hasPermission = false, reason = "Starting screen capture failed: ImageReader unavailable.")
            return
        }
        if (!isFrameProcessing.compareAndSet(false, true)) return

        val wasAwaitingClean = forceClean && awaitingCleanCapture
        val overlayVisibleNow = moveOverlayView?.visibility == View.VISIBLE && activeOverlayFrom != null && activeBoard != null

        val image = try {
            reader.acquireLatestImage()
        } catch (err: Exception) {
            if (wasAwaitingClean) {
                awaitingCleanCapture = false
                restoreMoveOverlayVisibilityIfActive()
            }
            isFrameProcessing.set(false)
            Log.w(TAG, "acquireLatestImage failed", err)
            pushStageOnce(
                "frame_err",
                scanning = true,
                hasPermission = true,
                reason = "Starting screen capture error: ${err.localizedMessage ?: err.javaClass.simpleName}"
            )
            return
        }

        if (image == null) {
            isFrameProcessing.set(false)
            if (wasAwaitingClean) {
                if (!cleanCaptureRetried && state.scanning && mediaProjection != null) {
                    cleanCaptureRetried = true
                    mainHandler.removeCallbacks(cleanCaptureRunnable)
                    mainHandler.postDelayed(cleanCaptureRunnable, CLEAN_CAPTURE_RETRY_DELAY_MS)
                    return
                }
                awaitingCleanCapture = false
                cleanCaptureRetried = false
                restoreMoveOverlayVisibilityIfActive()
            }
            val waitedMs = SystemClock.elapsedRealtime() - scanStartedAtMs
            if (activeBoard == null && lastFrameReceivedAtMs == 0L && waitedMs > FRAME_WAIT_WARNING_MS) {
                pushStageOnce(
                    "waiting_frame",
                    scanning = true,
                    hasPermission = true,
                    reason = "Waiting for screen frame... Switch to the chessboard app or tap Scan to re-select capture."
                )
            }
            return
        }

        lastFrameReceivedAtMs = SystemClock.elapsedRealtime()
        BrawlScanDiagnostics.logStage("FRAME_RECEIVED", "${image.width}x${image.height} clean=$forceClean")
        val cropped: Bitmap?
        try {
            cropped = copyImageToBitmap(image)
        } catch (err: Exception) {
            if (wasAwaitingClean) {
                awaitingCleanCapture = false
                cleanCaptureRetried = false
                restoreMoveOverlayVisibilityIfActive()
            }
            isFrameProcessing.set(false)
            Log.w(TAG, "copyImageToBitmap failed", err)
            pushStageOnce(
                "bitmap_err",
                scanning = true,
                hasPermission = true,
                reason = "Reading screen frame failed: ${err.localizedMessage ?: err.javaClass.simpleName}"
            )
            return
        } finally {
            runCatching { image.close() }
        }

        // Restore overlay immediately after acquiring the clean frame so it's only hidden for ~1 frame.
        if (wasAwaitingClean) {
            awaitingCleanCapture = false
            cleanCaptureRetried = false
            restoreMoveOverlayVisibilityIfActive()
        }

        if (cropped == null) {
            isFrameProcessing.set(false)
            pushStageOnce(
                "empty_bitmap",
                scanning = true,
                hasPermission = true,
                reason = "Captured frame was empty or unsupported. Ensure the chessboard is visible and try again."
            )
            return
        }

        // Self-occlusion guard: while purple highlights are visible on screen, never feed them into detectBoard().
        if (!forceClean && overlayVisibleNow) {
            val prevSig = lastCleanFrameSig
            val now = SystemClock.elapsedRealtime()
            val recheckInterval = max(BrawlPrefs.clampScanIntervalMs(state.timeLoopMs), CLEAN_RECHECK_MIN_MS)
            val recheckDue = (now - lastCleanScanAtMs) >= recheckInterval
            val cleanChanged = prevSig == null || runCatching {
                BrawlBoardVision.hasCleanFrameChanged(prevSig, cropped, lastOverlayExcludedSquares)
            }.getOrDefault(true)
            cropped.recycle()
            isFrameProcessing.set(false)
            if (cleanChanged || recheckDue) {
                requestCleanCaptureWithoutOverlay()
            }
            return
        }

        BrawlScanDiagnostics.update {
            it.copy(imageConversionStatus = "Successful (ARGB_8888, ${cropped.width}×${cropped.height})")
        }

        if (activeBoard == null) {
            pushStageOnce(
                "detecting",
                scanning = true,
                hasPermission = true,
                reason = "Detecting chessboard..."
            )
        }

        val metrics = getRealMetrics()
        val frameW = cropped.width
        val frameH = cropped.height
        val sideHint = state.whichPlay
        val prevCleanBounds = lastCleanFrameSig?.bounds
        val prevOrientation = activeBoard?.orientation
        val orbFrameRect = getOrbFrameRect(frameW, frameH, metrics)

        try {
            worker.execute {
                val res = try {
                    BrawlBoardVision.detectBoard(
                        cropped,
                        sideHint,
                        hintBounds = prevCleanBounds,
                        hintOrientation = prevOrientation,
                        occluderRect = orbFrameRect
                    )
                } catch (err: Throwable) {
                    Log.w(TAG, "BrawlBoardVision.detectBoard crashed", err)
                    VisionResult(
                        found = false,
                        board = null,
                        confidence = 0,
                        reason = "Detecting chessboard failed: ${err.localizedMessage ?: err.javaClass.simpleName}",
                        diagnostics = VisionDiagnostics(
                            method = "exception",
                            frameWidth = frameW,
                            frameHeight = frameH,
                            validationError = err.localizedMessage ?: err.javaClass.simpleName
                        )
                    )
                }
                val d = res.diagnostics
                val previewMeta = buildString {
                    append("${frameW}×${frameH} | ${d.method} | ")
                    if (res.board != null) {
                        append("FOUND (${res.confidence}%) · ${d.detectedSquares} sq · W:${d.whitePieces} B:${d.blackPieces}")
                    } else {
                        append(res.reason ?: "Not found")
                    }
                }
                val detected = res.board
                val computedCleanSig = if (detected != null && detected.confidence >= MIN_BOARD_CONFIDENCE) {
                    runCatching {
                        BrawlBoardVision.computeCleanFrameSignature(cropped, detected.bounds, emptySet())
                    }.getOrNull()
                } else {
                    null
                }
                // Capture developer preview BEFORE recycling `cropped`
                BrawlScanDiagnostics.updatePreviewFrame(cropped, d.rawBounds, d.pieces, previewMeta)
                cropped.recycle()

                val previewScreenBounds = detected?.let { mapFrameBoundsToScreen(it.bounds, frameW, frameH, metrics) }
                val coordsText = when {
                    d.rawBounds != null && previewScreenBounds != null ->
                        "Frame(${d.rawBounds.left.toInt()},${d.rawBounds.top.toInt()} ${d.rawBounds.width().toInt()}×${d.rawBounds.height().toInt()}) · " +
                            "Screen(${previewScreenBounds.left.toInt()},${previewScreenBounds.top.toInt()} ${previewScreenBounds.width().toInt()}×${previewScreenBounds.height().toInt()})"
                    d.rawBounds != null ->
                        "Frame(${d.rawBounds.left.toInt()},${d.rawBounds.top.toInt()} ${d.rawBounds.width().toInt()}×${d.rawBounds.height().toInt()})"
                    else -> "None"
                }

                BrawlScanDiagnostics.update {
                    it.copy(
                        boardDetectionStatus = when {
                            detected != null -> "Found (${d.method}, ${res.confidence}%)"
                            res.found -> "Uncertain: ${res.reason ?: "low confidence"}"
                            else -> "Not found: ${res.reason ?: "no grid"}"
                        },
                        boardCoordsText = coordsText,
                        detectionMethod = d.method,
                        edgeScoreX = d.edgeScoreX,
                        edgeScoreY = d.edgeScoreY,
                        rgbDiff = d.rgbDiff,
                        parityHits = d.parityHits,
                        detectedSquares = d.detectedSquares,
                        squareDetectionStatus = "${d.detectedSquares} detected (parity ${d.parityHits}/64, contrast ${String.format(Locale.US, "%.1f", d.rgbDiff)})",
                        occupiedCount = d.occupiedCount,
                        whitePieces = d.whitePieces,
                        blackPieces = d.blackPieces,
                        pieceRecognitionStatus = if (d.occupiedCount > 0) {
                            "${d.occupiedCount} pieces (W:${d.whitePieces}, B:${d.blackPieces})"
                        } else {
                            "0 pieces separated"
                        },
                        fenGenerationStatus = when {
                            detected != null -> "Valid"
                            d.validationError.isNotBlank() -> "Failed: ${d.validationError}"
                            else -> "Failed: no board"
                        },
                        candidateFen = d.candidateFen,
                        validatedFen = detected?.fen ?: "",
                        orientation = detected?.orientation?.toString() ?: "-",
                        legalMovesCount = detected?.legalMovesCount ?: 0,
                        confidence = res.confidence,
                        lastErrorStage = if (detected != null) it.lastErrorStage else "board-vision",
                        lastErrorDetail = if (detected != null) it.lastErrorDetail else (res.reason ?: d.validationError),
                        adjacentRatio = d.adjacentRatio,
                        colorMargin = d.colorMargin
                    )
                }

                if (detected != null) {
                    val logBounds = previewScreenBounds ?: mapFrameBoundsToScreen(detected.bounds, frameW, frameH, metrics)
                    BrawlScanDiagnostics.logStage(
                        "BOARD_DETECTED",
                        "${d.method} conf=${res.confidence}% parity=${d.parityHits}/64"
                    )
                    BrawlScanDiagnostics.logStage(
                        "CORNERS_IDENTIFIED",
                        "TL(${logBounds.left.toInt()},${logBounds.top.toInt()}) TR(${logBounds.right.toInt()},${logBounds.top.toInt()}) BR(${logBounds.right.toInt()},${logBounds.bottom.toInt()}) BL(${logBounds.left.toInt()},${logBounds.bottom.toInt()})"
                    )
                    BrawlScanDiagnostics.logStage(
                        "PIECES_RECOGNIZED",
                        "total=${d.occupiedCount} W=${d.whitePieces} B=${d.blackPieces} orient=${detected.orientation}"
                    )
                    BrawlScanDiagnostics.logStage("FEN_GENERATED", detected.fen)
                    if (detected.confidence >= MIN_BOARD_CONFIDENCE) {
                        BrawlScanDiagnostics.logStage("POSITION_VALIDATED", "legalMoves=${detected.legalMovesCount} conf=${detected.confidence}%")
                    }
                } else if (res.found) {
                    BrawlScanDiagnostics.logStage("BOARD_DETECTED", "${d.method} uncertain conf=${res.confidence}% ${res.reason ?: ""}")
                }

                mainHandler.post {
                    try {
                        if (!state.active || !state.scanning) return@post
                        if (!res.found || detected == null) {
                            pendingStableFen = ""
                            pendingStableCount = 0
                            val uncertain = res.found
                            val reasonText = res.reason ?: if (uncertain) {
                                "Recognizing pieces failed. Align the full 8×8 board clearly and scan again."
                            } else {
                                "No chessboard detected. Open a chessboard and try again."
                            }
                            val emptySig = "none|$uncertain|${res.confidence}|$reasonText"
                            if (emptySig != lastSentBoardSig) {
                                lastSentBoardSig = emptySig
                                lastStageReported = ""
                                activeBoard = null
                                activeOverlayFen = null
                                activeOverlayFrom = null
                                activeOverlayTo = null
                                activeOverlaySan = ""
                                activeOverlayPiece = ""
                                activeOverlayEval = ""
                                updateMoveOverlaySafely(null, null, null, state.overlayEnabled, state.overlayOpacity)
                                pushBoardResultToWeb(
                                    JSONObject().apply {
                                        put("found", uncertain)
                                        put("uncertain", uncertain)
                                        put("confidence", res.confidence)
                                        put("scanning", true)
                                        put("hasPermission", true)
                                        put("reason", reasonText)
                                    }
                                )
                            }
                            revealPanelIfPending()
                            return@post
                        }

                        val screenBounds = previewScreenBounds ?: mapFrameBoundsToScreen(detected.bounds, frameW, frameH, metrics)
                        val scaledBoard = detected.copy(bounds = screenBounds)
                        val isUncertain = scaledBoard.confidence < MIN_BOARD_CONFIDENCE
                        val normalizedForSig = normalizedFenForCurrentSide(scaledBoard.fen) ?: scaledBoard.fen
                        val placementOnly = normalizedForSig.substringBefore(' ').ifBlank { normalizedForSig }
                        val boardSig = buildString {
                            append(normalizedForSig).append('|')
                            append(scaledBoard.orientation).append('|')
                            append(sideCharForCurrentPlay()).append('|')
                            append(isUncertain).append('|')
                            append((screenBounds.left / 12f).toInt()).append(',')
                            append((screenBounds.top / 12f).toInt()).append(',')
                            append((screenBounds.width() / 12f).toInt()).append(',')
                            append((screenBounds.height() / 12f).toInt())
                        }

                        if (isUncertain) {
                            pendingStableFen = ""
                            pendingStableCount = 0
                            if (boardSig == lastSentBoardSig) {
                                revealPanelIfPending()
                                return@post
                            }
                            clearBoardAndOverlayNow(
                                "Recognizing pieces: confidence ${scaledBoard.confidence}% is below $MIN_BOARD_CONFIDENCE%. Keep the full 8×8 board unobstructed."
                            )
                            revealPanelIfPending()
                        } else {
                            val isHighConfidence = scaledBoard.confidence >= 88
                            if (!isHighConfidence) {
                                if (pendingStableFen == placementOnly) {
                                    pendingStableCount += 1
                                } else {
                                    pendingStableFen = placementOnly
                                    pendingStableCount = 1
                                }
                                if (pendingStableCount < 2) {
                                    val verifyingMsg = "Board detected — verifying pieces across frames..."
                                    val verifyingSig = "verifying|$placementOnly|${scaledBoard.confidence}"
                                    if (verifyingSig != lastSentBoardSig) {
                                        lastSentBoardSig = verifyingSig
                                        pushBoardResultToWeb(
                                            JSONObject().apply {
                                                put("found", true)
                                                put("uncertain", true)
                                                put("confidence", scaledBoard.confidence)
                                                put("scanning", true)
                                                put("hasPermission", true)
                                                put("reason", verifyingMsg)
                                            }
                                        )
                                    }
                                    revealPanelIfPending()
                                    return@post
                                }
                            } else {
                                pendingStableFen = placementOnly
                                pendingStableCount = 2
                            }
                            val prevBoard = activeBoard
                            val normalizedBoard = scaledBoard.copy(fen = normalizedForSig, turn = sideCharForCurrentPlay())
                            val positionChanged = prevBoard != null &&
                                (fenKey(prevBoard.fen) != fenKey(normalizedBoard.fen) ||
                                    prevBoard.orientation != normalizedBoard.orientation)
                            if (positionChanged) {
                                clearOverlayStateOnly()
                                lastWebEngineFenKey = ""
                            }
                            activeBoard = normalizedBoard
                            lastCleanFrameSig = computedCleanSig
                            lastCleanScanAtMs = SystemClock.elapsedRealtime()
                            lastStageReported = ""
                            val overlayMatchesBoard =
                                !activeOverlayFrom.isNullOrBlank() &&
                                    !activeOverlayTo.isNullOrBlank() &&
                                    fenKey(activeOverlayFen) != null &&
                                    fenKey(activeOverlayFen) == fenKey(normalizedBoard.fen)
                            updateMoveOverlaySafely(
                                normalizedBoard,
                                if (overlayMatchesBoard) activeOverlayFrom else null,
                                if (overlayMatchesBoard) activeOverlayTo else null,
                                state.overlayEnabled,
                                state.overlayOpacity
                            )
                            // Record diagnostic note when floating panel heavily overlaps the detected board.
                            val lp = panelParams
                            if (panelOpen && panelContainer?.visibility == View.VISIBLE && lp != null) {
                                val panelRect = RectF(lp.x.toFloat(), lp.y.toFloat(), (lp.x + lp.width).toFloat(), (lp.y + lp.height).toFloat())
                                val inter = RectF()
                                if (inter.setIntersect(panelRect, screenBounds)) {
                                    val boardArea = max(1f, screenBounds.width() * screenBounds.height())
                                    val overlapPct = ((inter.width() * inter.height()) / boardArea * 100f).toInt()
                                    if (overlapPct > 20) {
                                        BrawlScanDiagnostics.recordError(
                                            "panel-overlap",
                                            "Floating panel covers ~${overlapPct}% of the chessboard. Drag or minimize panel for best accuracy."
                                        )
                                    }
                                }
                            }
                            revealPanelIfPending()
                        }

                        if (boardSig == lastSentBoardSig) {
                            return@post
                        }
                        lastSentBoardSig = boardSig

                        if (!isUncertain) {
                            val normalizedBoard = scaledBoard.copy(
                                fen = normalizedForSig,
                                turn = sideCharForCurrentPlay()
                            )
                            BrawlScanDiagnostics.logStage(
                                "ENGINE_REQUEST_SENT",
                                "bot=${state.botId} side=${sideCharForCurrentPlay()} fen=${normalizedForSig.substringBefore(' ')}"
                            )
                            BrawlScanDiagnostics.update {
                                it.copy(engineAnalysisStatus = "Started (sent FEN to BRAWL engine)")
                            }
                            scheduleNativeFallback(normalizedBoard)
                        }

                        val safeDensity = metrics.density.coerceAtLeast(0.5f)
                        pushBoardResultToWeb(
                            JSONObject().apply {
                                put("found", true)
                                put("uncertain", isUncertain)
                                put("fen", normalizedForSig)
                                put("orientation", scaledBoard.orientation.toString())
                                put("turn", sideCharForCurrentPlay().toString())
                                put("confidence", scaledBoard.confidence)
                                put("legalMovesCount", scaledBoard.legalMovesCount)
                                put("scanning", true)
                                put("hasPermission", true)
                                if (isUncertain) {
                                    put("reason", "Low confidence (${scaledBoard.confidence}%). Ensure the full 8×8 board is visible.")
                                }
                                put("rect", JSONObject().apply {
                                    put("left", (screenBounds.left / safeDensity).toDouble())
                                    put("top", (screenBounds.top / safeDensity).toDouble())
                                    put("width", (screenBounds.width() / safeDensity).toDouble())
                                    put("height", (screenBounds.height() / safeDensity).toDouble())
                                })
                            }
                        )
                    } finally {
                        isFrameProcessing.set(false)
                    }
                }
            }
        } catch (err: Exception) {
            cropped.recycle()
            isFrameProcessing.set(false)
            Log.w(TAG, "worker.execute rejected frame", err)
            BrawlScanDiagnostics.recordError("worker", err.localizedMessage ?: err.javaClass.simpleName)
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
            visibility = View.GONE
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
                if (!baseUa.contains("NexoraFloatingBrawl/") && !baseUa.contains("NexusFloatingBrawl/")) {
                    userAgentString = "$baseUa NexoraFloatingBrawl/1.404.05".trim()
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
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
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
        NexusAssetServer.ensureServiceWorkerInterception(this, prefs)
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
        container.animate().cancel()
        if (container.visibility != View.VISIBLE) {
            container.alpha = 0f
            container.scaleX = 0.94f
            container.scaleY = 0.94f
            container.translationY = 18f
            container.visibility = View.VISIBLE
        }
        container.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .translationY(0f)
            .setDuration(190L)
            .setInterpolator(DecelerateInterpolator())
            .start()
        panelOpen = true
        notifyFloatingWebStateSync()
    }

    private fun hideFloatingPanel(keepAlive: Boolean) {
        panelOpen = false
        val container = panelContainer
        // Always release window focus when minimized so Chess.com / other apps keep full back & keyboard handling.
        panelParams?.let { lp ->
            if ((lp.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE) == 0 && container != null) {
                lp.flags = lp.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                runCatching { windowManager.updateViewLayout(container, lp) }
            }
        }
        panelWebView?.clearFocus()
        if (keepAlive) {
            if (container != null && container.visibility == View.VISIBLE) {
                container.animate().cancel()
                container.animate()
                    .alpha(0f)
                    .scaleX(0.95f)
                    .scaleY(0.95f)
                    .translationY(14f)
                    .setDuration(150L)
                    .setInterpolator(DecelerateInterpolator())
                    .withEndAction {
                        if (!panelOpen) {
                            container.visibility = View.GONE
                        }
                    }
                    .start()
            } else {
                container?.visibility = View.GONE
            }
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
        runCatching {
            windowManager.addView(view, lp)
            moveOverlayView = view
        }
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
        moveOverlayView?.updateOverlay(
            detectedBoard = detectedBoard,
            from = fromSq,
            to = toSq,
            piece = activeOverlayPiece,
            san = activeOverlaySan,
            evalLabel = activeOverlayEval,
            enabled = enabled,
            overlayOpacity = overlayOpacity
        )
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

        val usableW = max(1, maxX - edgeMargin)
        val usableH = max(1, maxY - safeTop)
        val initialX = if (state.buttonXPercent >= 0f) {
            (edgeMargin + state.buttonXPercent.coerceIn(0f, 1f) * usableW).toInt().coerceIn(edgeMargin, maxX)
        } else {
            maxX
        }
        val initialY = if (state.buttonYPercent >= 0f) {
            (safeTop + state.buttonYPercent.coerceIn(0f, 1f) * usableH).toInt().coerceIn(safeTop, maxY)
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
                if (!isServiceRunning || orbView == null || holdStart == 0L || moved) return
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
        orbHoldRunnable = holdRunnable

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
                        val safeX = lp.x.coerceIn(curEdge, curMaxX)
                        val safeY = lp.y.coerceIn(curTop, curMaxY)
                        if (safeX != lp.x || safeY != lp.y) {
                            val startAnimX = lp.x
                            val startAnimY = lp.y
                            edgeSnapAnimator?.cancel()
                            edgeSnapAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                                duration = 160L
                                interpolator = DecelerateInterpolator()
                                addUpdateListener { anim ->
                                    val curOrb = orbView ?: return@addUpdateListener
                                    val f = anim.animatedValue as Float
                                    lp.x = (startAnimX + (safeX - startAnimX) * f).toInt()
                                    lp.y = (startAnimY + (safeY - startAnimY) * f).toInt()
                                    runCatching { windowManager.updateViewLayout(curOrb, lp) }
                                }
                                start()
                            }
                        }
                        val usableW = max(1, curMaxX - curEdge)
                        val usableH = max(1, curMaxY - curTop)
                        val xp = ((safeX - curEdge).toFloat() / usableW.toFloat()).coerceIn(0f, 1f)
                        val yp = ((safeY - curTop).toFloat() / usableH.toFloat()).coerceIn(0f, 1f)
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
            val usableW = max(1, maxX - edgeMargin)
            val usableH = max(1, maxY - safeTop)
            lp.x = (edgeMargin + state.buttonXPercent.coerceIn(0f, 1f) * usableW).toInt().coerceIn(edgeMargin, maxX)
            lp.y = (safeTop + state.buttonYPercent.coerceIn(0f, 1f) * usableH).toInt().coerceIn(safeTop, maxY)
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

        val maxToastWidth = (metrics.widthPixels * 0.62f).toInt().coerceAtLeast((120 * dp).toInt())
        tv.maxWidth = maxToastWidth
        tv.ellipsize = TextUtils.TruncateAt.END
        tv.maxLines = 2
        val onLeft = orbLp.x > metrics.widthPixels * 0.48f
        val estWidth = min(maxToastWidth, (168 * dp).toInt())
        val rawX = if (onLeft) orbLp.x - estWidth - (8 * dp).toInt() else orbLp.x + (62 * dp).toInt()
        val clampedX = rawX.coerceIn(12, max(12, metrics.widthPixels - estWidth - 12))
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = clampedX
            y = (orbLp.y + (10 * dp).toInt()).coerceIn(12, max(12, metrics.heightPixels - (48 * dp).toInt()))
        }
        toastView = tv
        runCatching { windowManager.addView(tv, lp) }
        mainHandler.removeCallbacks(dismissMiniToastRunnable)
        mainHandler.postDelayed(dismissMiniToastRunnable, 2600L)
    }

    private fun dismissMiniToast() {
        mainHandler.removeCallbacks(dismissMiniToastRunnable)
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
            text = "All settings, bot selection, and internal BRAWL are preserved. You can re-enable it anytime in NEXORA."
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
        orbHoldRunnable?.let { mainHandler.removeCallbacks(it) }
        orbHoldRunnable = null
        mainHandler.removeCallbacks(dismissMiniToastRunnable)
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
                "NEXORA BRAWL Floating Assistant",
                NotificationManager.IMPORTANCE_LOW
            )
            nm.createNotificationChannel(ch)
        }
    }

    private fun updateNotification() {
        runCatching {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_ID, buildNotification())
        }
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
                .setContentTitle("NEXORA BRAWL Hidden")
                .setContentText("Temporarily hidden · Tap Restore to show Floating BRAWL")
                .addAction(android.R.drawable.ic_menu_view, "Restore", restorePi)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disable", disablePi)
        } else {
            val toggleScanIntent = Intent(this, BrawlOverlayService::class.java).apply { action = ACTION_TOGGLE_SCAN }
            val toggleScanPi = PendingIntent.getService(
                this, 5, toggleScanIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val hasProjection = mediaProjection != null && virtualDisplay != null
            builder
                .setContentTitle(
                    when {
                        state.scanning && hasProjection -> "NEXORA BRAWL · Screen Capture Active"
                        hasProjection -> "NEXORA BRAWL · Capture Ready"
                        else -> "NEXORA BRAWL Active"
                    }
                )
                .setContentText(
                    when {
                        state.scanning && hasProjection -> "Analyzing visible board on-device · Tap Pause or Disable anytime"
                        hasProjection -> "Floating BRAWL ready · Tap Scan Now to analyze"
                        else -> "Floating BRAWL ready · Tap Scan Now to allow capture"
                    }
                )
                .addAction(
                    if (state.scanning) android.R.drawable.ic_media_pause else android.R.drawable.ic_menu_search,
                    if (state.scanning) "Pause Scan" else "Scan Now",
                    toggleScanPi
                )
                .addAction(android.R.drawable.ic_menu_compass, "Open", openPanelPi)
                .addAction(android.R.drawable.ic_delete, "Stop", disablePi)
        }
        return builder.build()
    }
}

private class BrawlOrbView(context: Context) : View(context) {
    private var scanning = false
    private var holdProgress = 0f
    private var orbitDeg = 0f
    private val logoDrawable = ContextCompat.getDrawable(context, R.drawable.ic_brawl_floating_logo)
    private val dp = context.resources.displayMetrics.density

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val coreGlowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.6f * dp
    }
    private val orbitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.1f * dp
        strokeCap = Paint.Cap.ROUND
        color = Color.rgb(56, 189, 248)
    }
    private val holdPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.5f * dp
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
        val r = (minOf(width, height) / 2f) - (2f * dp)

        // 3D obsidian radial sphere matching BrawlFloatingButton.tsx
        bgPaint.shader = RadialGradient(
            cx - r * 0.28f,
            cy - r * 0.3f,
            r * 1.25f,
            intArrayOf(
                if (scanning) Color.rgb(91, 33, 182) else Color.rgb(30, 22, 66),
                Color.rgb(10, 11, 24),
                Color.rgb(3, 3, 9)
            ),
            floatArrayOf(0f, 0.58f, 1f),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, r, bgPaint)

        // Subtle purple energy core glow behind the B emblem
        coreGlowPaint.shader = RadialGradient(
            cx,
            cy,
            r * 0.62f,
            intArrayOf(
                Color.argb(if (scanning) 130 else 86, 168, 85, 247),
                Color.argb(0, 124, 58, 237)
            ),
            null,
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, r * 0.62f, coreGlowPaint)

        // Exact website BRAWL "B" vector emblem (no circular clipping of the hexagon)
        logoDrawable?.let { icon ->
            val emblemHalf = r * 0.68f
            icon.setBounds(
                (cx - emblemHalf).toInt(),
                (cy - emblemHalf).toInt(),
                (cx + emblemHalf).toInt(),
                (cy + emblemHalf).toInt()
            )
            icon.draw(canvas)
        }

        ringPaint.shader = LinearGradient(
            cx - r, cy - r, cx + r, cy + r,
            if (scanning) Color.rgb(233, 213, 255) else Color.rgb(168, 85, 247),
            if (scanning) Color.rgb(56, 189, 248) else Color.rgb(59, 130, 246),
            Shader.TileMode.CLAMP
        )
        canvas.drawCircle(cx, cy, r - (0.8f * dp), ringPaint)
        ringPaint.shader = null

        if (scanning && holdProgress <= 0.01f) {
            val arcInset = 1.5f * dp
            val arcRect = RectF(arcInset, arcInset, width - arcInset, height - arcInset)
            canvas.drawArc(arcRect, orbitDeg, 84f, false, orbitPaint)
        }

        if (holdProgress > 0.01f) {
            val arcInset = 2f * dp
            val arcRect = RectF(arcInset, arcInset, width - arcInset, height - arcInset)
            canvas.drawArc(arcRect, -90f, 360f * holdProgress, false, holdPaint)
        }
    }
}

private class PurpleMoveOverlayView(context: Context) : View(context) {
    private var board: DetectedBoard? = null
    private var fromSq: String? = null
    private var toSq: String? = null
    private var pieceCode: String = ""
    private var sanText: String = ""
    private var evalText: String = ""
    private var enabledFlag = true
    private var opacity = 0.94f

    private val cardFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val cardStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
    }
    private val chipFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val chipStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
    }
    private val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    }
    private val valuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
    }
    private val viewScreenLoc = IntArray(2)
    private var lastCardShaderRect = RectF()
    private var lastCardShaderAlpha = -1
    private var cachedCardShader: LinearGradient? = null

    fun updateOverlay(
        detectedBoard: DetectedBoard?,
        from: String?,
        to: String?,
        piece: String = "",
        san: String = "",
        evalLabel: String = "",
        enabled: Boolean,
        overlayOpacity: Float
    ) {
        val nextOpacity = overlayOpacity.coerceIn(0.25f, 1.0f)
        val sameBounds = this.board?.bounds == detectedBoard?.bounds &&
            this.board?.orientation == detectedBoard?.orientation &&
            this.board?.fen == detectedBoard?.fen
        if (sameBounds &&
            this.fromSq == from &&
            this.toSq == to &&
            this.pieceCode == piece &&
            this.sanText == san &&
            this.evalText == evalLabel &&
            this.enabledFlag == enabled &&
            abs(this.opacity - nextOpacity) < 0.005f
        ) {
            return
        }
        this.board = detectedBoard
        this.fromSq = from
        this.toSq = to
        this.pieceCode = piece
        this.sanText = san
        this.evalText = evalLabel
        this.enabledFlag = enabled
        this.opacity = nextOpacity
        invalidate()
    }

    private fun pieceName(code: String): String = when (code.lowercase()) {
        "p" -> "Pawn"
        "n" -> "Knight"
        "b" -> "Bishop"
        "r" -> "Rook"
        "q" -> "Queen"
        "k" -> "King"
        else -> "Piece"
    }

    private val boardFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val boardStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val connectorPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val knightPath = Path()
    private val dashedEffect = DashPathEffect(floatArrayOf(14f, 10f), 0f)

    private fun parseSq(sq: String): Pair<Int, Int>? {
        if (sq.length < 2) return null
        val col = "abcdefgh".indexOf(sq[0].lowercaseChar())
        val rank = sq[1].digitToIntOrNull() ?: return null
        if (col !in 0..7 || rank !in 1..8) return null
        return Pair(8 - rank, col) // (row, col)
    }

    private fun pieceFromFen(fen: String, row: Int, col: Int): Char? {
        val placement = fen.trim().split(Regex("\\s+")).firstOrNull() ?: return null
        val ranks = placement.split('/')
        if (ranks.size != 8 || row !in 0..7 || col !in 0..7) return null
        val rankStr = ranks[row]
        var cur = 0
        for (ch in rankStr) {
            if (ch in '1'..'8') {
                cur += ch.digitToInt()
            } else {
                if (cur == col) return ch.lowercaseChar()
                cur += 1
            }
            if (cur > col) return null
        }
        return null
    }

    private fun squareRect(bounds: RectF, row: Int, col: Int, orientation: Char): RectF {
        val visR = if (orientation == 'b') 7 - row else row
        val visC = if (orientation == 'b') 7 - col else col
        val sqW = bounds.width() / 8f
        val sqH = bounds.height() / 8f
        val l = bounds.left + visC * sqW
        val t = bounds.top + visR * sqH
        return RectF(l, t, l + sqW, t + sqH)
    }

    private fun drawBoardHighlights(canvas: Canvas, b: DetectedBoard, f: String, t: String, a: Int, dp: Float) {
        val from = parseSq(f) ?: return
        val to = parseSq(t) ?: return
        if (from == to) return

        val (fr, fc) = from
        val (tr, tc) = to
        val dr = tr - fr
        val dc = tc - fc
        val absR = abs(dr)
        val absC = abs(dc)

        val fenPiece = pieceFromFen(b.fen, fr, fc)
        val pType = fenPiece ?: pieceCode.lowercase().firstOrNull() ?: return

        val isKnight = pType == 'n' && ((absR == 2 && absC == 1) || (absR == 1 && absC == 2))
        val isCastle = pType == 'k' && dr == 0 && absC == 2

        val traversed = mutableListOf<Pair<Int, Int>>()
        val rookExtra = mutableListOf<Pair<Int, Int>>()
        when {
            isKnight -> { /* Knight jumps — never highlight jumped-over squares. */ }
            isCastle -> {
                val stepC = if (dc > 0) 1 else -1
                traversed.add(Pair(fr, fc + stepC))
                val rkFrom = if (dc > 0) 7 else 0
                val rkTo = if (dc > 0) 5 else 3
                val rkStep = if (rkTo > rkFrom) 1 else -1
                rookExtra.add(Pair(fr, rkFrom))
                var rc = rkFrom + rkStep
                while (rc != rkTo) {
                    if (rc != fc && rc != tc && rc != fc + stepC) rookExtra.add(Pair(fr, rc))
                    rc += rkStep
                }
            }
            pType == 'p' && dc == 0 && absR == 2 -> traversed.add(Pair(fr + dr / 2, fc))
            (pType == 'r' && (dr == 0 || dc == 0)) ||
                (pType == 'b' && absR == absC) ||
                (pType == 'q' && (dr == 0 || dc == 0 || absR == absC)) -> {
                val sR = if (dr == 0) 0 else if (dr > 0) 1 else -1
                val sC = if (dc == 0) 0 else if (dc > 0) 1 else -1
                val steps = max(absR, absC)
                for (s in 1 until steps) {
                    traversed.add(Pair(fr + sR * s, fc + sC * s))
                }
            }
        }

        val inset = 1.5f * dp
        val rx = 4f * dp

        // 1. Light purple traversed squares
        boardFillPaint.shader = null
        boardFillPaint.color = Color.argb((a * 0.30f).toInt(), 216, 180, 254)
        boardStrokePaint.color = Color.argb((a * 0.54f).toInt(), 233, 213, 255)
        boardStrokePaint.strokeWidth = 1.5f * dp
        boardStrokePaint.pathEffect = null
        for ((r, c) in traversed) {
            val sq = squareRect(b.bounds, r, c, b.orientation)
            sq.inset(inset, inset)
            canvas.drawRoundRect(sq, rx, rx, boardFillPaint)
            canvas.drawRoundRect(sq, rx, rx, boardStrokePaint)
        }

        // 1b. Optional castling rook route (subtle dashed lavender outline)
        if (rookExtra.isNotEmpty()) {
            boardFillPaint.color = Color.argb((a * 0.16f).toInt(), 233, 213, 255)
            boardStrokePaint.color = Color.argb((a * 0.52f).toInt(), 216, 180, 254)
            boardStrokePaint.pathEffect = dashedEffect
            for ((r, c) in rookExtra) {
                val sq = squareRect(b.bounds, r, c, b.orientation)
                sq.inset(inset * 1.6f, inset * 1.6f)
                canvas.drawRoundRect(sq, rx, rx, boardFillPaint)
                canvas.drawRoundRect(sq, rx, rx, boardStrokePaint)
            }
            boardStrokePaint.pathEffect = null
        }

        // 2. Subtle connected path + directional arrowhead (L-shaped for knights, direct ray for sliding/pawn double-push)
        val fromSqRect = squareRect(b.bounds, fr, fc, b.orientation)
        val toSqRect = squareRect(b.bounds, tr, tc, b.orientation)
        var arrowFromX = fromSqRect.centerX()
        var arrowFromY = fromSqRect.centerY()
        if (isKnight) {
            val kneePair = if (absR == 2) Pair(tr, fc) else Pair(fr, tc)
            val kneeRect = squareRect(b.bounds, kneePair.first, kneePair.second, b.orientation)
            arrowFromX = kneeRect.centerX()
            arrowFromY = kneeRect.centerY()
            knightPath.reset()
            knightPath.moveTo(fromSqRect.centerX(), fromSqRect.centerY())
            knightPath.lineTo(kneeRect.centerX(), kneeRect.centerY())
            knightPath.lineTo(toSqRect.centerX(), toSqRect.centerY())
            connectorPaint.color = Color.argb((a * 0.68f).toInt(), 233, 213, 255)
            connectorPaint.strokeWidth = 3.2f * dp
            connectorPaint.pathEffect = dashedEffect
            canvas.drawPath(knightPath, connectorPaint)
            connectorPaint.pathEffect = null
        } else {
            connectorPaint.color = Color.argb((a * 0.60f).toInt(), 216, 180, 254)
            connectorPaint.strokeWidth = 2.8f * dp
            connectorPaint.pathEffect = null
            canvas.drawLine(
                fromSqRect.centerX(), fromSqRect.centerY(),
                toSqRect.centerX(), toSqRect.centerY(),
                connectorPaint
            )
        }
        val angle = atan2((toSqRect.centerY() - arrowFromY).toDouble(), (toSqRect.centerX() - arrowFromX).toDouble())
        val tipDist = min(toSqRect.width(), toSqRect.height()) * 0.22f
        val tipX = toSqRect.centerX() - (cos(angle) * tipDist).toFloat()
        val tipY = toSqRect.centerY() - (sin(angle) * tipDist).toFloat()
        val headLen = min(toSqRect.width(), toSqRect.height()) * 0.26f
        val spread = 0.52
        knightPath.reset()
        knightPath.moveTo(tipX, tipY)
        knightPath.lineTo(
            tipX - (cos(angle - spread) * headLen).toFloat(),
            tipY - (sin(angle - spread) * headLen).toFloat()
        )
        knightPath.lineTo(
            tipX - (cos(angle + spread) * headLen).toFloat(),
            tipY - (sin(angle + spread) * headLen).toFloat()
        )
        knightPath.close()
        boardFillPaint.shader = null
        boardFillPaint.color = Color.argb((a * 0.90f).toInt(), 233, 213, 255)
        canvas.drawPath(knightPath, boardFillPaint)

        // 3. Darker rich purple destination square
        val dst = RectF(toSqRect).apply { inset(inset, inset) }
        boardFillPaint.shader = RadialGradient(
            dst.centerX(), dst.centerY(), max(dst.width(), dst.height()) * 0.65f,
            intArrayOf(
                Color.argb((a * 0.60f).toInt(), 88, 28, 135),
                Color.argb((a * 0.68f).toInt(), 59, 7, 100),
                Color.argb((a * 0.74f).toInt(), 46, 16, 101)
            ),
            null,
            Shader.TileMode.CLAMP
        )
        boardStrokePaint.color = Color.argb((a * 0.92f).toInt(), 168, 85, 247)
        boardStrokePaint.strokeWidth = 2.8f * dp
        canvas.drawRoundRect(dst, 5f * dp, 5f * dp, boardFillPaint)
        canvas.drawRoundRect(dst, 5f * dp, 5f * dp, boardStrokePaint)

        // 4. Bright electric purple source piece glow (keeps piece artwork clearly visible)
        val src = RectF(fromSqRect).apply { inset(inset, inset) }
        boardFillPaint.shader = RadialGradient(
            src.centerX(), src.centerY(), max(src.width(), src.height()) * 0.56f,
            intArrayOf(
                Color.argb((a * 0.32f).toInt(), 245, 243, 255),
                Color.argb((a * 0.44f).toInt(), 192, 132, 252),
                Color.argb((a * 0.16f).toInt(), 124, 58, 237)
            ),
            null,
            Shader.TileMode.CLAMP
        )
        boardStrokePaint.color = Color.argb((a * 0.96f).toInt(), 243, 232, 255)
        boardStrokePaint.strokeWidth = 2.6f * dp
        canvas.drawRoundRect(src, 6f * dp, 6f * dp, boardFillPaint)
        canvas.drawRoundRect(src, 6f * dp, 6f * dp, boardStrokePaint)
        boardFillPaint.shader = null
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (!enabledFlag) return
        val b = board ?: return
        val f = fromSq?.takeIf { it.length == 2 }?.uppercase() ?: return
        val t = toSq?.takeIf { it.length == 2 }?.uppercase() ?: return

        val dp = resources.displayMetrics.density
        val a = (opacity * 255).toInt().coerceIn(80, 255)
        val boxW = b.bounds.width().coerceAtLeast(220f * dp)
        val boxH = 88f * dp
        val margin = 10f * dp

        getLocationOnScreen(viewScreenLoc)
        val screenLeft = viewScreenLoc[0].toFloat()
        val screenTop = viewScreenLoc[1].toFloat()
        val minLeft = screenLeft + margin
        val maxLeft = (screenLeft + width - boxW - margin).coerceAtLeast(minLeft)
        val minTop = screenTop + margin
        val maxTop = (screenTop + height - boxH - margin).coerceAtLeast(minTop)
        val belowTop = b.bounds.bottom + margin
        val spaceBelow = (screenTop + height - margin) - belowTop
        val spaceAbove = (b.bounds.top - margin) - minTop
        val placeAbove = spaceBelow < boxH && spaceAbove > spaceBelow
        val desiredTop = if (placeAbove) {
            (b.bounds.top - margin - boxH).coerceIn(minTop, maxTop)
        } else {
            belowTop.coerceIn(minTop, maxTop)
        }
        val safeLeft = (b.bounds.centerX() - boxW / 2f).coerceIn(minLeft, maxLeft)
        val cardRect = RectF(safeLeft, desiredTop, safeLeft + boxW, desiredTop + boxH)

        val saveCount = canvas.save()
        canvas.translate(-screenLeft, -screenTop)
        try {
            // Draw the 3-state universal purple move highlight directly on the detected board
            drawBoardHighlights(canvas, b, f, t, a, dp)

            // Draw the preserved PIECE TO MOVE card strictly BELOW the board
            if (cachedCardShader == null || lastCardShaderAlpha != a || lastCardShaderRect != cardRect) {
                lastCardShaderRect.set(cardRect)
                lastCardShaderAlpha = a
                cachedCardShader = LinearGradient(
                    cardRect.left, cardRect.top, cardRect.right, cardRect.bottom,
                    intArrayOf(
                        Color.argb((a * 0.96f).toInt(), 59, 7, 100),
                        Color.argb((a * 0.98f).toInt(), 24, 10, 48),
                        Color.argb((a * 0.99f).toInt(), 11, 7, 24)
                    ),
                    null,
                    Shader.TileMode.CLAMP
                )
            }
            cardFillPaint.shader = cachedCardShader
            cardStrokePaint.color = Color.argb((a * 0.85f).toInt(), 192, 132, 252)
            canvas.drawRoundRect(cardRect, 14f * dp, 14f * dp, cardFillPaint)
            canvas.drawRoundRect(cardRect, 14f * dp, 14f * dp, cardStrokePaint)

            val padX = 14f * dp
            // Header row: PIECE TO MOVE + eval
            labelPaint.textSize = 10f * dp
            labelPaint.color = Color.argb(a, 233, 213, 255)
            labelPaint.textAlign = Paint.Align.LEFT
            canvas.drawText("PIECE TO MOVE", cardRect.left + padX, cardRect.top + 18f * dp, labelPaint)
            if (evalText.isNotBlank()) {
                labelPaint.color = Color.argb(a, 125, 211, 252)
                labelPaint.textAlign = Paint.Align.RIGHT
                canvas.drawText(evalText, cardRect.right - padX, cardRect.top + 18f * dp, labelPaint)
            }

            // Piece name + SAN
            titlePaint.textSize = 16f * dp
            titlePaint.color = Color.argb(a, 255, 255, 255)
            titlePaint.textAlign = Paint.Align.LEFT
            val rawHeadline = if (sanText.isNotBlank()) "${pieceName(pieceCode)}  $sanText" else pieceName(pieceCode)
            val maxHeadlineW = max(1f, cardRect.width() - padX * 2f)
            val headline = if (titlePaint.measureText(rawHeadline) > maxHeadlineW) {
                var clipped = rawHeadline
                while (clipped.length > 1 && titlePaint.measureText("$clipped…") > maxHeadlineW) {
                    clipped = clipped.dropLast(1)
                }
                "$clipped…"
            } else {
                rawHeadline
            }
            canvas.drawText(headline, cardRect.left + padX, cardRect.top + 40f * dp, titlePaint)

            // FROM / TO chips
            val chipTop = cardRect.top + 50f * dp
            val chipH = 28f * dp
            val gap = 8f * dp
            val chipW = (cardRect.width() - padX * 2 - gap) / 2f
            val fromRect = RectF(cardRect.left + padX, chipTop, cardRect.left + padX + chipW, chipTop + chipH)
            val toRect = RectF(fromRect.right + gap, chipTop, fromRect.right + gap + chipW, chipTop + chipH)

            chipFillPaint.color = Color.argb((a * 0.7f).toInt(), 59, 7, 100)
            chipStrokePaint.color = Color.argb((a * 0.55f).toInt(), 216, 180, 254)
            canvas.drawRoundRect(fromRect, 8f * dp, 8f * dp, chipFillPaint)
            canvas.drawRoundRect(fromRect, 8f * dp, 8f * dp, chipStrokePaint)
            chipFillPaint.color = Color.argb((a * 0.76f).toInt(), 88, 28, 135)
            canvas.drawRoundRect(toRect, 8f * dp, 8f * dp, chipFillPaint)
            canvas.drawRoundRect(toRect, 8f * dp, 8f * dp, chipStrokePaint)

            valuePaint.textSize = 12f * dp
            valuePaint.color = Color.argb(a, 255, 255, 255)
            valuePaint.textAlign = Paint.Align.CENTER
            canvas.drawText("FROM: $f", fromRect.centerX(), fromRect.centerY() + 4.5f * dp, valuePaint)
            canvas.drawText("TO: $t", toRect.centerX(), toRect.centerY() + 4.5f * dp, valuePaint)
        } finally {
            canvas.restoreToCount(saveCount)
        }
    }
}
