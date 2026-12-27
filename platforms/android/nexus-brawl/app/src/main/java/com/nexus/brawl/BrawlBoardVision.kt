package com.nexus.brawl

import android.graphics.Bitmap
import android.graphics.RectF
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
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
    val marginLums: IntArray, // 12 outer margin probes; -1 if out of bounds
    val cellRgb: IntArray = IntArray(64) { -1 },
    val marginRgb: IntArray = IntArray(12) { -1 }
)

/**
 * Universal multi-stage RGB chessboard recognition engine backed by `BrawlChessCore.validateFen(...)`.
 *
 * Pipeline stages:
 *   1. Color-agnostic ROI letterbox trimming + perceptual RGB/luminance preprocessing.
 *   2. Multi-strategy localization:
 *        - Tracked-lock drift re-centering (fast path, smoothly follows scroll/zoom/shift).
 *        - Banded X-first & Y-first RGB gradient-comb search (ignores headers, clocks, sidebars).
 *        - Multi-scale 2D checkerboard alternation search (wood, low-contrast, soft, rounded boards).
 *   3. Independent 4-edge boundary refinement supporting slight non-square aspect ratios (0.88..1.14).
 *   4. Strict 64-square checkerboard verification using 8-point trimmed-median edge rings,
 *      trimmed prototype clustering, global parity AND adjacent-pair alternation (rejects UI grids).
 *   5. Per-square local background subtraction (resists move highlights, dots, coords, gradients)
 *      with occluder-rect awareness (ignores the floating BRAWL orb).
 *   6. Universal side-color classification via enclosed-interior recovery + fine Otsu thresholding
 *      with chroma 2-means fallback (handles outlined, transparent, tinted & 3D pieces).
 *   7. Board-normalized multi-feature silhouette scoring (5-band width profile, mirror symmetry,
 *      aspect ratio, vertical centroid, edge density, hollowness) for p/n/b/r/q/k.
 *   8. Multi-signal orientation inference (mass mean + major/back-rank concentration + hysteresis).
 *   9. Chess-rule constrained king/piece assignment + legal-move validation.
 *  10. Calibrated composite confidence with honest rejection & explanations (never guesses silently).
 */
object BrawlBoardVision {

    private data class BoardBox(
        val x: Int,
        val y: Int,
        val w: Int,
        val h: Int,
        val edgeX: Double,
        val edgeY: Double,
        val rgbDiff: Double,
        val parityHits: Int,
        val validSquares: Int,
        val adjacentRatio: Double,
        val totalScore: Double,
        val method: String
    ) {
        fun toRectF(): RectF = RectF(x.toFloat(), y.toFloat(), (x + w).toFloat(), (y + h).toFloat())
    }

    private data class GridParityEval(
        val rgbDiff: Double,
        val parityHits: Int,
        val validSquares: Int,
        val adjacentRatio: Double,
        val squareBg: Array<Array<DoubleArray>>,
        val squareNoise: Array<DoubleArray>,
        val squareRingSpread: Array<DoubleArray>,
        val squareValid: Array<BooleanArray>,
        val evenProto: DoubleArray,
        val oddProto: DoubleArray,
        val evenStd: Double,
        val oddStd: Double
    )

    private data class RangeCandidate(val pos: Int, val size: Int, val score: Double)

    private data class OccupiedSquare(
        val r: Int,
        val c: Int,
        val coreLum: Double,
        val interiorLum: Double,
        val fgR: Double,
        val fgG: Double,
        val fgB: Double,
        val intR: Double,
        val intG: Double,
        val intB: Double,
        val hasInteriorRgb: Boolean,
        val fgSat: Double,
        val massRatio: Double,
        val bboxH: Double,
        val bboxW: Double,
        val aspect: Double,
        val crownW: Double,
        val headW: Double,
        val neckW: Double,
        val bodyW: Double,
        val baseW: Double,
        val crownPeaks: Double,
        val upperFill: Double,
        val lowerFill: Double,
        val headFill: Double,
        val midFill: Double,
        val baseFill: Double,
        val symmetry: Double,
        val vCentroid: Double,
        val hollowness: Double,
        val edgeSharpness: Double,
        val edgeNorm: Double,
        var color: Char = 'w',
        var piece: Char = 'p',
        var pieceScoreMargin: Double = 0.0
    )

    private data class ColorSepResult(
        val whiteCount: Int,
        val blackCount: Int,
        val margin: Double,
        val method: String,
        val ambiguous: Boolean
    )

    private data class PieceArchetype(
        val type: Char,
        val relMass: Double,
        val relHeight: Double,
        val crownW: Double,
        val headW: Double,
        val neckW: Double,
        val bodyW: Double,
        val baseW: Double,
        val crownPeaks: Double,
        val symmetry: Double,
        val vCentroid: Double
    )

    // Generalized silhouette prototypes calibrated across Staunton, cartoon, fantasy, flat/minimalist,
    // outlined, monochrome textured, and 3D chess sets using board-relative normalized proportions.
    private val ARCHETYPES = arrayOf(
        PieceArchetype('p', relMass = 0.52, relHeight = 0.77, crownW = 0.29, headW = 0.28, neckW = 0.30, bodyW = 0.51, baseW = 0.69, crownPeaks = 1.00, symmetry = 0.96, vCentroid = 0.59),
        PieceArchetype('n', relMass = 0.85, relHeight = 0.93, crownW = 0.32, headW = 0.61, neckW = 0.63, bodyW = 0.53, baseW = 0.78, crownPeaks = 1.05, symmetry = 0.76, vCentroid = 0.56),
        PieceArchetype('b', relMass = 0.72, relHeight = 0.93, crownW = 0.30, headW = 0.46, neckW = 0.35, bodyW = 0.50, baseW = 0.74, crownPeaks = 1.00, symmetry = 0.96, vCentroid = 0.58),
        PieceArchetype('r', relMass = 0.92, relHeight = 0.89, crownW = 0.60, headW = 0.55, neckW = 0.56, bodyW = 0.64, baseW = 0.85, crownPeaks = 1.80, symmetry = 0.96, vCentroid = 0.53),
        PieceArchetype('q', relMass = 1.02, relHeight = 0.98, crownW = 0.51, headW = 0.61, neckW = 0.56, bodyW = 0.68, baseW = 0.89, crownPeaks = 2.65, symmetry = 0.95, vCentroid = 0.54),
        PieceArchetype('k', relMass = 0.98, relHeight = 1.00, crownW = 0.29, headW = 0.67, neckW = 0.48, bodyW = 0.63, baseW = 0.88, crownPeaks = 1.05, symmetry = 0.96, vCentroid = 0.57)
    )

    // 8 perimeter-ring sample points per square: avoids centered pieces, corner coordinate text
    // (a-h / 1-8), and legal-move dots while remaining safely inside the square border.
    private val RING_OFFSETS = arrayOf(
        floatArrayOf(0.08f, 0.35f),
        floatArrayOf(0.08f, 0.65f),
        floatArrayOf(0.92f, 0.35f),
        floatArrayOf(0.92f, 0.65f),
        floatArrayOf(0.35f, 0.08f),
        floatArrayOf(0.65f, 0.08f),
        floatArrayOf(0.35f, 0.92f),
        floatArrayOf(0.65f, 0.92f)
    )

    fun detectBoard(
        bitmap: Bitmap,
        sideHint: WhichPlay,
        hintBounds: RectF? = null,
        hintOrientation: Char? = null,
        occluderRect: RectF? = null
    ): VisionResult {
        val w = bitmap.width
        val h = bitmap.height
        if (w < 160 || h < 160) {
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

        // --- Stage -1: FLAG_SECURE / all-black & smooth-gradient early exits ---
        val sampleStepX = max(1, w / 40)
        val sampleStepY = max(1, h / 40)
        var blackHits = 0
        var totalProbed = 0
        var maxLumProbe = 0f
        var maxEdgeProbe = 0f
        var syProbe = sampleStepY
        while (syProbe < h - sampleStepY) {
            val off = syProbe * w
            var sxProbe = sampleStepX
            while (sxProbe < w - sampleStepX) {
                val idx = off + sxProbe
                val l = lum[idx]
                totalProbed++
                if (l < 6f) blackHits++
                if (l > maxLumProbe) maxLumProbe = l
                val g = max(
                    abs(l - lum[idx - sampleStepX]),
                    abs(l - lum[idx - sampleStepY * w])
                )
                if (g > maxEdgeProbe) maxEdgeProbe = g
                sxProbe += sampleStepX
            }
            syProbe += sampleStepY
        }
        if (totalProbed > 0 && blackHits.toDouble() / totalProbed >= 0.98 && maxLumProbe < 12f) {
            val msg = "Captured frame is completely black (screen protection / FLAG_SECURE may be active). Switch to an unprotected board view."
            return VisionResult(
                found = false,
                board = null,
                confidence = 0,
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = "flag-secure-black",
                    frameWidth = w,
                    frameHeight = h,
                    validationError = msg
                )
            )
        }
        if (maxEdgeProbe < 10.5f && hintBounds == null) {
            val msg = "No unobstructed 8×8 chessboard grid found in ${w}×${h} frame."
            return VisionResult(
                found = false,
                board = null,
                confidence = 0,
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = "low-edge-energy",
                    frameWidth = w,
                    frameHeight = h,
                    validationError = msg
                )
            )
        }

        var usedTrackedLock = false
        var roiTop = 0
        var roiBottom = h - 1
        var roiLeft = 0
        var roiRight = w - 1
        var roiW = w
        var roiH = h
        var refined: BoardBox? = null
        var parityEval: GridParityEval? = null

        // --- Fast Stage 0: Tracked-lock with lightweight drift/shift re-centering ---
        if (hintBounds != null) {
            val hx = hintBounds.left.roundToInt().coerceIn(0, w - 1)
            val hy = hintBounds.top.roundToInt().coerceIn(0, h - 1)
            val hw = hintBounds.width().roundToInt()
            val hh = hintBounds.height().roundToInt()
            val hMin = min(hw, hh)
            if (hMin >= 112 && hw > 0 && hh > 0 && hx + hw <= w && hy + hh <= h) {
                val baseParity = evaluateGridParity(pixels, w, h, hx, hy, hw, hh, occluderRect)
                if (isParityStrong(baseParity, minRatio = 0.72, minAdj = 0.66, minDiff = 11.0)) {
                    val minSideT = max(112, (hMin * 0.85f).toInt())
                    val maxSideT = (max(hw, hh) * 1.15f).toInt().coerceAtMost(max(w, h))
                    val seed = BoardBox(
                        x = hx,
                        y = hy,
                        w = hw,
                        h = hh,
                        edgeX = 0.0,
                        edgeY = 0.0,
                        rgbDiff = baseParity.rgbDiff,
                        parityHits = baseParity.parityHits,
                        validSquares = baseParity.validSquares,
                        adjacentRatio = baseParity.adjacentRatio,
                        totalScore = baseParity.parityHits.toDouble(),
                        method = "tracked-lock"
                    )
                    val recentered = refineBoundsIndependently(pixels, lum, w, h, seed, minSideT, maxSideT, searchRange = 8)
                    val trackedParity = evaluateGridParity(pixels, w, h, recentered.x, recentered.y, recentered.w, recentered.h, occluderRect)
                    val chosenBox = if (trackedParity.adjacentRatio >= baseParity.adjacentRatio - 0.02 &&
                        trackedParity.parityHits >= baseParity.parityHits - 1
                    ) {
                        parityEval = trackedParity
                        recentered
                    } else {
                        parityEval = baseParity
                        seed
                    }
                    val eScore = computeLocal2DEdgeScore(pixels, lum, w, h, chosenBox.x, chosenBox.y, chosenBox.w, chosenBox.h)
                    refined = chosenBox.copy(
                        edgeX = eScore,
                        edgeY = eScore,
                        rgbDiff = parityEval.rgbDiff,
                        parityHits = parityEval.parityHits,
                        validSquares = parityEval.validSquares,
                        adjacentRatio = parityEval.adjacentRatio
                    )
                    usedTrackedLock = true
                }
            }
        }

