import type { Color, PieceType, PromoType } from './chessRules';

export interface PurpleSquareCoord {
  /** 0 = a .. 7 = h */
  file: number;
  /** 1 .. 8 (chess rank) */
  rank: number;
  /** 0 = rank 8 (top in white orientation) .. 7 = rank 1 */
  row: number;
  /** 0 = file a .. 7 = file h */
  col: number;
  /** Lowercase algebraic square name, e.g. "e4" */
  name: string;
}

export type PurpleMoveKind =
  | 'normal'
  | 'capture'
  | 'en_passant'
  | 'castle_king'
  | 'castle_queen'
  | 'promotion'
  | 'knight_jump';

export interface PurpleCastlingRookPath {
  from: PurpleSquareCoord;
  to: PurpleSquareCoord;
  traversed: PurpleSquareCoord[];
}

export interface PurpleMoveVisual {
  valid: true;
  fen: string;
  uci: string;
  piece: PieceType;
  color: Color;
  moveKind: PurpleMoveKind;
  promo: PromoType | null;
  from: PurpleSquareCoord;
  to: PurpleSquareCoord;
  /** Strictly intermediate squares traversed by the moving piece. Empty for knight jumps and 1-square moves. */
  traversed: PurpleSquareCoord[];
  isKnightJump: boolean;
  isCapture: boolean;
  /** Corner square (file, rank) for rendering an L-shaped connector on knight moves (never highlighted as traversed). */
  knightKnee: { row: number; col: number } | null;
  /** Optional rook route when the recommended move is castling. */
  castlingRook: PurpleCastlingRookPath | null;
}

const FILES = 'abcdefgh';
const VALID_PIECES = new Set<PieceType>(['p', 'n', 'b', 'r', 'q', 'k']);
const VALID_PROMOS = new Set<PromoType>(['q', 'r', 'b', 'n']);

export function makePurpleSquare(row: number, col: number): PurpleSquareCoord | null {
  if (row < 0 || row > 7 || col < 0 || col > 7) return null;
  return {
    file: col,
    rank: 8 - row,
    row,
    col,
    name: `${FILES[col]}${8 - row}`,
  };
}

