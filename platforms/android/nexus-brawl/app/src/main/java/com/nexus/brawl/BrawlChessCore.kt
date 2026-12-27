package com.nexus.brawl

import android.content.Context
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

data class ChessPiece(val color: Char, val type: Char)

data class ChessMove(
    val fr: Int,
    val fc: Int,
    val tr: Int,
    val tc: Int,
    val promo: Char? = null,
    val castle: Char? = null,
    val enPassant: Boolean = false
) {
    fun toUci(): String {
        val f1 = ('a'.code + fc).toChar()
        val r1 = ('8'.code - fr).toChar()
        val f2 = ('a'.code + tc).toChar()
        val r2 = ('8'.code - tr).toChar()
        return "$f1$r1$f2$r2${promo ?: ""}"
    }

    fun fromSquare(): String = "${('a'.code + fc).toChar()}${('8'.code - fr).toChar()}"
    fun toSquare(): String = "${('a'.code + tc).toChar()}${('8'.code - tr).toChar()}"
}

data class ChessGameState(
    val board: Array<Array<ChessPiece?>>,
    val turn: Char,
    val castlingK: Boolean,
    val castlingQ: Boolean,
    val castlingk: Boolean,
    val castlingq: Boolean,
    val epRow: Int,
    val epCol: Int,
    val halfMove: Int,
    val fullMove: Int
)

data class FenValidationResult(
    val valid: Boolean,
    val fen: String?,
    val turn: Char,
    val legalMovesCount: Int,
    val inCheck: Boolean,
    val state: ChessGameState?,
    val reason: String?
)

/**
 * Pure Kotlin NEXORA Shared Chess Core + 25 Bot Catalog + FEN Legality Validator + Local Minimax Fallback.
 * Mirrors `shared/chessRules.ts`, `shared/chessBotCatalog.ts`, and `src/engine/fenValidator.ts`.
 */
object BrawlChessCore {

    private val PIECE_VALUES = mapOf(
        'p' to 100,
        'n' to 320,
        'b' to 330,
        'r' to 500,
        'q' to 900,
        'k' to 20000
    )

    // Standard lightweight piece-square tables (White perspective, row 0 = rank 8).
    private val PST_PAWN = intArrayOf(
        0,  0,  0,  0,  0,  0,  0,  0,
       50, 50, 50, 50, 50, 50, 50, 50,
       10, 10, 20, 30, 30, 20, 10, 10,
        5,  5, 10, 25, 25, 10,  5,  5,
        0,  0,  0, 20, 20,  0,  0,  0,
        5, -5,-10,  0,  0,-10, -5,  5,
        5, 10, 10,-20,-20, 10, 10,  5,
        0,  0,  0,  0,  0,  0,  0,  0
    )
    private val PST_KNIGHT = intArrayOf(
      -50,-40,-30,-30,-30,-30,-40,-50,
      -40,-20,  0,  0,  0,  0,-20,-40,
      -30,  0, 10, 15, 15, 10,  0,-30,
      -30,  5, 15, 20, 20, 15,  5,-30,
      -30,  0, 15, 20, 20, 15,  0,-30,
      -30,  5, 10, 15, 15, 10,  5,-30,
      -40,-20,  0,  5,  5,  0,-20,-40,
      -50,-40,-30,-30,-30,-30,-40,-50
    )
    private val PST_BISHOP = intArrayOf(
      -20,-10,-10,-10,-10,-10,-10,-20,
      -10,  0,  0,  0,  0,  0,  0,-10,
      -10,  0,  5, 10, 10,  5,  0,-10,
      -10,  5,  5, 10, 10,  5,  5,-10,
      -10,  0, 10, 10, 10, 10,  0,-10,
      -10, 10, 10, 10, 10, 10, 10,-10,
      -10,  5,  0,  0,  0,  0,  5,-10,
      -20,-10,-10,-10,-10,-10,-10,-20
    )
    private val PST_ROOK = intArrayOf(
        0,  0,  0,  0,  0,  0,  0,  0,
        5, 10, 10, 10, 10, 10, 10,  5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
        0,  0,  0,  5,  5,  0,  0,  0
    )
    private val PST_QUEEN = intArrayOf(
      -20,-10,-10, -5, -5,-10,-10,-20,
      -10,  0,  0,  0,  0,  0,  0,-10,
      -10,  0,  5,  5,  5,  5,  0,-10,
       -5,  0,  5,  5,  5,  5,  0, -5,
        0,  0,  5,  5,  5,  5,  0, -5,
      -10,  5,  5,  5,  5,  5,  0,-10,
      -10,  0,  5,  0,  0,  0,  0,-10,
      -20,-10,-10, -5, -5,-10,-10,-20
    )
    private val PST_KING_MID = intArrayOf(
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -20,-30,-30,-40,-40,-30,-30,-20,
      -10,-20,-20,-20,-20,-20,-20,-10,
       20, 20,  0,  0,  0,  0, 20, 20,
       20, 30, 10,  0,  0, 10, 30, 20
    )

