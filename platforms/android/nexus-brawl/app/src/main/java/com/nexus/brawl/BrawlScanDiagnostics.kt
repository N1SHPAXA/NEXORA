package com.nexus.brawl

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.util.Log
import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

data class PreviewPieceMarker(
    val row: Int,
    val col: Int,
    val color: Char, // 'w' or 'b'
    val piece: Char  // 'p','n','b','r','q','k'
)

data class VisionDiagnostics(
    val method: String = "none",
    val frameWidth: Int = 0,
    val frameHeight: Int = 0,
    val roiLeft: Int = 0,
    val roiTop: Int = 0,
    val roiWidth: Int = 0,
    val roiHeight: Int = 0,
    val edgeScoreX: Double = 0.0,
    val edgeScoreY: Double = 0.0,
    val rgbDiff: Double = 0.0,
    val parityHits: Int = 0,
    val detectedSquares: Int = 0,
    val occupiedCount: Int = 0,
    val whitePieces: Int = 0,
    val blackPieces: Int = 0,
    val candidateFen: String = "",
    val validationError: String = "",
    val rawBounds: RectF? = null,
    val pieces: List<PreviewPieceMarker> = emptyList(),
    val adjacentRatio: Double = 0.0,
    val colorMargin: Double = 0.0,
    val aspectRatio: Double = 1.0,
    val orientationConfidence: Int = 0
)

data class ScanDiagnosticSnapshot(
    val updatedAtMs: Long = 0L,
    val permissionStatus: String = "Not requested",
    val captureSessionStatus: String = "Stopped",
    val captureModeHint: String = "None",
    val frameCount: Long = 0L,
    val lastFrameAtMs: Long = 0L,
    val screenFrameStatus: String = "No frame received",
    val frameWidth: Int = 0,
    val frameHeight: Int = 0,
    val pixelStride: Int = 0,
    val rowStride: Int = 0,
    val bufferRemaining: Int = 0,
    val imageConversionStatus: String = "Not run",
    val boardDetectionStatus: String = "Not run",
    val boardCoordsText: String = "None",
    val detectionMethod: String = "none",
    val edgeScoreX: Double = 0.0,
    val edgeScoreY: Double = 0.0,
    val rgbDiff: Double = 0.0,
    val parityHits: Int = 0,
    val detectedSquares: Int = 0,
    val squareDetectionStatus: String = "0 detected",
    val occupiedCount: Int = 0,
    val whitePieces: Int = 0,
    val blackPieces: Int = 0,
    val pieceRecognitionStatus: String = "Not run",
    val fenGenerationStatus: String = "Not run",
    val candidateFen: String = "",
    val validatedFen: String = "",
    val orientation: String = "-",
    val legalMovesCount: Int = 0,
    val confidence: Int = 0,
    val engineAnalysisStatus: String = "Idle",
    val recommendedMoveStatus: String = "None",
    val lastErrorStage: String = "",
    val lastErrorDetail: String = "",
    val hasPreview: Boolean = false,
    val adjacentRatio: Double = 0.0,
    val colorMargin: Double = 0.0
)

/**
 * Thread-safe developer diagnostic store shared between ScreenCaptureRequestActivity,
 * BrawlOverlayService, and ScanDiagnosticsActivity. Keeps only REAL measurements and
 * the actual latest captured frame (annotated with detected board box & 8x8 grid).
 */
