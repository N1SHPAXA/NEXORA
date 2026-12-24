package com.nexus.brawl

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * Developer-only Scan Diagnostics & Capture Preview screen.
 * Shows the ACTUAL latest frame captured by MediaProjection (with detected board box, 8x8 grid,
 * and W/B piece markers overlaid) plus real live status for every pipeline stage.
 * Never exposed inside the normal BRAWL floating UI.
 */
class ScanDiagnosticsActivity : AppCompatActivity() {

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var previewImage: ImageView
    private lateinit var previewMetaText: TextView
    private lateinit var rowsContainer: LinearLayout
    private lateinit var techText: TextView
    private var displayedPreview: Bitmap? = null
    private var lastPreviewStamp: Long = -1L

    private val rowValues = LinkedHashMap<String, TextView>()

    private val refreshRunnable = object : Runnable {
        override fun run() {
            renderSnapshot()
            handler.postDelayed(this, 500L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dp = resources.displayMetrics.density

        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.rgb(6, 7, 15))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (16 * dp).toInt()
            setPadding(pad, (42 * dp).toInt(), pad, (28 * dp).toInt())
        }

        val title = TextView(this).apply {
            text = "BRAWL Scan Diagnostics (Developer)"
            textSize = 18f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        val subtitle = TextView(this).apply {
            text = "Shows real pipeline measurements and the actual captured MediaProjection frame. No simulated values."
            textSize = 12f
            setTextColor(Color.rgb(165, 173, 200))
            setPadding(0, (4 * dp).toInt(), 0, (12 * dp).toInt())
        }
        root.addView(title)
        root.addView(subtitle)

        // Capture preview card
        val previewCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val p = (12 * dp).toInt()
            setPadding(p, p, p, p)
            background = GradientDrawable().apply {
                cornerRadius = 14 * dp
                setColor(Color.rgb(14, 15, 30))
                setStroke((1 * dp).toInt(), Color.argb(130, 168, 85, 247))
            }
        }
        val previewLabel = TextView(this).apply {
            text = "ACTUAL CAPTURED FRAME PREVIEW (Purple = Board · Cyan = 8×8 Grid)"
            textSize = 10.5f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.rgb(216, 180, 254))
            setPadding(0, 0, 0, (6 * dp).toInt())
        }
        previewImage = ImageView(this).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            setBackgroundColor(Color.rgb(4, 5, 10))
            minimumHeight = (180 * dp).toInt()
            maxHeight = (380 * dp).toInt()
        }
        previewMetaText = TextView(this).apply {
            text = "No frame captured yet."
            textSize = 11f
            setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.rgb(148, 163, 184))
            setPadding(0, (8 * dp).toInt(), 0, 0)
        }
        previewCard.addView(previewLabel)
        previewCard.addView(
            previewImage,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        )
        previewCard.addView(previewMetaText)
        root.addView(previewCard)

        // Action buttons row 1
        val btnRow1 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, (12 * dp).toInt(), 0, 0)
        }
        btnRow1.addView(
            styledButton("Re-scan Now", Color.rgb(109, 40, 217)) { triggerFreshScan() },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = (6 * dp).toInt()
            }
        )
        btnRow1.addView(
            styledButton("Copy Report", Color.rgb(30, 41, 59)) { copyReport() },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = (6 * dp).toInt()
            }
        )
        root.addView(btnRow1)

        // 11-row real diagnostic table
        val tableCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val p = (12 * dp).toInt()
            setPadding(p, p, p, p)
            background = GradientDrawable().apply {
                cornerRadius = 14 * dp
                setColor(Color.rgb(12, 13, 26))
                setStroke((1 * dp).toInt(), Color.argb(90, 148, 163, 255))
            }
        }
        rowsContainer = tableCard
        val keys = listOf(
            "Permission",
            "Capture session",
            "Screen frame",
            "Image conversion",
            "Board detection",
            "Board coordinates",
            "Square detection",
            "Piece recognition",
            "FEN generation",
            "Engine analysis",
            "Recommended move"
        )
        for ((idx, key) in keys.withIndex()) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(0, if (idx == 0) 0 else (7 * dp).toInt(), 0, (7 * dp).toInt())
            }
            val lbl = TextView(this).apply {
                text = key.uppercase()
                textSize = 10f
                setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(Color.rgb(148, 163, 184))
            }
            val valView = TextView(this).apply {
                text = "—"
                textSize = 12f
                setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
                setTextColor(Color.WHITE)
                setPadding(0, (2 * dp).toInt(), 0, 0)
            }
            row.addView(lbl)
            row.addView(valView)
            tableCard.addView(row)
            rowValues[key] = valView
        }
        root.addView(
            tableCard,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (12 * dp).toInt() }
        )

        // Technical details readout
        techText = TextView(this).apply {
            textSize = 11f
            setTypeface(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.rgb(203, 213, 225))
            val p = (12 * dp).toInt()
            setPadding(p, p, p, p)
            background = GradientDrawable().apply {
                cornerRadius = 12 * dp
                setColor(Color.rgb(10, 12, 22))
                setStroke((1 * dp).toInt(), Color.argb(70, 100, 116, 139))
            }
        }
        root.addView(
            techText,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = (12 * dp).toInt() }
        )

        // Action buttons row 2
        val btnRow2 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, (12 * dp).toInt(), 0, 0)
        }
        btnRow2.addView(
            styledButton("Clear Preview", Color.rgb(30, 41, 59)) {
                BrawlScanDiagnostics.clearPreview()
                displayedPreview?.takeIf { !it.isRecycled }?.recycle()
                displayedPreview = null
                previewImage.setImageDrawable(null)
                lastPreviewStamp = -1L
                renderSnapshot()
            },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = (6 * dp).toInt()
            }
        )
        btnRow2.addView(
            styledButton("Close", Color.rgb(20, 24, 52)) { finish() },
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = (6 * dp).toInt()
            }
        )
        root.addView(btnRow2)

        scroll.addView(root)
        setContentView(scroll)
    }

    override fun onResume() {
        super.onResume()
        renderSnapshot()
        handler.postDelayed(refreshRunnable, 500L)
    }

    override fun onPause() {
        super.onPause()
        handler.removeCallbacks(refreshRunnable)
    }

    override fun onDestroy() {
        handler.removeCallbacks(refreshRunnable)
        displayedPreview?.takeIf { !it.isRecycled }?.recycle()
        displayedPreview = null
        super.onDestroy()
    }

    private fun triggerFreshScan() {
        if (BrawlOverlayService.hasActiveProjection()) {
            val intent = Intent(this, BrawlOverlayService::class.java).apply {
                action = BrawlOverlayService.ACTION_FORCE_RESCAN
            }
            runCatching { ContextCompat.startForegroundService(this, intent) }
            Toast.makeText(this, "Requested fresh frame scan — switch to chessboard.", Toast.LENGTH_SHORT).show()
        } else {
            val intent = Intent(this, ScreenCaptureRequestActivity::class.java)
            runCatching { startActivity(intent) }
                .onFailure { Toast.makeText(this, "Could not launch screen-capture prompt.", Toast.LENGTH_SHORT).show() }
        }
    }

    private fun copyReport() {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("NEXORA BRAWL Diagnostics", BrawlScanDiagnostics.formatTextReport()))
        Toast.makeText(this, "Diagnostic report copied.", Toast.LENGTH_SHORT).show()
    }

    private fun renderSnapshot() {
        val s = BrawlScanDiagnostics.getSnapshot()
        setRow("Permission", s.permissionStatus, isGood = s.permissionStatus.startsWith("Granted"))
        setRow("Capture session", s.captureSessionStatus, isGood = s.captureSessionStatus.startsWith("Running"))
        setRow("Screen frame", s.screenFrameStatus, isGood = s.frameCount > 0L && s.screenFrameStatus.startsWith("Received"))
        setRow("Image conversion", s.imageConversionStatus, isGood = s.imageConversionStatus.startsWith("Successful"))
        setRow("Board detection", s.boardDetectionStatus, isGood = s.boardDetectionStatus.startsWith("Found"))
        setRow("Board coordinates", s.boardCoordsText, isGood = s.boardCoordsText != "None")
        setRow("Square detection", s.squareDetectionStatus, isGood = s.detectedSquares == 64)
        setRow("Piece recognition", s.pieceRecognitionStatus, isGood = s.whitePieces > 0 && s.blackPieces > 0)
        setRow("FEN generation", s.fenGenerationStatus, isGood = s.fenGenerationStatus.startsWith("Valid"))
        setRow("Engine analysis", s.engineAnalysisStatus, isGood = s.engineAnalysisStatus.startsWith("Completed") || s.engineAnalysisStatus.startsWith("Started"))
        setRow("Recommended move", s.recommendedMoveStatus, isGood = s.recommendedMoveStatus != "None")

        techText.text = buildString {
            appendLine("Mode:        ${s.captureModeHint}")
            appendLine("Buffer:      ${s.frameWidth}x${s.frameHeight} | pxStride=${s.pixelStride} | rowStride=${s.rowStride} | rem=${s.bufferRemaining}")
            appendLine("Vision:      ${s.detectionMethod} | edgeX=${"%.1f".format(s.edgeScoreX)} | edgeY=${"%.1f".format(s.edgeScoreY)} | rgbDiff=${"%.1f".format(s.rgbDiff)} | parity=${s.parityHits}/64")
            appendLine("Confidence:  ${s.confidence}% | Orient: ${s.orientation} | Legal moves: ${s.legalMovesCount}")
            if (s.candidateFen.isNotBlank()) appendLine("Candidate:   ${s.candidateFen}")
            if (s.validatedFen.isNotBlank()) appendLine("Valid FEN:   ${s.validatedFen}")
            if (s.lastErrorStage.isNotBlank() || s.lastErrorDetail.isNotBlank()) {
                appendLine("Last Error:  [${s.lastErrorStage}] ${s.lastErrorDetail}")
            }
            val recent = BrawlScanDiagnostics.getRecentEvents()
            if (recent.isNotEmpty()) {
                appendLine()
                appendLine("Pipeline log:")
                for (ev in recent.takeLast(10)) {
                    appendLine(ev)
                }
            }
        }

        previewMetaText.text = BrawlScanDiagnostics.getPreviewMeta()
        if (s.hasPreview && s.updatedAtMs != lastPreviewStamp) {
            val copy = BrawlScanDiagnostics.copyPreviewBitmap()
            if (copy != null) {
                val prev = displayedPreview
                displayedPreview = copy
                previewImage.setImageBitmap(copy)
                lastPreviewStamp = s.updatedAtMs
                if (prev != null && !prev.isRecycled) prev.recycle()
            }
        }
    }

    private fun setRow(key: String, value: String, isGood: Boolean) {
        val tv = rowValues[key] ?: return
        tv.text = value
        tv.setTextColor(
            when {
                isGood -> Color.rgb(134, 239, 172) // green-300
                value.contains("Failed", ignoreCase = true) ||
                    value.contains("Denied", ignoreCase = true) ||
                    value.contains("Not found", ignoreCase = true) -> Color.rgb(252, 165, 165) // red-300
                else -> Color.rgb(226, 232, 240)
            }
        )
    }

    private fun styledButton(label: String, bgColor: Int, onClick: () -> Unit): Button {
        val dp = resources.displayMetrics.density
        return Button(this).apply {
            text = label
            isAllCaps = false
            gravity = Gravity.CENTER
            minimumHeight = (42 * dp).toInt()
            setTextColor(Color.WHITE)
            textSize = 12.5f
            setTypeface(Typeface.SANS_SERIF, Typeface.BOLD)
            background = GradientDrawable().apply {
                cornerRadius = 11 * dp
                setColor(bgColor)
                setStroke((1 * dp).toInt(), Color.argb(140, 168, 85, 247))
            }
            setOnClickListener { onClick() }
        }
    }
}
