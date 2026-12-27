package com.nexus.brawl

import android.graphics.Bitmap
import android.graphics.RectF
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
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
    val reason: String?,
    val diagnostics: VisionDiagnostics = VisionDiagnostics()
)

data class CleanFrameSignature(
    val bounds: RectF,
    val frameWidth: Int,
    val frameHeight: Int,
    val excludeSquares: Set<Int>,
    val cellLums: IntArray,   // 64 visual squares (row * 8 + col); -1 if excluded
    val marginLums: IntArray  // 12 outer margin probes; -1 if out of bounds
)

/**
 * Multi-strategy RGB chessboard detector backed by `BrawlChessCore.validateFen(...)`.
 *
 * Strategy 1 (Primary): 1D gradient-comb grid localization + 2D checkerboard parity verification
 *   + strictly-in-bounds border refinement. Pins the exact 8x8 grid boundary (typically 0-2px error)
 *   even with UI chrome, rank/file coordinates, dark/slate themes, and last-move highlight tints.
 * Strategy 2 (Fallback): Multi-scale 2D checkerboard parity search for soft/blurred/gradient themes
 *   where 1D square boundaries have weak edges.
 *
 * Piece detection uses per-square local background subtraction (immune to last-move highlights) +
 * Otsu midpoint luminance thresholding on piece cores + back-rank non-pawn constraint.
 */
object BrawlBoardVision {

    private data class OccupiedSquare(
        val r: Int,
        val c: Int,
        val coreLum: Double,
        val massRatio: Double,
        val upperFill: Double,
        val lowerFill: Double,
        val headFill: Double,
        val midFill: Double,
        val baseFill: Double,
        val edgeSharpness: Double,
        val edgeNorm: Double,
        var color: Char = 'w',
        var piece: Char = 'p'
    )

    private data class CombCandidate(
        val x: Int,
        val y: Int,
        val size: Int,
        val edgeX: Double,
        val edgeY: Double,
        val rgbDiff: Double,
        val parityHits: Int,
        val totalScore: Double,
        val method: String
    )

    private data class GridParityEval(
        val rgbDiff: Double,
        val parityHits: Int,
        val squareBg: Array<Array<DoubleArray>>,
        val evenStd: Double,
        val oddStd: Double
    )

    private data class RangeCandidate(val pos: Int, val size: Int, val score: Double)

    fun detectBoard(
        bitmap: Bitmap,
        sideHint: WhichPlay,
        hintBounds: RectF? = null,
        hintOrientation: Char? = null
    ): VisionResult {
        val w = bitmap.width
        val h = bitmap.height
        if (w < 180 || h < 180) {
            val msg = "Captured frame is too small (${w}×${h})."
            return VisionResult(
                found = false,
                board = null,
                confidence = 0,
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = "size-check",
                    frameWidth = w,
                    frameHeight = h,
                    validationError = msg
                )
            )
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

        // Fast tracked-bounds path: when the previous board rect is still valid and unobstructed,
        // skip the expensive multi-scale 1D/2D search so live move tracking stays smooth and low-CPU.
        var usedTrackedLock = false
        var roiTop = 0
        var roiBottom = h - 1
        var roiLeft = 0
        var roiRight = w - 1
        var roiW = w
        var roiH = h
        var refined: CombCandidate? = null
        var parityEval: GridParityEval? = null

        if (hintBounds != null) {
            val hx = hintBounds.left.roundToInt()
            val hy = hintBounds.top.roundToInt()
            val hSize = min(hintBounds.width(), hintBounds.height()).roundToInt()
            if (hSize >= 144 && hx >= 0 && hy >= 0 && hx + hSize <= w && hy + hSize <= h) {
                val trackedParity = evaluateGridParity(pixels, w, h, hx, hy, hSize)
                if (trackedParity.rgbDiff >= 14.0 && trackedParity.parityHits >= 46) {
                    val edgeScore = computeLocal2DEdgeScore(lum, w, h, hx, hy, hSize)
                    refined = CombCandidate(
                        x = hx,
                        y = hy,
                        size = hSize,
                        edgeX = edgeScore,
                        edgeY = edgeScore,
                        rgbDiff = trackedParity.rgbDiff,
                        parityHits = trackedParity.parityHits,
                        totalScore = trackedParity.parityHits.toDouble(),
                        method = "tracked-lock"
                    )
                    parityEval = trackedParity
                    usedTrackedLock = true
                }
            }
        }

        if (refined == null || parityEval == null) {
            // Trim solid dark/black letterbox bars (common in Android 14+ single-app capture).
            while (roiTop < h / 4 && isSolidBarRow(lum, w, roiTop)) roiTop++
            while (roiBottom > (h * 3) / 4 && isSolidBarRow(lum, w, roiBottom)) roiBottom--
            while (roiLeft < w / 4 && isSolidBarCol(lum, w, h, roiLeft)) roiLeft++
            while (roiRight > (w * 3) / 4 && isSolidBarCol(lum, w, h, roiRight)) roiRight--

            roiW = roiRight - roiLeft + 1
            roiH = roiBottom - roiTop + 1
            if (roiW < 150 || roiH < 150) {
                val msg = "Visible frame region is too dark or narrow (${roiW}×${roiH})."
                return VisionResult(
                    found = false,
                    board = null,
                    confidence = 0,
                    reason = msg,
                    diagnostics = VisionDiagnostics(
                        method = "roi-trim",
                        frameWidth = w,
                        frameHeight = h,
                        roiLeft = roiLeft,
                        roiTop = roiTop,
                        roiWidth = roiW,
                        roiHeight = roiH,
                        validationError = msg
                    )
                )
            }

            val minDim = min(roiW, roiH)
            val minSide = max(144, (minDim * 0.28f).toInt())
            val maxSide = (minDim * 1.00f).toInt()

            // --- Strategy 1: 1D gradient-comb grid localization + 2D parity verification ---
            var winner = findBoardByEdgeComb(pixels, lum, w, h, roiLeft, roiTop, roiRight, roiBottom, minSide, maxSide)

            // --- Strategy 2: Fallback 2D checkerboard parity scan (soft/blurred/wood themes) ---
            if (winner == null) {
                winner = findBoardBy2DParity(pixels, lum, w, h, roiLeft, roiTop, roiRight, roiBottom, minSide, maxSide)
            }

            if (winner == null) {
                val msg = "No unobstructed 8×8 chessboard grid found in ${w}×${h} frame."
                return VisionResult(
                    found = false,
                    board = null,
                    confidence = 0,
                    reason = msg,
                    diagnostics = VisionDiagnostics(
                        method = "none",
                        frameWidth = w,
                        frameHeight = h,
                        roiLeft = roiLeft,
                        roiTop = roiTop,
                        roiWidth = roiW,
                        roiHeight = roiH,
                        validationError = msg
                    )
                )
            }

            // Refine exact square boundary strictly inside [x..x+size] x [y..y+size] so UI outside never shifts edges
            refined = refineBoundsLocally(lum, w, h, winner, minSide, maxSide)
            parityEval = evaluateGridParity(pixels, w, h, refined.x, refined.y, refined.size)
        }

        val rawBounds = RectF(
            refined.x.toFloat(),
            refined.y.toFloat(),
            (refined.x + refined.size).toFloat(),
            (refined.y + refined.size).toFloat()
        )

        if (parityEval.rgbDiff < 14.0 || parityEval.parityHits < 44) {
            val msg = "Grid candidate failed checkerboard check (contrast=${String.format(Locale.US, "%.1f", parityEval.rgbDiff)}, parity=${parityEval.parityHits}/64)."
            return VisionResult(
                found = false,
                board = null,
                confidence = min(38, (parityEval.parityHits * 0.6).toInt()),
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = refined.method,
                    frameWidth = w,
                    frameHeight = h,
                    roiLeft = roiLeft,
                    roiTop = roiTop,
                    roiWidth = roiW,
                    roiHeight = roiH,
                    edgeScoreX = refined.edgeX,
                    edgeScoreY = refined.edgeY,
                    rgbDiff = parityEval.rgbDiff,
                    parityHits = parityEval.parityHits,
                    detectedSquares = 0,
                    validationError = msg,
                    rawBounds = rawBounds
                )
            )
        }

