package com.nexus.brawl

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.view.View
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * Lightweight Canvas 8×8 board preview displayed inside Floating BRAWL.
 * Shows the real detected/validated FEN position, board orientation, and
 * highlights the WHICH PIECE? move (origin cyan, destination violet, travel arrow).
 */
class BrawlBoardMiniView(context: Context) : View(context) {

    private var fen: String = ""
    private var orientation: Char = 'w'
    private var highlightFrom: String = ""
    private var highlightTo: String = ""

    private val lightSqPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(42, 46, 74) }
    private val darkSqPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(18, 20, 38) }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.5f
        color = Color.argb(145, 139, 92, 246)
    }
    private val fromFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(120, 56, 189, 248) }
    private val toFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(140, 168, 85, 247) }
    private val fromStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
        color = Color.rgb(56, 189, 248)
    }
    private val toStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3f
        color = Color.rgb(216, 180, 254)
    }
    private val pieceWhitePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.rgb(248, 250, 252)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.DEFAULT_BOLD
        setShadowLayer(2f, 0f, 1f, Color.argb(200, 0, 0, 0))
    }
    private val pieceBlackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.rgb(20, 14, 34)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.DEFAULT_BOLD
        setShadowLayer(2f, 0f, 0f, Color.argb(180, 167, 139, 250))
    }
    private val coordPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(150, 148, 163, 184)
        typeface = Typeface.MONOSPACE
    }
    private val arrowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val headPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(235, 243, 232, 255)
    }

    fun setBoardState(fenStr: String, orient: Char, fromSq: String?, toSq: String?) {
        fen = fenStr
        orientation = if (orient == 'b') 'b' else 'w'
        highlightFrom = fromSq ?: ""
        highlightTo = toSq ?: ""
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val size = min(w, (resources.displayMetrics.density * 224).toInt())
        setMeasuredDimension(size, size)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val boardSize = min(width, height).toFloat()
        if (boardSize <= 0f) return
        val sq = boardSize / 8f

        val board = Array(8) { arrayOfNulls<Char>(8) }
        val placement = fen.trim().split(Regex("\\s+")).firstOrNull() ?: ""
        val ranks = placement.split('/')
        if (ranks.size == 8) {
            for (r in 0 until 8) {
                var c = 0
                for (ch in ranks[r]) {
                    if (ch in '1'..'8') c += ch - '0'
                    else if (c < 8) {
                        board[r][c] = ch
                        c++
                    }
                }
            }
        }

        val fromCoord = parseSquare(highlightFrom)
        val toCoord = parseSquare(highlightTo)

        pieceWhitePaint.textSize = sq * 0.72f
        pieceBlackPaint.textSize = sq * 0.72f
        coordPaint.textSize = sq * 0.22f

        for (vr in 0 until 8) {
            for (vc in 0 until 8) {
                val r = if (orientation == 'w') vr else 7 - vr
                val c = if (orientation == 'w') vc else 7 - vc
                val left = vc * sq
                val top = vr * sq
                val rect = RectF(left, top, left + sq, top + sq)
                canvas.drawRect(rect, if ((r + c) % 2 == 0) lightSqPaint else darkSqPaint)

                if (fromCoord != null && fromCoord.first == r && fromCoord.second == c) {
                    canvas.drawRect(rect, fromFillPaint)
                    canvas.drawRect(left + 1.5f, top + 1.5f, left + sq - 1.5f, top + sq - 1.5f, fromStrokePaint)
                }
                if (toCoord != null && toCoord.first == r && toCoord.second == c) {
                    canvas.drawRect(rect, toFillPaint)
                    canvas.drawRect(left + 1.5f, top + 1.5f, left + sq - 1.5f, top + sq - 1.5f, toStrokePaint)
                }

                // Subtle edge coordinates
                if (vc == 0) {
                    val rankLabel = "${'8' - r}"
                    canvas.drawText(rankLabel, left + sq * 0.08f, top + sq * 0.26f, coordPaint)
                }
                if (vr == 7) {
                    val fileLabel = "${('a'.code + c).toChar()}"
                    canvas.drawText(fileLabel, left + sq * 0.74f, top + sq * 0.92f, coordPaint)
                }

                val piece = board[r][c]
                if (piece != null) {
                    val glyph = pieceGlyph(piece)
                    val paint = if (piece.isUpperCase()) pieceWhitePaint else pieceBlackPaint
                    val fm = paint.fontMetrics
                    val baseline = top + sq / 2f - (fm.ascent + fm.descent) / 2f
                    canvas.drawText(glyph, left + sq / 2f, baseline, paint)
                }
            }
        }

        // Draw move arrow cleanly above pieces
        if (fromCoord != null && toCoord != null) {
            val fvr = if (orientation == 'w') fromCoord.first else 7 - fromCoord.first
            val fvc = if (orientation == 'w') fromCoord.second else 7 - fromCoord.second
            val tvr = if (orientation == 'w') toCoord.first else 7 - toCoord.first
            val tvc = if (orientation == 'w') toCoord.second else 7 - toCoord.second

            val x1 = (fvc + 0.5f) * sq
            val y1 = (fvr + 0.5f) * sq
            val x2 = (tvc + 0.5f) * sq
            val y2 = (tvr + 0.5f) * sq

            arrowPaint.strokeWidth = sq * 0.14f
            arrowPaint.shader = LinearGradient(
                x1, y1, x2, y2,
                Color.argb(195, 56, 189, 248),
                Color.argb(235, 192, 132, 252),
                Shader.TileMode.CLAMP
            )
            val angle = atan2((y2 - y1).toDouble(), (x2 - x1).toDouble())
            val headLen = sq * 0.34f
            val endX = (x2 - headLen * 0.65 * cos(angle)).toFloat()
            val endY = (y2 - headLen * 0.65 * sin(angle)).toFloat()
            canvas.drawLine(x1, y1, endX, endY, arrowPaint)

            val path = Path().apply {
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
            canvas.drawPath(path, headPaint)
        }

        canvas.drawRect(1.25f, 1.25f, boardSize - 1.25f, boardSize - 1.25f, borderPaint)
    }

    private fun parseSquare(sq: String): Pair<Int, Int>? {
        if (sq.length != 2) return null
        val f = sq[0].lowercaseChar()
        val r = sq[1]
        if (f !in 'a'..'h' || r !in '1'..'8') return null
        return Pair('8' - r, f - 'a')
    }

    private fun pieceGlyph(ch: Char): String = when (ch) {
        'K' -> "♔"
        'Q' -> "♕"
        'R' -> "♖"
        'B' -> "♗"
        'N' -> "♘"
        'P' -> "♙"
        'k' -> "♚"
        'q' -> "♛"
        'r' -> "♜"
        'b' -> "♝"
        'n' -> "♞"
        'p' -> "♟"
        else -> ""
    }
}
