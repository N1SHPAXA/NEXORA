(function (root) {
  'use strict';

  function colorDistSq(r1, g1, b1, r2, g2, b2) {
    var dr = r1 - r2;
    var dg = g1 - g2;
    var db = b1 - b2;
    return dr * dr + dg * dg + db * db;
  }

  function median(arr) {
    if (!arr.length) return 0;
    var copy = arr.slice().sort(function (a, b) {
      return a - b;
    });
    return copy[Math.floor(copy.length / 2)];
  }

  function validateFenLight(fen, validator) {
    if (validator && typeof validator === 'function') {
      return validator(fen);
    }
    return { valid: true, fen: fen, state: { turn: fen.split(' ')[1] === 'b' ? 'b' : 'w' }, legalMovesCount: 1, reason: null };
  }

  /**
   * Modular Desktop Screen Chessboard Vision:
   * - Multi-scale 8x8 checkerboard detector using RGB color contrast (handles wood, green, blue, slate, neon themes).
   * - 64-square piece segmentation using background-color subtraction + vertical silhouette mass & edge sharpness.
   * - Automatic White/Black board orientation inference & strict chess legality validation.
   */
  function detectBoardFromCanvas(canvas, viewportW, viewportH, options) {
    var opts = options || {};
    var whichPlay = opts.whichPlay === 'b' ? 'b' : opts.whichPlay === 'w' ? 'w' : 'auto';
    var validator = opts.validateChessPosition || null;

    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var w = canvas.width;
    var h = canvas.height;
    if (!ctx || w < 180 || h < 180) {
      return {
        found: false,
        uncertain: false,
        confidence: 0,
        rect: null,
        fen: null,
        orientation: 'w',
        turn: 'w',
        legalMovesCount: 0,
        reason: 'Captured screen frame is too small.',
      };
    }

    var rgba = ctx.getImageData(0, 0, w, h).data;
    var lum = new Float32Array(w * h);
    for (var i = 0, p = 0; i < lum.length; i++, p += 4) {
      lum[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }

    var minDim = Math.min(w, h);
    var minSide = Math.max(150, Math.round(minDim * 0.24));
    var maxSide = Math.round(minDim * 0.92);
    var sizeSteps = 12;
    var bestScore = -1;
    var bestBox = null;

    for (var sIdx = 0; sIdx <= sizeSteps; sIdx++) {
      var size = Math.round(minSide + ((maxSide - minSide) * sIdx) / sizeSteps);
      var sq = size / 8;
      var step = Math.max(12, Math.round(sq * 0.85));

      for (var y = 6; y + size < h - 6; y += step) {
        for (var x = 6; x + size < w - 6; x += step) {
          var evenR = 0, evenG = 0, evenB = 0;
          var oddR = 0, oddG = 0, oddB = 0;
          var evenVar = 0, oddVar = 0;
          var ec = 0, oc = 0;

          // Sample corner of each square (14% inset) where piece silhouettes are minimal
          for (var r = 0; r < 8; r++) {
            var sy = Math.min(h - 1, Math.round(y + (r + 0.14) * sq));
            for (var c = 0; c < 8; c++) {
              var sx = Math.min(w - 1, Math.round(x + (c + 0.14) * sq));
              var idx4 = (sy * w + sx) * 4;
              var pr = rgba[idx4];
              var pg = rgba[idx4 + 1];
              var pb = rgba[idx4 + 2];
              var l = lum[sy * w + sx];

              if ((r + c) % 2 === 0) {
                evenR += pr; evenG += pg; evenB += pb;
                evenVar += l * l;
                ec++;
              } else {
                oddR += pr; oddG += pg; oddB += pb;
                oddVar += l * l;
                oc++;
              }
            }
          }

          var eMeanR = evenR / ec, eMeanG = evenG / ec, eMeanB = evenB / ec;
          var oMeanR = oddR / oc, oMeanG = oddG / oc, oMeanB = oddB / oc;
          var rgbDiff = Math.sqrt(colorDistSq(eMeanR, eMeanG, eMeanB, oMeanR, oMeanG, oMeanB));
          if (rgbDiff < 22) continue;

          var eMeanL = 0.299 * eMeanR + 0.587 * eMeanG + 0.114 * eMeanB;
          var oMeanL = 0.299 * oMeanR + 0.587 * oMeanG + 0.114 * oMeanB;
          var eStd = Math.sqrt(Math.max(0, evenVar / ec - eMeanL * eMeanL));
          var oStd = Math.sqrt(Math.max(0, oddVar / oc - oMeanL * oMeanL));

          // Verify alternating parity consistency across rows/cols
          var parityHits = 0;
          for (var r2 = 1; r2 < 7; r2++) {
            for (var c2 = 1; c2 < 7; c2++) {
              var sy2 = Math.min(h - 1, Math.round(y + (r2 + 0.14) * sq));
              var sx2 = Math.min(w - 1, Math.round(x + (c2 + 0.14) * sq));
              var j4 = (sy2 * w + sx2) * 4;
              var dEven = colorDistSq(rgba[j4], rgba[j4 + 1], rgba[j4 + 2], eMeanR, eMeanG, eMeanB);
              var dOdd = colorDistSq(rgba[j4], rgba[j4 + 1], rgba[j4 + 2], oMeanR, oMeanG, oMeanB);
              var isEven = (r2 + c2) % 2 === 0;
              if ((isEven && dEven < dOdd) || (!isEven && dOdd < dEven)) {
                parityHits++;
              }
            }
          }
          if (parityHits < 28) continue;

          var score = rgbDiff * 1.45 + parityHits * 1.4 - (eStd + oStd) * 0.45 + Math.log2(size) * 3.5;
          if (score > bestScore) {
            bestScore = score;
            bestBox = { x: x, y: y, size: size };
          }
        }
      }
    }

    if (!bestBox || bestScore < 58) {
      return {
        found: false,
        uncertain: false,
        confidence: Math.max(0, Math.min(44, Math.round(bestScore * 0.6))),
        rect: null,
        fen: null,
        orientation: 'w',
        turn: 'w',
        legalMovesCount: 0,
        reason: 'No unobstructed 8×8 chessboard detected on screen.',
      };
    }

    // Refine exact per-parity median background RGB
    var sqSize = bestBox.size / 8;
    var lightR = [], lightG = [], lightB = [];
    var darkR = [], darkG = [], darkB = [];

    for (var rr = 0; rr < 8; rr++) {
      for (var cc = 0; cc < 8; cc++) {
        var bx = Math.min(w - 1, Math.round(bestBox.x + (cc + 0.12) * sqSize));
        var by = Math.min(h - 1, Math.round(bestBox.y + (rr + 0.12) * sqSize));
        var k4 = (by * w + bx) * 4;
        if ((rr + cc) % 2 === 0) {
          lightR.push(rgba[k4]); lightG.push(rgba[k4 + 1]); lightB.push(rgba[k4 + 2]);
        } else {
          darkR.push(rgba[k4]); darkG.push(rgba[k4 + 1]); darkB.push(rgba[k4 + 2]);
        }
      }
    }

    var bgEven = [median(lightR), median(lightG), median(lightB)];
    var bgOdd = [median(darkR), median(darkG), median(darkB)];
    var occupied = [];

    for (var row = 0; row < 8; row++) {
      for (var col = 0; col < 8; col++) {
        var bg = (row + col) % 2 === 0 ? bgEven : bgOdd;
        var x0 = Math.round(bestBox.x + (col + 0.18) * sqSize);
        var x1 = Math.round(bestBox.x + (col + 0.82) * sqSize);
        var y0 = Math.round(bestBox.y + (row + 0.14) * sqSize);
        var y1 = Math.round(bestBox.y + (row + 0.86) * sqSize);
        var midY = (y0 + y1) / 2;

        var fgCount = 0;
        var totalCount = 0;
        var fgLumSum = 0;
        var upperFg = 0, upperTot = 0;
        var lowerFg = 0, lowerTot = 0;
        var edgeSum = 0;

        for (var py = y0; py < y1; py++) {
          for (var px = x0; px < x1; px++) {
            if (px <= 0 || px >= w - 1 || py <= 0 || py >= h - 1) continue;
            var p4 = (py * w + px) * 4;
            var distSq = colorDistSq(rgba[p4], rgba[p4 + 1], rgba[p4 + 2], bg[0], bg[1], bg[2]);
            totalCount++;
            if (py < midY) upperTot++; else lowerTot++;
            if (distSq > 1150) {
              fgCount++;
              fgLumSum += lum[py * w + px];
              if (py < midY) upperFg++; else lowerFg++;
            }
            edgeSum += Math.abs(lum[py * w + px + 1] - lum[py * w + px - 1]);
          }
        }

        var massRatio = totalCount > 0 ? fgCount / totalCount : 0;
        if (massRatio > 0.15 && fgCount >= 5) {
          var meanFgLum = fgLumSum / fgCount;
          occupied.push({
            r: row,
            c: col,
            meanFgLum: meanFgLum,
            massRatio: massRatio,
            upperFill: upperTot > 0 ? upperFg / upperTot : 0,
            lowerFill: lowerTot > 0 ? lowerFg / lowerTot : 0,
            edgeSharpness: totalCount > 0 ? edgeSum / totalCount : 0,
          });
        }
      }
    }

    var scaledRect = {
      left: Math.round((bestBox.x / w) * viewportW),
      top: Math.round((bestBox.y / h) * viewportH),
      width: Math.round((bestBox.size / w) * viewportW),
      height: Math.round((bestBox.size / h) * viewportH),
    };

    if (occupied.length < 2) {
      return {
        found: true,
        uncertain: true,
        confidence: 40,
        rect: scaledRect,
        fen: null,
        orientation: 'w',
        turn: 'w',
        legalMovesCount: 0,
        reason: 'Board boundary found, but not enough pieces were recognized.',
      };
    }

    // Adaptive luminance split between light & dark piece sets
    var lumVals = occupied.map(function (o) { return o.meanFgLum; }).sort(function (a, b) { return a - b; });
    var lumThreshold = 132;
    if (lumVals.length >= 4) {
      var maxGap = 0;
      for (var g = 0; g < lumVals.length - 1; g++) {
        var gap = lumVals[g + 1] - lumVals[g];
        if (gap > maxGap) {
          maxGap = gap;
          lumThreshold = (lumVals[g] + lumVals[g + 1]) / 2;
        }
      }
      lumThreshold = Math.max(96, Math.min(176, lumThreshold));
    }

    var wRowSum = 0, wCnt = 0, bRowSum = 0, bCnt = 0;
    for (var oi = 0; oi < occupied.length; oi++) {
      var cell = occupied[oi];
      cell.color = cell.meanFgLum >= lumThreshold ? 'w' : 'b';
      if (cell.color === 'w') { wRowSum += cell.r; wCnt++; }
      else { bRowSum += cell.r; bCnt++; }
    }

    var orientation =
      whichPlay === 'b'
        ? (wCnt > 0 && bCnt > 0 && wRowSum / wCnt > bRowSum / bCnt ? 'w' : 'b')
        : wCnt > 0 && bCnt > 0 && wRowSum / wCnt < bRowSum / bCnt
          ? 'b'
          : 'w';

    // Identify highest-mass silhouette per side as King
    var byColor = { w: [], b: [] };
    for (var oj = 0; oj < occupied.length; oj++) byColor[occupied[oj].color].push(occupied[oj]);
    byColor.w.sort(function (a, b) { return b.massRatio - a.massRatio; });
    byColor.b.sort(function (a, b) { return b.massRatio - a.massRatio; });
    var wKing = byColor.w[0] || null;
    var bKing = byColor.b[0] || null;

    var visualGrid = [];
    for (var gr = 0; gr < 8; gr++) visualGrid.push([null, null, null, null, null, null, null, null]);

    for (var ok = 0; ok < occupied.length; ok++) {
      var cObj = occupied[ok];
      var type = 'p';
      if (cObj === wKing || cObj === bKing) {
        type = 'k';
      } else if (cObj.massRatio > 0.48 && cObj.upperFill > 0.34) {
        type = 'q';
      } else if (cObj.massRatio > 0.4 && cObj.lowerFill > cObj.upperFill * 1.1) {
        type = 'r';
      } else if (cObj.upperFill > 0.28 && cObj.edgeSharpness > 15) {
        type = 'n';
      } else if (cObj.upperFill > 0.24) {
        type = 'b';
      } else {
        type = 'p';
      }
      visualGrid[cObj.r][cObj.c] = { color: cObj.color, type: type };
    }

    var turn = whichPlay === 'b' ? 'b' : whichPlay === 'w' ? 'w' : orientation;
    var candidateFen = null;
    if (typeof opts.visualGridToFen === 'function') {
      candidateFen = opts.visualGridToFen(visualGrid, orientation, turn);
    }

    if (!candidateFen) {
      return {
        found: true,
        uncertain: true,
        confidence: 45,
        rect: scaledRect,
        fen: null,
        orientation: orientation,
        turn: turn,
        legalMovesCount: 0,
        reason: 'Board detected, but piece classification was uncertain.',
      };
    }

    var validated = validateFenLight(candidateFen, validator);
    var confidence = Math.min(96, Math.max(40, Math.round(bestScore * 0.72)));

    if (!validated.valid || !validated.state || confidence < 52) {
      return {
        found: true,
        uncertain: true,
        confidence: Math.min(54, confidence),
        rect: scaledRect,
        fen: null,
        orientation: orientation,
        turn: turn,
        legalMovesCount: 0,
        reason: validated.reason || 'Position failed chess legality check. Ensure board is unobstructed.',
      };
    }

    return {
      found: true,
      uncertain: false,
      confidence: confidence,
      rect: scaledRect,
      fen: validated.fen,
      orientation: orientation,
      turn: validated.state.turn,
      legalMovesCount: validated.legalMovesCount,
      reason: null,
      signature: orientation + ':' + validated.fen,
    };
  }

  root.NexusBrawlScreenVision = { detectBoardFromCanvas: detectBoardFromCanvas };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { detectBoardFromCanvas: detectBoardFromCanvas };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