        // --- Piece recognition using per-square local background subtraction ---
        val sqSize = refined.size / 8f
        val fgDistThresholdSq = when {
            parityEval.rgbDiff < 28.0 -> 540.0
            parityEval.rgbDiff < 55.0 -> 680.0
            else -> 760.0
        }
        val occupied = mutableListOf<OccupiedSquare>()

        val contrastNorm = max(12.0, parityEval.rgbDiff)

        for (row in 0 until 8) {
            for (col in 0 until 8) {
                val localBg = parityEval.squareBg[row][col]
                val localBgLum = 0.299 * localBg[0] + 0.587 * localBg[1] + 0.114 * localBg[2]
                val x0 = (refined.x + (col + 0.18f) * sqSize).toInt().coerceIn(1, w - 2)
                val x1 = (refined.x + (col + 0.82f) * sqSize).toInt().coerceIn(x0 + 1, w - 1)
                val y0 = (refined.y + (row + 0.14f) * sqSize).toInt().coerceIn(1, h - 2)
                val y1 = (refined.y + (row + 0.86f) * sqSize).toInt().coerceIn(y0 + 1, h - 1)
                val boxH = max(1, y1 - y0)
                val midY = (y0 + y1) / 2f
                val headEndY = y0 + (boxH * 0.32f).toInt()
                val midEndY = y0 + (boxH * 0.68f).toInt()
                val interiorStartY = y0 + (boxH * 0.34f).toInt()
                val interiorEndY = y0 + (boxH * 0.72f).toInt()

                var fgCount = 0
                var totalCount = 0
                var upperFg = 0; var upperTot = 0
                var lowerFg = 0; var lowerTot = 0
                var headFg = 0; var headTot = 0
                var midFg = 0; var midTot = 0
                var baseFg = 0; var baseTot = 0
                var edgeSum = 0.0
                val maxSamples = max(1, (x1 - x0) * boxH)
                val fgLums = FloatArray(maxSamples)
                val interiorLums = FloatArray(maxSamples)
                var interiorCount = 0

                for (py in y0 until y1) {
                    val rowOff = py * w
                    val prevRowOff = (py - 1) * w
                    val nextRowOff = (py + 1) * w
                    var rowFirstFg = -1
                    var rowLastFg = -1
                    for (px in x0 until x1) {
                        val idx = rowOff + px
                        val cInt = pixels[idx]
                        val rVal = ((cInt shr 16) and 0xFF).toDouble()
                        val gVal = ((cInt shr 8) and 0xFF).toDouble()
                        val bVal = (cInt and 0xFF).toDouble()
                        val distSq = colorDistSq(rVal, gVal, bVal, localBg[0], localBg[1], localBg[2])
                        totalCount++
                        if (py < midY) upperTot++ else lowerTot++
                        when {
                            py < headEndY -> headTot++
                            py < midEndY -> midTot++
                            else -> baseTot++
                        }
                        if (distSq > fgDistThresholdSq) {
                            if (fgCount < fgLums.size) fgLums[fgCount] = lum[idx]
                            fgCount++
                            if (py < midY) upperFg++ else lowerFg++
                            when {
                                py < headEndY -> headFg++
                                py < midEndY -> midFg++
                                else -> baseFg++
                            }
                            if (rowFirstFg < 0) rowFirstFg = px
                            rowLastFg = px
                        }
                        val gx = abs(lum[idx + 1] - lum[idx - 1])
                        val gy = abs(lum[nextRowOff + px] - lum[prevRowOff + px])
                        edgeSum += (gx + gy)
                    }
                    // Recover enclosed piece interior luminance so white pieces on light squares
                    // aren't misclassified as black from their dark outer stroke alone.
                    if (py in interiorStartY until interiorEndY && rowFirstFg >= 0 && rowLastFg - rowFirstFg >= 4) {
                        for (ix in (rowFirstFg + 1) until rowLastFg) {
                            if (interiorCount < interiorLums.size) {
                                interiorLums[interiorCount] = lum[rowOff + ix]
                                interiorCount++
                            }
                        }
                    }
                }

                val massRatio = if (totalCount > 0) fgCount.toDouble() / totalCount else 0.0
                val edgeSharpness = if (totalCount > 0) edgeSum / totalCount else 0.0
                val edgeNorm = edgeSharpness / contrastNorm
                // Require both foreground mass and 2D piece-edge energy so flat last-move highlights never trigger.
                if (massRatio > 0.13 && fgCount >= 8 && edgeSharpness > 3.6 && edgeNorm > 0.08) {
                    val sampleCount = min(fgCount, fgLums.size)
                    val sorted = fgLums.copyOf(sampleCount)
                    sorted.sort()
                    val fgCoreLum = sorted[(sampleCount * 0.55f).toInt().coerceIn(0, sampleCount - 1)].toDouble()

                    val coreLum = if (interiorCount >= 10) {
                        val sortedInterior = interiorLums.copyOf(interiorCount)
                        sortedInterior.sort()
                        val interiorMed = sortedInterior[(interiorCount * 0.58f).toInt().coerceIn(0, interiorCount - 1)].toDouble()
                        // If a light-square background subtracted out a white piece's cream fill,
                        // its foreground pixels contain mostly the dark outline while enclosed interior is bright.
                        if (localBgLum >= 130.0 && interiorMed > 145.0 && interiorMed - fgCoreLum > 42.0) {
                            interiorMed
                        } else if (interiorMed < fgCoreLum && fgCoreLum > 160.0 && localBgLum < 120.0) {
                            fgCoreLum
                        } else {
                            (fgCoreLum * 0.45 + interiorMed * 0.55)
                        }
                    } else {
                        fgCoreLum
                    }

                    occupied.add(
                        OccupiedSquare(
                            r = row,
                            c = col,
                            coreLum = coreLum,
                            massRatio = massRatio,
                            upperFill = if (upperTot > 0) upperFg.toDouble() / upperTot else 0.0,
                            lowerFill = if (lowerTot > 0) lowerFg.toDouble() / lowerTot else 0.0,
                            headFill = if (headTot > 0) headFg.toDouble() / headTot else 0.0,
                            midFill = if (midTot > 0) midFg.toDouble() / midTot else 0.0,
                            baseFill = if (baseTot > 0) baseFg.toDouble() / baseTot else 0.0,
                            edgeSharpness = edgeSharpness,
                            edgeNorm = edgeNorm
                        )
                    )
                }
            }
        }

