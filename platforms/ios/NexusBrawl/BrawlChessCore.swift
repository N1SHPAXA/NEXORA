import Foundation

struct BrawlBotSpec: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let title: String?
    let rating: Int
    let tier: String
    let style: String
    let isFinalBoss: Bool?
    let isInfinit: Bool?
    let isUnrated: Bool?
    let skillLevel: Int
    let limitStrengthElo: Int
    let moveTimeMs: Int
    let maxDepth: Int
    let blunderRate: Double
    let contempt: Int

    var ratingDisplay: String {
        if isInfinit == true || isUnrated == true || id == "bot_infinit" {
            return "UNRATED · ∞"
        }
        return "\(rating) ELO"
    }
}

private struct BotsCatalogEnvelope: Codable {
    let bots: [BrawlBotSpec]
}

struct BrawlLocalAnalysis {
    let valid: Bool
    let fen: String
    let bestMoveUci: String
    let bestMoveSan: String
    let fromSquare: String
    let toSquare: String
    let evalLabel: String
    let scoreCp: Int
    let depth: Int
    let botName: String
    let engineSource: String
}

/// Pure Swift chess core synchronized with shared/chessRules.ts & shared/chessBotCatalog.ts.
/// Provides strict FEN legality checks, 25 NEXORA bot specs, and fast offline alpha-beta fallback
/// for ReplayKit Broadcast Upload Extension and offline WebKit sessions.
enum BrawlChessCore {

    struct Piece {
        let isWhite: Bool
        let kind: Character // lowercase: p,n,b,r,q,k
    }

    struct ChessState {
        var board: [Piece?] // 64 squares: idx = row*8 + col (row 0 = rank 8)
        var whiteToMove: Bool
        var castling: String
        var enPassantSquare: Int?
        var halfmove: Int
        var fullmove: Int
    }

    struct Move {
        let from: Int
        let to: Int
        let promotion: Character?
        let isCapture: Bool
        let isEnPassant: Bool
        let isCastle: Bool
    }