object BrawlScanDiagnostics {
    private const val TAG = "NexusBrawlPipeline"
    private const val MAX_PREVIEW_DIM = 720
    private const val MAX_EVENTS = 28
    private val lock = Any()
    private val timeFmt = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)
    private val eventLog = ArrayDeque<String>(MAX_EVENTS)

    @Volatile
    private var snapshot = ScanDiagnosticSnapshot()

    private var previewBitmap: Bitmap? = null
    private var previewMeta: String = "No frame captured yet."

    fun getSnapshot(): ScanDiagnosticSnapshot = snapshot

    fun getPreviewMeta(): String = synchronized(lock) { previewMeta }

    fun logStage(stage: String, detail: String = "") {
        val line = if (detail.isNotBlank()) "$stage: $detail" else stage
        Log.i(TAG, line)
        synchronized(lock) {
            val stamp = timeFmt.format(Date())
            if (eventLog.size >= MAX_EVENTS) {
                eventLog.removeFirst()
            }
            eventLog.addLast("$stamp $line")
        }
    }

    fun getRecentEvents(): List<String> = synchronized(lock) { eventLog.toList() }

    fun update(transform: (ScanDiagnosticSnapshot) -> ScanDiagnosticSnapshot) {
        synchronized(lock) {
            snapshot = transform(snapshot).copy(updatedAtMs = System.currentTimeMillis())
        }
    }

    fun recordError(stage: String, detail: String) {
        logStage("ERROR[$stage]", detail)
        update { cur ->
            cur.copy(
                lastErrorStage = stage,
                lastErrorDetail = detail
            )
        }
    }

    fun updatePreviewFrame(
        source: Bitmap,
        rawBounds: RectF?,
        pieces: List<PreviewPieceMarker>,
        meta: String
    ) {
        if (source.isRecycled || source.width <= 0 || source.height <= 0) return
        val maxDim = max(source.width, source.height).coerceAtLeast(1)
        val scale = min(1f, MAX_PREVIEW_DIM.toFloat() / maxDim.toFloat())
        val dstW = max(1, (source.width * scale).toInt())
        val dstH = max(1, (source.height * scale).toInt())

        val rendered = runCatching {
            val out = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            val srcRect = RectF(0f, 0f, source.width.toFloat(), source.height.toFloat())
            val dstRect = RectF(0f, 0f, dstW.toFloat(), dstH.toFloat())
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
            canvas.drawBitmap(source, null, dstRect, paint)

            if (rawBounds != null && rawBounds.width() > 8f && rawBounds.height() > 8f) {
                val b = RectF(
                    rawBounds.left * scale,
                    rawBounds.top * scale,
                    rawBounds.right * scale,
                    rawBounds.bottom * scale
                )
                // Draw 8x8 internal grid
                val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = Color.argb(215, 56, 189, 248) // crisp cyan
                    style = Paint.Style.STROKE
                    strokeWidth = 1.6f
                }
                val sqW = b.width() / 8f
                val sqH = b.height() / 8f
                for (i in 1..7) {
                    val x = b.left + i * sqW
                    val y = b.top + i * sqH
                    canvas.drawLine(x, b.top, x, b.bottom, gridPaint)
                    canvas.drawLine(b.left, y, b.right, y, gridPaint)
                }
                // Draw detected outer boundary
                val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = Color.argb(255, 192, 132, 252) // bright purple
                    style = Paint.Style.STROKE
                    strokeWidth = 3.5f
                }
                canvas.drawRect(b, borderPaint)

                // Draw detected piece markers (white circle / dark circle + piece letter)
                val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
                val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = 1.6f
                }
                val txtPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                    textAlign = Paint.Align.CENTER
                    textSize = max(9f, sqH * 0.34f)
                }
                val dotR = max(5f, min(sqW, sqH) * 0.24f)
                for (pm in pieces) {
                    val cx = b.left + (pm.col + 0.5f) * sqW
                    val cy = b.top + (pm.row + 0.5f) * sqH
                    if (pm.color == 'w') {
                        fillPaint.color = Color.argb(210, 248, 250, 252)
                        ringPaint.color = Color.argb(240, 15, 23, 42)
                        txtPaint.color = Color.rgb(15, 23, 42)
                    } else {
                        fillPaint.color = Color.argb(210, 17, 24, 39)
                        ringPaint.color = Color.argb(240, 216, 180, 254)
                        txtPaint.color = Color.rgb(248, 250, 252)
                    }
                    canvas.drawCircle(cx, cy, dotR, fillPaint)
                    canvas.drawCircle(cx, cy, dotR, ringPaint)
                    val lbl = if (pm.color == 'w') pm.piece.uppercaseChar().toString() else pm.piece.toString()
                    canvas.drawText(lbl, cx, cy + txtPaint.textSize * 0.36f, txtPaint)
                }
            }
            // Quiet unused check keeps clarity
            srcRect.width()
            out
        }.getOrNull() ?: return

        synchronized(lock) {
            val prev = previewBitmap
            previewBitmap = rendered
            previewMeta = meta
            snapshot = snapshot.copy(hasPreview = true, updatedAtMs = System.currentTimeMillis())
            if (prev != null && !prev.isRecycled) {
                prev.recycle()
            }
        }
    }

    fun copyPreviewBitmap(): Bitmap? {
        synchronized(lock) {
            val cur = previewBitmap ?: return null
            if (cur.isRecycled) return null
            return runCatching { cur.copy(Bitmap.Config.ARGB_8888, false) }.getOrNull()
        }
    }

    fun clearPreview() {
        synchronized(lock) {
            val prev = previewBitmap
            previewBitmap = null
            previewMeta = "Preview cleared."
            snapshot = snapshot.copy(hasPreview = false, updatedAtMs = System.currentTimeMillis())
            if (prev != null && !prev.isRecycled) {
                prev.recycle()
            }
        }
    }

    fun formatTextReport(): String {
        val s = getSnapshot()
        return buildString {
            appendLine("=== NEXORA BRAWL ANDROID SCAN DIAGNOSTICS ===")
            appendLine("Permission:        ${s.permissionStatus}")
            appendLine("Capture session:   ${s.captureSessionStatus}")
            appendLine("Capture mode:      ${s.captureModeHint}")
            appendLine("Screen frame:      ${s.screenFrameStatus}")
            appendLine("Frame details:     ${s.frameWidth}x${s.frameHeight}, pixelStride=${s.pixelStride}, rowStride=${s.rowStride}, remaining=${s.bufferRemaining}")
            appendLine("Image conversion:  ${s.imageConversionStatus}")
            appendLine("Board detection:   ${s.boardDetectionStatus}")
            appendLine("Method:            ${s.detectionMethod} (edgeX=${"%.1f".format(s.edgeScoreX)}, edgeY=${"%.1f".format(s.edgeScoreY)}, rgbDiff=${"%.1f".format(s.rgbDiff)}, parity=${s.parityHits}/64, alt=${(s.adjacentRatio * 100).toInt()}%, colorGap=${"%.1f".format(s.colorMargin)})")
            appendLine("Board coordinates: ${s.boardCoordsText}")
            appendLine("Square detection:  ${s.squareDetectionStatus}")
            appendLine("Piece recognition: ${s.pieceRecognitionStatus}")
            appendLine("FEN generation:    ${s.fenGenerationStatus}")
            if (s.candidateFen.isNotBlank()) appendLine("Candidate FEN:     ${s.candidateFen}")
            if (s.validatedFen.isNotBlank()) appendLine("Validated FEN:     ${s.validatedFen}")
            appendLine("Orientation/Conf:  ${s.orientation} / ${s.confidence}% (legal moves: ${s.legalMovesCount})")
            appendLine("Engine analysis:   ${s.engineAnalysisStatus}")
            appendLine("Recommended move:  ${s.recommendedMoveStatus}")
            if (s.lastErrorStage.isNotBlank() || s.lastErrorDetail.isNotBlank()) {
                appendLine("Last error:        [${s.lastErrorStage}] ${s.lastErrorDetail}")
            }
            val events = getRecentEvents()
            if (events.isNotEmpty()) {
                appendLine()
                appendLine("Recent pipeline events:")
                for (ev in events.takeLast(14)) {
                    appendLine("  $ev")
                }
            }
        }
    }
}