        if (occupied.size < 2) {
            val msg = "64 squares detected, but only ${occupied.size} occupied piece(s) could be separated."
            return VisionResult(
                found = true,
                board = null,
                confidence = 44,
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = refined.method,
                    frameWidth = w,
                    frameHeight = h,
                    roiLeft = roiLeft,
                    roiTop = roiTop,
                    roiWidth = roiW,
                    roiHeight = roiH,
                    edgeScoreX = refined.edgeX,
                    edgeScoreY = refined.edgeY,
                    rgbDiff = parityEval.rgbDiff,
                    parityHits = parityEval.parityHits,
                    detectedSquares = 64,
                    occupiedCount = occupied.size,
                    validationError = msg,
                    rawBounds = rawBounds
                )
            )
        }

        // --- Otsu midpoint thresholding for reliable White vs Black piece separation ---
        val lumThreshold = computeOtsuMidpointThreshold(occupied.map { it.coreLum })
        var wRowSum = 0.0; var wCnt = 0
        var bRowSum = 0.0; var bCnt = 0
        for (cell in occupied) {
            cell.color = if (cell.coreLum >= lumThreshold) 'w' else 'b'
            if (cell.color == 'w') { wRowSum += cell.r; wCnt++ } else { bRowSum += cell.r; bCnt++ }
        }

        if (wCnt == 0 || bCnt == 0) {
            val msg = "Could not separate White vs Black pieces (W:$wCnt, B:$bCnt, threshold=${String.format(Locale.US, "%.0f", lumThreshold)})."
            return VisionResult(
                found = true,
                board = null,
                confidence = 48,
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = refined.method,
                    frameWidth = w,
                    frameHeight = h,
                    roiLeft = roiLeft,
                    roiTop = roiTop,
                    roiWidth = roiW,
                    roiHeight = roiH,
                    edgeScoreX = refined.edgeX,
                    edgeScoreY = refined.edgeY,
                    rgbDiff = parityEval.rgbDiff,
                    parityHits = parityEval.parityHits,
                    detectedSquares = 64,
                    occupiedCount = occupied.size,
                    whitePieces = wCnt,
                    blackPieces = bCnt,
                    validationError = msg,
                    rawBounds = rawBounds
                )
            )
        }

        val wMeanRow = wRowSum / wCnt
        val bMeanRow = bRowSum / bCnt
        val rowDiff = wMeanRow - bMeanRow
        val inferredOrientation = when (sideHint) {
            WhichPlay.WHICH_BLACK -> if (rowDiff > 0.0) 'w' else 'b'
            else -> if (rowDiff < 0.0) 'b' else 'w'
        }
        val orientation = if (usedTrackedLock && (hintOrientation == 'w' || hintOrientation == 'b')) {
            // Keep locked orientation on the same board rect unless piece mass clearly flipped sides.
            if (hintOrientation == 'w' && rowDiff < -1.15) 'b'
            else if (hintOrientation == 'b' && rowDiff > 1.15) 'w'
            else hintOrientation
        } else {
            inferredOrientation
        }

        @Suppress("DEPRECATION")
        val turn = when (sideHint) {
            WhichPlay.WHICH_WHITE -> 'w'
            WhichPlay.WHICH_BLACK -> 'b'
            WhichPlay.AUTO_SIDE -> orientation
        }

        // Assign piece silhouettes and disambiguate King vs Queen/Rook among real detected candidates
        // so themes where a Queen has larger pixel mass than a King still yield a valid legal FEN.
        val (wKingCandidates, bKingCandidates) = pickKingCandidates(occupied, orientation)
        val initialWKing = wKingCandidates.firstOrNull()
        var chosenWKing: OccupiedSquare? = initialWKing
        var chosenBKing: OccupiedSquare? = bKingCandidates.firstOrNull { bk ->
            initialWKing == null || abs(initialWKing.r - bk.r) > 1 || abs(initialWKing.c - bk.c) > 1
        } ?: bKingCandidates.firstOrNull()

        var bestGrid = Array(8) { CharArray(8) { '.' } }
        var bestMarkers = ArrayList<PreviewPieceMarker>(occupied.size)
        var candidateFen = ""
        var validation = FenValidationResult(false, null, turn, 0, false, null, "No valid king assignment.")
        var foundValid = false

        val wList = if (wKingCandidates.isEmpty()) listOf<OccupiedSquare?>(null) else wKingCandidates
        val bList = if (bKingCandidates.isEmpty()) listOf<OccupiedSquare?>(null) else bKingCandidates
        outer@ for (wk in wList) {
            for (bk in bList) {
                if (wk != null && bk != null && abs(wk.r - bk.r) <= 1 && abs(wk.c - bk.c) <= 1) continue
                val trialGrid = Array(8) { CharArray(8) { '.' } }
                val trialMarkers = ArrayList<PreviewPieceMarker>(occupied.size)
                for (cell in occupied) {
                    val onBackRank = cell.r == 0 || cell.r == 7
                    val hasWideTop = cell.headFill > max(0.24, cell.midFill * 0.85)
                    val baseType = when {
                        cell === wk || cell === bk -> 'k'
                        onBackRank -> {
                            // Pawns can never legally occupy rank 1 or rank 8.
                            when {
                                cell.massRatio > 0.42 && cell.headFill > 0.28 -> 'q'
                                cell.massRatio > 0.34 && cell.baseFill >= cell.headFill * 1.02 && hasWideTop -> 'r'
                                cell.edgeNorm > 0.46 || (cell.midFill > 0.36 && cell.headFill > 0.22 && cell.baseFill > 0.32) -> 'n'
                                else -> 'b'
                            }
                        }
                        cell.massRatio > 0.44 && cell.headFill > 0.30 -> 'q'
                        cell.massRatio > 0.35 && cell.baseFill > cell.headFill * 1.06 && hasWideTop -> 'r'
                        cell.upperFill > 0.26 && cell.edgeNorm > 0.46 -> 'n'
                        cell.upperFill > 0.22 && cell.midFill > 0.24 -> 'b'
                        else -> 'p'
                    }
                    trialGrid[cell.r][cell.c] = if (cell.color == 'w') baseType.uppercaseChar() else baseType
                    trialMarkers.add(PreviewPieceMarker(cell.r, cell.c, cell.color, baseType))
                }
                val trialFen = BrawlChessCore.visualGridToFen(trialGrid, orientation, turn)
                val trialVal = BrawlChessCore.validateFen(trialFen)
                if (candidateFen.isEmpty()) {
                    bestGrid = trialGrid
                    bestMarkers = trialMarkers
                    candidateFen = trialFen
                    validation = trialVal
                    chosenWKing = wk
                    chosenBKing = bk
                }
                if (trialVal.valid && trialVal.legalMovesCount > 0) {
                    bestGrid = trialGrid
                    bestMarkers = trialMarkers
                    candidateFen = trialFen
                    validation = trialVal
                    chosenWKing = wk
                    chosenBKing = bk
                    foundValid = true
                    break@outer
                }
            }
        }
        val grid = bestGrid
        val markers = bestMarkers
        for (m in markers) {
            val cell = occupied.firstOrNull { it.r == m.row && it.c == m.col }
            if (cell != null) cell.piece = m.piece
        }
        // Suppress unused warnings while documenting king picks cleanly
        if (foundValid && (chosenWKing == null || chosenBKing == null)) {
            validation = validation.copy(valid = false, reason = "Missing king candidate.")
        }
        grid.size

        val parityRatio = (parityEval.parityHits.toDouble() / 64.0).coerceIn(0.0, 1.0)
        val contrastScore = ((parityEval.rgbDiff - 14.0) / 55.0).coerceIn(0.0, 1.0)
        val legalityBonus = if (validation.valid && validation.legalMovesCount > 0) 14.0 else 0.0
        val confidence = (36.0 + parityRatio * 36.0 + contrastScore * 12.0 + legalityBonus)
            .toInt()
            .coerceIn(40, 97)

        val diag = VisionDiagnostics(
            method = refined.method,
            frameWidth = w,
            frameHeight = h,
            roiLeft = roiLeft,
            roiTop = roiTop,
            roiWidth = roiW,
            roiHeight = roiH,
            edgeScoreX = refined.edgeX,
            edgeScoreY = refined.edgeY,
            rgbDiff = parityEval.rgbDiff,
            parityHits = parityEval.parityHits,
            detectedSquares = 64,
            occupiedCount = occupied.size,
            whitePieces = wCnt,
            blackPieces = bCnt,
            candidateFen = candidateFen,
            validationError = validation.reason ?: "",
            rawBounds = rawBounds,
            pieces = markers
        )

        val validatedFen = validation.fen
        if (!validation.valid || validatedFen == null) {
            val msg = "FEN validation failed: ${validation.reason ?: "illegal position."}"
            return VisionResult(
                found = true,
                board = null,
                confidence = min(62, confidence),
                reason = msg,
                diagnostics = diag.copy(validationError = validation.reason ?: msg)
            )
        }

        if (validation.legalMovesCount <= 0) {
            val msg = "Detected position has no legal moves remaining (checkmate or stalemate)."
            return VisionResult(
                found = true,
                board = null,
                confidence = min(65, confidence),
                reason = msg,
                diagnostics = diag.copy(validationError = msg)
            )
        }

        return VisionResult(
            found = true,
            board = DetectedBoard(
                bounds = rawBounds,
                orientation = orientation,
                fen = validatedFen,
                turn = validation.turn,
                legalMovesCount = validation.legalMovesCount,
                confidence = confidence,
                positionSignature = "$orientation:$validatedFen"
            ),
            confidence = confidence,
            reason = null,
            diagnostics = diag
        )
    }

    private fun findBoardByEdgeComb(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        roiLeft: Int,
        roiTop: Int,
        roiRight: Int,
        roiBottom: Int,
        minSide: Int,
        maxSide: Int
    ): CombCandidate? {
        val colGrad = FloatArray(w)
        val rowGrad = FloatArray(h)
        for (y in max(1, roiTop) until min(h - 1, roiBottom)) {
            val rowOff = y * w
            val prevRow = (y - 1) * w
            val nextRow = (y + 1) * w
            var rg = 0f
            for (x in max(1, roiLeft) until min(w - 1, roiRight)) {
                val dx = abs(lum[rowOff + x + 1] - lum[rowOff + x - 1])
                if (dx > 8f) colGrad[x] += min(dx, 90f)
                val dy = abs(lum[nextRow + x] - lum[prevRow + x])
                if (dy > 8f) rg += min(dy, 90f)
            }
            rowGrad[y] = rg
        }

        val cg = smooth1D(colGrad)
        val rg = smooth1D(rowGrad)

        // Keep top 4 well-separated X-comb candidates so vertical UI bars cannot fool the detector.
        val topX = ArrayList<RangeCandidate>(4)
        var size = minSide
        while (size <= maxSide) {
            var x0 = roiLeft
            while (x0 + size <= roiRight + 1) {
                val sc = combScore(cg, x0, size)
                if (sc > 0.0) {
                    insertTopDistinct(topX, RangeCandidate(x0, size, sc), limit = 4, minSep = max(16, size / 12))
                }
                x0 += 2
            }
            size += 4
        }

        if (topX.isEmpty()) return null

        var best: CombCandidate? = null
        for (xc in topX) {
            var bestY = roiTop
            var bestSize = xc.size
            var bestYScore = -1.0
            var ds = -6
            while (ds <= 6) {
                val s = (xc.size + ds).coerceIn(minSide, maxSide)
                if (xc.pos + s <= w) {
                    var y0 = roiTop
                    while (y0 + s <= roiBottom + 1) {
                        val sc = combScore(rg, y0, s)
                        if (sc > bestYScore) {
                            bestYScore = sc
                            bestY = y0
                            bestSize = s
                        }
                        y0 += 2
                    }
                }
                ds += 2
            }
            if (bestYScore <= 0.0) continue
            val eval = evaluateGridParity(pixels, w, h, xc.pos, bestY, bestSize)
            if (eval.rgbDiff < 14.0 || eval.parityHits < 44) continue
            val totalScore = (eval.parityHits.toDouble() / 64.0) * 140.0 +
                min(eval.rgbDiff, 160.0) * 0.45 +
                (ln(bestSize.toDouble()) / ln(2.0)) * 3.0 -
                (eval.evenStd + eval.oddStd) * 0.15
            if (best == null || totalScore > best.totalScore) {
                best = CombCandidate(
                    x = xc.pos,
                    y = bestY,
                    size = bestSize,
                    edgeX = xc.score,
                    edgeY = bestYScore,
                    rgbDiff = eval.rgbDiff,
                    parityHits = eval.parityHits,
                    totalScore = totalScore,
                    method = "1D-grid"
                )
            }
        }
        return best
    }

    private fun findBoardBy2DParity(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        roiLeft: Int,
        roiTop: Int,
        roiRight: Int,
        roiBottom: Int,
        minSide: Int,
        maxSide: Int
    ): CombCandidate? {
        val sizeSteps = 12
        var best: CombCandidate? = null
        for (sIdx in 0..sizeSteps) {
            val size = minSide + ((maxSide - minSide) * sIdx) / sizeSteps
            val sq = size / 8f
            val step = max(10, (sq * 0.45f).toInt())
            var y = roiTop
            while (y + size <= roiBottom + 1) {
                var x = roiLeft
                while (x + size <= roiRight + 1) {
                    val eval = evaluateGridParity(pixels, w, h, x, y, size)
                    if (eval.rgbDiff >= 16.0 && eval.parityHits >= 46) {
                        val edge = computeLocal2DEdgeScore(lum, w, h, x, y, size)
                        val total = (eval.parityHits.toDouble() / 64.0) * 135.0 +
                            min(eval.rgbDiff, 160.0) * 0.45 +
                            edge * 1.2 +
                            (ln(size.toDouble()) / ln(2.0)) * 3.0 -
                            (eval.evenStd + eval.oddStd) * 0.25
                        if (best == null || total > best.totalScore) {
                            best = CombCandidate(
                                x = x,
                                y = y,
                                size = size,
                                edgeX = edge,
                                edgeY = edge,
                                rgbDiff = eval.rgbDiff,
                                parityHits = eval.parityHits,
                                totalScore = total,
                                method = "2D-parity"
                            )
                        }
                    }
                    x += step
                }
                y += step
            }
        }
        return best
    }

    private fun refineBoundsLocally(
        lum: FloatArray,
        w: Int,
        h: Int,
        cand: CombCandidate,
        minSide: Int,
        maxSide: Int
    ): CombCandidate {
        val range = if (cand.method == "2D-parity") max(8, (cand.size / 16)) else 6
        val step = if (cand.method == "2D-parity") 2 else 1
        var bestX = cand.x
        var bestY = cand.y
        var bestSize = cand.size
        var bestEdge = computeLocal2DEdgeScore(lum, w, h, cand.x, cand.y, cand.size)

        var ds = -range
        while (ds <= range) {
            val s = (cand.size + ds).coerceIn(minSide, maxSide)
            var dy = -range
            while (dy <= range) {
                val y = cand.y + dy
                if (y >= 0 && y + s <= h) {
                    var dx = -range
                    while (dx <= range) {
                        val x = cand.x + dx
                        if (x >= 0 && x + s <= w) {
                            val e = computeLocal2DEdgeScore(lum, w, h, x, y, s)
                            if (e > bestEdge) {
                                bestEdge = e
                                bestX = x
                                bestY = y
                                bestSize = s
                            }
                        }
                        dx += step
                    }
                }
                dy += step
            }
            ds += step
        }
        return cand.copy(x = bestX, y = bestY, size = bestSize)
    }

    private fun computeLocal2DEdgeScore(lum: FloatArray, w: Int, h: Int, x: Int, y: Int, size: Int): Double {
        val sq = size / 8f
        var sum = 0.0
        var count = 0
        val sampleStep = max(2, (sq / 8f).toInt())
        for (line in 1..7) {
            val gx = (x + line * sq).roundToInt()
            if (gx in 1 until w - 1) {
                var py = y + sampleStep
                while (py < y + size - sampleStep) {
                    if (py in 1 until h - 1) {
                        val idx = py * w + gx
                        sum += min(90.0, abs(lum[idx + 1] - lum[idx - 1]).toDouble())
                        count++
                    }
                    py += sampleStep
                }
            }
            val gy = (y + line * sq).roundToInt()
            if (gy in 1 until h - 1) {
                var px = x + sampleStep
                while (px < x + size - sampleStep) {
                    if (px in 1 until w - 1) {
                        val idx = gy * w + px
                        sum += min(90.0, abs(lum[idx + w] - lum[idx - w]).toDouble())
                        count++
                    }
                    px += sampleStep
                }
            }
        }
        return if (count > 0) sum / count else 0.0
    }

    private fun evaluateGridParity(
        pixels: IntArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        size: Int
    ): GridParityEval {
        val sq = size / 8f
        val squareBg = Array(8) { Array(8) { DoubleArray(3) } }
        // Sample 4 clean mid-edge points per square to dodge centered pieces and corner coordinate text (1..8 / a..h).
        val offsets = arrayOf(
            floatArrayOf(0.09f, 0.50f),
            floatArrayOf(0.91f, 0.50f),
            floatArrayOf(0.50f, 0.08f),
            floatArrayOf(0.50f, 0.92f)
        )
        val rBuf = IntArray(4)
        val gBuf = IntArray(4)
        val bBuf = IntArray(4)

        var er = 0.0; var eg = 0.0; var eb = 0.0; var ev = 0.0; var ec = 0
        var or_ = 0.0; var og = 0.0; var ob = 0.0; var ov = 0.0; var oc = 0

        for (r in 0 until 8) {
            for (c in 0 until 8) {
                for (i in 0 until 4) {
                    val px = (bx + (c + offsets[i][0]) * sq).toInt().coerceIn(0, w - 1)
                    val py = (by + (r + offsets[i][1]) * sq).toInt().coerceIn(0, h - 1)
                    val p = pixels[py * w + px]
                    rBuf[i] = (p shr 16) and 0xFF
                    gBuf[i] = (p shr 8) and 0xFF
                    bBuf[i] = p and 0xFF
                }
                val mr = median(rBuf, 4)
                val mg = median(gBuf, 4)
                val mb = median(bBuf, 4)
                squareBg[r][c][0] = mr
                squareBg[r][c][1] = mg
                squareBg[r][c][2] = mb
                val ml = 0.299 * mr + 0.587 * mg + 0.114 * mb
                if ((r + c) % 2 == 0) {
                    er += mr; eg += mg; eb += mb; ev += ml * ml; ec++
                } else {
                    or_ += mr; og += mg; ob += mb; ov += ml * ml; oc++
                }
            }
        }

        val emr = er / max(1, ec); val emg = eg / max(1, ec); val emb = eb / max(1, ec)
        val omr = or_ / max(1, oc); val omg = og / max(1, oc); val omb = ob / max(1, oc)
        val eml = 0.299 * emr + 0.587 * emg + 0.114 * emb
        val oml = 0.299 * omr + 0.587 * omg + 0.114 * omb
        val eStd = sqrt(max(0.0, ev / max(1, ec) - eml * eml))
        val oStd = sqrt(max(0.0, ov / max(1, oc) - oml * oml))
        val rgbDiff = sqrt(colorDistSq(emr, emg, emb, omr, omg, omb))

        var parityHits = 0
        for (r in 0 until 8) {
            for (c in 0 until 8) {
                val bg = squareBg[r][c]
                val dEven = colorDistSq(bg[0], bg[1], bg[2], emr, emg, emb)
                val dOdd = colorDistSq(bg[0], bg[1], bg[2], omr, omg, omb)
                val isEven = (r + c) % 2 == 0
                if ((isEven && dEven < dOdd) || (!isEven && dOdd < dEven)) {
                    parityHits++
                }
            }
        }
        return GridParityEval(rgbDiff, parityHits, squareBg, eStd, oStd)
    }

    private fun computeOtsuMidpointThreshold(values: List<Double>): Double {
        if (values.size < 2) return 128.0
        val n = values.size.toDouble()
        var bestVar = -1.0
        val bestCandidates = ArrayList<Double>()
        var th = 36
        while (th <= 220) {
            var w1 = 0; var s1 = 0.0
            var w2 = 0; var s2 = 0.0
            for (v in values) {
                if (v < th) { w1++; s1 += v } else { w2++; s2 += v }
            }
            if (w1 > 0 && w2 > 0) {
                val m1 = s1 / w1
                val m2 = s2 / w2
                val between = (w1 / n) * (w2 / n) * (m1 - m2) * (m1 - m2)
                if (between > bestVar + 1e-4) {
                    bestVar = between
                    bestCandidates.clear()
                    bestCandidates.add(th.toDouble())
                } else if (abs(between - bestVar) <= 1e-4) {
                    bestCandidates.add(th.toDouble())
                }
            }
            th += 4
        }
        return if (bestCandidates.isEmpty()) 128.0 else bestCandidates.average()
    }

    private fun pickKingCandidates(
        occupied: List<OccupiedSquare>,
        orientation: Char
    ): Pair<List<OccupiedSquare>, List<OccupiedSquare>> {
        val whiteBackRow = if (orientation == 'w') 7 else 0
        val blackBackRow = if (orientation == 'w') 0 else 7
        val whites = occupied.filter { it.color == 'w' }.sortedByDescending {
            it.massRatio + (if (it.r == whiteBackRow) 0.14 else 0.0) + (if (it.c in 3..6) 0.03 else 0.0)
        }.take(3)
        val blacks = occupied.filter { it.color == 'b' }.sortedByDescending {
            it.massRatio + (if (it.r == blackBackRow) 0.14 else 0.0) + (if (it.c in 3..6) 0.03 else 0.0)
        }.take(3)
        return Pair(whites, blacks)
    }

    private fun smooth1D(arr: FloatArray): FloatArray {
        val n = arr.size
        val out = FloatArray(n)
        for (i in 1 until n - 1) {
            out[i] = 0.25f * arr[i - 1] + 0.5f * arr[i] + 0.25f * arr[i + 1]
        }
        return out
    }

    private fun combScore(sm: FloatArray, pos: Int, size: Int): Double {
        val sq = size / 8.0
        var internal = 0.0
        var valley = 0.0
        val n = sm.size
        for (k in 0..8) {
            val px = (pos + k * sq).roundToInt()
            if (px < 0 || px >= n) return -1.0
            var pk = 0f
            val pStart = max(0, px - 2)
            val pEnd = min(n - 1, px + 2)
            for (j in pStart..pEnd) {
                if (sm[j] > pk) pk = sm[j]
            }
            internal += if (k in 1..7) pk.toDouble() else pk * 0.55
            if (k < 8) {
                val mid = (pos + (k + 0.5) * sq).roundToInt()
                if (mid in 0 until n) valley += sm[mid].toDouble()
            }
        }
        return (internal / 8.1) - (valley / 8.0) * 0.75
    }

    private fun insertTopDistinct(
        list: MutableList<RangeCandidate>,
        cand: RangeCandidate,
        limit: Int,
        minSep: Int
    ) {
        val dupIdx = list.indexOfFirst {
            abs(it.pos - cand.pos) < minSep && abs(it.size - cand.size) < minSep
        }
        if (dupIdx >= 0) {
            if (cand.score > list[dupIdx].score) list[dupIdx] = cand
            list.sortByDescending { it.score }
            return
        }
        list.add(cand)
        list.sortByDescending { it.score }
        if (list.size > limit) list.removeAt(list.size - 1)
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

    /**
     * Computes a compact luminance signature across the non-excluded board squares and outer margins.
     * Used by BrawlOverlayService to avoid re-detecting against its own purple move overlay.
     */
    fun computeCleanFrameSignature(
        bitmap: Bitmap,
        bounds: RectF,
        excludeSquares: Set<Int>
    ): CleanFrameSignature {
        val w = bitmap.width
        val h = bitmap.height
        val cells = IntArray(64) { -1 }
        val sqW = bounds.width() / 8f
        val sqH = bounds.height() / 8f
        val frac = floatArrayOf(0.26f, 0.50f, 0.74f)

        for (vr in 0 until 8) {
            for (vc in 0 until 8) {
                val idx = vr * 8 + vc
                if (idx in excludeSquares) continue
                var sum = 0
                var cnt = 0
                for (fy in frac) {
                    val py = (bounds.top + (vr + fy) * sqH).toInt().coerceIn(0, h - 1)
                    for (fx in frac) {
                        val px = (bounds.left + (vc + fx) * sqW).toInt().coerceIn(0, w - 1)
                        val p = bitmap.getPixel(px, py)
                        sum += ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
                        cnt++
                    }
                }
                if (cnt > 0) cells[idx] = sum / cnt
            }
        }

        val margins = sampleMarginLums(bitmap, bounds)
        return CleanFrameSignature(
            bounds = RectF(bounds),
            frameWidth = w,
            frameHeight = h,
            excludeSquares = excludeSquares,
            cellLums = cells,
            marginLums = margins
        )
    }

    fun hasCleanFrameChanged(
        prev: CleanFrameSignature,
        currBitmap: Bitmap,
        excludeSquares: Set<Int> = prev.excludeSquares
    ): Boolean {
        if (prev.frameWidth != currBitmap.width || prev.frameHeight != currBitmap.height) return true
        val w = currBitmap.width
        val h = currBitmap.height
        val bounds = prev.bounds
        val sqW = bounds.width() / 8f
        val sqH = bounds.height() / 8f
        val frac = floatArrayOf(0.26f, 0.50f, 0.74f)

        var cellChanges = 0
        var strongChanges = 0
        for (vr in 0 until 8) {
            for (vc in 0 until 8) {
                val idx = vr * 8 + vc
                val prevLum = prev.cellLums[idx]
                if (prevLum < 0 || idx in excludeSquares) continue
                var sum = 0
                var cnt = 0
                for (fy in frac) {
                    val py = (bounds.top + (vr + fy) * sqH).toInt().coerceIn(0, h - 1)
                    for (fx in frac) {
                        val px = (bounds.left + (vc + fx) * sqW).toInt().coerceIn(0, w - 1)
                        val p = currBitmap.getPixel(px, py)
                        sum += ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
                        cnt++
                    }
                }
                if (cnt > 0) {
                    val diff = abs((sum / cnt) - prevLum)
                    if (diff >= 22) strongChanges++
                    if (diff >= 13) cellChanges++
                }
            }
        }
        if (strongChanges >= 1 || cellChanges >= 2) return true

        val curMargins = sampleMarginLums(currBitmap, bounds)
        var marginChanges = 0
        for (i in prev.marginLums.indices) {
            val pl = prev.marginLums[i]
            val cl = curMargins[i]
            if (pl >= 0 && cl >= 0 && abs(cl - pl) >= 18) marginChanges++
        }
        return marginChanges >= 3
    }

    private fun sampleMarginLums(bitmap: Bitmap, bounds: RectF): IntArray {
        val w = bitmap.width
        val h = bitmap.height
        val out = IntArray(12) { -1 }
        val offset = max(10f, min(bounds.width(), bounds.height()) * 0.04f)
        val xs = floatArrayOf(0.2f, 0.5f, 0.8f)
        var k = 0
        for (fx in xs) {
            val px = (bounds.left + bounds.width() * fx).toInt()
            val topY = (bounds.top - offset).toInt()
            if (px in 0 until w && topY in 0 until h) {
                val p = bitmap.getPixel(px, topY)
                out[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
            val botY = (bounds.bottom + offset).toInt()
            if (px in 0 until w && botY in 0 until h) {
                val p = bitmap.getPixel(px, botY)
                out[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
        }
        for (fy in xs) {
            val py = (bounds.top + bounds.height() * fy).toInt()
            val leftX = (bounds.left - offset).toInt()
            if (leftX in 0 until w && py in 0 until h) {
                val p = bitmap.getPixel(leftX, py)
                out[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
            val rightX = (bounds.right + offset).toInt()
            if (rightX in 0 until w && py in 0 until h) {
                val p = bitmap.getPixel(rightX, py)
                out[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
        }
        return out
    }
}