    static let fallbackBots: [BrawlBotSpec] = [
        BrawlBotSpec(id: "bot_rookie_400", name: "THE ROOKIE", title: "Lv.1", rating: 400, tier: "Beginner", style: "Casual", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 0, limitStrengthElo: 1320, moveTimeMs: 120, maxDepth: 1, blunderRate: 0.45, contempt: 0),
        BrawlBotSpec(id: "bot_brie_520", name: "Brie Spark", title: nil, rating: 520, tier: "Beginner", style: "Aggressive", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 0, limitStrengthElo: 1320, moveTimeMs: 140, maxDepth: 1, blunderRate: 0.38, contempt: 10),
        BrawlBotSpec(id: "bot_milo_620", name: "Milo Drift", title: nil, rating: 620, tier: "Beginner", style: "Tactical", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 1, limitStrengthElo: 1320, moveTimeMs: 150, maxDepth: 2, blunderRate: 0.31, contempt: 15),
        BrawlBotSpec(id: "bot_tara_700", name: "Tara Bloom", title: nil, rating: 700, tier: "Beginner", style: "Solid", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 1, limitStrengthElo: 1320, moveTimeMs: 165, maxDepth: 2, blunderRate: 0.25, contempt: 0),
        BrawlBotSpec(id: "bot_oscar_800", name: "Oscar Shield", title: nil, rating: 800, tier: "Casual", style: "Solid", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 2, limitStrengthElo: 1320, moveTimeMs: 185, maxDepth: 2, blunderRate: 0.20, contempt: 5),
        BrawlBotSpec(id: "bot_nyx_900", name: "Nyx Ember", title: nil, rating: 900, tier: "Casual", style: "Gambiteer", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 2, limitStrengthElo: 1320, moveTimeMs: 200, maxDepth: 3, blunderRate: 0.16, contempt: 20),
        BrawlBotSpec(id: "bot_knox_1000", name: "Knox Bastion", title: nil, rating: 1000, tier: "Casual", style: "Positional", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 3, limitStrengthElo: 1320, moveTimeMs: 220, maxDepth: 3, blunderRate: 0.12, contempt: 0),
        BrawlBotSpec(id: "bot_tactician_1150", name: "THE TACTICIAN", title: nil, rating: 1150, tier: "Intermediate", style: "Tactical", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 4, limitStrengthElo: 1320, moveTimeMs: 240, maxDepth: 4, blunderRate: 0.08, contempt: 15),
        BrawlBotSpec(id: "bot_vera_1280", name: "Vera Vale", title: nil, rating: 1280, tier: "Intermediate", style: "Endgame Mastery", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 5, limitStrengthElo: 1320, moveTimeMs: 255, maxDepth: 5, blunderRate: 0.03, contempt: -10),
        BrawlBotSpec(id: "bot_ryder_1400", name: "Ryder Storm", title: nil, rating: 1400, tier: "Intermediate", style: "Aggressive", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 6, limitStrengthElo: 1400, moveTimeMs: 280, maxDepth: 7, blunderRate: 0.0, contempt: 20),
        BrawlBotSpec(id: "bot_iris_1520", name: "Iris Solis", title: nil, rating: 1520, tier: "Advanced", style: "Positional", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 8, limitStrengthElo: 1520, moveTimeMs: 300, maxDepth: 8, blunderRate: 0.0, contempt: 0),
        BrawlBotSpec(id: "bot_dante_1660", name: "Dante Vex", title: nil, rating: 1660, tier: "Advanced", style: "Gambiteer", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 10, limitStrengthElo: 1660, moveTimeMs: 330, maxDepth: 9, blunderRate: 0.0, contempt: 25),
        BrawlBotSpec(id: "bot_strategist_1800", name: "THE STRATEGIST", title: nil, rating: 1800, tier: "Advanced", style: "Solid", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 12, limitStrengthElo: 1800, moveTimeMs: 360, maxDepth: 11, blunderRate: 0.0, contempt: 0),
        BrawlBotSpec(id: "bot_hunter_1950", name: "THE HUNTER", title: nil, rating: 1950, tier: "Expert", style: "Aggressive", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 13, limitStrengthElo: 1950, moveTimeMs: 390, maxDepth: 12, blunderRate: 0.0, contempt: 18),
        BrawlBotSpec(id: "bot_orion_2060", name: "Orion Flux", title: nil, rating: 2060, tier: "Expert", style: "Hypermodern", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 14, limitStrengthElo: 2060, moveTimeMs: 420, maxDepth: 12, blunderRate: 0.0, contempt: 10),
        BrawlBotSpec(id: "bot_korsakov_2200", name: "V. Korsakov", title: "NM", rating: 2200, tier: "Expert", style: "Positional", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 15, limitStrengthElo: 2200, moveTimeMs: 460, maxDepth: 13, blunderRate: 0.0, contempt: 5),
        BrawlBotSpec(id: "bot_aria_2340", name: "Aria Chen", title: "FM", rating: 2340, tier: "Master", style: "Tactical", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 16, limitStrengthElo: 2340, moveTimeMs: 500, maxDepth: 13, blunderRate: 0.0, contempt: 15),
        BrawlBotSpec(id: "bot_viktor_2460", name: "Viktor Novak", title: "IM", rating: 2460, tier: "Master", style: "Aggressive", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 17, limitStrengthElo: 2460, moveTimeMs: 540, maxDepth: 14, blunderRate: 0.0, contempt: 20),
        BrawlBotSpec(id: "bot_elena_2600", name: "Elena Vance", title: "GM", rating: 2600, tier: "Master", style: "Endgame Mastery", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 18, limitStrengthElo: 2600, moveTimeMs: 590, maxDepth: 14, blunderRate: 0.0, contempt: 5),
        BrawlBotSpec(id: "bot_grandmaster_2760", name: "THE GRANDMASTER", title: "GM", rating: 2760, tier: "Grandmaster", style: "Solid", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 19, limitStrengthElo: 2760, moveTimeMs: 680, maxDepth: 15, blunderRate: 0.0, contempt: 10),
        BrawlBotSpec(id: "bot_chronos_2950", name: "Chronos Engine", title: "GM", rating: 2950, tier: "Grandmaster", style: "Tactical", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 20, limitStrengthElo: 2950, moveTimeMs: 800, maxDepth: 16, blunderRate: 0.0, contempt: 15),
        BrawlBotSpec(id: "bot_aegis_3120", name: "Aegis Sentinel", title: "ELITE", rating: 3120, tier: "Elite", style: "Solid", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 20, limitStrengthElo: 3120, moveTimeMs: 920, maxDepth: 17, blunderRate: 0.0, contempt: 15),
        BrawlBotSpec(id: "bot_nexus_prime_3200", name: "NEXORA PRIME", title: "VOID", rating: 3200, tier: "Elite", style: "Hypermodern", isFinalBoss: nil, isInfinit: nil, isUnrated: nil, skillLevel: 20, limitStrengthElo: 3200, moveTimeMs: 1100, maxDepth: 18, blunderRate: 0.0, contempt: 20),
        BrawlBotSpec(id: "bot_void_king_3500", name: "THE VOID KING", title: "FINAL BOSS", rating: 3500, tier: "FINAL BOSS", style: "Omniscient", isFinalBoss: true, isInfinit: nil, isUnrated: nil, skillLevel: 20, limitStrengthElo: 3500, moveTimeMs: 1650, maxDepth: 22, blunderRate: 0.0, contempt: 25),
        BrawlBotSpec(id: "bot_infinit", name: "∞ INFINIT", title: "ULTIMATE", rating: 0, tier: "ULTIMATE", style: "Omniscient", isFinalBoss: nil, isInfinit: true, isUnrated: true, skillLevel: 20, limitStrengthElo: 3500, moveTimeMs: 3000, maxDepth: 0, blunderRate: 0.0, contempt: 0),
    ]