        // --- Full multi-strategy universal localization ---
        if (refined == null || parityEval == null) {
            // Trim uniform outer letterbox/pillarbox bars of ANY color (black, white, slate, grey).
            while (roiTop < h / 4 && isSolidBarRow(pixels, lum, w, roiTop)) roiTop++
            while (roiBottom > (h * 3) / 4 && isSolidBarRow(pixels, lum, w, roiBottom)) roiBottom--
            while (roiLeft < w / 4 && isSolidBarCol(pixels, lum, w, h, roiLeft)) roiLeft++
            while (roiRight > (w * 3) / 4 && isSolidBarCol(pixels, lum, w, h, roiRight)) roiRight--

            roiW = roiRight - roiLeft + 1
            roiH = roiBottom - roiTop + 1
            if (roiW < 128 || roiH < 128) {
                val msg = "Visible frame region is too uniform or narrow (${roiW}×${roiH})."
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

            val fullMinDim = min(roiW, roiH)
            val fullMinSide = max(112, (fullMinDim * 0.20f).toInt())
            val fullMaxSide = min(max(roiW, roiH), (fullMinDim * 1.16f).toInt())

            // Adaptive 2x2 box-averaged pyramid for high-res Android captures (e.g. 1080x2400, 1440x3120)
            var locPixels = pixels
            var locLum = lum
            var locW = w
            var locH = h
            var lLeft = roiLeft
            var lTop = roiTop
            var lRight = roiRight
            var lBottom = roiBottom
            var locOcc = occluderRect
            var pyrScale = 1.0
            val maxDim = max(w, h)
            if (maxDim > 1200) {
                pyrScale = maxDim / 1024.0
                locW = max(200, (w / pyrScale).roundToInt())
                locH = max(200, (h / pyrScale).roundToInt())
                locPixels = IntArray(locW * locH)
                locLum = FloatArray(locW * locH)
                val halfStep = max(1, (pyrScale * 0.5).toInt())
                for (dy in 0 until locH) {
                    val sy0 = ((dy.toLong() * h) / locH).toInt().coerceIn(0, h - 1)
                    val sy1 = (sy0 + halfStep).coerceIn(0, h - 1)
                    for (dx in 0 until locW) {
                        val sx0 = ((dx.toLong() * w) / locW).toInt().coerceIn(0, w - 1)
                        val sx1 = (sx0 + halfStep).coerceIn(0, w - 1)
                        val p00 = pixels[sy0 * w + sx0]
                        val p10 = pixels[sy0 * w + sx1]
                        val p01 = pixels[sy1 * w + sx0]
                        val p11 = pixels[sy1 * w + sx1]
                        val rv = (((p00 shr 16) and 0xFF) + ((p10 shr 16) and 0xFF) + ((p01 shr 16) and 0xFF) + ((p11 shr 16) and 0xFF)) shr 2
                        val gv = (((p00 shr 8) and 0xFF) + ((p10 shr 8) and 0xFF) + ((p01 shr 8) and 0xFF) + ((p11 shr 8) and 0xFF)) shr 2
                        val bv = ((p00 and 0xFF) + (p10 and 0xFF) + (p01 and 0xFF) + (p11 and 0xFF)) shr 2
                        locPixels[dy * locW + dx] = (0xFF shl 24) or (rv shl 16) or (gv shl 8) or bv
                        locLum[dy * locW + dx] = 0.299f * rv + 0.587f * gv + 0.114f * bv
                    }
                }
                lLeft = (roiLeft / pyrScale).toInt().coerceIn(0, locW - 1)
                lTop = (roiTop / pyrScale).toInt().coerceIn(0, locH - 1)
                lRight = ceil(roiRight / pyrScale).toInt().coerceIn(0, locW - 1)
                lBottom = ceil(roiBottom / pyrScale).toInt().coerceIn(0, locH - 1)
                if (occluderRect != null) {
                    val ps = pyrScale.toFloat()
                    locOcc = RectF(occluderRect.left / ps, occluderRect.top / ps, occluderRect.right / ps, occluderRect.bottom / ps)
                }
            }

            val lRoiW = lRight - lLeft + 1
            val lRoiH = lBottom - lTop + 1
            val lMinDim = min(lRoiW, lRoiH)
            val minSide = max((112.0 / pyrScale).roundToInt(), (lMinDim * 0.20f).toInt())
            val maxSideSq = (lMinDim * 0.995f).toInt()
            val maxSideX = min(lRoiW, (lMinDim * 1.16f).toInt())
            val maxSideY = min(lRoiH, (lMinDim * 1.16f).toInt())

            // Strategy 1: Banded X-first AND Y-first RGB gradient-comb search (per-axis maxSide for responsive aspect ratios)
            val combWinner = findBoardByBandedEdgeComb(
                locPixels, locLum, locW, locH, lLeft, lTop, lRight, lBottom, minSide, maxSideX, maxSideY, locOcc
            )

            // Strategy 2: Multi-scale 2D checkerboard alternation search (wood/gradient/soft/rounded themes)
            val parityWinner = if (combWinner == null || combWinner.adjacentRatio < 0.78 || combWinner.parityHits < 52) {
                findBoardBy2DAlternation(
                    locPixels, locLum, locW, locH, lLeft, lTop, lRight, lBottom, minSide, maxSideSq, locOcc
                )
            } else {
                null
            }

            var winner = when {
                combWinner != null && parityWinner != null ->
                    if (combWinner.parityHits >= 52 && combWinner.adjacentRatio >= 0.78) combWinner
                    else if (parityWinner.totalScore > combWinner.totalScore + 8.0) parityWinner
                    else combWinner
                combWinner != null -> combWinner
                else -> parityWinner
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

            if (pyrScale > 1.0) {
                val scaleX = w.toDouble() / locW
                val scaleY = h.toDouble() / locH
                val sx = (winner.x * scaleX).roundToInt().coerceIn(0, w - 1)
                val sy = (winner.y * scaleY).roundToInt().coerceIn(0, h - 1)
                val sw = (winner.w * scaleX).roundToInt().coerceIn(fullMinSide, w - sx)
                val sh = (winner.h * scaleY).roundToInt().coerceIn(fullMinSide, h - sy)
                winner = winner.copy(x = sx, y = sy, w = sw, h = sh)
            }

            val refineRange = when {
                winner.method.startsWith("2D") -> max(10, min(winner.w, winner.h) / 14)
                pyrScale > 1.0 -> max(10, (7.0 * pyrScale).roundToInt())
                else -> 10
            }
            val candidateRefined = refineBoundsIndependently(pixels, lum, w, h, winner, fullMinSide, fullMaxSide, refineRange)
            val candidateParity = evaluateGridParity(pixels, w, h, candidateRefined.x, candidateRefined.y, candidateRefined.w, candidateRefined.h, occluderRect)
            if (candidateParity.parityHits >= winner.parityHits - 2 && candidateParity.adjacentRatio >= winner.adjacentRatio - 0.04) {
                refined = candidateRefined.copy(
                    rgbDiff = candidateParity.rgbDiff,
                    parityHits = candidateParity.parityHits,
                    validSquares = candidateParity.validSquares,
                    adjacentRatio = candidateParity.adjacentRatio
                )
                parityEval = candidateParity
            } else {
                refined = winner
                parityEval = evaluateGridParity(pixels, w, h, winner.x, winner.y, winner.w, winner.h, occluderRect)
            }
        }

        val rawBounds = refined.toRectF()
        val aspect = refined.w.toDouble() / max(1, refined.h).toDouble()
        val minRequiredParity = max(38, (parityEval.validSquares * 0.70).roundToInt())

        // Strict anti-false-positive check: require BOTH global 2-color parity AND
        // adjacent horizontal/vertical alternation across the 8x8 grid.
        if (parityEval.rgbDiff < 10.5 || parityEval.parityHits < minRequiredParity || parityEval.adjacentRatio < 0.62) {
            val msg = "Grid candidate rejected (contrast=${String.format(Locale.US, "%.1f", parityEval.rgbDiff)}, " +
                "parity=${parityEval.parityHits}/${parityEval.validSquares}, " +
                "alternation=${(parityEval.adjacentRatio * 100).roundToInt()}%)."
            return VisionResult(
                found = false,
                board = null,
                confidence = min(38, ((parityEval.parityHits.toDouble() / max(1, parityEval.validSquares)) * 34.0).toInt()),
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
                    rawBounds = rawBounds,
                    adjacentRatio = parityEval.adjacentRatio,
                    aspectRatio = aspect
                )
            )
        }

        // Reject excessively distorted non-chessboard rectangles
        if (aspect < 0.84 || aspect > 1.19) {
            val msg = "Candidate aspect ratio (${String.format(Locale.US, "%.2f", aspect)}) is outside valid 8×8 bounds."
            return VisionResult(
                found = false,
                board = null,
                confidence = 28,
                reason = msg,
                diagnostics = VisionDiagnostics(
                    method = refined.method,
                    frameWidth = w,
                    frameHeight = h,
                    roiLeft = roiLeft,
                    roiTop = roiTop,
                    roiWidth = roiW,
                    roiHeight = roiH,
                    rgbDiff = parityEval.rgbDiff,
                    parityHits = parityEval.parityHits,
                    validationError = msg,
                    rawBounds = rawBounds,
                    adjacentRatio = parityEval.adjacentRatio,
                    aspectRatio = aspect
                )
            )
        }

        // --- Stage 5: Per-square foreground segmentation & morphological feature extraction ---
        val sqW = refined.w / 8f
        val sqH = refined.h / 8f
        val themeSpread = max(parityEval.evenStd, parityEval.oddStd)
        val allNoises = ArrayList<Double>(64)
        val allRingSpreads = ArrayList<Double>(64)
        for (nr in 0 until 8) {
            for (nc in 0 until 8) {
                if (parityEval.squareValid[nr][nc]) {
                    allNoises.add(parityEval.squareNoise[nr][nc])
                    allRingSpreads.add(parityEval.squareRingSpread[nr][nc])
                }
            }
        }
        val boardMedianNoise = medianDoubleList(allNoises)
        val boardMedianRingSpread = medianDoubleList(allRingSpreads)
        val isTexturedBoard = boardMedianNoise >= 3.5 || boardMedianRingSpread >= 6.0
        val texturedFloor = if (isTexturedBoard) {
            max(16.0, min(34.0, max(boardMedianNoise * 2.1 + 8.0, boardMedianRingSpread * 1.15 + 6.5)))
        } else {
            10.5
        }
        val fgDistThreshold = max(texturedFloor, min(if (isTexturedBoard) 34.0 else 21.0, 10.5 + themeSpread * 0.45))
        val contrastNorm = max(10.0, parityEval.rgbDiff)

        val occupied = mutableListOf<OccupiedSquare>()
        var occludedSquares = 0

        for (row in 0 until 8) {
            for (col in 0 until 8) {
                val sqRect = RectF(
                    refined.x + col * sqW,
                    refined.y + row * sqH,
                    refined.x + (col + 1) * sqW,
                    refined.y + (row + 1) * sqH
                )
                if (occluderRect != null && rectOverlapFraction(sqRect, occluderRect) > 0.45f) {
                    occludedSquares++
                    continue
                }
                val cell = analyzeSquare(
                    pixels = pixels,
                    lum = lum,
                    w = w,
                    h = h,
                    bx = refined.x,
                    by = refined.y,
                    sqW = sqW,
                    sqH = sqH,
                    row = row,
                    col = col,
                    localBg = parityEval.squareBg[row][col],
                    fgDistThreshold = fgDistThreshold,
                    contrastNorm = contrastNorm,
                    localBgNoise = parityEval.squareNoise[row][col],
                    isTexturedBoard = isTexturedBoard
                )
                if (cell != null) occupied.add(cell)
            }
        }

        if (occupied.size < 2) {
            val msg = "64 squares detected, but only ${occupied.size} piece(s) could be separated" +
                if (occludedSquares > 0) " ($occludedSquares square(s) occluded by floating logo)." else "."
            return VisionResult(
                found = true,
                board = null,
                confidence = 42,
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
                    rawBounds = rawBounds,
                    adjacentRatio = parityEval.adjacentRatio,
                    aspectRatio = aspect
                )
            )
        }

