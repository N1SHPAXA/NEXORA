package com.nexus.brawl

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

data class DetectedBoard(
    val bounds: RectF,
    val orientation: Char, // 'w' or 'b'
    val fen: String,
    val turn: Char,
    val legalMovesCount: Int,
    val confidence: Int,
    val positionSignature: String
)

data class VisionResult(
    val found: Boolean,
    val board: DetectedBoard?,
    val confidence: Int,
    val reason: String?
)

/**
 * High-speed RGB checkerboard & piece detector backed by `BrawlChessCore.validateFen(...)`.
 * Handles varied board themes (green, wood, blue, dark/neon) and portrait/landscape/tablet sizes.
 */
object BrawlBoardVision {

    private data class OccupiedSquare(
        val r: Int,
        val c: Int,
        val meanFgLum: Double,
        val massRatio: Double,
        val upperFill: Double,
        val lowerFill: Double,
        val edgeSharpness: Double,
        var color: Char = 'w'
    )

    fun detectBoard(bitmap: Bitmap, sideHint: WhichPlay): VisionResult {
        val w = bitmap.width
        val h = bitmap.height
        if (w < 180 || h < 180) {
            return VisionResult(false, null, 0, "Captured frame is too small.")
        }

        val pixels = IntArray(w * h)
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
        val lum = FloatArray(w * h)
        for (i in pixels.indices) {
            val px = pixels[i]
            lum[i] = 0.299f * ((px shr 16) and 0xFF) +
                0.587f * ((px shr 8) and 0xFF) +
                0.114f * (px and 0xFF)
        }

        val minDim = min(w, h)
        val minSide = max(144, (minDim * 0.28f).toInt())
        val maxSide = (minDim * 0.96f).toInt()
        val sizeSteps = 10

        var bestScore = -1.0
        var bestX = 0
        var bestY = 0
        var bestSize = 0

        for (sIdx in 0..sizeSteps) {
            val size = minSide + ((maxSide - minSide) * sIdx) / sizeSteps
            val sq = size / 8f
            val step = max(12, (sq * 0.85f).toInt())

            var y = 6
            while (y + size < h - 6) {
                var x = 6
                while (x + size < w - 6) {
                    var evenR = 0.0; var evenG = 0.0; var evenB = 0.0
                    var oddR = 0.0; var oddG = 0.0; var oddB = 0.0
                    var evenVar = 0.0; var oddVar = 0.0
                    var ec = 0; var oc = 0

                    for (r in 0 until 8) {
                        val sy = min(h - 1, (y + (r + 0.14f) * sq).toInt())
                        for (c in 0 until 8) {
                            val sx = min(w - 1, (x + (c + 0.14f) * sq).toInt())
                            val idx = sy * w + sx
                            val px = pixels[idx]
                            val pr = (px shr 16) and 0xFF
                            val pg = (px shr 8) and 0xFF
                            val pb = px and 0xFF
                            val l = lum[idx].toDouble()
                            if ((r + c) % 2 == 0) {
                                evenR += pr; evenG += pg; evenB += pb
                                evenVar += l * l
                                ec++
                            } else {
                                oddR += pr; oddG += pg; oddB += pb
                                oddVar += l * l
                                oc++
                            }
                        }
                    }

                    val eMeanR = evenR / ec; val eMeanG = evenG / ec; val eMeanB = evenB / ec
                    val oMeanR = oddR / oc; val oMeanG = oddG / oc; val oMeanB = oddB / oc
                    val rgbDiff = sqrt(colorDistSq(eMeanR, eMeanG, eMeanB, oMeanR, oMeanG, oMeanB))

                    if (rgbDiff >= 22.0) {
                        val eMeanL = 0.299 * eMeanR + 0.587 * eMeanG + 0.114 * eMeanB
                        val oMeanL = 0.299 * oMeanR + 0.587 * oMeanG + 0.114 * oMeanB
                        val eStd = sqrt(max(0.0, evenVar / ec - eMeanL * eMeanL))
                        val oStd = sqrt(max(0.0, oddVar / oc - oMeanL * oMeanL))

                        var parityHits = 0
                        for (r2 in 1 until 7) {
                            for (c2 in 1 until 7) {
                                val sy2 = min(h - 1, (y + (r2 + 0.14f) * sq).toInt())
                                val sx2 = min(w - 1, (x + (c2 + 0.14f) * sq).toInt())
                                val p2 = pixels[sy2 * w + sx2]
                                val pr2 = ((p2 shr 16) and 0xFF).toDouble()
                                val pg2 = ((p2 shr 8) and 0xFF).toDouble()
                                val pb2 = (p2 and 0xFF).toDouble()
                                val dEven = colorDistSq(pr2, pg2, pb2, eMeanR, eMeanG, eMeanB)
                                val dOdd = colorDistSq(pr2, pg2, pb2, oMeanR, oMeanG, oMeanB)
                                val isEven = (r2 + c2) % 2 == 0
                                if ((isEven && dEven < dOdd) || (!isEven && dOdd < dEven)) {
                                    parityHits++
                                }
                            }
                        }

                        if (parityHits >= 28) {
                            val score = rgbDiff * 1.45 + parityHits * 1.4 - (eStd + oStd) * 0.45 +
                                (ln(size.toDouble()) / ln(2.0)) * 3.5
                            if (score > bestScore) {
                                bestScore = score
                                bestX = x
                                bestY = y
                                bestSize = size
                            }
                        }
                    }
                    x += step
                }
                y += step
            }
        }

        if (bestSize <= 0 || bestScore < 58.0) {
            return VisionResult(
                found = false,
                board = null,
                confidence = max(0, min(44, (bestScore * 0.6).toInt())),
                reason = "No unobstructed 8×8 chessboard detected on screen."
            )
        }

        val sqSize = bestSize / 8f
        val lR = IntArray(32); val lG = IntArray(32); val lB = IntArray(32)
        val dR = IntArray(32); val dG = IntArray(32); val dB = IntArray(32)
        var lc = 0; var dc = 0

        for (rr in 0 until 8) {
            for (cc in 0 until 8) {
                val bx = min(w - 1, (bestX + (cc + 0.12f) * sqSize).toInt())
                val by = min(h - 1, (bestY + (rr + 0.12f) * sqSize).toInt())
                val px = pixels[by * w + bx]
                if ((rr + cc) % 2 == 0 && lc < 32) {
                    lR[lc] = (px shr 16) and 0xFF
                    lG[lc] = (px shr 8) and 0xFF
                    lB[lc] = px and 0xFF
                    lc++
                } else if (dc < 32) {
                    dR[dc] = (px shr 16) and 0xFF
                    dG[dc] = (px shr 8) and 0xFF
                    dB[dc] = px and 0xFF
                    dc++
                }
            }
        }

        val bgEven = doubleArrayOf(median(lR, lc), median(lG, lc), median(lB, lc))
        val bgOdd = doubleArrayOf(median(dR, dc), median(dG, dc), median(dB, dc))
        val occupied = mutableListOf<OccupiedSquare>()

        for (row in 0 until 8) {
            for (col in 0 until 8) {
                val bg = if ((row + col) % 2 == 0) bgEven else bgOdd
                val x0 = (bestX + (col + 0.18f) * sqSize).toInt()
                val x1 = (bestX + (col + 0.82f) * sqSize).toInt()
                val y0 = (bestY + (row + 0.14f) * sqSize).toInt()
                val y1 = (bestY + (row + 0.86f) * sqSize).toInt()
                val midY = (y0 + y1) / 2f

                var fgCount = 0
                var totalCount = 0
                var fgLumSum = 0.0
                var upperFg = 0; var upperTot = 0
                var lowerFg = 0; var lowerTot = 0
                var edgeSum = 0.0

                for (py in y0 until y1) {
                    for (px in x0 until x1) {
                        if (px <= 0 || px >= w - 1 || py <= 0 || py >= h - 1) continue
                        val idx = py * w + px
                        val cInt = pixels[idx]
                        val distSq = colorDistSq(
                            ((cInt shr 16) and 0xFF).toDouble(),
                            ((cInt shr 8) and 0xFF).toDouble(),
                            (cInt and 0xFF).toDouble(),
                            bg[0], bg[1], bg[2]
                        )
                        totalCount++
                        if (py < midY) upperTot++ else lowerTot++
                        if (distSq > 1150.0) {
                            fgCount++
                            fgLumSum += lum[idx]
                            if (py < midY) upperFg++ else lowerFg++
                        }
                        edgeSum += abs(lum[idx + 1] - lum[idx - 1])
                    }
                }

                val massRatio = if (totalCount > 0) fgCount.toDouble() / totalCount else 0.0
                if (massRatio > 0.15 && fgCount >= 5) {
                    occupied.add(
                        OccupiedSquare(
                            r = row,
                            c = col,
                            meanFgLum = fgLumSum / fgCount,
                            massRatio = massRatio,
                            upperFill = if (upperTot > 0) upperFg.toDouble() / upperTot else 0.0,
                            lowerFill = if (lowerTot > 0) lowerFg.toDouble() / lowerTot else 0.0,
                            edgeSharpness = if (totalCount > 0) edgeSum / totalCount else 0.0
                        )
                    )
                }
            }
        }

        if (occupied.size < 2) {
            return VisionResult(
                found = true,
                board = null,
                confidence = 40,
                reason = "Board boundary found, but pieces could not be separated cleanly."
            )
        }

        val lumSorted = occupied.map { it.meanFgLum }.sorted()
        var lumThreshold = 132.0
        if (lumSorted.size >= 4) {
            var maxGap = 0.0
            for (g in 0 until lumSorted.size - 1) {
                val gap = lumSorted[g + 1] - lumSorted[g]
                if (gap > maxGap) {
                    maxGap = gap
                    lumThreshold = (lumSorted[g] + lumSorted[g + 1]) / 2.0
                }
            }
            lumThreshold = lumThreshold.coerceIn(96.0, 176.0)
        }

        var wRowSum = 0.0; var wCnt = 0
        var bRowSum = 0.0; var bCnt = 0
        for (cell in occupied) {
            cell.color = if (cell.meanFgLum >= lumThreshold) 'w' else 'b'
            if (cell.color == 'w') { wRowSum += cell.r; wCnt++ } else { bRowSum += cell.r; bCnt++ }
        }

        val orientation = when (sideHint) {
            WhichPlay.WHICH_BLACK ->
                if (wCnt > 0 && bCnt > 0 && wRowSum / wCnt > bRowSum / bCnt) 'w' else 'b'
            else ->
                if (wCnt > 0 && bCnt > 0 && wRowSum / wCnt < bRowSum / bCnt) 'b' else 'w'
        }

        val wKing = occupied.filter { it.color == 'w' }.maxByOrNull { it.massRatio }
        val bKing = occupied.filter { it.color == 'b' }.maxByOrNull { it.massRatio }

        val grid = Array(8) { CharArray(8) { '.' } }
        for (cell in occupied) {
            val baseType = when {
                cell === wKing || cell === bKing -> 'k'
                cell.massRatio > 0.48 && cell.upperFill > 0.34 -> 'q'
                cell.massRatio > 0.40 && cell.lowerFill > cell.upperFill * 1.1 -> 'r'
                cell.upperFill > 0.28 && cell.edgeSharpness > 15.0 -> 'n'
                cell.upperFill > 0.24 -> 'b'
                else -> 'p'
            }
            grid[cell.r][cell.c] = if (cell.color == 'w') baseType.uppercaseChar() else baseType
        }

        val turn = when (sideHint) {
            WhichPlay.WHICH_WHITE -> 'w'
            WhichPlay.WHICH_BLACK -> 'b'
            WhichPlay.AUTO_SIDE -> orientation
        }

        val candidateFen = BrawlChessCore.visualGridToFen(grid, orientation, turn)
        val validation = BrawlChessCore.validateFen(candidateFen)
        val confidence = (bestScore * 0.72).toInt().coerceIn(40, 96)

        if (!validation.valid || validation.fen == null || confidence < 52) {
            return VisionResult(
                found = true,
                board = null,
                confidence = min(54, confidence),
                reason = validation.reason ?: "Detected position failed chess legality validation."
            )
        }

        val bounds = RectF(
            bestX.toFloat(),
            bestY.toFloat(),
            (bestX + bestSize).toFloat(),
            (bestY + bestSize).toFloat()
        )
        return VisionResult(
            found = true,
            board = DetectedBoard(
                bounds = bounds,
                orientation = orientation,
                fen = validation.fen,
                turn = validation.turn,
                legalMovesCount = validation.legalMovesCount,
                confidence = confidence,
                positionSignature = "$orientation:${validation.fen}"
            ),
            confidence = confidence,
            reason = null
        )
    }

    private fun colorDistSq(
        r1: Double, g1: Double, b1: Double,
        r2: Double, g2: Double, b2: Double
    ): Double {
        val dr = r1 - r2
        val dg = g1 - g2
        val db = b1 - b2
        return dr * dr + dg * dg + db * db
    }

    private fun median(arr: IntArray, count: Int): Double {
        if (count <= 0) return 0.0
        val copy = arr.copyOf(count)
        copy.sort()
        return copy[count / 2].toDouble()
    }
}