    static func loadBots() -> [BrawlBotSpec] {
        let candidates = [
            Bundle.main.url(forResource: "bots", withExtension: "json"),
            Bundle.main.url(forResource: "bots", withExtension: "json", subdirectory: "SafariWebExtension"),
        ]
        for urlOpt in candidates {
            if let url = urlOpt, let data = try? Data(contentsOf: url),
               let decoded = try? JSONDecoder().decode(BotsCatalogEnvelope.self, from: data),
               !decoded.bots.isEmpty {
                return decoded.bots
            }
        }
        return fallbackBots
    }

    static func bot(for id: String) -> BrawlBotSpec {
        let all = loadBots()
        return all.first(where: { $0.id == id })
            ?? all.first(where: { $0.id == "bot_strategist_1800" })
            ?? fallbackBots[12]
    }

    static func squareName(_ idx: Int) -> String {
        let files = ["a", "b", "c", "d", "e", "f", "g", "h"]
        let row = idx / 8
        let col = idx % 8
        return "\(files[col])\(8 - row)"
    }

    static func parseSquare(_ name: String) -> Int? {
        let chars = Array(name)
        guard chars.count == 2,
              let fileAscii = chars[0].asciiValue,
              let rankDigit = Int(String(chars[1])) else { return nil }
        let col = Int(fileAscii) - 97
        let row = 8 - rankDigit
        guard (0..<8).contains(col), (0..<8).contains(row) else { return nil }
        return row * 8 + col
    }