    val DEFAULT_BOTS: List<BrawlBotInfo> = listOf(
        BrawlBotInfo("bot_rookie_400", "THE ROOKIE", 400, "Casual"),
        BrawlBotInfo("bot_brie_520", "Brie Spark", 520, "Aggressive"),
        BrawlBotInfo("bot_milo_620", "Milo Drift", 620, "Tactical"),
        BrawlBotInfo("bot_tara_700", "Tara Bloom", 700, "Solid"),
        BrawlBotInfo("bot_oscar_800", "Oscar Shield", 800, "Solid"),
        BrawlBotInfo("bot_nyx_900", "Nyx Ember", 900, "Gambiteer"),
        BrawlBotInfo("bot_knox_1000", "Knox Bastion", 1000, "Positional"),
        BrawlBotInfo("bot_tactician_1150", "THE TACTICIAN", 1150, "Tactical"),
        BrawlBotInfo("bot_vera_1280", "Vera Vale", 1280, "Endgame Mastery"),
        BrawlBotInfo("bot_ryder_1400", "Ryder Storm", 1400, "Aggressive"),
        BrawlBotInfo("bot_iris_1520", "Iris Solis", 1520, "Positional"),
        BrawlBotInfo("bot_dante_1660", "Dante Vex", 1660, "Gambiteer"),
        BrawlBotInfo("bot_strategist_1800", "THE STRATEGIST", 1800, "Solid"),
        BrawlBotInfo("bot_hunter_1950", "THE HUNTER", 1950, "Aggressive"),
        BrawlBotInfo("bot_orion_2060", "Orion Flux", 2060, "Hypermodern"),
        BrawlBotInfo("bot_korsakov_2200", "V. Korsakov", 2200, "Positional"),
        BrawlBotInfo("bot_aria_2340", "Aria Chen", 2340, "Tactical"),
        BrawlBotInfo("bot_viktor_2460", "Viktor Novak", 2460, "Aggressive"),
        BrawlBotInfo("bot_elena_2600", "Elena Vance", 2600, "Endgame Mastery"),
        BrawlBotInfo("bot_grandmaster_2760", "THE GRANDMASTER", 2760, "Solid"),
        BrawlBotInfo("bot_chronos_2950", "Chronos Engine", 2950, "Tactical"),
        BrawlBotInfo("bot_aegis_3120", "Aegis Sentinel", 3120, "Solid"),
        BrawlBotInfo("bot_nexus_prime_3200", "NEXORA PRIME", 3200, "Hypermodern"),
        BrawlBotInfo("bot_void_king_3500", "THE VOID KING", 3500, "Omniscient"),
        BrawlBotInfo("bot_infinit", "∞ INFINIT", 0, "ULTIMATE", isInfinit = true)
    )

    @Volatile
    private var cachedAssetBots: List<BrawlBotInfo>? = null