        // --- Stage 6: Universal side-color classification (Otsu + chroma 2-means fallback) ---
        val colorSep = classifyPieceSides(occupied)
        if (colorSep.whiteCount == 0 || colorSep.blackCount == 0 || colorSep.ambiguous) {
            val msg = if (colorSep.whiteCount == 0 || colorSep.blackCount == 0) {
                "Could not separate White vs Black pieces (W:${colorSep.whiteCount}, B:${colorSep.blackCount}, method=${colorSep.method})."
            } else {
                "Ambiguous piece color separation (${String.format(Locale.US, "%.1f", colorSep.margin)} contrast gap); refusing to guess."
            }
            return VisionResult(
                found = true,
                board = null,
                confidence = 46,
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
                    whitePieces = colorSep.whiteCount,
                    blackPieces = colorSep.blackCount,
                    validationError = msg,
                    rawBounds = rawBounds,
                    adjacentRatio = parityEval.adjacentRatio,
                    colorMargin = colorSep.margin,
                    aspectRatio = aspect
                )
            )
        }

        // --- Stage 7 & 8: Orientation detection + board-relative silhouette scoring ---
        val (inferredOrient, orientConf) = inferOrientation(occupied, sideHint)
        val orientation = if (usedTrackedLock && (hintOrientation == 'w' || hintOrientation == 'b')) {
            val rowDiff = meanRow(occupied, 'w') - meanRow(occupied, 'b')
            if (hintOrientation == 'w' && rowDiff < -1.25 && orientConf >= 70) 'b'
            else if (hintOrientation == 'b' && rowDiff > 1.25 && orientConf >= 70) 'w'
            else hintOrientation
        } else {
            inferredOrient
        }

        @Suppress("DEPRECATION")
        val turn = when (sideHint) {
            WhichPlay.WHICH_WHITE -> 'w'
            WhichPlay.WHICH_BLACK -> 'b'
            WhichPlay.AUTO_SIDE -> orientation
        }

        // Anchor refHeight & refMass to the tallest piece cluster (NOT p80) so pawn-majority
        // positions never compress pawn relHeight into Bishop/Queen territory.
        val descMass = occupied.map { it.massRatio }.sortedDescending()
        val descHeight = occupied.map { it.bboxH }.sortedDescending()
        val topK = min(4, max(1, (occupied.size * 0.12).roundToInt()))
        val refMass = max(0.24, descMass.take(min(topK, 3)).average())
        val refHeight = max(0.58, descHeight.take(topK).average())

        val (wKingCandidates, bKingCandidates) = pickKingCandidates(occupied, orientation, refMass, refHeight)
        val wList = if (wKingCandidates.isEmpty()) listOf<OccupiedSquare?>(null) else wKingCandidates
        val bList = if (bKingCandidates.isEmpty()) listOf<OccupiedSquare?>(null) else bKingCandidates

        var bestMarkers = ArrayList<PreviewPieceMarker>(occupied.size)
        var candidateFen = ""
        var validation = FenValidationResult(false, null, turn, 0, false, null, "No valid king assignment.")
        var chosenWKing: OccupiedSquare? = null
        var chosenBKing: OccupiedSquare? = null
        var bestShapeConf = 0.0
        var foundValid = false

        outer@ for (wk in wList) {
            for (bk in bList) {
                if (wk != null && bk != null && abs(wk.r - bk.r) <= 1 && abs(wk.c - bk.c) <= 1) continue
                val trialGrid = Array(8) { CharArray(8) { '.' } }
                val trialMarkers = ArrayList<PreviewPieceMarker>(occupied.size)
                var marginSum = 0.0
                for (cell in occupied) {
                    val baseType = if (cell === wk || cell === bk) {
                        cell.pieceScoreMargin = 0.5
                        'k'
                    } else {
                        val onBackRank = cell.r == 0 || cell.r == 7
                        val (bestType, bestMargin) = classifyPieceType(cell, refMass, refHeight, allowPawn = !onBackRank)
                        cell.pieceScoreMargin = bestMargin
                        marginSum += bestMargin
                        bestType
                    }
                    trialGrid[cell.r][cell.c] = if (cell.color == 'w') baseType.uppercaseChar() else baseType
                    trialMarkers.add(PreviewPieceMarker(cell.r, cell.c, cell.color, baseType))
                }
                val trialFen = BrawlChessCore.visualGridToFen(trialGrid, orientation, turn)
                val trialVal = BrawlChessCore.validateFen(trialFen)
                val meanMargin = if (occupied.size > 2) marginSum / (occupied.size - 2) else 0.5
                if (candidateFen.isEmpty()) {
                    bestMarkers = trialMarkers
                    candidateFen = trialFen
                    validation = trialVal
                    chosenWKing = wk
                    chosenBKing = bk
                    bestShapeConf = meanMargin
                }
                if (trialVal.valid && trialVal.legalMovesCount > 0) {
                    bestMarkers = trialMarkers
                    candidateFen = trialFen
                    validation = trialVal
                    chosenWKing = wk
                    chosenBKing = bk
                    bestShapeConf = meanMargin
                    foundValid = true
                    break@outer
                }
            }
        }

        if (foundValid && (chosenWKing == null || chosenBKing == null)) {
            validation = validation.copy(valid = false, reason = "Missing king candidate.")
        }

        for (m in bestMarkers) {
            val cell = occupied.firstOrNull { it.r == m.row && it.c == m.col }
            if (cell != null) cell.piece = m.piece
        }

        // --- Stage 10: Calibrated composite confidence ---
        val parityRatio = (parityEval.parityHits.toDouble() / max(1, parityEval.validSquares)).coerceIn(0.0, 1.0)
        val adjScore = parityEval.adjacentRatio.coerceIn(0.0, 1.0)
        val contrastScore = ((parityEval.rgbDiff - 10.5) / 55.0).coerceIn(0.0, 1.0)
        val colorScore = ((colorSep.margin - 18.0) / 65.0).coerceIn(0.0, 1.0)
        val shapeScore = (bestShapeConf / 0.35).coerceIn(0.0, 1.0)
        val legalityBonus = if (validation.valid && validation.legalMovesCount > 0) 16.0 else 0.0
        val occPenalty = min(14.0, occludedSquares * 2.5)
        val confidence = (
            18.0 +
                parityRatio * 22.0 +
                adjScore * 18.0 +
                contrastScore * 10.0 +
                colorScore * 10.0 +
                shapeScore * 6.0 +
                legalityBonus -
                occPenalty
            ).roundToInt().coerceIn(30, 98)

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
            whitePieces = colorSep.whiteCount,
            blackPieces = colorSep.blackCount,
            candidateFen = candidateFen,
            validationError = validation.reason ?: "",
            rawBounds = rawBounds,
            pieces = bestMarkers,
            adjacentRatio = parityEval.adjacentRatio,
            colorMargin = colorSep.margin,
            aspectRatio = aspect,
            orientationConfidence = orientConf
        )

        val validatedFen = validation.fen
        if (!validation.valid || validatedFen == null) {
            val msg = "FEN validation failed: ${validation.reason ?: "illegal position."}"
            return VisionResult(
                found = true,
                board = null,
                confidence = min(60, confidence),
                reason = msg,
                diagnostics = diag.copy(validationError = validation.reason ?: msg)
            )
        }

        if (validation.legalMovesCount <= 0) {
            val msg = "Detected position has no legal moves remaining (checkmate or stalemate)."
            return VisionResult(
                found = true,
                board = null,
                confidence = min(64, confidence),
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

    // -------------------------------------------------------------------------
    // Stage 2A: Banded X-first & Y-first RGB gradient-comb search
    // -------------------------------------------------------------------------

    private fun findBoardByBandedEdgeComb(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        roiLeft: Int,
        roiTop: Int,
        roiRight: Int,
        roiBottom: Int,
        minSide: Int,
        maxSideX: Int,
        maxSideY: Int,
        occluderRect: RectF?
    ): BoardBox? {
        val roiW = roiRight - roiLeft + 1
        val roiH = roiBottom - roiTop + 1

        // Build 3-band median RGB gradient profiles so headers, sidebars, clocks & chat chrome cancel out.
        val colStrips = Array(3) { FloatArray(w) }
        val rowStrips = Array(3) { FloatArray(h) }
        val colCounts = IntArray(3)
        val rowCounts = IntArray(3)

        val yStart = max(1, roiTop)
        val yEnd = min(h - 1, roiBottom)
        val xStart = max(1, roiLeft)
        val xEnd = min(w - 1, roiRight)

        for (y in yStart until yEnd) {
            val yBand = (((y - roiTop) * 3) / max(1, roiH)).coerceIn(0, 2)
            colCounts[yBand]++
            val rowOff = y * w
            val prevOff = (y - 1) * w
            val nextOff = (y + 1) * w
            val rowBands = FloatArray(3)
            for (x in xStart until xEnd) {
                val xBand = (((x - roiLeft) * 3) / max(1, roiW)).coerceIn(0, 2)
                val gx = rgbGrad(pixels[rowOff + x + 1], pixels[rowOff + x - 1])
                if (gx > 6f) colStrips[yBand][x] += min(gx, 96f)
                val gy = rgbGrad(pixels[nextOff + x], pixels[prevOff + x])
                if (gy > 6f) rowBands[xBand] += min(gy, 96f)
            }
            for (b in 0..2) {
                rowStrips[b][y] = rowBands[b]
            }
        }

        val colGrad = FloatArray(w)
        val rowGrad = FloatArray(h)
        for (x in xStart until xEnd) {
            val a = colStrips[0][x]
            val b = colStrips[1][x]
            val c = colStrips[2][x]
            colGrad[x] = 0.55f * median3(a, b, c) + 0.45f * ((a + b + c) / 3f)
        }
        for (y in yStart until yEnd) {
            val a = rowStrips[0][y]
            val b = rowStrips[1][y]
            val c = rowStrips[2][y]
            rowGrad[y] = 0.55f * median3(a, b, c) + 0.45f * ((a + b + c) / 3f)
        }

        val cg = smooth1D(colGrad)
        val rg = smooth1D(rowGrad)

        val sizeStep = max(4, (max(maxSideX, maxSideY) - minSide) / 48)
        val posStep = max(2, minSide / 60)

        val topX = ArrayList<RangeCandidate>(5)
        val topY = ArrayList<RangeCandidate>(5)
        var sizeX = minSide
        while (sizeX <= maxSideX) {
            val minSep = max(14, sizeX / 12)
            var x0 = roiLeft
            while (x0 + sizeX <= roiRight + 1) {
                val sc = combScore(cg, x0, sizeX)
                if (sc > 0.0) insertTopDistinct(topX, RangeCandidate(x0, sizeX, sc), limit = 5, minSep = minSep)
                x0 += posStep
            }
            sizeX += sizeStep
        }
        var sizeY = minSide
        while (sizeY <= maxSideY) {
            val minSep = max(14, sizeY / 12)
            var y0 = roiTop
            while (y0 + sizeY <= roiBottom + 1) {
                val sc = combScore(rg, y0, sizeY)
                if (sc > 0.0) insertTopDistinct(topY, RangeCandidate(y0, sizeY, sc), limit = 5, minSep = minSep)
                y0 += posStep
            }
            sizeY += sizeStep
        }

        var best: BoardBox? = null

        for (xc in topX) {
            var bestY = roiTop
            var bestH = xc.size
            var bestYScore = -1.0
            val dsRange = max(12, (xc.size * 0.14f).toInt())
            val dsStep = max(2, dsRange / 8)
            var ds = -dsRange
            while (ds <= dsRange) {
                val bh = (xc.size + ds).coerceIn(minSide, maxSideY)
                if (roiTop + bh <= roiBottom + 1) {
                    var y0 = roiTop
                    while (y0 + bh <= roiBottom + 1) {
                        val sc = combScore(rg, y0, bh)
                        if (sc > bestYScore) {
                            bestYScore = sc
                            bestY = y0
                            bestH = bh
                        }
                        y0 += 2
                    }
                }
                ds += dsStep
            }
            if (bestYScore > 0.0) {
                best = keepBetterBox(best, evaluateCandidateBox(pixels, lum, w, h, xc.pos, bestY, xc.size, bestH, xc.score, bestYScore, "1D-comb-xy", occluderRect))
            }
        }

        for (yc in topY) {
            var bestX = roiLeft
            var bestW = yc.size
            var bestXScore = -1.0
            val dsRange = max(12, (yc.size * 0.14f).toInt())
            val dsStep = max(2, dsRange / 8)
            var ds = -dsRange
            while (ds <= dsRange) {
                val bw = (yc.size + ds).coerceIn(minSide, maxSideX)
                if (roiLeft + bw <= roiRight + 1) {
                    var x0 = roiLeft
                    while (x0 + bw <= roiRight + 1) {
                        val sc = combScore(cg, x0, bw)
                        if (sc > bestXScore) {
                            bestXScore = sc
                            bestX = x0
                            bestW = bw
                        }
                        x0 += 2
                    }
                }
                ds += dsStep
            }
            if (bestXScore > 0.0) {
                best = keepBetterBox(best, evaluateCandidateBox(pixels, lum, w, h, bestX, yc.pos, bestW, yc.size, bestXScore, yc.score, "1D-comb-yx", occluderRect))
            }
        }

        return best
    }

    private fun evaluateCandidateBox(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        bw: Int,
        bh: Int,
        edgeX: Double,
        edgeY: Double,
        method: String,
        occluderRect: RectF?
    ): BoardBox? {
        if (bx < 0 || by < 0 || bx + bw > w || by + bh > h) return null
        val aspect = bw.toDouble() / max(1, bh).toDouble()
        if (aspect < 0.86 || aspect > 1.16) return null
        val eval = evaluateGridParity(pixels, w, h, bx, by, bw, bh, occluderRect)
        if (!isParityStrong(eval, minRatio = 0.70, minAdj = 0.62, minDiff = 10.5)) return null
        val parityRatio = eval.parityHits.toDouble() / max(1, eval.validSquares)
        val localEdge = computeLocal2DEdgeScore(pixels, lum, w, h, bx, by, bw, bh)
        val score = parityRatio * 120.0 +
            eval.adjacentRatio * 55.0 +
            min(eval.rgbDiff, 160.0) * 0.42 +
            min(localEdge, 80.0) * 0.55 +
            (ln(min(bw, bh).toDouble()) / ln(2.0)) * 3.0 -
            (eval.evenStd + eval.oddStd) * 0.16
        return BoardBox(
            x = bx,
            y = by,
            w = bw,
            h = bh,
            edgeX = edgeX,
            edgeY = edgeY,
            rgbDiff = eval.rgbDiff,
            parityHits = eval.parityHits,
            validSquares = eval.validSquares,
            adjacentRatio = eval.adjacentRatio,
            totalScore = score,
            method = method
        )
    }

    private fun keepBetterBox(a: BoardBox?, b: BoardBox?): BoardBox? {
        if (a == null) return b
        if (b == null) return a
        return if (b.totalScore > a.totalScore) b else a
    }

    // -------------------------------------------------------------------------
    // Stage 2B: Multi-scale 2D checkerboard alternation search
    // -------------------------------------------------------------------------

    private fun findBoardBy2DAlternation(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        roiLeft: Int,
        roiTop: Int,
        roiRight: Int,
        roiBottom: Int,
        minSide: Int,
        maxSide: Int,
        occluderRect: RectF?
    ): BoardBox? {
        val sizeSteps = 12
        var best: BoardBox? = null
        for (sIdx in 0..sizeSteps) {
            val size = minSide + ((maxSide - minSide) * sIdx) / sizeSteps
            val sq = size / 8f
            val step = max(10, (sq * 0.56f).toInt())
            var y = roiTop
            while (y + size <= roiBottom + 1) {
                var x = roiLeft
                while (x + size <= roiRight + 1) {
                    val p00 = pixels[(y + (0.08f * sq).toInt()).coerceIn(0, h - 1) * w + (x + (0.5f * sq).toInt()).coerceIn(0, w - 1)]
                    val p01 = pixels[(y + (0.08f * sq).toInt()).coerceIn(0, h - 1) * w + (x + (1.5f * sq).toInt()).coerceIn(0, w - 1)]
                    val p10 = pixels[(y + (1.08f * sq).toInt()).coerceIn(0, h - 1) * w + (x + (0.5f * sq).toInt()).coerceIn(0, w - 1)]
                    val p33 = pixels[(y + (3.08f * sq).toInt()).coerceIn(0, h - 1) * w + (x + (3.5f * sq).toInt()).coerceIn(0, w - 1)]
                    val p34 = pixels[(y + (3.08f * sq).toInt()).coerceIn(0, h - 1) * w + (x + (4.5f * sq).toInt()).coerceIn(0, w - 1)]
                    if (rgbGrad(p00, p01) < 8f && rgbGrad(p00, p10) < 8f && rgbGrad(p33, p34) < 8f) {
                        x += step
                        continue
                    }
                    val eval = evaluateGridParity(pixels, w, h, x, y, size, size, occluderRect)
                    if (isParityStrong(eval, minRatio = 0.72, minAdj = 0.64, minDiff = 11.5)) {
                        val edge = computeLocal2DEdgeScore(pixels, lum, w, h, x, y, size, size)
                        val parityRatio = eval.parityHits.toDouble() / max(1, eval.validSquares)
                        val total = parityRatio * 120.0 +
                            eval.adjacentRatio * 55.0 +
                            min(eval.rgbDiff, 160.0) * 0.42 +
                            min(edge, 80.0) * 0.55 +
                            (ln(size.toDouble()) / ln(2.0)) * 3.0 -
                            (eval.evenStd + eval.oddStd) * 0.16
                        if (best == null || total > best.totalScore) {
                            best = BoardBox(
                                x = x,
                                y = y,
                                w = size,
                                h = size,
                                edgeX = edge,
                                edgeY = edge,
                                rgbDiff = eval.rgbDiff,
                                parityHits = eval.parityHits,
                                validSquares = eval.validSquares,
                                adjacentRatio = eval.adjacentRatio,
                                totalScore = total,
                                method = "2D-checkerboard"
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

    // -------------------------------------------------------------------------
    // Stage 3: Independent 4-edge boundary refinement (supports non-square aspect)
    // -------------------------------------------------------------------------

    private fun refineBoundsIndependently(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        cand: BoardBox,
        minSide: Int,
        maxSide: Int,
        searchRange: Int
    ): BoardBox {
        var left = cand.x
        var right = cand.x + cand.w
        var top = cand.y
        var bottom = cand.y + cand.h

        // 2 passes of alternating horizontal & vertical gridline alignment
        for (pass in 0..1) {
            val step = if (pass == 0 && searchRange > 6) 2 else 1
            val r = if (pass == 0) searchRange else 4

            var bestL = left
            var bestR = right
            var bestHScore = computeVerticalGridLinesScore(pixels, lum, w, h, left, top, right - left, bottom - top)
            var dl = -r
            while (dl <= r) {
                val nl = left + dl
                if (nl >= 0) {
                    var dr = -r
                    while (dr <= r) {
                        val nr = right + dr
                        val nw = nr - nl
                        if (nr <= w && nw in minSide..maxSide) {
                            val asp = nw.toDouble() / max(1, bottom - top)
                            if (asp in 0.86..1.16) {
                                val sc = computeVerticalGridLinesScore(pixels, lum, w, h, nl, top, nw, bottom - top)
                                if (sc > bestHScore) {
                                    bestHScore = sc
                                    bestL = nl
                                    bestR = nr
                                }
                            }
                        }
                        dr += step
                    }
                }
                dl += step
            }
            left = bestL
            right = bestR

            var bestT = top
            var bestB = bottom
            var bestVScore = computeHorizontalGridLinesScore(pixels, lum, w, h, left, top, right - left, bottom - top)
            var dt = -r
            while (dt <= r) {
                val nt = top + dt
                if (nt >= 0) {
                    var db = -r
                    while (db <= r) {
                        val nb = bottom + db
                        val nh = nb - nt
                        if (nb <= h && nh in minSide..maxSide) {
                            val asp = (right - left).toDouble() / max(1, nh)
                            if (asp in 0.86..1.16) {
                                val sc = computeHorizontalGridLinesScore(pixels, lum, w, h, left, nt, right - left, nh)
                                if (sc > bestVScore) {
                                    bestVScore = sc
                                    bestT = nt
                                    bestB = nb
                                }
                            }
                        }
                        db += step
                    }
                }
                dt += step
            }
            top = bestT
            bottom = bestB
        }

        return cand.copy(x = left, y = top, w = right - left, h = bottom - top)
    }

    private fun computeVerticalGridLinesScore(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        bw: Int,
        bh: Int
    ): Double {
        val sqW = bw / 8f
        val sqH = bh / 8f
        var sum = 0.0
        var count = 0
        val sampleStep = max(2, (sqH / 7f).toInt())
        for (line in 0..8) {
            val weight = if (line in 1..7) 1.0 else 0.45
            val gx = (bx + line * sqW).roundToInt()
            if (gx in 1 until w - 1) {
                var py = by + sampleStep
                while (py < by + bh - sampleStep) {
                    if (py in 1 until h - 1) {
                        val idx = py * w + gx
                        val g = max(abs(lum[idx + 1] - lum[idx - 1]), rgbGrad(pixels[idx + 1], pixels[idx - 1]) * 0.7f)
                        sum += min(90.0, g.toDouble()) * weight
                        count++
                    }
                    py += sampleStep
                }
            }
        }
        return if (count > 0) sum / count else 0.0
    }

    private fun computeHorizontalGridLinesScore(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        bw: Int,
        bh: Int
    ): Double {
        val sqW = bw / 8f
        val sqH = bh / 8f
        var sum = 0.0
        var count = 0
        val sampleStep = max(2, (sqW / 7f).toInt())
        for (line in 0..8) {
            val weight = if (line in 1..7) 1.0 else 0.45
            val gy = (by + line * sqH).roundToInt()
            if (gy in 1 until h - 1) {
                var px = bx + sampleStep
                while (px < bx + bw - sampleStep) {
                    if (px in 1 until w - 1) {
                        val idx = gy * w + px
                        val g = max(abs(lum[idx + w] - lum[idx - w]), rgbGrad(pixels[idx + w], pixels[idx - w]) * 0.7f)
                        sum += min(90.0, g.toDouble()) * weight
                        count++
                    }
                    px += sampleStep
                }
            }
        }
        return if (count > 0) sum / count else 0.0
    }

    private fun computeLocal2DEdgeScore(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        bw: Int,
        bh: Int
    ): Double {
        return 0.5 * (
            computeVerticalGridLinesScore(pixels, lum, w, h, bx, by, bw, bh) +
                computeHorizontalGridLinesScore(pixels, lum, w, h, bx, by, bw, bh)
            )
    }

    // -------------------------------------------------------------------------
    // Stage 4: 8-point trimmed-ring checkerboard verification + adjacent alternation
    // -------------------------------------------------------------------------

    private fun isParityStrong(
        eval: GridParityEval,
        minRatio: Double,
        minAdj: Double,
        minDiff: Double
    ): Boolean {
        if (eval.validSquares < 40) return false
        val ratio = eval.parityHits.toDouble() / eval.validSquares
        return eval.rgbDiff >= minDiff && ratio >= minRatio && eval.adjacentRatio >= minAdj
    }

    private fun evaluateGridParity(
        pixels: IntArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        bw: Int,
        bh: Int,
        occluderRect: RectF? = null
    ): GridParityEval {
        val sqW = bw / 8f
        val sqH = bh / 8f
        val squareBg = Array(8) { Array(8) { DoubleArray(3) } }
        val squareNoise = Array(8) { DoubleArray(8) }
        val squareRingSpread = Array(8) { DoubleArray(8) }
        val squareValid = Array(8) { BooleanArray(8) { true } }
        val rBuf = IntArray(8)
        val gBuf = IntArray(8)
        val bBuf = IntArray(8)

        val evenList = ArrayList<DoubleArray>(32)
        val oddList = ArrayList<DoubleArray>(32)
        var validSquares = 0

        for (r in 0 until 8) {
            for (c in 0 until 8) {
                var cnt = 0
                for (off in RING_OFFSETS) {
                    val px = (bx + (c + off[0]) * sqW).toInt().coerceIn(0, w - 1)
                    val py = (by + (r + off[1]) * sqH).toInt().coerceIn(0, h - 1)
                    if (occluderRect != null && occluderRect.contains(px.toFloat(), py.toFloat())) continue
                    val p = pixels[py * w + px]
                    rBuf[cnt] = (p shr 16) and 0xFF
                    gBuf[cnt] = (p shr 8) and 0xFF
                    bBuf[cnt] = p and 0xFF
                    cnt++
                }
                if (cnt < 3) {
                    squareValid[r][c] = false
                    continue
                }
                validSquares++
                val mr = trimmedMedian(rBuf, cnt)
                val mg = trimmedMedian(gBuf, cnt)
                val mb = trimmedMedian(bBuf, cnt)
                squareBg[r][c][0] = mr
                squareBg[r][c][1] = mg
                squareBg[r][c][2] = mb
                val sampleDists = DoubleArray(cnt)
                for (i in 0 until cnt) {
                    sampleDists[i] = perceptualRgbDist(rBuf[i].toDouble(), gBuf[i].toDouble(), bBuf[i].toDouble(), mr, mg, mb)
                }
                sampleDists.sort()
                val keepNoise = max(1, cnt - 2)
                var noiseSqSum = 0.0
                for (i in 0 until keepNoise) noiseSqSum += sampleDists[i] * sampleDists[i]
                squareNoise[r][c] = sqrt(noiseSqSum / keepNoise)
                squareRingSpread[r][c] = sampleDists[max(0, cnt - 2)]
                if ((r + c) % 2 == 0) evenList.add(doubleArrayOf(mr, mg, mb))
                else oddList.add(doubleArrayOf(mr, mg, mb))
            }
        }

        val evenProto = trimmedRgbMean(evenList)
        val oddProto = trimmedRgbMean(oddList)
        val eStd = colorSpreadStd(evenList, evenProto)
        val oStd = colorSpreadStd(oddList, oddProto)
        val rgbDiff = perceptualRgbDist(evenProto[0], evenProto[1], evenProto[2], oddProto[0], oddProto[1], oddProto[2])

        var parityHits = 0
        for (r in 0 until 8) {
            for (c in 0 until 8) {
                if (!squareValid[r][c]) continue
                val bg = squareBg[r][c]
                val dEven = perceptualRgbDistSq(bg[0], bg[1], bg[2], evenProto[0], evenProto[1], evenProto[2])
                val dOdd = perceptualRgbDistSq(bg[0], bg[1], bg[2], oddProto[0], oddProto[1], oddProto[2])
                val isEven = (r + c) % 2 == 0
                if ((isEven && dEven < dOdd) || (!isEven && dOdd < dEven)) {
                    parityHits++
                }
            }
        }

        // Adjacent horizontal & vertical signed alternation test:
        // Rejects non-checkerboard grids (keyboards, calendars, spreadsheets, random colored tiles).
        val axisR = evenProto[0] - oddProto[0]
        val axisG = evenProto[1] - oddProto[1]
        val axisB = evenProto[2] - oddProto[2]
        val axisNormSq = max(1.0, axisR * axisR + axisG * axisG + axisB * axisB)
        var adjTotal = 0
        var adjPassed = 0
        for (r in 0 until 8) {
            for (c in 0 until 8) {
                if (!squareValid[r][c]) continue
                val a = squareBg[r][c]
                val sign = if ((r + c) % 2 == 0) 1.0 else -1.0
                if (c < 7 && squareValid[r][c + 1]) {
                    val b = squareBg[r][c + 1]
                    val proj = ((a[0] - b[0]) * axisR + (a[1] - b[1]) * axisG + (a[2] - b[2]) * axisB) / axisNormSq
                    adjTotal++
                    if (proj * sign >= 0.30) adjPassed++
                }
                if (r < 7 && squareValid[r + 1][c]) {
                    val b = squareBg[r + 1][c]
                    val proj = ((a[0] - b[0]) * axisR + (a[1] - b[1]) * axisG + (a[2] - b[2]) * axisB) / axisNormSq
                    adjTotal++
                    if (proj * sign >= 0.30) adjPassed++
                }
            }
        }
        val adjacentRatio = if (adjTotal > 0) adjPassed.toDouble() / adjTotal else 0.0

        return GridParityEval(
            rgbDiff = rgbDiff,
            parityHits = parityHits,
            validSquares = validSquares,
            adjacentRatio = adjacentRatio,
            squareBg = squareBg,
            squareNoise = squareNoise,
            squareRingSpread = squareRingSpread,
            squareValid = squareValid,
            evenProto = evenProto,
            oddProto = oddProto,
            evenStd = eStd,
            oddStd = oStd
        )
    }

    // -------------------------------------------------------------------------
    // Stage 5: Per-square foreground mask & normalized morphological descriptors
    // -------------------------------------------------------------------------

    private fun analyzeSquare(
        pixels: IntArray,
        lum: FloatArray,
        w: Int,
        h: Int,
        bx: Int,
        by: Int,
        sqW: Float,
        sqH: Float,
        row: Int,
        col: Int,
        localBg: DoubleArray,
        fgDistThreshold: Double,
        contrastNorm: Double,
        localBgNoise: Double,
        isTexturedBoard: Boolean
    ): OccupiedSquare? {
        val localBgLum = 0.299 * localBg[0] + 0.587 * localBg[1] + 0.114 * localBg[2]
        val x0 = (bx + (col + 0.11f) * sqW).toInt().coerceIn(1, w - 2)
        val x1 = (bx + (col + 0.89f) * sqW).toInt().coerceIn(x0 + 2, w - 1)
        val y0 = (by + (row + 0.08f) * sqH).toInt().coerceIn(1, h - 2)
        val y1 = (by + (row + 0.92f) * sqH).toInt().coerceIn(y0 + 2, h - 1)
        val boxW = max(1, x1 - x0)
        val boxH = max(1, y1 - y0)
        val totalCount = boxW * boxH
        val mask = BooleanArray(totalCount)
        val sqThresh = max(fgDistThreshold, min(if (isTexturedBoard) 36.0 else 21.5, localBgNoise * 1.15 + 7.5))
        val threshSq = sqThresh * sqThresh

        var edgeSum = 0.0
        val fgLums = FloatArray(totalCount)
        val fgR = FloatArray(totalCount)
        val fgG = FloatArray(totalCount)
        val fgB = FloatArray(totalCount)
        val intR = FloatArray(totalCount)
        val intG = FloatArray(totalCount)
        val intB = FloatArray(totalCount)
        val fgSats = FloatArray(totalCount)
        val interiorLums = FloatArray(totalCount)
        var interiorCount = 0
        var interiorBgCount = 0
        var interiorTotCount = 0

        val intY0 = (boxH * 0.50f).toInt()
        val intY1 = (boxH * 0.84f).toInt()

        for (ly in 0 until boxH) {
            val py = y0 + ly
            val rowOff = py * w
            val prevOff = (py - 1) * w
            val nextOff = (py + 1) * w
            val maskRow = ly * boxW
            var rowFirst = -1
            var rowLast = -1
            for (lx in 0 until boxW) {
                val px = x0 + lx
                val idx = rowOff + px
                val cInt = pixels[idx]
                val rVal = ((cInt shr 16) and 0xFF).toDouble()
                val gVal = ((cInt shr 8) and 0xFF).toDouble()
                val bVal = (cInt and 0xFF).toDouble()
                val distSq = perceptualRgbDistSq(rVal, gVal, bVal, localBg[0], localBg[1], localBg[2])
                if (distSq > threshSq) {
                    mask[maskRow + lx] = true
                    if (rowFirst < 0) rowFirst = lx
                    rowLast = lx
                }
                val gx = abs(lum[idx + 1] - lum[idx - 1])
                val gy = abs(lum[nextOff + px] - lum[prevOff + px])
                edgeSum += (gx + gy)
            }
            if (ly in intY0 until intY1 && rowFirst >= 0 && rowLast - rowFirst >= 4) {
                val spanInset = max(1, ((rowLast - rowFirst) * 0.24f).toInt())
                val coreStart = min(rowLast, rowFirst + spanInset)
                val coreEnd = max(coreStart + 1, rowLast - spanInset)
                for (ix in coreStart until coreEnd) {
                    interiorTotCount++
                    if (!mask[maskRow + ix]) interiorBgCount++
                    if (interiorCount < interiorLums.size) {
                        val ip = pixels[rowOff + x0 + ix]
                        interiorLums[interiorCount] = lum[rowOff + x0 + ix]
                        intR[interiorCount] = ((ip shr 16) and 0xFF).toFloat()
                        intG[interiorCount] = ((ip shr 8) and 0xFF).toFloat()
                        intB[interiorCount] = (ip and 0xFF).toFloat()
                        interiorCount++
                    }
                }
            }
        }

        // 3x3 despeckle pass for noisy/textured squares
        val doDespeckle = localBgNoise >= 3.0
        val cleanMask = if (doDespeckle) BooleanArray(totalCount) else mask
        if (doDespeckle) {
            for (ly in 0 until boxH) {
                val maskRow = ly * boxW
                for (lx in 0 until boxW) {
                    val mi = maskRow + lx
                    if (!mask[mi]) continue
                    var nb = 0
                    for (dy in -1..1) {
                        val ny = ly + dy
                        if (ny < 0 || ny >= boxH) continue
                        val nrow = ny * boxW
                        for (dx in -1..1) {
                            if (dx == 0 && dy == 0) continue
                            val nx = lx + dx
                            if (nx >= 0 && nx < boxW && mask[nrow + nx]) nb++
                        }
                    }
                    if (nb >= 2) cleanMask[mi] = true
                }
            }
        }

        // Suppress disconnected corner coordinate glyphs (rank '1'-'8' & file 'a'-'h')
        val keepComp = BooleanArray(totalCount)
        val queue = IntArray(totalCount)
        var qHead = 0
        var qTail = 0
        val seedX0 = (boxW * 0.24f).toInt()
        val seedX1 = ceil(boxW * 0.76f).toInt().coerceAtMost(boxW)
        val seedY0 = (boxH * 0.14f).toInt()
        val seedY1 = ceil(boxH * 0.88f).toInt().coerceAtMost(boxH)
        for (ly in seedY0 until seedY1) {
            val mr = ly * boxW
            for (lx in seedX0 until seedX1) {
                val mi = mr + lx
                if (cleanMask[mi] && !keepComp[mi]) {
                    keepComp[mi] = true
                    queue[qTail++] = mi
                }
            }
        }
        while (qHead < qTail) {
            val cur = queue[qHead++]
            val cx = cur % boxW
            val cy = (cur - cx) / boxW
            if (cx > 0 && cleanMask[cur - 1] && !keepComp[cur - 1]) { keepComp[cur - 1] = true; queue[qTail++] = cur - 1 }
            if (cx + 1 < boxW && cleanMask[cur + 1] && !keepComp[cur + 1]) { keepComp[cur + 1] = true; queue[qTail++] = cur + 1 }
            if (cy > 0 && cleanMask[cur - boxW] && !keepComp[cur - boxW]) { keepComp[cur - boxW] = true; queue[qTail++] = cur - boxW }
            if (cy + 1 < boxH && cleanMask[cur + boxW] && !keepComp[cur + boxW]) { keepComp[cur + boxW] = true; queue[qTail++] = cur + boxW }
        }
        val mainMask = if (qTail >= 12) keepComp else cleanMask

        // Exterior-border flood-fill hole filler for thick-outlined pieces on matching squares
        val extBg = BooleanArray(totalCount)
        qHead = 0
        qTail = 0
        for (lx in 0 until boxW) {
            if (!mainMask[lx] && !extBg[lx]) { extBg[lx] = true; queue[qTail++] = lx }
            val bot = (boxH - 1) * boxW + lx
            if (!mainMask[bot] && !extBg[bot]) { extBg[bot] = true; queue[qTail++] = bot }
        }
        for (ly in 1 until boxH - 1) {
            val leftIdx = ly * boxW
            if (!mainMask[leftIdx] && !extBg[leftIdx]) { extBg[leftIdx] = true; queue[qTail++] = leftIdx }
            val rightIdx = leftIdx + boxW - 1
            if (!mainMask[rightIdx] && !extBg[rightIdx]) { extBg[rightIdx] = true; queue[qTail++] = rightIdx }
        }
        while (qHead < qTail) {
            val cur = queue[qHead++]
            val cx = cur % boxW
            val cy = (cur - cx) / boxW
            if (cx > 0 && !mainMask[cur - 1] && !extBg[cur - 1]) { extBg[cur - 1] = true; queue[qTail++] = cur - 1 }
            if (cx + 1 < boxW && !mainMask[cur + 1] && !extBg[cur + 1]) { extBg[cur + 1] = true; queue[qTail++] = cur + 1 }
            if (cy > 0 && !mainMask[cur - boxW] && !extBg[cur - boxW]) { extBg[cur - boxW] = true; queue[qTail++] = cur - boxW }
            if (cy + 1 < boxH && !mainMask[cur + boxW] && !extBg[cur + boxW]) { extBg[cur + boxW] = true; queue[qTail++] = cur + boxW }
        }
        var filledHoles = 0
        for (mi in 0 until totalCount) {
            if (!mainMask[mi] && !extBg[mi]) {
                mainMask[mi] = true
                filledHoles++
            }
        }

        var fgCount = 0
        var minFgX = boxW; var maxFgX = -1
        var minFgY = boxH; var maxFgY = -1
        var yMassSum = 0.0
        var fgDistMax = 0.0
        for (ly in 0 until boxH) {
            val maskRow = ly * boxW
            val rowOff = (y0 + ly) * w
            for (lx in 0 until boxW) {
                val mi = maskRow + lx
                if (!mainMask[mi]) continue
                val idx = rowOff + x0 + lx
                val cInt = pixels[idx]
                val rVal = ((cInt shr 16) and 0xFF).toDouble()
                val gVal = ((cInt shr 8) and 0xFF).toDouble()
                val bVal = (cInt and 0xFF).toDouble()
                val dBg = perceptualRgbDist(rVal, gVal, bVal, localBg[0], localBg[1], localBg[2])
                if (dBg > fgDistMax) fgDistMax = dBg
                fgLums[fgCount] = lum[idx]
                fgR[fgCount] = rVal.toFloat()
                fgG[fgCount] = gVal.toFloat()
                fgB[fgCount] = bVal.toFloat()
                fgSats[fgCount] = rgbSaturation(rVal, gVal, bVal).toFloat()
                fgCount++
                yMassSum += ly
                if (lx < minFgX) minFgX = lx
                if (lx > maxFgX) maxFgX = lx
                if (ly < minFgY) minFgY = ly
                if (ly > maxFgY) maxFgY = ly
            }
        }

        if (isTexturedBoard && fgDistMax < 36.0 && filledHoles < 20) return null

        val massRatio = fgCount.toDouble() / max(1, totalCount)
        val edgeSharpness = edgeSum / max(1, totalCount)
        val edgeNorm = edgeSharpness / contrastNorm

        val smoothFlatPiece = localBgNoise < 2.8 && massRatio >= 0.11 && edgeSharpness >= 0.65
        if (fgCount < 10 || massRatio < 0.085 || (!smoothFlatPiece && (edgeSharpness < 3.2 || edgeNorm < 0.065))) {
            return null
        }

        val spanW = if (maxFgX >= minFgX) (maxFgX - minFgX + 1).toDouble() / boxW else 0.0
        val spanH = if (maxFgY >= minFgY) (maxFgY - minFgY + 1).toDouble() / boxH else 0.0
        if (spanH < 0.32 || spanW < 0.22) return null

        val fgBoxW = max(1, maxFgX - minFgX + 1)
        val fgBoxH = max(1, maxFgY - minFgY + 1)
        val aspect = fgBoxH.toDouble() / fgBoxW.toDouble()
        if (aspect < 0.45) return null

        // Exact integer/half-integer horizontal mirror symmetry (lxMirror = cx2 - lx)
        var symmetry = 0.5
        val baseCx2 = minFgX + maxFgX
        for (s in -2..2) {
            val cx2 = baseCx2 + s
            var symInter = 0
            var symUnion = 0
            for (ly in minFgY..maxFgY) {
                val maskRow = ly * boxW
                for (lx in minFgX..maxFgX) {
                    val a = mainMask[maskRow + lx]
                    val mx = cx2 - lx
                    val b = mx in minFgX..maxFgX && mainMask[maskRow + mx]
                    if (a && b) symInter++
                    if (a || b) symUnion++
                }
            }
            val score = if (symUnion > 0) symInter.toDouble() / symUnion else 0.5
            if (score > symmetry) symmetry = score
        }

        // 5-band vertical width profile + top-crown peak run count (separates Queen/Rook/Bishop/King/Pawn)
        val bandCounts = IntArray(5)
        val bandTotals = IntArray(5)
        var topRunsSum = 0.0
        var topRunsRows = 0
        var upperFg = 0; var upperTot = 0
        var lowerFg = 0; var lowerTot = 0
        var headFg = 0; var headTot = 0
        var midFg = 0; var midTot = 0
        var baseFg = 0; var baseTot = 0
        val midY = (minFgY + maxFgY) * 0.5
        for (ly in minFgY..maxFgY) {
            val relY = (ly - minFgY).toDouble() / max(1, fgBoxH)
            val band = when {
                relY < 0.20 -> 0
                relY < 0.40 -> 1
                relY < 0.55 -> 2
                relY < 0.78 -> 3
                else -> 4
            }
            val maskRow = ly * boxW
            for (lx in minFgX..maxFgX) {
                val on = mainMask[maskRow + lx]
                bandTotals[band]++
                if (on) bandCounts[band]++
                if (ly < midY) upperTot++ else lowerTot++
                if (relY < 0.34) headTot++ else if (relY < 0.68) midTot++ else baseTot++
                if (on) {
                    if (ly < midY) upperFg++ else lowerFg++
                    if (relY < 0.34) headFg++ else if (relY < 0.68) midFg++ else baseFg++
                }
            }
            if (relY in 0.02..0.14) {
                var runs = 0
                var prev = false
                for (lx in minFgX..maxFgX) {
                    val v = mainMask[maskRow + lx]
                    if (v && !prev) runs++
                    prev = v
                }
                if (runs > 0) {
                    topRunsSum += runs
                    topRunsRows++
                }
            }
        }

        fun bandWidth(b: Int): Double {
            val rowsInBand = max(1, bandTotals[b] / max(1, fgBoxW))
            return bandCounts[b].toDouble() / max(1, rowsInBand * boxW)
        }

        val crownW = bandWidth(0)
        val headW = bandWidth(1)
        val neckW = bandWidth(2)
        val bodyW = bandWidth(3)
        val baseW = bandWidth(4)
        val crownPeaks = if (topRunsRows > 0) topRunsSum / topRunsRows else 1.0
        val vCentroid = ((yMassSum / fgCount) - minFgY) / max(1, fgBoxH)
        val hollowness = if (interiorTotCount > 0) interiorBgCount.toDouble() / interiorTotCount else 0.0

        val sortedFg = fgLums.copyOf(fgCount).apply { sort() }
        val fgCoreLum = sortedFg[(fgCount * 0.55f).toInt().coerceIn(0, fgCount - 1)].toDouble()
        val interiorMed = if (interiorCount >= 8) {
            val sortedInt = interiorLums.copyOf(interiorCount).apply { sort() }
            sortedInt[(interiorCount * 0.58f).toInt().coerceIn(0, interiorCount - 1)].toDouble()
        } else {
            fgCoreLum
        }

        val coreLum = if (interiorCount >= 8) {
            when {
                localBgLum >= 120.0 && interiorMed > 142.0 && interiorMed - fgCoreLum > 30.0 -> interiorMed
                localBgLum <= 125.0 && interiorMed < 105.0 && fgCoreLum - interiorMed > 30.0 -> interiorMed
                interiorMed < fgCoreLum && fgCoreLum > 160.0 && localBgLum < 120.0 -> fgCoreLum
                else -> fgCoreLum * 0.38 + interiorMed * 0.62
            }
        } else {
            fgCoreLum
        }

        val medR = medianFloat(fgR, fgCount)
        val medG = medianFloat(fgG, fgCount)
        val medB = medianFloat(fgB, fgCount)
        val hasIntRgb = interiorCount >= 8
        val medIntR = if (hasIntRgb) medianFloat(intR, interiorCount) else medR
        val medIntG = if (hasIntRgb) medianFloat(intG, interiorCount) else medG
        val medIntB = if (hasIntRgb) medianFloat(intB, interiorCount) else medB
        val medSat = medianFloat(fgSats, fgCount)

        return OccupiedSquare(
            r = row,
            c = col,
            coreLum = coreLum,
            interiorLum = interiorMed,
            fgR = medR,
            fgG = medG,
            fgB = medB,
            intR = medIntR,
            intG = medIntG,
            intB = medIntB,
            hasInteriorRgb = hasIntRgb,
            fgSat = medSat,
            massRatio = massRatio,
            bboxH = spanH,
            bboxW = spanW,
            aspect = aspect,
            crownW = crownW,
            headW = headW,
            neckW = neckW,
            bodyW = bodyW,
            baseW = baseW,
            crownPeaks = crownPeaks,
            upperFill = if (upperTot > 0) upperFg.toDouble() / upperTot else 0.0,
            lowerFill = if (lowerTot > 0) lowerFg.toDouble() / lowerTot else 0.0,
            headFill = if (headTot > 0) headFg.toDouble() / headTot else 0.0,
            midFill = if (midTot > 0) midFg.toDouble() / midTot else 0.0,
            baseFill = if (baseTot > 0) baseFg.toDouble() / baseTot else 0.0,
            symmetry = symmetry,
            vCentroid = vCentroid,
            hollowness = hollowness,
            edgeSharpness = edgeSharpness,
            edgeNorm = edgeNorm
        )
    }

    // -------------------------------------------------------------------------
    // Stage 6: Universal side-color classification (Otsu + chroma 2-means)
    // -------------------------------------------------------------------------

    private fun classifyPieceSides(occupied: List<OccupiedSquare>): ColorSepResult {
        val lums = occupied.map { it.coreLum }
        val otsuTh = computeOtsuMidpointThreshold(lums)
        var lowSum = 0.0; var lowCnt = 0
        var highSum = 0.0; var highCnt = 0
        for (c in occupied) {
            if (c.coreLum >= otsuTh) {
                highSum += c.coreLum; highCnt++
                c.color = 'w'
            } else {
                lowSum += c.coreLum; lowCnt++
                c.color = 'b'
            }
        }
        val lumGap = if (lowCnt > 0 && highCnt > 0) (highSum / highCnt) - (lowSum / lowCnt) else 0.0
        if (lowCnt > 0 && highCnt > 0 && lumGap >= 22.0) {
            return ColorSepResult(highCnt, lowCnt, lumGap, "otsu-lum", ambiguous = false)
        }

        // Chroma 2-means fallback using interior body RGB (excludes outer outlines)
        val feats = Array(occupied.size) { i ->
            val p = occupied[i]
            val r = if (p.hasInteriorRgb) p.intR else p.fgR
            val g = if (p.hasInteriorRgb) p.intG else p.fgG
            val b = if (p.hasInteriorRgb) p.intB else p.fgB
            val bodyLum = 0.299 * r + 0.587 * g + 0.114 * b
            doubleArrayOf(bodyLum, r * 0.9, g * 0.9, b * 0.9)
        }
        val assign = IntArray(occupied.size)
        var minL = 0; var maxL = 0
        for (i in occupied.indices) {
            if (feats[i][0] < feats[minL][0]) minL = i
            if (feats[i][0] > feats[maxL][0]) maxL = i
        }
        val c0 = feats[minL].copyOf()
        val c1 = feats[maxL].copyOf()
        for (iter in 0 until 8) {
            for (i in feats.indices) {
                val d0 = vecDistSq(feats[i], c0)
                val d1 = vecDistSq(feats[i], c1)
                assign[i] = if (d1 < d0) 1 else 0
            }
            val s0 = DoubleArray(4); var n0 = 0
            val s1 = DoubleArray(4); var n1 = 0
            for (i in feats.indices) {
                if (assign[i] == 0) {
                    for (k in 0..3) s0[k] += feats[i][k]
                    n0++
                } else {
                    for (k in 0..3) s1[k] += feats[i][k]
                    n1++
                }
            }
            if (n0 == 0 || n1 == 0) break
            for (k in 0..3) {
                c0[k] = s0[k] / n0
                c1[k] = s1[k] / n1
            }
        }
        val whiteCluster = if (c1[0] >= c0[0]) 1 else 0
        var wc = 0; var bc = 0
        for (i in occupied.indices) {
            if (assign[i] == whiteCluster) {
                occupied[i].color = 'w'; wc++
            } else {
                occupied[i].color = 'b'; bc++
            }
        }
        val sepDist = sqrt(vecDistSq(c0, c1))
        val ambiguous = wc == 0 || bc == 0 || (lumGap < 16.0 && sepDist < 36.0)
        return ColorSepResult(wc, bc, max(lumGap, sepDist * 0.55), "chroma-kmeans", ambiguous)
    }

    // -------------------------------------------------------------------------
    // Stage 7: Board-relative normalized piece-shape classification
    // -------------------------------------------------------------------------

    private fun classifyPieceType(
        cell: OccupiedSquare,
        refMass: Double,
        refHeight: Double,
        allowPawn: Boolean
    ): Pair<Char, Double> {
        val relMass = (cell.massRatio / refMass).coerceIn(0.25, 1.30)
        val relHeight = (cell.bboxH / refHeight).coerceIn(0.45, 1.20)
        val headNeckRatio = cell.headW / max(0.08, cell.neckW)
        val crownHeadRatio = cell.crownW / max(0.08, cell.headW)

        var bestType = if (allowPawn) 'p' else 'b'
        var bestScore = Double.NEGATIVE_INFINITY
        var secondScore = Double.NEGATIVE_INFINITY

        for (arch in ARCHETYPES) {
            if (arch.type == 'k') continue
            if (arch.type == 'p' && !allowPawn) continue

            var score = -(
                abs(relMass - arch.relMass) * 1.45 +
                abs(relHeight - arch.relHeight) * 1.85 +
                abs(cell.crownW - arch.crownW) * 1.25 +
                abs(cell.headW - arch.headW) * 1.35 +
                abs(cell.neckW - arch.neckW) * 1.15 +
                abs(cell.bodyW - arch.bodyW) * 0.85 +
                abs(cell.baseW - arch.baseW) * 0.65 +
                abs(cell.crownPeaks - arch.crownPeaks) * 0.95 +
                abs(cell.symmetry - arch.symmetry) * (if (arch.type == 'n') 2.6 else 1.6) +
                abs(cell.vCentroid - arch.vCentroid) * 0.95
            )

            // Universal discriminative priors across Staunton, cartoon, fantasy, minimalist & monochrome sets
            if (arch.type == 'p') {
                if (relHeight <= 0.84) score += 0.42
                if (headNeckRatio <= 1.08 && cell.headW <= 0.39) score += 0.28
                if (cell.crownPeaks <= 1.18) score += 0.14
                if (relHeight >= 0.89) score -= 0.45
            }
            if (arch.type == 'b') {
                if (relHeight >= 0.86 && headNeckRatio >= 1.14 && cell.symmetry >= 0.90) score += 0.38
                if (cell.crownPeaks <= 1.20 && crownHeadRatio <= 0.86) score += 0.20
                if (relHeight <= 0.83) score -= 0.48
                if (cell.symmetry < 0.86) score -= 0.35
            }
            if (arch.type == 'n') {
                if (cell.symmetry < 0.86) score += 0.56
                if (cell.symmetry < 0.86 && cell.neckW >= 0.50 && cell.headW >= 0.48) score += 0.22
                if (cell.symmetry >= 0.92) score -= 0.55
            }
            if (arch.type == 'r') {
                if (cell.crownW >= 0.48 && crownHeadRatio >= 0.90 && cell.symmetry >= 0.86) score += 0.46
                if (cell.crownPeaks in 1.30..2.25) score += 0.34
                if (relHeight <= 0.94 && cell.vCentroid <= 0.55) score += 0.18
            }
            if (arch.type == 'q') {
                if (cell.crownPeaks >= 2.10) score += 0.68
                if (relMass >= 0.92 && relHeight >= 0.94 && cell.symmetry >= 0.86) score += 0.28
                if (cell.crownPeaks < 1.25) score -= 0.35
            }

            if (score > bestScore) {
                secondScore = bestScore
                bestScore = score
                bestType = arch.type
            } else if (score > secondScore) {
                secondScore = score
            }
        }
        val margin = if (secondScore.isFinite()) (bestScore - secondScore).coerceAtLeast(0.0) else 0.35
        return Pair(bestType, margin)
    }

    // -------------------------------------------------------------------------
    // Stage 8 & 9: Orientation inference & constrained king candidate ranking
    // -------------------------------------------------------------------------

    private fun meanRow(occupied: List<OccupiedSquare>, color: Char): Double {
        var sum = 0.0; var cnt = 0
        for (c in occupied) {
            if (c.color == color) { sum += c.r; cnt++ }
        }
        return if (cnt > 0) sum / cnt else 3.5
    }

    private fun inferOrientation(occupied: List<OccupiedSquare>, sideHint: WhichPlay): Pair<Char, Int> {
        val wMean = meanRow(occupied, 'w')
        val bMean = meanRow(occupied, 'b')
        val rowDiff = wMean - bMean // positive => white is lower on screen => white orientation

        // Secondary signal: back-rank tall/heavy piece concentration
        val wRow0 = occupied.count { it.color == 'w' && it.r <= 1 }
        val wRow7 = occupied.count { it.color == 'w' && it.r >= 6 }
        val bRow0 = occupied.count { it.color == 'b' && it.r <= 1 }
        val bRow7 = occupied.count { it.color == 'b' && it.r >= 6 }
        val backRankBias = ((wRow7 - wRow0) + (bRow0 - bRow7)).toDouble() * 0.45

        val combined = rowDiff + backRankBias
        val conf = (abs(combined) * 28.0).roundToInt().coerceIn(35, 98)
        val orient = when {
            abs(combined) < 0.25 -> if (sideHint == WhichPlay.WHICH_BLACK) 'b' else 'w'
            combined < 0.0 -> 'b'
            else -> 'w'
        }
        return Pair(orient, conf)
    }

    private fun pickKingCandidates(
        occupied: List<OccupiedSquare>,
        orientation: Char,
        refMass: Double,
        refHeight: Double
    ): Pair<List<OccupiedSquare>, List<OccupiedSquare>> {
        val whiteBackRow = if (orientation == 'w') 7 else 0
        val blackBackRow = if (orientation == 'w') 0 else 7
        fun score(cell: OccupiedSquare, backRow: Int): Double {
            val crownNarrowBonus = if (cell.crownW <= 0.40 && cell.headW >= 0.52) 0.34 else 0.0
            val multiPeakPenalty = if (cell.crownPeaks >= 1.55) -0.45 else 0.0
            return (cell.bboxH / refHeight) * 0.48 +
                (cell.massRatio / refMass) * 0.22 +
                cell.symmetry * 0.20 +
                (if (cell.r == backRow) 0.14 else 0.0) +
                (if (cell.c in 2..6) 0.04 else 0.0) +
                crownNarrowBonus +
                multiPeakPenalty
        }
        val whites = occupied.filter { it.color == 'w' }.sortedByDescending { score(it, whiteBackRow) }.take(4)
        val blacks = occupied.filter { it.color == 'b' }.sortedByDescending { score(it, blackBackRow) }.take(4)
        return Pair(whites, blacks)
    }

    private fun medianDoubleList(values: List<Double>): Double {
        if (values.isEmpty()) return 0.0
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 0) (sorted[mid - 1] + sorted[mid]) * 0.5 else sorted[mid]
    }

    // -------------------------------------------------------------------------
    // Math & utility helpers
    // -------------------------------------------------------------------------

    private fun computeOtsuMidpointThreshold(values: List<Double>): Double {
        if (values.size < 2) return 128.0
        val n = values.size.toDouble()
        var bestVar = -1.0
        val bestCandidates = ArrayList<Double>()
        var th = 18
        while (th <= 238) {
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
            th += 2
        }
        return if (bestCandidates.isEmpty()) 128.0 else bestCandidates.average()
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
        val peakHalf = max(2, (sq * 0.045).toInt())
        var internal = 0.0
        var valley = 0.0
        val n = sm.size
        for (k in 0..8) {
            val px = (pos + k * sq).roundToInt()
            if (px < 0 || px >= n) return -1.0
            var pk = 0f
            val pStart = max(0, px - peakHalf)
            val pEnd = min(n - 1, px + peakHalf)
            for (j in pStart..pEnd) {
                if (sm[j] > pk) pk = sm[j]
            }
            internal += if (k in 1..7) pk.toDouble() else pk * 0.45
            if (k < 8) {
                val mid = (pos + (k + 0.5) * sq).roundToInt()
                if (mid in 0 until n) valley += sm[mid].toDouble()
            }
        }
        return (internal / 7.9) - (valley / 8.0) * 0.72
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

    // Color-agnostic letterbox bar detection (handles black, dark slate, white, grey bars)
    private fun isSolidBarRow(pixels: IntArray, lum: FloatArray, w: Int, row: Int): Boolean {
        val step = max(1, w / 28)
        var minL = 255f; var maxL = 0f
        var minR = 255; var maxR = 0
        var minG = 255; var maxG = 0
        var minB = 255; var maxB = 0
        var x = 0
        while (x < w) {
            val l = lum[row * w + x]
            val p = pixels[row * w + x]
            val r = (p shr 16) and 0xFF
            val g = (p shr 8) and 0xFF
            val b = p and 0xFF
            if (l < minL) minL = l; if (l > maxL) maxL = l
            if (r < minR) minR = r; if (r > maxR) maxR = r
            if (g < minG) minG = g; if (g > maxG) maxG = g
            if (b < minB) minB = b; if (b > maxB) maxB = b
            x += step
        }
        return (maxL - minL) < 7f && (maxR - minR) < 12 && (maxG - minG) < 12 && (maxB - minB) < 12
    }

    private fun isSolidBarCol(pixels: IntArray, lum: FloatArray, w: Int, h: Int, col: Int): Boolean {
        val step = max(1, h / 28)
        var minL = 255f; var maxL = 0f
        var minR = 255; var maxR = 0
        var minG = 255; var maxG = 0
        var minB = 255; var maxB = 0
        var y = 0
        while (y < h) {
            val l = lum[y * w + col]
            val p = pixels[y * w + col]
            val r = (p shr 16) and 0xFF
            val g = (p shr 8) and 0xFF
            val b = p and 0xFF
            if (l < minL) minL = l; if (l > maxL) maxL = l
            if (r < minR) minR = r; if (r > maxR) maxR = r
            if (g < minG) minG = g; if (g > maxG) maxG = g
            if (b < minB) minB = b; if (b > maxB) maxB = b
            y += step
        }
        return (maxL - minL) < 7f && (maxR - minR) < 12 && (maxG - minG) < 12 && (maxB - minB) < 12
    }

    private fun rgbGrad(p1: Int, p2: Int): Float {
        val dr = abs(((p1 shr 16) and 0xFF) - ((p2 shr 16) and 0xFF))
        val dg = abs(((p1 shr 8) and 0xFF) - ((p2 shr 8) and 0xFF))
        val db = abs((p1 and 0xFF) - (p2 and 0xFF))
        return (dr * 0.30f + dg * 0.52f + db * 0.18f)
    }

    private fun perceptualRgbDistSq(
        r1: Double, g1: Double, b1: Double,
        r2: Double, g2: Double, b2: Double
    ): Double {
        val dr = r1 - r2
        val dg = g1 - g2
        val db = b1 - b2
        return (2.0 * dr * dr + 4.0 * dg * dg + 3.0 * db * db) / 3.0
    }

    private fun perceptualRgbDist(
        r1: Double, g1: Double, b1: Double,
        r2: Double, g2: Double, b2: Double
    ): Double = sqrt(perceptualRgbDistSq(r1, g1, b1, r2, g2, b2))

    private fun vecDistSq(a: DoubleArray, b: DoubleArray): Double {
        var s = 0.0
        for (i in a.indices) {
            val d = a[i] - b[i]
            s += d * d
        }
        return s
    }

    private fun rgbSaturation(r: Double, g: Double, b: Double): Double {
        val mx = max(r, max(g, b))
        val mn = min(r, min(g, b))
        return if (mx <= 1.0) 0.0 else (mx - mn) / mx
    }

    private fun median3(a: Float, b: Float, c: Float): Float {
        return when {
            (a >= b && a <= c) || (a >= c && a <= b) -> a
            (b >= a && b <= c) || (b >= c && b <= a) -> b
            else -> c
        }
    }

    private fun trimmedMedian(arr: IntArray, count: Int): Double {
        if (count <= 0) return 0.0
        val copy = arr.copyOf(count)
        copy.sort()
        return if (count >= 4) {
            (copy[count / 2 - 1] + copy[count / 2]) / 2.0
        } else {
            copy[count / 2].toDouble()
        }
    }

    private fun medianFloat(arr: FloatArray, count: Int): Double {
        if (count <= 0) return 0.0
        val copy = arr.copyOf(count)
        copy.sort()
        return copy[count / 2].toDouble()
    }

    private fun trimmedRgbMean(samples: List<DoubleArray>): DoubleArray {
        if (samples.isEmpty()) return doubleArrayOf(128.0, 128.0, 128.0)
        val n = samples.size
        val rs = DoubleArray(n) { samples[it][0] }.apply { sort() }
        val gs = DoubleArray(n) { samples[it][1] }.apply { sort() }
        val bs = DoubleArray(n) { samples[it][2] }.apply { sort() }
        val trim = (n * 0.18).toInt().coerceIn(0, max(0, (n - 2) / 2))
        val lo = trim
        val hi = n - trim
        var sr = 0.0; var sg = 0.0; var sb = 0.0; var cnt = 0
        for (i in lo until hi) {
            sr += rs[i]; sg += gs[i]; sb += bs[i]; cnt++
        }
        return if (cnt > 0) doubleArrayOf(sr / cnt, sg / cnt, sb / cnt) else doubleArrayOf(rs[n / 2], gs[n / 2], bs[n / 2])
    }

    private fun colorSpreadStd(samples: List<DoubleArray>, proto: DoubleArray): Double {
        if (samples.size < 2) return 0.0
        val dists = DoubleArray(samples.size) { i ->
            val s = samples[i]
            perceptualRgbDistSq(s[0], s[1], s[2], proto[0], proto[1], proto[2])
        }.apply { sort() }
        val keep = max(1, (dists.size * 0.80).toInt())
        var sum = 0.0
        for (i in 0 until keep) sum += dists[i]
        return sqrt(sum / keep)
    }

    private fun rectOverlapFraction(a: RectF, b: RectF): Float {
        val ix0 = max(a.left, b.left)
        val iy0 = max(a.top, b.top)
        val ix1 = min(a.right, b.right)
        val iy1 = min(a.bottom, b.bottom)
        if (ix1 <= ix0 || iy1 <= iy0) return 0f
        val areaA = (a.width() * a.height()).coerceAtLeast(1f)
        return ((ix1 - ix0) * (iy1 - iy0)) / areaA
    }

    // -------------------------------------------------------------------------
    // Clean-frame RGB + luminance change detector (low CPU, catches chroma shifts)
    // -------------------------------------------------------------------------

    fun computeCleanFrameSignature(
        bitmap: Bitmap,
        bounds: RectF,
        excludeSquares: Set<Int>
    ): CleanFrameSignature {
        val w = bitmap.width
        val h = bitmap.height
        val cells = IntArray(64) { -1 }
        val cellRgb = IntArray(64) { -1 }
        val sqW = bounds.width() / 8f
        val sqH = bounds.height() / 8f
        val frac = floatArrayOf(0.24f, 0.50f, 0.76f)

        for (vr in 0 until 8) {
            for (vc in 0 until 8) {
                val idx = vr * 8 + vc
                if (idx in excludeSquares) continue
                var sr = 0; var sg = 0; var sb = 0; var cnt = 0
                for (fy in frac) {
                    val py = (bounds.top + (vr + fy) * sqH).toInt().coerceIn(0, h - 1)
                    for (fx in frac) {
                        val px = (bounds.left + (vc + fx) * sqW).toInt().coerceIn(0, w - 1)
                        val p = bitmap.getPixel(px, py)
                        sr += (p shr 16) and 0xFF
                        sg += (p shr 8) and 0xFF
                        sb += p and 0xFF
                        cnt++
                    }
                }
                if (cnt > 0) {
                    val ar = sr / cnt
                    val ag = sg / cnt
                    val ab = sb / cnt
                    cellRgb[idx] = (ar shl 16) or (ag shl 8) or ab
                    cells[idx] = (ar * 299 + ag * 587 + ab * 114) / 1000
                }
            }
        }

        val (margins, marginRgb) = sampleMarginColors(bitmap, bounds)
        return CleanFrameSignature(
            bounds = RectF(bounds),
            frameWidth = w,
            frameHeight = h,
            excludeSquares = excludeSquares,
            cellLums = cells,
            marginLums = margins,
            cellRgb = cellRgb,
            marginRgb = marginRgb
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
        val frac = floatArrayOf(0.24f, 0.50f, 0.76f)

        var cellChanges = 0
        var strongChanges = 0
        for (vr in 0 until 8) {
            for (vc in 0 until 8) {
                val idx = vr * 8 + vc
                val prevRgb = if (idx < prev.cellRgb.size) prev.cellRgb[idx] else -1
                val prevLum = prev.cellLums[idx]
                if ((prevLum < 0 && prevRgb < 0) || idx in excludeSquares) continue
                var sr = 0; var sg = 0; var sb = 0; var cnt = 0
                for (fy in frac) {
                    val py = (bounds.top + (vr + fy) * sqH).toInt().coerceIn(0, h - 1)
                    for (fx in frac) {
                        val px = (bounds.left + (vc + fx) * sqW).toInt().coerceIn(0, w - 1)
                        val p = currBitmap.getPixel(px, py)
                        sr += (p shr 16) and 0xFF
                        sg += (p shr 8) and 0xFF
                        sb += p and 0xFF
                        cnt++
                    }
                }
                if (cnt > 0) {
                    val ar = sr / cnt
                    val ag = sg / cnt
                    val ab = sb / cnt
                    val diff = if (prevRgb >= 0) {
                        perceptualRgbDist(
                            ar.toDouble(), ag.toDouble(), ab.toDouble(),
                            ((prevRgb shr 16) and 0xFF).toDouble(),
                            ((prevRgb shr 8) and 0xFF).toDouble(),
                            (prevRgb and 0xFF).toDouble()
                        )
                    } else {
                        abs(((ar * 299 + ag * 587 + ab * 114) / 1000) - prevLum).toDouble()
                    }
                    if (diff >= 22.0) strongChanges++
                    if (diff >= 12.5) cellChanges++
                }
            }
        }
        if (strongChanges >= 1 || cellChanges >= 2) return true

        val (curMargins, curMarginRgb) = sampleMarginColors(currBitmap, bounds)
        var marginChanges = 0
        for (i in prev.marginLums.indices) {
            val prgb = if (i < prev.marginRgb.size) prev.marginRgb[i] else -1
            val crgb = curMarginRgb[i]
            val changed = if (prgb >= 0 && crgb >= 0) {
                perceptualRgbDist(
                    ((crgb shr 16) and 0xFF).toDouble(),
                    ((crgb shr 8) and 0xFF).toDouble(),
                    (crgb and 0xFF).toDouble(),
                    ((prgb shr 16) and 0xFF).toDouble(),
                    ((prgb shr 8) and 0xFF).toDouble(),
                    (prgb and 0xFF).toDouble()
                ) >= 18.0
            } else {
                val pl = prev.marginLums[i]
                val cl = curMargins[i]
                pl >= 0 && cl >= 0 && abs(cl - pl) >= 18
            }
            if (changed) marginChanges++
        }
        return marginChanges >= 3
    }

    private fun sampleMarginColors(bitmap: Bitmap, bounds: RectF): Pair<IntArray, IntArray> {
        val w = bitmap.width
        val h = bitmap.height
        val lums = IntArray(12) { -1 }
        val rgbs = IntArray(12) { -1 }
        val offset = max(10f, min(bounds.width(), bounds.height()) * 0.04f)
        val xs = floatArrayOf(0.2f, 0.5f, 0.8f)
        var k = 0
        for (fx in xs) {
            val px = (bounds.left + bounds.width() * fx).toInt()
            val topY = (bounds.top - offset).toInt()
            if (px in 0 until w && topY in 0 until h) {
                val p = bitmap.getPixel(px, topY)
                rgbs[k] = p and 0xFFFFFF
                lums[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
            val botY = (bounds.bottom + offset).toInt()
            if (px in 0 until w && botY in 0 until h) {
                val p = bitmap.getPixel(px, botY)
                rgbs[k] = p and 0xFFFFFF
                lums[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
        }
        for (fy in xs) {
            val py = (bounds.top + bounds.height() * fy).toInt()
            val leftX = (bounds.left - offset).toInt()
            if (leftX in 0 until w && py in 0 until h) {
                val p = bitmap.getPixel(leftX, py)
                rgbs[k] = p and 0xFFFFFF
                lums[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
            val rightX = (bounds.right + offset).toInt()
            if (rightX in 0 until w && py in 0 until h) {
                val p = bitmap.getPixel(rightX, py)
                rgbs[k] = p and 0xFFFFFF
                lums[k] = ((p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114) / 1000
            }
            k++
        }
        return Pair(lums, rgbs)
    }
}