    static func validateFen(_ rawFen: String) -> (valid: Bool, fen: String, state: ChessState?) {
        let trimmed = rawFen.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = trimmed.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        guard !parts.isEmpty else { return (false, "", nil) }
        let ranks = parts[0].split(separator: "/")
        guard ranks.count == 8 else { return (false, "", nil) }

        var board = [Piece?](repeating: nil, count: 64)
        var wKings = 0
        var bKings = 0
        var wPieces = 0
        var bPieces = 0

        for (r, rankStr) in ranks.enumerated() {
            var c = 0
            for ch in rankStr {
                if let digit = Int(String(ch)), (1...8).contains(digit) {
                    c += digit
                } else {
                    let lower = Character(ch.lowercased())
                    guard "pnbrqk".contains(lower) else { return (false, "", nil) }
                    if lower == "p" && (r == 0 || r == 7) { return (false, "", nil) }
                    let isWhite = ch.isUppercase
                    if lower == "k" {
                        if isWhite { wKings += 1 } else { bKings += 1 }
                    }
                    if isWhite { wPieces += 1 } else { bPieces += 1 }
                    guard c < 8 else { return (false, "", nil) }
                    board[r * 8 + c] = Piece(isWhite: isWhite, kind: lower)
                    c += 1
                }
            }
            guard c == 8 else { return (false, "", nil) }
        }

        guard wKings == 1, bKings == 1, wPieces <= 16, bPieces <= 16 else {
            return (false, "", nil)
        }

        let turnStr = parts.count > 1 && parts[1] == "b" ? "b" : "w"
        let whiteToMove = turnStr == "w"
        let castlingRaw = parts.count > 2 ? parts[2] : "-"
        let castling = sanitizeCastling(board: board, raw: castlingRaw)
        let epSq = (parts.count > 3 && parts[3] != "-") ? parseSquare(parts[3]) : nil
        let halfmove = parts.count > 4 ? max(0, Int(parts[4]) ?? 0) : 0
        let fullmove = parts.count > 5 ? max(1, Int(parts[5]) ?? 1) : 1

        let state = ChessState(
            board: board,
            whiteToMove: whiteToMove,
            castling: castling,
            enPassantSquare: epSq,
            halfmove: halfmove,
            fullmove: fullmove
        )

        // Side NOT to move cannot already have their king in check
        if isKingInCheck(state: state, whiteKing: !whiteToMove) {
            return (false, "", nil)
        }

        let normalizedFen = "\(parts[0]) \(turnStr) \(castling) \(epSq.map(squareName) ?? "-") \(halfmove) \(fullmove)"
        return (true, normalizedFen, state)
    }

    static func visualGridToFen(_ grid: [[Character?]], orientation: String, turn: String) -> String {
        var whiteGrid = [[Character?]](repeating: [Character?](repeating: nil, count: 8), count: 8)
        for r in 0..<8 {
            for c in 0..<8 {
                let sr = orientation == "b" ? 7 - r : r
                let sc = orientation == "b" ? 7 - c : c
                whiteGrid[r][c] = grid[sr][sc]
            }
        }
        let rows: [String] = whiteGrid.map { row in
            var out = ""
            var empty = 0
            for ch in row {
                if let p = ch {
                    if empty > 0 {
                        out += "\(empty)"
                        empty = 0
                    }
                    out.append(p)
                } else {
                    empty += 1
                }
            }
            if empty > 0 { out += "\(empty)" }
            return out
        }
        return "\(rows.joined(separator: "/")) \(turn == "b" ? "b" : "w") - - 0 1"
    }