export function parseSquareToCoord(sq: string | null | undefined): PurpleSquareCoord | null {
  if (!sq || sq.length < 2) return null;
  const col = FILES.indexOf(sq[0].toLowerCase());
  const rank = Number(sq[1]);
  if (col < 0 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
  return makePurpleSquare(8 - rank, col);
}

/**
 * Reads the piece occupying (row, col) directly from the authoritative FEN placement string.
 */
export function getPieceAtFenSquare(
  fen: string | null | undefined,
  row: number,
  col: number
): { piece: PieceType; color: Color } | null {
  if (!fen || row < 0 || row > 7 || col < 0 || col > 7) return null;
  const placement = fen.trim().split(/\s+/)[0] || '';
  const ranks = placement.split('/');
  if (ranks.length !== 8) return null;

  const rankStr = ranks[row];
  let curCol = 0;
  for (let i = 0; i < rankStr.length; i++) {
    const ch = rankStr[i];
    if (ch >= '1' && ch <= '8') {
      curCol += Number(ch);
    } else {
      if (curCol === col) {
        const lower = ch.toLowerCase() as PieceType;
        if (!VALID_PIECES.has(lower)) return null;
        return {
          piece: lower,
          color: ch === ch.toUpperCase() ? 'w' : 'b',
        };
      }
      curCol += 1;
    }
    if (curCol > col) return null;
  }
  return null;
}

/**
 * Strictly checks whether a recommendation's FEN matches a board's current position and turn.
 * Prevents stale highlights from ever appearing after a move, undo, restart, or board switch.
 */
export function doesSuggestionMatchBoardFen(
  suggestionFen: string | null | undefined,
  boardFen: string | null | undefined,
  boardTurn?: Color | null
): boolean {
  if (!suggestionFen || !boardFen) return false;
  const sParts = suggestionFen.trim().split(/\s+/);
  const bParts = boardFen.trim().split(/\s+/);
  if (!sParts[0] || !bParts[0]) return false;
  if (sParts[0] !== bParts[0]) return false;
  const effectiveTurn = boardTurn ?? (bParts[1] === 'b' ? 'b' : 'w');
  if (sParts[1] && sParts[1] !== effectiveTurn) return false;
  return true;
}

/**
 * Converts logical board coordinates (row 0 = rank 8, col 0 = file a)
 * into visual grid indices (0..7) for the current board orientation.
 */
export function logicalToVisualSquare(
  row: number,
  col: number,
  orientation: Color
): { visRow: number; visCol: number } {
  if (orientation === 'b') {
    return { visRow: 7 - row, visCol: 7 - col };
  }
  return { visRow: row, visCol: col };
}

/**
 * Computes exact SVG cell center in an 800x800 board viewBox.
 */
export function logicalToSvgCenter(
  row: number,
  col: number,
  orientation: Color
): { x: number; y: number } {
  const { visRow, visCol } = logicalToVisualSquare(row, col, orientation);
  return { x: visCol * 100 + 50, y: visRow * 100 + 50 };
}

/**
 * Universal geometry calculator for a single recommended chess move.
 * Uses only the authoritative FEN + UCI move (and optional engine-provided piece/flags).
 * Never guesses moves or parses text strings.
 */
export function computePurpleMoveVisual(params: {
  fen: string;
  uci: string;
  piece?: PieceType | null;
  color?: Color | null;
  capturedPiece?: PieceType | null;
}): PurpleMoveVisual | null {
  const fen = (params.fen || '').trim();
  const uci = (params.uci || '').trim().toLowerCase();
  if (!fen || uci.length < 4) return null;

  const from = parseSquareToCoord(uci.slice(0, 2));
  const to = parseSquareToCoord(uci.slice(2, 4));
  if (!from || !to) return null;
  if (from.row === to.row && from.col === to.col) return null;

  const fenPiece = getPieceAtFenSquare(fen, from.row, from.col);
  const fenTarget = getPieceAtFenSquare(fen, to.row, to.col);
  const fenTurn: Color = (fen.split(/\s+/)[1] === 'b' ? 'b' : 'w');

  const piece: PieceType | null = fenPiece?.piece ?? params.piece ?? null;
  const color: Color = fenPiece?.color ?? params.color ?? fenTurn;
  if (!piece || !VALID_PIECES.has(piece)) return null;

  const promoChar = uci.length >= 5 ? (uci[4] as PromoType) : null;
  const promo: PromoType | null = promoChar && VALID_PROMOS.has(promoChar) ? promoChar : null;

  const dr = to.row - from.row;
  const dc = to.col - from.col;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);

  const traversed: PurpleSquareCoord[] = [];
  let isKnightJump = false;
  let knightKnee: { row: number; col: number } | null = null;
  let castlingRook: PurpleCastlingRookPath | null = null;
  let moveKind: PurpleMoveKind = 'normal';
  let isCapture = Boolean(params.capturedPiece || (fenTarget && fenTarget.color !== color));

  if (piece === 'n' && ((absR === 2 && absC === 1) || (absR === 1 && absC === 2))) {
    // Knights jump over intervening pieces — NEVER highlight jumped-over squares.
    isKnightJump = true;
    moveKind = isCapture ? 'capture' : 'knight_jump';
    knightKnee =
      absR === 2
        ? { row: to.row, col: from.col }
        : { row: from.row, col: to.col };
  } else if (piece === 'k' && dr === 0 && absC === 2) {
    // Castling: king moves two squares horizontally; rook jumps to the king's passed square.
    const isKingside = dc > 0;
    moveKind = isKingside ? 'castle_king' : 'castle_queen';
    isCapture = false;
    const stepC = isKingside ? 1 : -1;
    const passedSq = makePurpleSquare(from.row, from.col + stepC);
    if (passedSq) traversed.push(passedSq);

    const rookFrom = makePurpleSquare(from.row, isKingside ? 7 : 0);
    const rookTo = makePurpleSquare(from.row, isKingside ? 5 : 3);
    if (rookFrom && rookTo) {
      const rookTraversed: PurpleSquareCoord[] = [];
      const rStep = rookTo.col > rookFrom.col ? 1 : -1;
      for (let c = rookFrom.col + rStep; c !== rookTo.col; c += rStep) {
        const sq = makePurpleSquare(from.row, c);
        if (sq) rookTraversed.push(sq);
      }
      castlingRook = { from: rookFrom, to: rookTo, traversed: rookTraversed };
    }
  } else if (piece === 'p') {
    if (dc === 0 && absR === 2) {
      // Double pawn advance: highlight the single intermediate square.
      const mid = makePurpleSquare(from.row + dr / 2, from.col);
      if (mid) traversed.push(mid);
    } else if (absC === 1 && absR === 1 && !fenTarget) {
      // Diagonal pawn move to empty square is en passant capture.
      isCapture = true;
      moveKind = 'en_passant';
    }
    if (promo) {
      moveKind = 'promotion';
    } else if (isCapture && moveKind === 'normal') {
      moveKind = 'capture';
    }
  } else if (
    (piece === 'r' && (dr === 0 || dc === 0)) ||
    (piece === 'b' && absR === absC) ||
    (piece === 'q' && (dr === 0 || dc === 0 || absR === absC))
  ) {
    // Sliding pieces: highlight every square strictly between source and destination.
    const stepR = Math.sign(dr);
    const stepC = Math.sign(dc);
    const steps = Math.max(absR, absC);
    for (let s = 1; s < steps; s++) {
      const sq = makePurpleSquare(from.row + stepR * s, from.col + stepC * s);
      if (sq) traversed.push(sq);
    }
    if (isCapture) moveKind = 'capture';
  } else if (isCapture) {
    moveKind = 'capture';
  }

  return {
    valid: true,
    fen,
    uci,
    piece,
    color,
    moveKind,
    promo,
    from,
    to,
    traversed,
    isKnightJump,
    isCapture,
    knightKnee,
    castlingRook,
  };
}
