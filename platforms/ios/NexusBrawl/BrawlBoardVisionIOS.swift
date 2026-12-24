import Foundation
import CoreVideo
import CoreImage

struct BrawlVisionDetection {
    let fen: String
    let orientation: String
    let confidence: Double
    let resolution: String
}

/// Low-memory ReplayKit screen vision detector (respects iOS Broadcast Upload Extension 50MB RAM limit).
/// Detects 8x8 chessboards on Chess.com, Lichess, and NEXORA themes from CVPixelBuffer screenshots
/// and reconstructs a verified legal FEN via BrawlChessCore.
final class BrawlBoardVisionIOS {

    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])

    func detectBoard(pixelBuffer: CVPixelBuffer, preferredTurn: String) -> BrawlVisionDetection? {
        let srcW = CVPixelBufferGetWidth(pixelBuffer)
        let srcH = CVPixelBufferGetHeight(pixelBuffer)
        guard srcW >= 200, srcH >= 200 else { return nil }

        // Downscale into a compact <= 480px buffer so memory stays far under ReplayKit's 50MB cap
        let maxSide = max(srcW, srcH)
        let scale = maxSide > 480 ? 480.0 / Double(maxSide) : 1.0
        let w = max(96, Int(Double(srcW) * scale))
        let h = max(96, Int(Double(srcH) * scale))

        let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
            .transformed(by: CGAffineTransform(scaleX: CGFloat(w) / CGFloat(srcW), y: CGFloat(h) / CGFloat(srcH)))

        let bytesPerRow = w * 4
        var rgba = [UInt8](repeating: 0, count: bytesPerRow * h)
        ciContext.render(
            ciImage,
            toBitmap: &rgba,
            rowBytes: bytesPerRow,
            bounds: CGRect(x: 0, y: 0, width: w, height: h),
            format: .RGBA8,
            colorSpace: CGColorSpaceCreateDeviceRGB()
        )

        guard let rect = locateBoardRect(rgba: rgba, width: w, height: h) else {
            return nil
        }

        let sqSize = rect.size / 8
        guard sqSize >= 12 else { return nil }

        struct SquareSample {
            let r: Int
            let c: Int
            let bgDist: Double
            let edgeEnergy: Double
            let fgMeanLuma: Double
        }

        var lightBg: [(Double, Double, Double)] = []
        var darkBg: [(Double, Double, Double)] = []
        for r in 0..<8 {
            for c in 0..<8 {
                let cx = rect.x + c * sqSize + sqSize / 2
                let cy = rect.y + r * sqSize + sqSize / 2
                let pad = max(2, sqSize / 6)
                let corners = [
                    rgbAt(rgba: rgba, width: w, x: rect.x + c * sqSize + pad, y: rect.y + r * sqSize + pad),
                    rgbAt(rgba: rgba, width: w, x: rect.x + (c + 1) * sqSize - pad, y: rect.y + r * sqSize + pad),
                    rgbAt(rgba: rgba, width: w, x: cx, y: rect.y + (r + 1) * sqSize - pad),
                ]
                for col in corners {
                    if (r + c) % 2 == 0 { lightBg.append(col) } else { darkBg.append(col) }
                }
            }
        }

        let lightRef = medianColor(lightBg)
        let darkRef = medianColor(darkBg)
        guard colorDist(lightRef, darkRef) >= 24 else { return nil }

        var samples: [SquareSample] = []
        var scores: [Double] = []
        for r in 0..<8 {
            for c in 0..<8 {
                let x0 = rect.x + c * sqSize
                let y0 = rect.y + r * sqSize
                let bg = ((r + c) % 2 == 0) ? lightRef : darkRef
                let m = max(2, sqSize / 5)
                var fgSum = 0.0
                var fgCount = 0
                var maxBgDist = 0.0
                var edgeSum = 0.0
                var lumaSum = 0.0

                for py in stride(from: y0 + m, to: y0 + sqSize - m, by: 2) {
                    for px in stride(from: x0 + m, to: x0 + sqSize - m, by: 2) {
                        let col = rgbAt(rgba: rgba, width: w, x: px, y: py)
                        let d = colorDist(col, bg)
                        if d > maxBgDist { maxBgDist = d }
                        if d > 22 {
                            fgSum += d
                            fgCount += 1
                            lumaSum += 0.299 * col.0 + 0.587 * col.1 + 0.114 * col.2
                        }
                        if px + 2 < w {
                            let right = rgbAt(rgba: rgba, width: w, x: px + 2, y: py)
                            edgeSum += abs((col.0 + col.1 + col.2) - (right.0 + right.1 + right.2)) / 3.0
                        }
                    }
                }

                let innerArea = max(1, ((sqSize - 2 * m) / 2) * ((sqSize - 2 * m) / 2))
                let occRatio = Double(fgCount) / Double(innerArea)
                let score = maxBgDist * 0.45 + occRatio * 95.0 + (edgeSum / Double(innerArea)) * 1.4
                let fgLuma = fgCount > 0 ? lumaSum / Double(fgCount) : 128.0
                samples.append(SquareSample(r: r, c: c, bgDist: score, edgeEnergy: edgeSum / Double(innerArea), fgMeanLuma: fgLuma))
                scores.append(score)
            }
        }

        // Split empty vs occupied squares via largest adaptive gap
        let sortedScores = scores.sorted()
        var bestGap = 0.0
        var occThreshold = 42.0
        for i in 1..<sortedScores.count {
            let g = sortedScores[i] - sortedScores[i - 1]
            if g > bestGap && sortedScores[i] >= 26.0 && sortedScores[i] <= 115.0 {
                bestGap = g
                occThreshold = (sortedScores[i] + sortedScores[i - 1]) * 0.5
            }
        }

        var occupied = samples.filter { $0.bgDist >= occThreshold }
        guard (2...32).contains(occupied.count) else { return nil }

        // Separate white pieces vs black pieces by foreground luminance
        let lumas = occupied.map(\.fgMeanLuma).sorted()
        var lumaThreshold = (lumas.first! + lumas.last!) * 0.5
        if lumas.count >= 4 {
            var bestLGap = 0.0
            for i in 1..<lumas.count {
                let gap = lumas[i] - lumas[i - 1]
                if gap > bestLGap {
                    bestLGap = gap
                    lumaThreshold = (lumas[i] + lumas[i - 1]) * 0.5
                }
            }
        }

        var visualGrid = [[Character?]](repeating: [Character?](repeating: nil, count: 8), count: 8)
        var topWhiteCount = 0
        var bottomWhiteCount = 0
        for s in occupied {
            let isWhite = s.fgMeanLuma >= lumaThreshold
            if isWhite {
                if s.r < 4 { topWhiteCount += 1 } else { bottomWhiteCount += 1 }
            }
        }
        let orientation = topWhiteCount > bottomWhiteCount ? "b" : "w"

        var whiteKingPlaced = false
        var blackKingPlaced = false
        // Highest edgeEnergy piece on home rank / near center is assigned King first
        let whiteRanked = occupied.filter { $0.fgMeanLuma >= lumaThreshold }.sorted { $0.edgeEnergy > $1.edgeEnergy }
        let blackRanked = occupied.filter { $0.fgMeanLuma < lumaThreshold }.sorted { $0.edgeEnergy > $1.edgeEnergy }
        guard let wk = whiteRanked.first, let bk = blackRanked.first else { return nil }

        for s in occupied {
            let isWhite = s.fgMeanLuma >= lumaThreshold
            let kind: Character
            if isWhite && !whiteKingPlaced && s.r == wk.r && s.c == wk.c {
                kind = "k"
                whiteKingPlaced = true
            } else if !isWhite && !blackKingPlaced && s.r == bk.r && s.c == bk.c {
                kind = "k"
                blackKingPlaced = true
            } else {
                // Classify remaining pieces coarsely as pawns on middle/pawn ranks, major/minor pieces elsewhere
                let homeRank = (isWhite == (orientation == "w")) ? (s.r >= 6) : (s.r <= 1)
                if homeRank {
                    kind = (s.c == 0 || s.c == 7) ? "r" : ((s.c == 1 || s.c == 6) ? "n" : ((s.c == 2 || s.c == 5) ? "b" : "q"))
                } else {
                    kind = s.edgeEnergy > 28 ? "q" : "p"
                }
            }
            visualGrid[s.r][s.c] = isWhite ? Character(kind.uppercased()) : kind
        }

        let turnCandidates: [String]
        if preferredTurn == "w" || preferredTurn == "b" {
            turnCandidates = [preferredTurn, preferredTurn == "w" ? "b" : "w"]
        } else {
            turnCandidates = [orientation, orientation == "w" ? "b" : "w"]
        }

        for turn in turnCandidates {
            let candidate = BrawlChessCore.visualGridToFen(visualGrid, orientation: orientation, turn: turn)
            let checked = BrawlChessCore.validateFen(candidate)
            if checked.valid {
                return BrawlVisionDetection(
                    fen: checked.fen,
                    orientation: orientation,
                    confidence: min(0.95, max(0.55, bestGap / 60.0)),
                    resolution: "\(srcW)x\(srcH)"
                )
            }
        }
        return nil
    }

    private struct BoardRect {
        let x: Int
        let y: Int
        let size: Int
    }

    private func locateBoardRect(rgba: [UInt8], width: Int, height: Int) -> BoardRect? {
        let minBoard = min(width, height) * 45 / 100
        let maxBoard = min(width, height) * 96 / 100
        guard maxBoard >= minBoard else { return nil }

        var bestScore = 0.0
        var bestRect: BoardRect?

        for frac in stride(from: 92, through: 56, by: -8) {
            let size = (min(width, height) * frac / 100)
            let sq = size / 8
            let alignedSize = sq * 8
            guard alignedSize >= minBoard else { continue }

            let stepX = max(8, (width - alignedSize) / 5)
            let stepY = max(8, (height - alignedSize) / 6)

            for y in stride(from: 4, through: max(4, height - alignedSize - 4), by: stepY) {
                for x in stride(from: 4, through: max(4, width - alignedSize - 4), by: stepX) {
                    var alternatingDiff = 0.0
                    var count = 0
                    for r in 0..<7 {
                        for c in 0..<7 {
                            let c1 = rgbAt(rgba: rgba, width: width, x: x + c * sq + sq / 2, y: y + r * sq + 4)
                            let c2 = rgbAt(rgba: rgba, width: width, x: x + (c + 1) * sq + sq / 2, y: y + r * sq + 4)
                            let c3 = rgbAt(rgba: rgba, width: width, x: x + c * sq + sq / 2, y: y + (r + 1) * sq + 4)
                            alternatingDiff += colorDist(c1, c2) + colorDist(c1, c3)
                            count += 2
                        }
                    }
                    let avg = count > 0 ? alternatingDiff / Double(count) : 0.0
                    if avg > bestScore {
                        bestScore = avg
                        bestRect = BoardRect(x: x, y: y, size: alignedSize)
                    }
                }
            }
        }
        return bestScore >= 24.0 ? bestRect : nil
    }

    private func rgbAt(rgba: [UInt8], width: Int, x: Int, y: Int) -> (Double, Double, Double) {
        let cx = max(0, min(width - 1, x))
        let cy = max(0, y)
        let idx = (cy * width + cx) * 4
        guard idx + 2 < rgba.count else { return (0, 0, 0) }
        return (Double(rgba[idx]), Double(rgba[idx + 1]), Double(rgba[idx + 2]))
    }

    private func colorDist(_ a: (Double, Double, Double), _ b: (Double, Double, Double)) -> Double {
        let dr = a.0 - b.0
        let dg = a.1 - b.1
        let db = a.2 - b.2
        return sqrt(dr * dr + dg * dg + db * db)
    }

    private func medianColor(_ arr: [(Double, Double, Double)]) -> (Double, Double, Double) {
        guard !arr.isEmpty else { return (128, 128, 128) }
        let rs = arr.map(\.0).sorted()
        let gs = arr.map(\.1).sorted()
        let bs = arr.map(\.2).sorted()
        let mid = arr.count / 2
        return (rs[mid], gs[mid], bs[mid])
    }
}