    static func evaluateLocally(fen: String, botId: String, movetimeMs: Int) -> BrawlLocalAnalysis? {
        let checked = validateFen(fen)
        guard checked.valid, let state = checked.state else { return nil }
        let legal = generateLegalMoves(state: state)
        guard !legal.isEmpty else { return nil }

        let spec = bot(for: botId)
        let deadline = Date().addingTimeInterval(TimeInterval(max(180, min(1400, movetimeMs))) / 1000.0)
        let maxSearchDepth = min(3, max(1, spec.maxDepth == 0 ? 3 : (spec.maxDepth >= 10 ? 3 : 2)))

        var ranked: [(move: Move, scoreWhiteCp: Int)] = []
        let sideSign = state.whiteToMove ? 1 : -1

        for mv in legal {
            let next = applyMove(state: state, move: mv)
            let score = -negamax(
                state: next,
                depth: maxSearchDepth - 1,
                alpha: -90_000,
                beta: 90_000,
                deadline: deadline
            )
            ranked.append((mv, score * sideSign))
        }

        ranked.sort {
            state.whiteToMove ? ($0.scoreWhiteCp > $1.scoreWhiteCp) : ($0.scoreWhiteCp < $1.scoreWhiteCp)
        }

        var chosen = ranked[0]
        if spec.blunderRate > 0.12 && ranked.count > 1 && Double.random(in: 0..<1) < spec.blunderRate {
            chosen = ranked[min(ranked.count - 1, 1)]
        }

        let mv = chosen.move
        let next = applyMove(state: state, move: mv)
        let promoSuffix = mv.promotion.map { String($0) } ?? ""
        let fromSq = squareName(mv.from)
        let toSq = squareName(mv.to)
        let uci = "\(fromSq)\(toSq)\(promoSuffix)"
        let san = toSan(state: state, move: mv, nextState: next, allLegal: legal)

        let evalStr: String
        if abs(chosen.scoreWhiteCp) >= 40_000 {
            evalStr = chosen.scoreWhiteCp > 0 ? "+M1" : "-M1"
        } else {
            let pawns = Double(chosen.scoreWhiteCp) / 100.0
            evalStr = String(format: "%@%.2f", pawns >= 0 ? "+" : "", pawns)
        }

        return BrawlLocalAnalysis(
            valid: true,
            fen: checked.fen,
            bestMoveUci: uci,
            bestMoveSan: san,
            fromSquare: fromSq,
            toSquare: toSq,
            evalLabel: evalStr,
            scoreCp: chosen.scoreWhiteCp,
            depth: maxSearchDepth,
            botName: spec.name,
            engineSource: "ios-swift-local"
        )
    }

    // MARK: - Private Rules & Search

    private static func sanitizeCastling(board: [Piece?], raw: String) -> String {
        var out = ""
        if raw.contains("K"), board[60]?.isWhite == true, board[60]?.kind == "k", board[63]?.isWhite == true, board[63]?.kind == "r" { out += "K" }
        if raw.contains("Q"), board[60]?.isWhite == true, board[60]?.kind == "k", board[56]?.isWhite == true, board[56]?.kind == "r" { out += "Q" }
        if raw.contains("k"), board[4]?.isWhite == false, board[4]?.kind == "k", board[7]?.isWhite == false, board[7]?.kind == "r" { out += "k" }
        if raw.contains("q"), board[4]?.isWhite == false, board[4]?.kind == "k", board[0]?.isWhite == false, board[0]?.kind == "r" { out += "q" }
        return out.isEmpty ? "-" : out
    }

    private static func isSquareAttacked(state: ChessState, sq: Int, byWhite: Bool) -> Bool {
        let r = sq / 8
        let c = sq % 8
        // Pawns
        let pawnDir = byWhite ? 1 : -1
        let pr = r + pawnDir
        if (0..<8).contains(pr) {
            if c - 1 >= 0, let p = state.board[pr * 8 + c - 1], p.isWhite == byWhite, p.kind == "p" { return true }
            if c + 1 < 8, let p = state.board[pr * 8 + c + 1], p.isWhite == byWhite, p.kind == "p" { return true }
        }
        // Knights
        let kOffsets = [(-2,-1),(-2,1),(-1,-2),(-1,2),(1,-2),(1,2),(2,-1),(2,1)]
        for (dr, dc) in kOffsets {
            let nr = r + dr, nc = c + dc
            if (0..<8).contains(nr), (0..<8).contains(nc), let p = state.board[nr * 8 + nc], p.isWhite == byWhite, p.kind == "n" {
                return true
            }
        }
        // Kings
        for dr in -1...1 {
            for dc in -1...1 where dr != 0 || dc != 0 {
                let nr = r + dr, nc = c + dc
                if (0..<8).contains(nr), (0..<8).contains(nc), let p = state.board[nr * 8 + nc], p.isWhite == byWhite, p.kind == "k" {
                    return true
                }
            }
        }
        // Orthogonal sliders
        let ortho = [(-1,0),(1,0),(0,-1),(0,1)]
        for (dr, dc) in ortho {
            var nr = r + dr, nc = c + dc
            while (0..<8).contains(nr), (0..<8).contains(nc) {
                if let p = state.board[nr * 8 + nc] {
                    if p.isWhite == byWhite && (p.kind == "r" || p.kind == "q") { return true }
                    break
                }
                nr += dr; nc += dc
            }
        }
        // Diagonal sliders
        let diag = [(-1,-1),(-1,1),(1,-1),(1,1)]
        for (dr, dc) in diag {
            var nr = r + dr, nc = c + dc
            while (0..<8).contains(nr), (0..<8).contains(nc) {
                if let p = state.board[nr * 8 + nc] {
                    if p.isWhite == byWhite && (p.kind == "b" || p.kind == "q") { return true }
                    break
                }
                nr += dr; nc += dc
            }
        }
        return false
    }

