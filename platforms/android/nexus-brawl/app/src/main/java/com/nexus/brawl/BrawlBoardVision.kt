package com.nexus.brawl

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

data class DetectedBoard(
    val bounds: RectF,
    val orientation: Char, // 'w' or 'b'
    val fen: String,
    val positionSignature: String
)

/**
 * Lightweight checkerboard + piece luminance/chroma classifier over MediaProjection bitmaps.
 * Detects 8x8 square grids on Chess.com Android app, Chrome mobile, Lichess, and NEXUS.
 */
object BrawlBoardVision {

    fun detectBoard(bitmap: Bitmap, sideHint: WhichPlay): DetectedBoard? {
        val w = bitmap.width
        val h = bitmap.height
        if (w < 240 || h < 240) return null

        val bounds = findSquareBoardBounds(bitmap) ?: return null
        val squareSize = bounds.width() / 8f
        if (squareSize < 20f) return null

        // Determine orientation from sideHint or bottom/top rank piece ink distribution
        val orientation = when (sideHint) {
            WhichPlay.WHICH_WHITE -> 'w'
            WhichPlay.WHICH_BLACK -> 'b'
            WhichPlay.AUTO_SIDE -> inferOrientation(bitmap, bounds, squareSize)
        }

        val grid = Array(8) { CharArray(8) { '.' } }
        val sigBuilder = StringBuilder(64)

        for (r in 0 until 8) {
            for (c in 0 until 8) {
                val sx = bounds.left + c * squareSize
                val sy = bounds.top + r * squareSize
                val piece = classifySquare(bitmap, sx, sy, squareSize, (r + c) % 2 == 0)
                grid[r][c] = piece
                sigBuilder.append(piece)
            }
        }

        // Require at least 4 pieces on the board to confirm an active chessboard
        var pieceCount = 0
        for (r in 0 until 8) {
            for (c in 0 until 8) {
                if (grid[r][c] != '.') pieceCount++
            }
        }
        if (pieceCount < 4) return null

        val fenRows = StringBuilder()
        for (fenRow in 0 until 8) {
            val visualRow = if (orientation == 'w') fenRow else 7 - fenRow
            var emptyRun = 0
            for (fenCol in 0 until 8) {
                val visualCol = if (orientation == 'w') fenCol else 7 - fenCol
                val ch = grid[visualRow][visualCol]
                if (ch == '.') {
                    emptyRun++
                } else {
                    if (emptyRun > 0) {
                        fenRows.append(emptyRun)
                        emptyRun = 0
                    }
                    fenRows.append(ch)
                }
            }
            if (emptyRun > 0) fenRows.append(emptyRun)
            if (fenRow < 7) fenRows.append('/')
        }

        val activeTurn = when (sideHint) {
            WhichPlay.WHICH_WHITE -> "w"
            WhichPlay.WHICH_BLACK -> "b"
            WhichPlay.AUTO_SIDE -> orientation.toString()
        }
        val fen = "$fenRows $activeTurn KQkq - 0 1"
        return DetectedBoard(
            bounds = bounds,
            orientation = orientation,
            fen = fen,
            positionSignature = "$orientation:${sigBuilder}"
        )
    }

    private fun findSquareBoardBounds(bitmap: Bitmap): RectF? {
        val w = bitmap.width
        val h = bitmap.height
        val minDim = min(w, h)
        // Scan candidate square sizes around typical mobile portrait/landscape board sizes
        val candidateSizes = listOf(
            (minDim * 0.94f).toInt(),
            (minDim * 0.88f).toInt(),
            (minDim * 0.80f).toInt()
        )

        var bestScore = 0.0
        var bestRect: RectF? = null

        val stepY = max(12, h / 28)
        val stepX = max(12, w / 16)

        for (boardSize in candidateSizes) {
            val sq = boardSize / 8f
            var y = 0
            while (y + boardSize <= h) {
                var x = 0
                while (x + boardSize <= w) {
                    val score = scoreCheckerboard(bitmap, x.toFloat(), y.toFloat(), sq)
                    if (score > bestScore) {
                        bestScore = score
                        bestRect = RectF(x.toFloat(), y.toFloat(), (x + boardSize).toFloat(), (y + boardSize).toFloat())
                    }
                    x += stepX
                }
                y += stepY
            }
        }

        return if (bestScore >= 18.0) bestRect else null
    }