    fun loadBotsFromAssets(context: Context): List<BrawlBotInfo> {
        cachedAssetBots?.let { return it }
        val loaded = try {
            val raw = context.applicationContext.assets.open("brawl/bots.json").bufferedReader().use { it.readText() }
            val json = JSONObject(raw)
            val arr = json.optJSONArray("bots") ?: return DEFAULT_BOTS
            val out = mutableListOf<BrawlBotInfo>()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    BrawlBotInfo(
                        id = o.optString("id"),
                        name = o.optString("name"),
                        elo = o.optInt("rating", 1800),
                        style = o.optString("style", "Solid"),
                        tier = o.optString("tier", "Advanced"),
                        isInfinit = o.optBoolean("isInfinit", false)
                    )
                )
            }
            if (out.size >= 10) out else DEFAULT_BOTS
        } catch (_: Exception) {
            DEFAULT_BOTS
        }
        if (loaded !== DEFAULT_BOTS) {
            cachedAssetBots = loaded
        }
        return loaded
    }

    fun visualGridToFen(
        grid: Array<CharArray>,
        orientation: Char,
        turn: Char
    ): String {
        val sb = StringBuilder()
        for (r in 0 until 8) {
            val vr = if (orientation == 'w') r else 7 - r
            var empty = 0
            for (c in 0 until 8) {
                val vc = if (orientation == 'w') c else 7 - c
                val ch = grid[vr][vc]
                if (ch == '.') {
                    empty++
                } else {
                    if (empty > 0) {
                        sb.append(empty)
                        empty = 0
                    }
                    sb.append(ch)
                }
            }
            if (empty > 0) sb.append(empty)
            if (r < 7) sb.append('/')
        }
        return "$sb $turn - - 0 1"
    }

    fun validateFen(rawFen: String): FenValidationResult {
        val trimmed = rawFen.trim()
        val parts = trimmed.split(Regex("\\s+"))
        if (parts.isEmpty() || parts[0].isEmpty()) {
            return FenValidationResult(false, null, 'w', 0, false, null, "Empty FEN string.")
        }

        val ranks = parts[0].split('/')
        if (ranks.size != 8) {
            return FenValidationResult(false, null, 'w', 0, false, null, "FEN must contain 8 ranks.")
        }

        val board = Array(8) { arrayOfNulls<ChessPiece>(8) }
        var wKings = 0
        var bKings = 0
        var wKingR = -1
        var wKingC = -1
        var bKingR = -1
        var bKingC = -1
        var totalPieces = 0

        for (r in 0 until 8) {
            var c = 0
            for (ch in ranks[r]) {
                if (ch in '1'..'8') {
                    c += ch - '0'
                } else {
                    val lower = ch.lowercaseChar()
                    if (lower !in "pnbrqk" || c >= 8) {
                        return FenValidationResult(false, null, 'w', 0, false, null, "Invalid piece character in FEN.")
                    }
                    if (lower == 'p' && (r == 0 || r == 7)) {
                        return FenValidationResult(false, null, 'w', 0, false, null, "Pawn cannot be on rank 1 or 8.")
                    }
                    val color = if (ch.isUpperCase()) 'w' else 'b'
                    if (lower == 'k') {
                        if (color == 'w') { wKings++; wKingR = r; wKingC = c }
                        else { bKings++; bKingR = r; bKingC = c }
                    }
                    board[r][c] = ChessPiece(color, lower)
                    totalPieces++
                    c++
                }
            }
            if (c != 8) {
                return FenValidationResult(false, null, 'w', 0, false, null, "Rank ${8 - r} does not sum to 8 files.")
            }
        }

        if (wKings != 1 || bKings != 1) {
            return FenValidationResult(false, null, 'w', 0, false, null, "Position must have exactly 1 White King and 1 Black King.")
        }
        if (abs(wKingR - bKingR) <= 1 && abs(wKingC - bKingC) <= 1) {
            return FenValidationResult(false, null, 'w', 0, false, null, "Kings cannot stand on adjacent squares.")
        }
        if (totalPieces < 2) {
            return FenValidationResult(false, null, 'w', 0, false, null, "Too few pieces.")
        }

        val turn = if (parts.getOrNull(1) == "b") 'b' else 'w'
        val castlingRaw = parts.getOrNull(2) ?: "-"
        val epRaw = parts.getOrNull(3) ?: "-"
        var epRow = -1
        var epCol = -1
        if (epRaw != "-" && epRaw.length == 2 && epRaw[0] in 'a'..'h' && epRaw[1] in '1'..'8') {
            epCol = epRaw[0] - 'a'
            epRow = '8' - epRaw[1]
        }

        val state = ChessGameState(
            board = board,
            turn = turn,
            castlingK = castlingRaw.contains('K') && board[7][4]?.type == 'k' && board[7][7]?.type == 'r',
            castlingQ = castlingRaw.contains('Q') && board[7][4]?.type == 'k' && board[7][0]?.type == 'r',
            castlingk = castlingRaw.contains('k') && board[0][4]?.type == 'k' && board[0][7]?.type == 'r',
            castlingq = castlingRaw.contains('q') && board[0][4]?.type == 'k' && board[0][0]?.type == 'r',
            epRow = epRow,
            epCol = epCol,
            halfMove = parts.getOrNull(4)?.toIntOrNull()?.coerceAtLeast(0) ?: 0,
            fullMove = parts.getOrNull(5)?.toIntOrNull()?.coerceAtLeast(1) ?: 1
        )

        val opp = if (turn == 'w') 'b' else 'w'
        if (isInCheck(state.board, opp)) {
            return FenValidationResult(false, null, turn, 0, false, null, "Side not to move cannot already be in check.")
        }

        val legal = generateLegalMoves(state)
        val inCheck = isInCheck(state.board, turn)
        val normalizedCastles = buildString {
            if (state.castlingK) append('K')
            if (state.castlingQ) append('Q')
            if (state.castlingk) append('k')
            if (state.castlingq) append('q')
        }.ifEmpty { "-" }
        val normalizedEp = if (epRow >= 0 && epCol >= 0) "${('a'.code + epCol).toChar()}${('8'.code - epRow).toChar()}" else "-"
        val cleanFen = "${parts[0]} $turn $normalizedCastles $normalizedEp ${state.halfMove} ${state.fullMove}"

        return FenValidationResult(true, cleanFen, turn, legal.size, inCheck, state, null)
    }

    /**
     * Rewrites the active side-to-move in a FEN string (clearing en passant when side changes)
     * and validates the resulting position so manual White/Black toggles stay strictly legal.
     */
    fun withTurn(fen: String, turn: Char): String? {
        val target = if (turn == 'b') 'b' else 'w'
        val parts = fen.trim().split(Regex("\\s+")).toMutableList()
        if (parts.isEmpty() || parts[0].isBlank()) return null
        while (parts.size < 6) {
            parts.add(
                when (parts.size) {
                    1 -> target.toString()
                    2 -> "-"
                    3 -> "-"
                    4 -> "0"
                    else -> "1"
                }
            )
        }
        val prevTurn = if (parts[1] == "b") 'b' else 'w'
        parts[1] = target.toString()
        if (prevTurn != target) {
            parts[3] = "-"
        }
        val candidate = parts.take(6).joinToString(" ")
        val check = validateFen(candidate)
        return if (check.valid) check.fen else null
    }

    fun generateLegalMoves(state: ChessGameState): List<ChessMove> {
        val pseudo = mutableListOf<ChessMove>()
        val side = state.turn
        val opp = if (side == 'w') 'b' else 'w'

        for (r in 0 until 8) {
            for (c in 0 until 8) {
                val p = state.board[r][c] ?: continue
                if (p.color != side) continue
                when (p.type) {
                    'p' -> {
                        val dir = if (side == 'w') -1 else 1
                        val startRow = if (side == 'w') 6 else 1
                        val promoRow = if (side == 'w') 0 else 7
                        val nr = r + dir
                        if (nr in 0..7 && state.board[nr][c] == null) {
                            if (nr == promoRow) {
                                for (pr in charArrayOf('q', 'r', 'b', 'n')) {
                                    pseudo.add(ChessMove(r, c, nr, c, promo = pr))
                                }
                            } else {
                                pseudo.add(ChessMove(r, c, nr, c))
                                if (r == startRow && state.board[r + dir * 2][c] == null) {
                                    pseudo.add(ChessMove(r, c, r + dir * 2, c))
                                }
                            }
                        }
                        for (dc in intArrayOf(-1, 1)) {
                            val nc = c + dc
                            if (nr in 0..7 && nc in 0..7) {
                                val target = state.board[nr][nc]
                                if (target != null && target.color == opp) {
                                    if (nr == promoRow) {
                                        for (pr in charArrayOf('q', 'r', 'b', 'n')) {
                                            pseudo.add(ChessMove(r, c, nr, nc, promo = pr))
                                        }
                                    } else {
                                        pseudo.add(ChessMove(r, c, nr, nc))
                                    }
                                } else if (nr == state.epRow && nc == state.epCol) {
                                    pseudo.add(ChessMove(r, c, nr, nc, enPassant = true))
                                }
                            }
                        }
                    }
                    'n' -> {
                        val jumps = arrayOf(
                            intArrayOf(-2, -1), intArrayOf(-2, 1), intArrayOf(-1, -2), intArrayOf(-1, 2),
                            intArrayOf(1, -2), intArrayOf(1, 2), intArrayOf(2, -1), intArrayOf(2, 1)
                        )
                        for (j in jumps) {
                            val nr = r + j[0]; val nc = c + j[1]
                            if (nr in 0..7 && nc in 0..7 && state.board[nr][nc]?.color != side) {
                                pseudo.add(ChessMove(r, c, nr, nc))
                            }
                        }
                    }
                    'b', 'r', 'q' -> {
                        val dirs = mutableListOf<IntArray>()
                        if (p.type != 'r') {
                            dirs.add(intArrayOf(-1, -1)); dirs.add(intArrayOf(-1, 1))
                            dirs.add(intArrayOf(1, -1)); dirs.add(intArrayOf(1, 1))
                        }
                        if (p.type != 'b') {
                            dirs.add(intArrayOf(-1, 0)); dirs.add(intArrayOf(1, 0))
                            dirs.add(intArrayOf(0, -1)); dirs.add(intArrayOf(0, 1))
                        }
                        for (d in dirs) {
                            var nr = r + d[0]; var nc = c + d[1]
                            while (nr in 0..7 && nc in 0..7) {
                                val t = state.board[nr][nc]
                                if (t == null) {
                                    pseudo.add(ChessMove(r, c, nr, nc))
                                } else {
                                    if (t.color == opp) pseudo.add(ChessMove(r, c, nr, nc))
                                    break
                                }
                                nr += d[0]; nc += d[1]
                            }
                        }
                    }
                    'k' -> {
                        for (dr in -1..1) {
                            for (dc in -1..1) {
                                if (dr == 0 && dc == 0) continue
                                val nr = r + dr; val nc = c + dc
                                if (nr in 0..7 && nc in 0..7 && state.board[nr][nc]?.color != side) {
                                    pseudo.add(ChessMove(r, c, nr, nc))
                                }
                            }
                        }
                        if (side == 'w' && r == 7 && c == 4 && !isInCheck(state.board, 'w')) {
                            if (state.castlingK && state.board[7][5] == null && state.board[7][6] == null &&
                                !isSquareAttacked(state.board, 7, 5, 'b') && !isSquareAttacked(state.board, 7, 6, 'b')
                            ) {
                                pseudo.add(ChessMove(7, 4, 7, 6, castle = 'K'))
                            }
                            if (state.castlingQ && state.board[7][3] == null && state.board[7][2] == null && state.board[7][1] == null &&
                                !isSquareAttacked(state.board, 7, 3, 'b') && !isSquareAttacked(state.board, 7, 2, 'b')
                            ) {
                                pseudo.add(ChessMove(7, 4, 7, 2, castle = 'Q'))
                            }
                        }
                        if (side == 'b' && r == 0 && c == 4 && !isInCheck(state.board, 'b')) {
                            if (state.castlingk && state.board[0][5] == null && state.board[0][6] == null &&
                                !isSquareAttacked(state.board, 0, 5, 'w') && !isSquareAttacked(state.board, 0, 6, 'w')
                            ) {
                                pseudo.add(ChessMove(0, 4, 0, 6, castle = 'K'))
                            }
                            if (state.castlingq && state.board[0][3] == null && state.board[0][2] == null && state.board[0][1] == null &&
                                !isSquareAttacked(state.board, 0, 3, 'w') && !isSquareAttacked(state.board, 0, 2, 'w')
                            ) {
                                pseudo.add(ChessMove(0, 4, 0, 2, castle = 'Q'))
                            }
                        }
                    }
                }
            }
        }

        return pseudo.filter { m ->
            val next = applyMove(state, m)
            !isInCheck(next.board, side)
        }
    }

    fun applyMove(state: ChessGameState, m: ChessMove): ChessGameState {
        val nextBoard = Array(8) { r -> Array(8) { c -> state.board[r][c] } }
        val moving = nextBoard[m.fr][m.fc] ?: return state
        val isCapture = m.enPassant || nextBoard[m.tr][m.tc] != null
        nextBoard[m.fr][m.fc] = null
        nextBoard[m.tr][m.tc] = if (m.promo != null) ChessPiece(moving.color, m.promo) else moving

        if (m.enPassant) {
            nextBoard[m.fr][m.tc] = null
        }
        if (m.castle == 'K') {
            nextBoard[m.fr][5] = nextBoard[m.fr][7]
            nextBoard[m.fr][7] = null
        } else if (m.castle == 'Q') {
            nextBoard[m.fr][3] = nextBoard[m.fr][0]
            nextBoard[m.fr][0] = null
        }

        var cK = state.castlingK
        var cQ = state.castlingQ
        var ck = state.castlingk
        var cq = state.castlingq
        if (moving.type == 'k') {
            if (moving.color == 'w') { cK = false; cQ = false } else { ck = false; cq = false }
        }
        if (m.fr == 7 && m.fc == 7 || m.tr == 7 && m.tc == 7) cK = false
        if (m.fr == 7 && m.fc == 0 || m.tr == 7 && m.tc == 0) cQ = false
        if (m.fr == 0 && m.fc == 7 || m.tr == 0 && m.tc == 7) ck = false
        if (m.fr == 0 && m.fc == 0 || m.tr == 0 && m.tc == 0) cq = false

        var epR = -1
        var epC = -1
        if (moving.type == 'p' && abs(m.tr - m.fr) == 2) {
            epR = (m.fr + m.tr) / 2
            epC = m.fc
        }

        val nextTurn = if (state.turn == 'w') 'b' else 'w'
        return ChessGameState(
            board = nextBoard,
            turn = nextTurn,
            castlingK = cK,
            castlingQ = cQ,
            castlingk = ck,
            castlingq = cq,
            epRow = epR,
            epCol = epC,
            halfMove = if (moving.type == 'p' || isCapture) 0 else state.halfMove + 1,
            fullMove = state.fullMove + if (state.turn == 'b') 1 else 0
        )
    }

    fun toSan(state: ChessGameState, m: ChessMove, nextState: ChessGameState, allLegal: List<ChessMove>): String {
        if (m.castle == 'K') {
            val chk = if (isInCheck(nextState.board, nextState.turn)) {
                if (generateLegalMoves(nextState).isEmpty()) "#" else "+"
            } else ""
            return "O-O$chk"
        }
        if (m.castle == 'Q') {
            val chk = if (isInCheck(nextState.board, nextState.turn)) {
                if (generateLegalMoves(nextState).isEmpty()) "#" else "+"
            } else ""
            return "O-O-O$chk"
        }
        val piece = state.board[m.fr][m.fc] ?: return m.toUci()
        val isCapture = m.enPassant || state.board[m.tr][m.tc] != null
        val sb = StringBuilder()
        if (piece.type != 'p') {
            sb.append(piece.type.uppercaseChar())
            val sameTypeMoves = allLegal.filter {
                it != m && it.tr == m.tr && it.tc == m.tc &&
                    state.board[it.fr][it.fc]?.type == piece.type
            }
            if (sameTypeMoves.isNotEmpty()) {
                val sameFile = sameTypeMoves.any { it.fc == m.fc }
                val sameRank = sameTypeMoves.any { it.fr == m.fr }
                if (!sameFile) sb.append(('a'.code + m.fc).toChar())
                else if (!sameRank) sb.append(('8'.code - m.fr).toChar())
                else {
                    sb.append(('a'.code + m.fc).toChar())
                    sb.append(('8'.code - m.fr).toChar())
                }
            }
        } else if (isCapture) {
            sb.append(('a'.code + m.fc).toChar())
        }
        if (isCapture) sb.append('x')
        sb.append(m.toSquare())
        if (m.promo != null) sb.append('=').append(m.promo.uppercaseChar())
        if (isInCheck(nextState.board, nextState.turn)) {
            sb.append(if (generateLegalMoves(nextState).isEmpty()) '#' else '+')
        }
        return sb.toString()
    }

    fun isInCheck(board: Array<Array<ChessPiece?>>, side: Char): Boolean {
        val opp = if (side == 'w') 'b' else 'w'
        for (r in 0 until 8) {
            for (c in 0 until 8) {
                val p = board[r][c]
                if (p != null && p.color == side && p.type == 'k') {
                    return isSquareAttacked(board, r, c, opp)
                }
            }
        }
        return false
    }

    fun isSquareAttacked(board: Array<Array<ChessPiece?>>, r: Int, c: Int, byColor: Char): Boolean {
        val pawnDir = if (byColor == 'w') 1 else -1
        for (dc in intArrayOf(-1, 1)) {
            val pr = r + pawnDir; val pc = c + dc
            if (pr in 0..7 && pc in 0..7) {
                val p = board[pr][pc]
                if (p != null && p.color == byColor && p.type == 'p') return true
            }
        }
        val jumps = arrayOf(
            intArrayOf(-2, -1), intArrayOf(-2, 1), intArrayOf(-1, -2), intArrayOf(-1, 2),
            intArrayOf(1, -2), intArrayOf(1, 2), intArrayOf(2, -1), intArrayOf(2, 1)
        )
        for (j in jumps) {
            val nr = r + j[0]; val nc = c + j[1]
            if (nr in 0..7 && nc in 0..7) {
                val p = board[nr][nc]
                if (p != null && p.color == byColor && p.type == 'n') return true
            }
        }
        for (dr in -1..1) {
            for (dc in -1..1) {
                if (dr == 0 && dc == 0) continue
                val nr = r + dr; val nc = c + dc
                if (nr in 0..7 && nc in 0..7) {
                    val p = board[nr][nc]
                    if (p != null && p.color == byColor && p.type == 'k') return true
                }
            }
        }
        val diagDirs = arrayOf(intArrayOf(-1, -1), intArrayOf(-1, 1), intArrayOf(1, -1), intArrayOf(1, 1))
        for (d in diagDirs) {
            var nr = r + d[0]; var nc = c + d[1]
            while (nr in 0..7 && nc in 0..7) {
                val p = board[nr][nc]
                if (p != null) {
                    if (p.color == byColor && (p.type == 'b' || p.type == 'q')) return true
                    break
                }
                nr += d[0]; nc += d[1]
            }
        }
        val orthoDirs = arrayOf(intArrayOf(-1, 0), intArrayOf(1, 0), intArrayOf(0, -1), intArrayOf(0, 1))
        for (d in orthoDirs) {
            var nr = r + d[0]; var nc = c + d[1]
            while (nr in 0..7 && nc in 0..7) {
                val p = board[nr][nc]
                if (p != null) {
                    if (p.color == byColor && (p.type == 'r' || p.type == 'q')) return true
                    break
                }
                nr += d[0]; nc += d[1]
            }
        }
        return false
    }

    /**
     * Fast on-device native Kotlin alpha-beta search (used cleanly offline when Stockfish WASM isn't ready).
     */
    fun evaluateLocally(
        fen: String,
        bot: BrawlBotInfo,
        personality: String
    ): BrawlSuggestion? {
        val started = System.currentTimeMillis()
        val valRes = validateFen(fen)
        val state = valRes.state ?: return null
        val legal = generateLegalMoves(state)
        if (legal.isEmpty()) return null

        val searchDepth = when {
            bot.isInfinit || bot.elo >= 2200 -> 3
            bot.elo < 800 -> 1
            else -> 2
        }

        val nodeCounter = IntArray(1)
        val maxNodes = when {
            bot.isInfinit || bot.elo >= 2200 -> 24000
            bot.elo < 800 -> 4000
            else -> 12000
        }

        val orderedRoot = legal.sortedByDescending { moveOrderScore(state, it) }
        val scoredMoves = orderedRoot.map { m ->
            val next = applyMove(state, m)
            val baseScore = if (searchDepth <= 1 || nodeCounter[0] >= maxNodes) {
                -staticEval(next)
            } else {
                -alphaBeta(next, searchDepth - 1, -999999, 999999, nodeCounter, maxNodes)
            }
            val bonus = personalityBonus(state, m, personality)
            Triple(m, baseScore + bonus, next)
        }.sortedByDescending { it.second }

        val top3 = scoredMoves.take(3).map { (m, score, next) ->
            val san = toSan(state, m, next, legal)
            val cpWhite = if (state.turn == 'w') score else -score
            val evalStr = formatEvalLabel(cpWhite)
            CandidateMove(
                uci = m.toUci(),
                san = san,
                from = m.fromSquare(),
                to = m.toSquare(),
                evalLabel = evalStr,
                pvSan = listOf(san)
            )
        }

        val chosen = when {
            bot.isInfinit || bot.elo >= 1800 || scoredMoves.size == 1 -> scoredMoves.first()
            else -> {
                val band = when {
                    bot.elo < 700 -> min(5, scoredMoves.size)
                    bot.elo < 1100 -> min(3, scoredMoves.size)
                    bot.elo < 1500 -> min(2, scoredMoves.size)
                    else -> 1
                }
                val bestScore = scoredMoves.first().second
                val maxDrop = when {
                    bot.elo < 700 -> 260
                    bot.elo < 1100 -> 140
                    bot.elo < 1500 -> 70
                    else -> 0
                }
                val candidates = scoredMoves.take(band).filter { (bestScore - it.second) <= maxDrop }
                if (candidates.size <= 1) {
                    scoredMoves.first()
                } else {
                    val seed = (fen.substringBefore(" ").hashCode() xor bot.id.hashCode()) and Int.MAX_VALUE
                    candidates[seed % candidates.size]
                }
            }
        }
        val san = toSan(state, chosen.first, chosen.third, legal)
        val cpWhite = if (state.turn == 'w') chosen.second else -chosen.second
        val evalStr = formatEvalLabel(cpWhite)

        return BrawlSuggestion(
            uci = chosen.first.toUci(),
            san = san,
            from = chosen.first.fromSquare(),
            to = chosen.first.toSquare(),
            evaluationText = evalStr,
            depth = searchDepth,
            computeMs = max(1L, System.currentTimeMillis() - started).toInt(),
            engineSource = "android-kotlin-local",
            explanation = "$san evaluated on-device (depth $searchDepth · ${bot.name}).",
            pvSan = listOf(san),
            topMoves = top3,
            legalMovesCount = legal.size
        )
    }

    private fun moveOrderScore(state: ChessGameState, m: ChessMove): Int {
        val attacker = state.board[m.fr][m.fc]
        val victim = if (m.enPassant) ChessPiece('p', 'p') else state.board[m.tr][m.tc]
        var s = 0
        if (victim != null) {
            val vVal = PIECE_VALUES[victim.type] ?: 100
            val aVal = attacker?.let { PIECE_VALUES[it.type] } ?: 100
            s += 10 * vVal - aVal
        }
        if (m.promo != null) s += (PIECE_VALUES[m.promo] ?: 800) + 200
        if (m.castle != null) s += 160
        if (m.tr in 2..5 && m.tc in 2..5) s += 18
        return s
    }

    private fun alphaBeta(
        state: ChessGameState,
        depth: Int,
        alpha: Int,
        beta: Int,
        nodeCounter: IntArray,
        maxNodes: Int
    ): Int {
        nodeCounter[0]++
        val legal = generateLegalMoves(state)
        if (legal.isEmpty()) {
            return if (isInCheck(state.board, state.turn)) -50000 - depth else 0
        }
        if (depth <= 0 || nodeCounter[0] >= maxNodes) return staticEval(state)

        var a = alpha
        val ordered = legal.sortedByDescending { moveOrderScore(state, it) }

        for (m in ordered) {
            val next = applyMove(state, m)
            val score = -alphaBeta(next, depth - 1, -beta, -a, nodeCounter, maxNodes)
            if (score >= beta) return beta
            if (score > a) a = score
        }
        return a
    }

    private fun staticEval(state: ChessGameState): Int {
        var score = 0
        for (r in 0 until 8) {
            for (c in 0 until 8) {
                val p = state.board[r][c] ?: continue
                val sqIdx = (if (p.color == 'w') r else 7 - r) * 8 + c
                val pstBonus = when (p.type) {
                    'p' -> PST_PAWN[sqIdx]
                    'n' -> PST_KNIGHT[sqIdx]
                    'b' -> PST_BISHOP[sqIdx]
                    'r' -> PST_ROOK[sqIdx]
                    'q' -> PST_QUEEN[sqIdx]
                    'k' -> PST_KING_MID[sqIdx]
                    else -> 0
                }
                val v = (PIECE_VALUES[p.type] ?: 0) + pstBonus
                score += if (p.color == 'w') v else -v
            }
        }
        return if (state.turn == 'w') score else -score
    }

    private fun personalityBonus(state: ChessGameState, m: ChessMove, personality: String): Int {
        var b = 0
        val cap = state.board[m.tr][m.tc] != null || m.enPassant
        when (personality) {
            "aggressive", "tactical" -> {
                if (cap) b += 28
                if (m.tr in 2..5 && m.tc in 2..5) b += 14
            }
            "defensive" -> {
                if (m.castle != null) b += 40
            }
            "positional" -> {
                if (m.tr in 2..5 && m.tc in 2..5) b += 22
            }
        }
        return b
    }

    private fun formatEvalLabel(cpWhite: Int): String {
        if (abs(cpWhite) > 40000) {
            return if (cpWhite > 0) "+M1" else "-M1"
        }
        val pawns = cpWhite / 100.0
        return String.format(Locale.US, if (pawns >= 0) "+%.2f" else "%.2f", pawns)
    }

    fun pieceDisplayName(type: Char): String = when (type.lowercaseChar()) {
        'p' -> "Pawn"
        'n' -> "Knight"
        'b' -> "Bishop"
        'r' -> "Rook"
        'q' -> "Queen"
        'k' -> "King"
        else -> "Piece"
    }

    fun pieceUnicodeSymbol(color: Char, type: Char): String {
        val white = color == 'w'
        return when (type.lowercaseChar()) {
            'k' -> if (white) "♔" else "♚"
            'q' -> if (white) "♕" else "♛"
            'r' -> if (white) "♖" else "♜"
            'b' -> if (white) "♗" else "♝"
            'n' -> if (white) "♘" else "♞"
            'p' -> if (white) "♙" else "♟"
            else -> ""
        }
    }

    /**
     * Enriches any legal engine recommendation with accurate, non-fabricated WHICH PIECE? metadata:
     * piece name, Unicode symbol, category (Attacking / Defensive / Tactical / Strategic), and consequence.
     */
    fun enrichSuggestion(fen: String, raw: BrawlSuggestion, bot: BrawlBotInfo): BrawlSuggestion {
        val valRes = validateFen(fen)
        val state = valRes.state ?: return raw
        val legal = generateLegalMoves(state)
        val matched = legal.firstOrNull {
            it.toUci().equals(raw.uci, ignoreCase = true) ||
                (it.fromSquare().equals(raw.from, ignoreCase = true) && it.toSquare().equals(raw.to, ignoreCase = true))
        } ?: return raw

        val piece = state.board[matched.fr][matched.fc] ?: return raw
        val opp = if (piece.color == 'w') 'b' else 'w'
        val target = if (matched.enPassant) ChessPiece(opp, 'p') else state.board[matched.tr][matched.tc]
        val wasInCheck = isInCheck(state.board, piece.color)
        val wasAttacked = isSquareAttacked(state.board, matched.fr, matched.fc, opp)
        val next = applyMove(state, matched)
        val givesCheck = isInCheck(next.board, opp)
        val oppLegalCount = if (givesCheck) generateLegalMoves(next).size else -1
        val isMate = givesCheck && oppLegalCount == 0
        val landsOnCenter = matched.tr in 2..5 && matched.tc in 2..5
        val fromBackRank = (piece.color == 'w' && matched.fr == 7) || (piece.color == 'b' && matched.fr == 0)
        val isDevelopment = fromBackRank && (piece.type == 'n' || piece.type == 'b')

        val myValue = PIECE_VALUES[piece.type] ?: 0
        val attacksHigherValue = run {
            var foundThreat = false
            val nextLegal = generateLegalMoves(next.copy(turn = piece.color))
            for (nm in nextLegal) {
                if (nm.fr == matched.tr && nm.fc == matched.tc) {
                    val victim = next.board[nm.tr][nm.tc]
                    if (victim != null && victim.color == opp && (PIECE_VALUES[victim.type] ?: 0) >= myValue) {
                        foundThreat = true
                        break
                    }
                }
            }
            foundThreat
        }

        val category = when {
            isMate || givesCheck || target != null -> "Attacking"
            wasInCheck || matched.castle != null || (wasAttacked && !isSquareAttacked(next.board, matched.tr, matched.tc, opp)) -> "Defensive"
            matched.promo != null || matched.enPassant || attacksHigherValue -> "Tactical"
            else -> "Strategic"
        }

        val pName = pieceDisplayName(piece.type)
        val pSym = pieceUnicodeSymbol(piece.color, piece.type)
        val pvTail = if (raw.pvSan.size > 1) " Next line: ${raw.pvSan.take(3).joinToString(" ")}." else ""

        val consequence = when {
            isMate -> "Delivers immediate checkmate with $pName on ${matched.toSquare()}."
            givesCheck -> "Checks the opponent king, forcing a defensive reply.$pvTail"
            target != null && matched.promo != null -> "Captures ${pieceDisplayName(target.type).lowercase()} and promotes to ${pieceDisplayName(matched.promo).lowercase()}.$pvTail"
            matched.promo != null -> "Promotes pawn to ${pieceDisplayName(matched.promo).lowercase()}, gaining decisive material.$pvTail"
            target != null -> "Captures opponent ${pieceDisplayName(target.type).lowercase()} on ${matched.toSquare()}.$pvTail"
            wasInCheck -> "Resolves check and stabilizes king safety.$pvTail"
            matched.castle != null -> "Secures king safety and activates the rook.$pvTail"
            attacksHigherValue -> "Creates a tactical threat against a key enemy piece.$pvTail"
            wasAttacked -> "Moves threatened $pName away from attack to ${matched.toSquare()}.$pvTail"
            isDevelopment -> "Develops $pName into active play toward the center.$pvTail"
            landsOnCenter -> "Improves $pName activity and central square control.$pvTail"
            else -> "Repositions $pName from ${matched.fromSquare()} to ${matched.toSquare()} (${bot.name}).$pvTail"
        }

        val enrichedExplanation = "$pSym $pName ${matched.fromSquare()}→${matched.toSquare()} · $category · $consequence"

        return raw.copy(
            pieceName = pName,
            pieceSymbol = pSym,
            moveCategory = category,
            consequence = consequence,
            explanation = enrichedExplanation,
            legalMovesCount = legal.size
        )
    }
}