    private static func isKingInCheck(state: ChessState, whiteKing: Bool) -> Bool {
        guard let kingIdx = state.board.firstIndex(where: { $0?.isWhite == whiteKing && $0?.kind == "k" }) else {
            return true
        }
        return isSquareAttacked(state: state, sq: kingIdx, byWhite: !whiteKing)
    }

    private static func generateLegalMoves(state: ChessState) -> [Move] {
        var pseudo: [Move] = []
        let w = state.whiteToMove
        for idx in 0..<64 {
            guard let piece = state.board[idx], piece.isWhite == w else { continue }
            let r = idx / 8
            let c = idx % 8

            switch piece.kind {
            case "p":
                let dir = w ? -1 : 1
                let startRow = w ? 6 : 1
                let promoRow = w ? 0 : 7
                let oneStep = (r + dir) * 8 + c
                if (0..<8).contains(r + dir), state.board[oneStep] == nil {
                    if r + dir == promoRow {
                        for pChar: Character in ["q", "r", "b", "n"] {
                            pseudo.append(Move(from: idx, to: oneStep, promotion: pChar, isCapture: false, isEnPassant: false, isCastle: false))
                        }
                    } else {
                        pseudo.append(Move(from: idx, to: oneStep, promotion: nil, isCapture: false, isEnPassant: false, isCastle: false))
                        if r == startRow {
                            let twoStep = (r + 2 * dir) * 8 + c
                            if state.board[twoStep] == nil {
                                pseudo.append(Move(from: idx, to: twoStep, promotion: nil, isCapture: false, isEnPassant: false, isCastle: false))
                            }
                        }
                    }
                }
                for dc in [-1, 1] {
                    let nc = c + dc
                    let nr = r + dir
                    guard (0..<8).contains(nr), (0..<8).contains(nc) else { continue }
                    let target = nr * 8 + nc
                    if let occ = state.board[target], occ.isWhite != w {
                        if nr == promoRow {
                            for pChar: Character in ["q", "r", "b", "n"] {
                                pseudo.append(Move(from: idx, to: target, promotion: pChar, isCapture: true, isEnPassant: false, isCastle: false))
                            }
                        } else {
                            pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: true, isEnPassant: false, isCastle: false))
                        }
                    } else if target == state.enPassantSquare {
                        pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: true, isEnPassant: true, isCastle: false))
                    }
                }
            case "n":
                for (dr, dc) in [(-2,-1),(-2,1),(-1,-2),(-1,2),(1,-2),(1,2),(2,-1),(2,1)] {
                    let nr = r + dr, nc = c + dc
                    guard (0..<8).contains(nr), (0..<8).contains(nc) else { continue }
                    let target = nr * 8 + nc
                    if let occ = state.board[target] {
                        if occ.isWhite != w {
                            pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: true, isEnPassant: false, isCastle: false))
                        }
                    } else {
                        pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: false, isEnPassant: false, isCastle: false))
                    }
                }
            case "b", "r", "q":
                let dirs: [(Int, Int)]
                if piece.kind == "b" { dirs = [(-1,-1),(-1,1),(1,-1),(1,1)] }
                else if piece.kind == "r" { dirs = [(-1,0),(1,0),(0,-1),(0,1)] }
                else { dirs = [(-1,-1),(-1,1),(1,-1),(1,1),(-1,0),(1,0),(0,-1),(0,1)] }
                for (dr, dc) in dirs {
                    var nr = r + dr, nc = c + dc
                    while (0..<8).contains(nr), (0..<8).contains(nc) {
                        let target = nr * 8 + nc
                        if let occ = state.board[target] {
                            if occ.isWhite != w {
                                pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: true, isEnPassant: false, isCastle: false))
                            }
                            break
                        } else {
                            pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: false, isEnPassant: false, isCastle: false))
                        }
                        nr += dr; nc += dc
                    }
                }
            case "k":
                for dr in -1...1 {
                    for dc in -1...1 where dr != 0 || dc != 0 {
                        let nr = r + dr, nc = c + dc
                        guard (0..<8).contains(nr), (0..<8).contains(nc) else { continue }
                        let target = nr * 8 + nc
                        if let occ = state.board[target] {
                            if occ.isWhite != w {
                                pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: true, isEnPassant: false, isCastle: false))
                            }
                        } else {
                            pseudo.append(Move(from: idx, to: target, promotion: nil, isCapture: false, isEnPassant: false, isCastle: false))
                        }
                    }
                }
                if w && idx == 60 && !isSquareAttacked(state: state, sq: 60, byWhite: false) {
                    if state.castling.contains("K"), state.board[61] == nil, state.board[62] == nil,
                       !isSquareAttacked(state: state, sq: 61, byWhite: false),
                       !isSquareAttacked(state: state, sq: 62, byWhite: false) {
                        pseudo.append(Move(from: 60, to: 62, promotion: nil, isCapture: false, isEnPassant: false, isCastle: true))
                    }
                    if state.castling.contains("Q"), state.board[59] == nil, state.board[58] == nil, state.board[57] == nil,
                       !isSquareAttacked(state: state, sq: 59, byWhite: false),
                       !isSquareAttacked(state: state, sq: 58, byWhite: false) {
                        pseudo.append(Move(from: 60, to: 58, promotion: nil, isCapture: false, isEnPassant: false, isCastle: true))
                    }
                } else if !w && idx == 4 && !isSquareAttacked(state: state, sq: 4, byWhite: true) {
                    if state.castling.contains("k"), state.board[5] == nil, state.board[6] == nil,
                       !isSquareAttacked(state: state, sq: 5, byWhite: true),
                       !isSquareAttacked(state: state, sq: 6, byWhite: true) {
                        pseudo.append(Move(from: 4, to: 6, promotion: nil, isCapture: false, isEnPassant: false, isCastle: true))
                    }
                    if state.castling.contains("q"), state.board[3] == nil, state.board[2] == nil, state.board[1] == nil,
                       !isSquareAttacked(state: state, sq: 3, byWhite: true),
                       !isSquareAttacked(state: state, sq: 2, byWhite: true) {
                        pseudo.append(Move(from: 4, to: 2, promotion: nil, isCapture: false, isEnPassant: false, isCastle: true))
                    }
                }
            default:
                break
            }
        }

        return pseudo.filter { mv in
            let next = applyMove(state: state, move: mv)
            return !isKingInCheck(state: next, whiteKing: w)
        }
    }

    private static func applyMove(state: ChessState, move: Move) -> ChessState {
        var next = state
        guard let moving = next.board[move.from] else { return next }
        next.board[move.from] = nil
        if move.isEnPassant {
            let capIdx = (move.from / 8) * 8 + (move.to % 8)
            next.board[capIdx] = nil
        }
        next.board[move.to] = Piece(isWhite: moving.isWhite, kind: move.promotion ?? moving.kind)
        if move.isCastle {
            if move.to == 62 { next.board[61] = next.board[63]; next.board[63] = nil }
            else if move.to == 58 { next.board[59] = next.board[56]; next.board[56] = nil }
            else if move.to == 6 { next.board[5] = next.board[7]; next.board[7] = nil }
            else if move.to == 2 { next.board[3] = next.board[0]; next.board[0] = nil }
        }
        next.enPassantSquare = nil
        if moving.kind == "p" && abs(move.from / 8 - move.to / 8) == 2 {
            next.enPassantSquare = ((move.from / 8 + move.to / 8) / 2) * 8 + (move.from % 8)
        }
        next.whiteToMove = !state.whiteToMove
        next.halfmove = (moving.kind == "p" || move.isCapture) ? 0 : state.halfmove + 1
        if !state.whiteToMove { next.fullmove += 1 }
        return next
    }

    private static func toSan(state: ChessState, move: Move, nextState: ChessState, allLegal: [Move]) -> String {
        if move.isCastle {
            let base = (move.to % 8 == 6) ? "O-O" : "O-O-O"
            return isKingInCheck(state: nextState, whiteKing: nextState.whiteToMove) ? base + "+" : base
        }
        let moving = state.board[move.from]!
        let dest = squareName(move.to)
        var out = ""
        if moving.kind == "p" {
            if move.isCapture {
                out += "\(Character(UnicodeScalar(97 + (move.from % 8))!))x"
            }
            out += dest
            if let promo = move.promotion {
                out += "=\(promo.uppercased())"
            }
        } else {
            out += moving.kind.uppercased()
            let siblings = allLegal.filter {
                $0.from != move.from && $0.to == move.to && state.board[$0.from]?.kind == moving.kind
            }
            if !siblings.isEmpty {
                let sameFile = siblings.contains { $0.from % 8 == move.from % 8 }
                let sameRank = siblings.contains { $0.from / 8 == move.from / 8 }
                if !sameFile {
                    out += String(UnicodeScalar(97 + (move.from % 8))!)
                } else if !sameRank {
                    out += "\(8 - (move.from / 8))"
                } else {
                    out += squareName(move.from)
                }
            }
            if move.isCapture { out += "x" }
            out += dest
        }
        if isKingInCheck(state: nextState, whiteKing: nextState.whiteToMove) {
            let oppMoves = generateLegalMoves(state: nextState)
            out += oppMoves.isEmpty ? "#" : "+"
        }
        return out
    }

    private static func negamax(state: ChessState, depth: Int, alpha: Int, beta: Int, deadline: Date) -> Int {
        if Date() >= deadline || depth <= 0 {
            return staticEval(state: state)
        }
        let legal = generateLegalMoves(state: state)
        if legal.isEmpty {
            return isKingInCheck(state: state, whiteKing: state.whiteToMove) ? (-50_000 - depth) : 0
        }
        let ordered = legal.sorted { ($0.isCapture ? 1 : 0) > ($1.isCapture ? 1 : 0) }
        var a = alpha
        var best = -90_000
        for mv in ordered {
            let next = applyMove(state: state, move: mv)
            let score = -negamax(state: next, depth: depth - 1, alpha: -beta, beta: -a, deadline: deadline)
            if score > best { best = score }
            if score > a { a = score }
            if a >= beta { break }
        }
        return best
    }

    private static func staticEval(state: ChessState) -> Int {
        var score = 0
        for idx in 0..<64 {
            guard let p = state.board[idx] else { continue }
            let val: Int
            switch p.kind {
            case "p": val = 100
            case "n": val = 320
            case "b": val = 330
            case "r": val = 500
            case "q": val = 900
            case "k": val = 0
            default: val = 0
            }
            let r = idx / 8
            let c = idx % 8
            let centerBonus = (3...4).contains(r) && (3...4).contains(c) ? 18 : ((2...5).contains(r) && (2...5).contains(c) ? 7 : 0)
            let adv = p.isWhite ? (6 - r) : (r - 1)
            let pos = p.kind == "p" ? max(0, adv) * 8 + centerBonus : centerBonus
            score += p.isWhite ? (val + pos) : -(val + pos)
        }
        return state.whiteToMove ? score : -score
    }
}