    private fun scoreCheckerboard(bitmap: Bitmap, left: Float, top: Float, sq: Float): Double {
        var evenSum = 0.0
        var oddSum = 0.0
        var evenCount = 0
        var oddCount = 0
        val sampleRows = intArrayOf(2, 3, 4, 5)
        for (r in sampleRows) {
            for (c in 0 until 8) {
                val px = (left + c * sq + sq * 0.18f).toInt().coerceIn(0, bitmap.width - 1)
                val py = (top + r * sq + sq * 0.18f).toInt().coerceIn(0, bitmap.height - 1)
                val lum = luminance(bitmap.getPixel(px, py))
                if ((r + c) % 2 == 0) {
                    evenSum += lum
                    evenCount++
                } else {
                    oddSum += lum
                    oddCount++
                }
            }
        }
        if (evenCount == 0 || oddCount == 0) return 0.0
        val evenAvg = evenSum / evenCount
        val oddAvg = oddSum / oddCount
        return abs(evenAvg - oddAvg)
    }

    private fun inferOrientation(bitmap: Bitmap, bounds: RectF, sq: Float): Char {
        var topBright = 0
        var bottomBright = 0
        for (c in 0 until 8) {
            val cx = (bounds.left + (c + 0.5f) * sq).toInt().coerceIn(0, bitmap.width - 1)
            val topY = (bounds.top + 0.5f * sq).toInt().coerceIn(0, bitmap.height - 1)
            val botY = (bounds.bottom - 0.5f * sq).toInt().coerceIn(0, bitmap.height - 1)
            if (luminance(bitmap.getPixel(cx, topY)) > 175.0) topBright++
            if (luminance(bitmap.getPixel(cx, botY)) > 175.0) bottomBright++
        }
        return if (bottomBright >= topBright) 'w' else 'b'
    }

    private fun classifySquare(
        bitmap: Bitmap,
        sx: Float,
        sy: Float,
        sq: Float,
        isLightSq: Boolean
    ): Char {
        val bgX = (sx + sq * 0.14f).toInt().coerceIn(0, bitmap.width - 1)
        val bgY = (sy + sq * 0.14f).toInt().coerceIn(0, bitmap.height - 1)
        val bgPixel = bitmap.getPixel(bgX, bgY)
        val bgLum = luminance(bgPixel)

        var contrastPixels = 0
        var totalSamples = 0
        var fgLumSum = 0.0

        val gridSamples = 5
        for (gy in 1..gridSamples) {
            for (gx in 1..gridSamples) {
                val px = (sx + sq * (0.2f + gx * 0.1f)).toInt().coerceIn(0, bitmap.width - 1)
                val py = (sy + sq * (0.2f + gy * 0.1f)).toInt().coerceIn(0, bitmap.height - 1)
                val p = bitmap.getPixel(px, py)
                val lum = luminance(p)
                val diff = abs(lum - bgLum) + abs(Color.red(p) - Color.red(bgPixel)) * 0.35
                if (diff > 28.0) {
                    contrastPixels++
                    fgLumSum += lum
                }
                totalSamples++
            }
        }

        if (contrastPixels < 4 || totalSamples == 0) return '.'
        val avgFgLum = fgLumSum / contrastPixels
        val isWhitePiece = avgFgLum > 148.0 || (isLightSq && avgFgLum > 132.0 && contrastPixels > 7)
        val ratio = contrastPixels.toDouble() / totalSamples.toDouble()

        // Coarse shape/density heuristic to map distinct piece silhouettes before Stockfish evaluation
        val base = when {
            ratio > 0.62 -> 'q'
            ratio > 0.50 -> 'k'
            ratio > 0.40 -> 'r'
            ratio > 0.31 -> 'n'
            ratio > 0.24 -> 'b'
            else -> 'p'
        }
        return if (isWhitePiece) base.uppercaseChar() else base
    }

    private fun luminance(color: Int): Double {
        return 0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)
    }
}
