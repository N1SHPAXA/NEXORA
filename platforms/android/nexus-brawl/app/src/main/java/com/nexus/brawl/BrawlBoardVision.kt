package com.nexus.brawl

import android.graphics.Bitmap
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
 * Handles varied board themes (green, wood, blue, slate, dark/neon), single-app letterboxed
 * frames, and full-width portrait/landscape/tablet chessboards with fine grid alignment.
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

    private data class CandidateScore(
        val score: Double,
        val rgbDiff: Double,
        val parityHits: Int
    )

    fun detectBoard(bitmap: Bitmap, sideHint: WhichPlay): VisionResult {
        val w = bitmap.width
        val h = bitmap.height
        if (w < 180 || h < 180) {
            return VisionResult(false, null, 0, "Detecting chessboard failed: captured frame is too small (${w}×${h}).")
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

        // Trim solid dark/black letterbox bars (common in Android 14+ single-app capture).
        var roiTop = 0
        var roiBottom = h - 1
        var roiLeft = 0
        var roiRight = w - 1
        while (roiTop < h / 4 && isSolidBarRow(lum, w, roiTop)) roiTop++
        while (roiBottom > (h * 3) / 4 && isSolidBarRow(lum, w, roiBottom)) roiBottom--
        while (roiLeft < w / 4 && isSolidBarCol(lum, w, h, roiLeft)) roiLeft++
        while (roiRight > (w * 3) / 4 && isSolidBarCol(lum, w, h, roiRight)) roiRight--

        val roiW = roiRight - roiLeft + 1
        val roiH = roiBottom - roiTop + 1
        if (roiW < 160 || roiH < 160) {
            return VisionResult(false, null, 0, "Detecting chessboard failed: visible frame region is too dark or narrow.")
        }

        val minDim = min(roiW, roiH)
        val minSide = max(144, (minDim * 0.28f).toInt())
        val maxSide = (minDim * 0.995f).toInt()
        val sizeSteps = 12

        var bestScore = -1.0
        var bestX = roiLeft
        var bestY = roiTop
        var bestSize = 0
        var bestParity = 0
        var bestRgbDiff = 0.0

        for (sIdx in 0..sizeSteps) {
            val size = minSide + ((maxSide - minSide) * sIdx) / sizeSteps
            val sq = size / 8f
            // Half-square step keeps search phase-aligned with alternating board squares.
            val step = max(10, (sq * 0.50f).toInt())

            var y = roiTop
            while (y + size <= roiBottom + 1) {
                var x = roiLeft
                while (x + size <= roiRight + 1) {
                    val eval = evaluateCheckerboard(pixels, lum, w, h, x, y, size)
                    if (eval != null && eval.score > bestScore) {
                        bestScore = eval.score
                        bestX = x
                        bestY = y
                        bestSize = size
                        bestParity = eval.parityHits
                        bestRgbDiff = eval.rgbDiff
                    }
                    x += step
                }
                y += step
            }
        }

        if (bestSize <= 0 || bestScore < 52.0) {
            return VisionResult(
                found = false,
                board = null,
                confidence = max(0, min(44, (bestScore * 0.6).toInt())),
                reason = "No unobstructed 8×8 chessboard detected on screen."
            )
        }

        // Fine-alignment refinement pass around the best candidate box so grid lines & purple highlights lock accurately.
        val coarseSq = bestSize / 8f
        val shiftRange = max(4, (coarseSq * 0.40f).toInt())
        val shiftStep = max(2, shiftRange / 4)
        val sizeRange = max(4, (coarseSq * 0.35f).toInt())
        val sizeStep = max(2, sizeRange / 3)

        var refinedX = bestX
        var refinedY = bestY
        var refinedSize = bestSize
        var refinedScore = bestScore
        var refinedParity = bestParity
        var refinedRgbDiff = bestRgbDiff

        var ds = -sizeRange
        while (ds <= sizeRange) {
            val candSize = (bestSize + ds).coerceIn(minSide, maxSide)
            var dy = -shiftRange
            while (dy <= shiftRange) {
                val candY = bestY + dy
                if (candY >= 0 && candY + candSize <= h) {
                    var dx = -shiftRange
                    while (dx <= shiftRange) {
                        val candX = bestX + dx
                        if (candX >= 0 && candX + candSize <= w) {
                            val eval = evaluateCheckerboard(pixels, lum, w, h, candX, candY, candSize)
                            if (eval != null) {
                                val edgeBonus = computeGridEdgeScore(lum, w, h, candX, candY, candSize) * 1.4
                                val total = eval.score + edgeBonus
                                if (total > refinedScore) {
                                    refinedScore = total
                                    refinedX = candX
                                    refinedY = candY
                                    refinedSize = candSize
                                    refinedParity = eval.parityHits
                                    refinedRgbDiff = eval.rgbDiff
                                }
                            }
                        }
                        dx += shiftStep
                    }
                }
                dy += shiftStep
            }
            ds += sizeStep
        }

        bestX = refinedX
        bestY = refinedY
        bestSize = refinedSize
        bestParity = refinedParity
        bestRgbDiff = refinedRgbDiff

        val sqSize = bestSize / 8f
        // Multi-point corner sampling (avoids rank/file coordinates, rounded borders, and centered pieces).
        val cornerOffsets = arrayOf(
            floatArrayOf(0.16f, 0.16f),
            floatArrayOf(0.84f, 0.16f),
            floatArrayOf(0.16f, 0.84f)
        )
        val maxSamples = 32 * cornerOffsets.size
        val lR = IntArray(maxSamples); val lG = IntArray(maxSamples); val lB = IntArray(maxSamples)
        val dR = IntArray(maxSamples); val dG = IntArray(maxSamples); val dB = IntArray(maxSamples)
        var lc = 0; var dc = 0

        for (rr in 0 until 8) {
            for (cc in 0 until 8) {
                for (co in cornerOffsets) {
                    val bx = (bestX + (cc + co[0]) * sqSize).toInt().coerceIn(0, w - 1)
                    val by = (bestY + (rr + co[1]) * sqSize).toInt().coerceIn(0, h - 1)
                    val px = pixels[by * w + bx]
                    if ((rr + cc) % 2 == 0 && lc < maxSamples) {
                        lR[lc] = (px shr 16) and 0xFF
                        lG[lc] = (px shr 8) and 0xFF
                        lB[lc] = px and 0xFF
                        lc++
                    } else if (dc < maxSamples) {
                        dR[dc] = (px shr 16) and 0xFF
                        dG[dc] = (px shr 8) and 0xFF
                        dB[dc] = px and 0xFF
                        dc++
                    }
                }
            }
        }

        val bgEven = doubleArrayOf(median(lR, lc), median(lG, lc), median(lB, lc))
        val bgOdd = doubleArrayOf(median(dR, dc), median(dG, dc), median(dB, dc))
        val fgDistThresholdSq = if (bestRgbDiff < 32.0) 780.0 else 1100.0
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
                        if (distSq > fgDistThresholdSq) {
                            fgCount++
                            fgLumSum += lum[idx]
                            if (py < midY) upperFg++ else lowerFg++
                        }
                        edgeSum += abs(lum[idx + 1] - lum[idx - 1])
                    }
                }

                val massRatio = if (totalCount > 0) fgCount.toDouble() / totalCount else 0.0
                if (massRatio > 0.14 && fgCount >= 5) {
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
                confidence = 42,
                reason = "Recognizing pieces failed: board boundary found, but pieces could not be separated cleanly."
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
            lumThreshold = lumThreshold.coerceIn(92.0, 180.0)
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
        if (wKing == null || bKing == null) {
            return VisionResult(
                found = true,
                board = null,
                confidence = 48,
                reason = "Recognizing pieces failed: could not distinguish both White and Black pieces clearly."
            )
        }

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

        @Suppress("DEPRECATION")
        val turn = when (sideHint) {
            WhichPlay.WHICH_WHITE -> 'w'
            WhichPlay.WHICH_BLACK -> 'b'
            WhichPlay.AUTO_SIDE -> orientation
        }

        val candidateFen = BrawlChessCore.visualGridToFen(grid, orientation, turn)
        val validation = BrawlChessCore.validateFen(candidateFen)

        val parityRatio = (bestParity.toDouble() / 36.0).coerceIn(0.0, 1.0)
        val contrastScore = ((bestRgbDiff - 18.0) / 55.0).coerceIn(0.0, 1.0)
        val legalityBonus = if (validation.valid && validation.legalMovesCount > 0) 14.0 else 0.0
        val confidence = (36.0 + parityRatio * 34.0 + contrastScore * 14.0 + legalityBonus)
            .toInt()
            .coerceIn(40, 96)

        if (!validation.valid || validation.fen == null) {
            return VisionResult(
                found = true,
                board = null,
                confidence = min(56, confidence),
                reason = "Preparing chess position failed: ${validation.reason ?: "position failed legality validation."}"
            )
        }

        if (validation.legalMovesCount <= 0) {
            return VisionResult(
                found = true,
                board = null,
                confidence = min(60, confidence),
                reason = "Detected position has no legal moves remaining (checkmate or stalemate)."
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

    private fun evaluateCheckerboard(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        x: Int,
        y: Int,
        size: Int
    ): CandidateScore? {
        val sq = size / 8f
        var evenR = 0.0; var evenG = 0.0; var evenB = 0.0
        var oddR = 0.0; var oddG = 0.0; var oddB = 0.0
        var evenVar = 0.0; var oddVar = 0.0
        var ec = 0; var oc = 0

        for (r in 0 until 8) {
            val sy = (y + (r + 0.16f) * sq).toInt().coerceIn(0, h - 1)
            for (c in 0 until 8) {
                val sx = (x + (c + 0.16f) * sq).toInt().coerceIn(0, w - 1)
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

        if (ec == 0 || oc == 0) return null
        val eMeanR = evenR / ec; val eMeanG = evenG / ec; val eMeanB = evenB / ec
        val oMeanR = oddR / oc; val oMeanG = oddG / oc; val oMeanB = oddB / oc
        val rgbDiff = sqrt(colorDistSq(eMeanR, eMeanG, eMeanB, oMeanR, oMeanG, oMeanB))
        if (rgbDiff < 18.0) return null

        val eMeanL = 0.299 * eMeanR + 0.587 * eMeanG + 0.114 * eMeanB
        val oMeanL = 0.299 * oMeanR + 0.587 * oMeanG + 0.114 * oMeanB
        val eStd = sqrt(max(0.0, evenVar / ec - eMeanL * eMeanL))
        val oStd = sqrt(max(0.0, oddVar / oc - oMeanL * oMeanL))

        var parityHits = 0
        for (r2 in 1 until 7) {
            val sy2 = (y + (r2 + 0.16f) * sq).toInt().coerceIn(0, h - 1)
            for (c2 in 1 until 7) {
                val sx2 = (x + (c2 + 0.16f) * sq).toInt().coerceIn(0, w - 1)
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

        if (parityHits < 26) return null
        val score = rgbDiff * 1.35 + parityHits * 1.55 - (eStd + oStd) * 0.40 +
            (ln(size.toDouble()) / ln(2.0)) * 3.2
        return CandidateScore(score, rgbDiff, parityHits)
    }

    private fun computeGridEdgeScore(lum: FloatArray, w: Int, h: Int, x: Int, y: Int, size: Int): Double {
        val sq = size / 8f
        var sum = 0.0
        var count = 0
        val sampleStep = max(2, (sq / 6f).toInt())
        for (line in 1 until 8) {
            val gx = (x + line * sq).toInt()
            if (gx in 1 until w - 1) {
                var py = y + sampleStep
                while (py < y + size - sampleStep) {
                    if (py in 0 until h) {
                        val idx = py * w + gx
                        sum += abs(lum[idx + 1] - lum[idx - 1])
                        count++
                    }
                    py += sampleStep
                }
            }
            val gy = (y + line * sq).toInt()
            if (gy in 1 until h - 1) {
                var px = x + sampleStep
                while (px < x + size - sampleStep) {
                    if (px in 0 until w) {
                        val idx = gy * w + px
                        sum += abs(lum[idx + w] - lum[idx - w])
                        count++
                    }
                    px += sampleStep
                }
            }
        }
        return if (count > 0) sum / count else 0.0
    }

    private fun isSolidBarRow(lum: FloatArray, w: Int, row: Int): Boolean {
        val step = max(1, w / 24)
        var minL = 255f
        var maxL = 0f
        var x = 0
        while (x < w) {
            val l = lum[row * w + x]
            if (l < minL) minL = l
            if (l > maxL) maxL = l
            x += step
        }
        return maxL < 14f && (maxL - minL) < 8f
    }

    private fun isSolidBarCol(lum: FloatArray, w: Int, h: Int, col: Int): Boolean {
        val step = max(1, h / 24)
        var minL = 255f
        var maxL = 0f
        var y = 0
        while (y < h) {
            val l = lum[y * w + col]
            if (l < minL) minL = l
            if (l > maxL) maxL = l
            y += step
        }
        return maxL < 14f && (maxL - minL) < 8f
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
