import {
  PIECE_VALUES,
  applyMove,
  coordToSquare,
  fenToState,
  generateLegalMoves,
  isInCheck,
  isSquareAttacked,
  parseUciMove,
  toAlgebraic,
  type ChessState,
  type Move,
  type PieceType,
} from '../../shared/chessRules';
import { getBotById, isInfinitBot } from '../data/chessBots';
import type { ChessBotProfile } from '../types/chess';
import type {
  BrawlPersonality,
  BrawlSuggestion,
  BrawlTimeControlClass,
} from '../types/brawl';

const STOCKFISH_WORKER_PATH = '/stockfish/stockfish-17.1-lite-single-03e3232.js';
const MAX_SUGGESTION_CACHE = 320;
const FILES = 'abcdefgh';

const PIECE_NAMES: Record<PieceType, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const PIECE_TITLES: Record<PieceType, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

export interface TimeBudgetPlan {
  targetBudgetMs: number;
  engineThinkMs: number;
  maxDepth: number;
  multiPv: number;
}

/**
 * Time Budget Manager: adapts calculation budget to configured target (250ms..custom),
 * game time control (Classical..Ultra-Fast <30s), and live remaining clock.
 */
export function computeAdaptiveTimeBudget(params: {
  requestedBudgetMs: number;
  timeControlClass: BrawlTimeControlClass;
  remainingClockSec?: number | null;
  personality: BrawlPersonality;
  legalMovesCount: number;
}): TimeBudgetPlan {
  const target = Math.max(200, Math.min(10000, Math.round(params.requestedBudgetMs || 500)));

  let tcFactor = 1.0;
  let depthCap = 14;
  switch (params.timeControlClass) {
    case 'ultrabullet':
      tcFactor = 0.55;
      depthCap = 6;
      break;
    case 'bullet':
      tcFactor = 0.72;
      depthCap = 8;
      break;
    case 'blitz':
      tcFactor = 0.9;
      depthCap = 11;
      break;
    case 'rapid':
      tcFactor = 1.0;
      depthCap = 14;
      break;
    case 'classical':
      tcFactor = 1.0;
      depthCap = 18;
      break;
  }

  if (typeof params.remainingClockSec === 'number' && params.remainingClockSec > 0) {
    if (params.remainingClockSec < 30) {
      tcFactor = Math.min(tcFactor, 0.55);
      depthCap = Math.min(depthCap, 6);
    } else if (params.remainingClockSec < 90) {
      tcFactor = Math.min(tcFactor, 0.75);
      depthCap = Math.min(depthCap, 9);
    }
  }

  const effectiveTarget = Math.max(200, Math.round(target * tcFactor));
  // Reserve ~35ms safety margin so deadline is never exceeded intentionally
  const engineThinkMs = Math.max(120, effectiveTarget - 35);
  const maxDepth =
    effectiveTarget <= 300
      ? Math.min(depthCap, 6)
      : effectiveTarget <= 600
        ? Math.min(depthCap, 9)
        : effectiveTarget <= 1100
          ? Math.min(depthCap, 12)
          : depthCap;

  const multiPv =
    params.personality !== 'balanced' && effectiveTarget >= 320 && params.legalMovesCount > 1
      ? Math.min(3, params.legalMovesCount)
      : 1;

  return {
    targetBudgetMs: effectiveTarget,
    engineThinkMs,
    maxDepth,
    multiPv,
  };
}

function formatEvalShort(scoreCp: number | null, mateIn: number | null): string {
  if (mateIn !== null && mateIn !== 0) {
    return `${mateIn > 0 ? '+' : '-'}M${Math.abs(mateIn)}`;
  }
  if (scoreCp === null) return '0.00';
  const pawns = scoreCp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

export function buildPieceSquareLabel(state: ChessState, move: Move): string {
  const piece = state.board[move.fr][move.fc];
  const sq = coordToSquare(move.fr, move.fc);
  if (!piece) return `Piece on ${sq}`;
  return `${PIECE_TITLES[piece.type]} on ${sq}`;
}

export function buildStrategicHintText(
  state: ChessState,
  move: Move,
  san: string,
  personality: BrawlPersonality
): string {
  const piece = state.board[move.fr][move.fc];
  const fromSq = coordToSquare(move.fr, move.fc);
  const toSq = coordToSquare(move.tr, move.tc);
  const after = applyMove(state, move);
  const opp = state.turn === 'w' ? 'b' : 'w';
  const givesCheck = isInCheck(after.board, opp);
  const captured = move.enPassant ? 'p' : state.board[move.tr][move.tc]?.type || null;

  if (givesCheck) {
    return `Look for a forcing check with your ${piece ? PIECE_NAMES[piece.type] : 'piece'} from ${fromSq}.`;
  }
  if (captured) {
    return `Your ${piece ? PIECE_NAMES[piece.type] : 'piece'} on ${fromSq} can win/trade material (${PIECE_NAMES[captured]}).`;
  }
  if (move.castle) {
    return `Consider castling to shelter your king and activate the rook.`;
  }
  if (personality === 'aggressive') {
    return `Advance your ${piece ? PIECE_NAMES[piece.type] : 'piece'} from ${fromSq} to create initiative toward ${toSq[0]}-file.`;
  }
  if (personality === 'defensive') {
    return `Consolidate your structure using the ${piece ? PIECE_NAMES[piece.type] : 'piece'} on ${fromSq}.`;
  }
  if (['d4', 'e4', 'd5', 'e5'].includes(toSq)) {
    return `Contest central control using your ${piece ? PIECE_NAMES[piece.type] : 'piece'} on ${fromSq}.`;
  }
  return `Activate your ${piece ? PIECE_NAMES[piece.type] : 'piece'} on ${fromSq} (${san.charAt(0) === 'O' ? 'castling idea' : 'strongest square improvement'}).`;
}

export function explainSuggestedMove(
  state: ChessState,
  move: Move,
  san: string,
  scoreCp: number | null,
  mateIn: number | null,
  pvSan: string[]
): string {
  const movedPiece = state.board[move.fr][move.fc];
  if (!movedPiece) return `Plays ${san} to keep pieces coordinated.`;

  const after = applyMove(state, move);
  const opp = state.turn === 'w' ? 'b' : 'w';
  const oppLegal = generateLegalMoves(after);
  const givesCheck = isInCheck(after.board, opp);
  const isMate = givesCheck && oppLegal.length === 0;
  const capturedPiece = move.enPassant ? 'p' : state.board[move.tr][move.tc]?.type || null;

  if (isMate) return `${san} delivers immediate checkmate.`;
  if (mateIn !== null && Math.abs(mateIn) <= 6) {
    return `${san} forces mate in ${Math.abs(mateIn)} moves.`;
  }

  const reasons: string[] = [];
  if (move.castle === 'K') {
    reasons.push('Castles kingside to safeguard the king and activate the rook');
  } else if (move.castle === 'Q') {
    reasons.push('Castles queenside to shelter the king and centralize the rook');
  } else if (move.promo) {
    reasons.push(`Promotes the pawn to a ${PIECE_NAMES[move.promo]}`);
  } else if (capturedPiece) {
    const gain = PIECE_VALUES[capturedPiece] - PIECE_VALUES[movedPiece.type];
    if (gain >= 100) {
      reasons.push(`Wins material by capturing the ${PIECE_NAMES[capturedPiece]}`);
    } else {
      reasons.push(`Captures the ${PIECE_NAMES[capturedPiece]} on ${coordToSquare(move.tr, move.tc)}`);
    }
  }

  if (givesCheck && !isMate) {
    reasons.push('Forces the opponent king into check');
  }

  const destSq = coordToSquare(move.tr, move.tc);
  if (['d4', 'e4', 'd5', 'e5'].includes(destSq) && !capturedPiece) {
    reasons.push(`Claims key central square ${destSq}`);
  } else if (
    (movedPiece.type === 'n' || movedPiece.type === 'b') &&
    ((movedPiece.color === 'w' && move.fr === 7) || (movedPiece.color === 'b' && move.fr === 0))
  ) {
    reasons.push(`Develops the ${PIECE_NAMES[movedPiece.type]} to an active square`);
  }

  if (!capturedPiece) {
    let highestAttacked: PieceType | null = null;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const target = after.board[r][c];
        if (!target || target.color !== opp || target.type === 'k' || target.type === 'p') continue;
        if (isSquareAttacked(after.board, r, c, movedPiece.color)) {
          if (!highestAttacked || PIECE_VALUES[target.type] > PIECE_VALUES[highestAttacked]) {
            highestAttacked = target.type;
          }
        }
      }
    }
    if (highestAttacked && PIECE_VALUES[highestAttacked] >= PIECE_VALUES.r) {
      reasons.push(`Targets the enemy ${PIECE_NAMES[highestAttacked]}`);
    }
  }

  if (movedPiece.type === 'r' && reasons.length === 0) {
    let ownPawnOnFile = false;
    for (let r = 0; r < 8; r++) {
      const cell = after.board[r][move.tc];
      if (cell && cell.color === movedPiece.color && cell.type === 'p') {
        ownPawnOnFile = true;
        break;
      }
    }
    if (!ownPawnOnFile) {
      reasons.push(`Places the rook on the open ${FILES[move.tc]}-file`);
    }
  }

  if (reasons.length === 0) {
    const nextReply = pvSan[1] ? ` (line: ${pvSan.slice(0, 3).join(' ')})` : '';
    const evalWord =
      scoreCp !== null &&
      ((state.turn === 'w' && scoreCp > 120) || (state.turn === 'b' && scoreCp < -120))
        ? 'presses the advantage'
        : 'maintains solid balance';
    return `${san} ${evalWord}${nextReply}.`;
  }

  return `${reasons.slice(0, 2).join(' and ')}.`;
}

interface ParsedPvCandidate {
  uci: string;
  scoreCp: number | null;
  mateIn: number | null;
  depth: number;
  pv: string[];
}

function scoreCandidateForPersonality(
  state: ChessState,
  cand: ParsedPvCandidate,
  topCand: ParsedPvCandidate,
  personality: BrawlPersonality
): number {
  const mv = parseUciMove(state, cand.uci);
  if (!mv) return -1e9;

  // Reject clear tactical blunders (>95cp worse than best engine move)
  const myCp = cand.mateIn ? (cand.mateIn > 0 ? 10000 : -10000) : cand.scoreCp ?? 0;
  const topCp = topCand.mateIn ? (topCand.mateIn > 0 ? 10000 : -10000) : topCand.scoreCp ?? 0;
  const sideSign = state.turn === 'w' ? 1 : -1;
  const cpLoss = (topCp - myCp) * sideSign;
  if (cpLoss > 95) return -1e6 + myCp * sideSign;

  let score = myCp * sideSign;
  const after = applyMove(state, mv);
  const opp = state.turn === 'w' ? 'b' : 'w';
  const piece = state.board[mv.fr][mv.fc];
  const captured = mv.enPassant ? 'p' : state.board[mv.tr][mv.tc]?.type || null;
  const givesCheck = isInCheck(after.board, opp);

  switch (personality) {
    case 'aggressive':
      if (givesCheck) score += 48;
      if (captured) score += 28;
      if (piece && piece.type !== 'k' && ((state.turn === 'w' && mv.tr < 4) || (state.turn === 'b' && mv.tr > 3))) {
        score += 22;
      }
      break;
    case 'defensive':
      if (mv.castle) score += 55;
      if (captured && cpLoss <= 25) score += 18;
      if (piece?.type === 'p' && (mv.tc <= 2 || mv.tc >= 5)) score += 12;
      break;
    case 'positional':
      if (mv.tr >= 2 && mv.tr <= 5 && mv.tc >= 2 && mv.tc <= 5) score += 26;
      if (piece && (piece.type === 'n' || piece.type === 'b')) score += 14;
      if (mv.castle) score += 20;
      break;
    case 'tactical':
      if (givesCheck) score += 40;
      if (captured) score += 36;
      if (mv.promo) score += 60;
      break;
    case 'endgame_specialist':
      if (piece?.type === 'k' && mv.tr >= 2 && mv.tr <= 5 && mv.tc >= 2 && mv.tc <= 5) score += 38;
      if (piece?.type === 'p') score += 22;
      if (mv.promo) score += 75;
      break;
    case 'balanced':
    default:
      break;
  }
  return score;
}

class BrawlAnalysisEngine {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private currentEpoch = 0;
  private activeJob: {
    epoch: number;
    fen: string;
    state: ChessState;
    turnSign: 1 | -1;
    startedAt: number;
    targetBudgetMs: number;
    maxDepth: number;
    hitDeadline: boolean;
    lines: Map<number, ParsedPvCandidate>;
    timeoutId: number;
    bot: ChessBotProfile;
    personality: BrawlPersonality;
    timeControlClass: BrawlTimeControlClass;
    onProvisional?: (suggestion: BrawlSuggestion) => void;
    lastEmittedDepth: number;
    resolve: (res: {
      bestUci: string | null;
      scoreCp: number | null;
      mateIn: number | null;
      depth: number;
      pvUci: string[];
      lines: ParsedPvCandidate[];
      computeMs: number;
      isProvisional: boolean;
    } | null) => void;
  } | null = null;
  private cache = new Map<string, BrawlSuggestion>();
  private serverAbort: AbortController | null = null;

  private ensureWorker(): Promise<void> {
    if (this.worker && this.ready) return Promise.resolve();
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        const w = new Worker(STOCKFISH_WORKER_PATH);
        this.worker = w;
        let resolved = false;

        const bootTimer = window.setTimeout(() => {
          if (!resolved) {
            resolved = true;
            this.terminate();
            reject(new Error('Analysis worker timed out'));
          }
        }, 12000);

        w.onmessage = (evt: MessageEvent) => {
          const line = typeof evt.data === 'string' ? evt.data.trim() : '';
          if (!line) return;

          if (line === 'uciok') {
            w.postMessage('setoption name Threads value 1');
            w.postMessage('setoption name Hash value 32');
            w.postMessage('isready');
            return;
          }
          if (line === 'readyok') {
            this.ready = true;
            if (!resolved) {
              resolved = true;
              window.clearTimeout(bootTimer);
              resolve();
            }
            return;
          }
          this.handleWorkerLine(line);
        };

        w.onerror = () => {
          window.clearTimeout(bootTimer);
          this.terminate();
          if (!resolved) {
            resolved = true;
            reject(new Error('Analysis worker failed to load'));
          }
        };

        w.postMessage('uci');
      } catch (err) {
        this.initPromise = null;
        reject(err instanceof Error ? err : new Error('Worker unavailable'));
      }
    });

    return this.initPromise;
  }

  private buildSuggestionObject(params: {
    fen: string;
    state: ChessState;
    uci: string;
    scoreCp: number | null;
    mateIn: number | null;
    depth: number;
    pvUci: string[];
    bot: ChessBotProfile;
    personality: BrawlPersonality;
    timeControlClass: BrawlTimeControlClass;
    computeMs: number;
    targetBudgetMs: number;
    isProvisional: boolean;
    source: BrawlSuggestion['source'];
  }): BrawlSuggestion | null {
    const mv = parseUciMove(params.state, params.uci);
    if (!mv) return null;

    const pvSan: string[] = [];
    let cursor = params.state;
    for (const u of params.pvUci.slice(0, 6)) {
      const step = parseUciMove(cursor, u);
      if (!step) break;
      const nextSt = applyMove(cursor, step);
      pvSan.push(toAlgebraic(cursor, step, nextSt));
      cursor = nextSt;
    }

    const nextState = applyMove(params.state, mv);
    const san = pvSan[0] || toAlgebraic(params.state, mv, nextState);

    return {
      fen: params.fen,
      uci: `${coordToSquare(mv.fr, mv.fc)}${coordToSquare(mv.tr, mv.tc)}${mv.promo || ''}`,
      san,
      fromSquare: coordToSquare(mv.fr, mv.fc),
      toSquare: coordToSquare(mv.tr, mv.tc),
      move: mv,
      movedPiece: params.state.board[mv.fr][mv.fc]?.type || 'p',
      capturedPiece: mv.enPassant ? 'p' : params.state.board[mv.tr][mv.tc]?.type || null,
      promo: mv.promo || null,
      pieceSquareLabel: buildPieceSquareLabel(params.state, mv),
      hintText: buildStrategicHintText(params.state, mv, san, params.personality),
      scoreCp: params.scoreCp,
      mateIn: params.mateIn,
      evalLabel: formatEvalShort(params.scoreCp, params.mateIn),
      depth: params.depth,
      pvSan: pvSan.length > 0 ? pvSan : [san],
      explanation: explainSuggestedMove(
        params.state,
        mv,
        san,
        params.scoreCp,
        params.mateIn,
        pvSan
      ),
      botId: params.bot.id,
      botName: params.bot.name,
      personality: params.personality,
      timeControlClass: params.timeControlClass,
      computeMs: params.computeMs,
      targetBudgetMs: params.targetBudgetMs,
      isProvisional: params.isProvisional,
      source: params.source,
      computedAt: Date.now(),
    };
  }

  private handleWorkerLine(line: string) {
    const job = this.activeJob;
    if (!job) return;

    if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
      if (/\b(lowerbound|upperbound)\b/.test(line)) return;
      const depthMatch = line.match(/\bdepth (\d+)\b/);
      const multiPvMatch = line.match(/\bmultipv (\d+)\b/);
      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)\b/);
      const pvIdx = line.indexOf(' pv ');
      if (!scoreMatch || pvIdx === -1) return;

      const depth = depthMatch ? Number.parseInt(depthMatch[1], 10) : 1;
      const multipv = multiPvMatch ? Number.parseInt(multiPvMatch[1], 10) : 1;
      const rawScore = Number.parseInt(scoreMatch[2], 10);
      const pv = line
        .slice(pvIdx + 4)
        .trim()
        .split(/\s+/)
        .filter((tok) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(tok));

      if (!pv[0]) return;

      const prev = job.lines.get(multipv);
      if (!prev || depth >= prev.depth) {
        job.lines.set(multipv, {
          uci: pv[0],
          scoreCp: scoreMatch[1] === 'cp' ? rawScore * job.turnSign : null,
          mateIn: scoreMatch[1] === 'mate' ? rawScore * job.turnSign : null,
          depth,
          pv,
        });
      }

      // Emit progressive intermediate result on pv 1 while searching deeper
      if (multipv === 1 && depth >= 2 && depth > job.lastEmittedDepth && job.onProvisional) {
        job.lastEmittedDepth = depth;
        const provisional = this.buildSuggestionObject({
          fen: job.fen,
          state: job.state,
          uci: pv[0],
          scoreCp: scoreMatch[1] === 'cp' ? rawScore * job.turnSign : null,
          mateIn: scoreMatch[1] === 'mate' ? rawScore * job.turnSign : null,
          depth,
          pvUci: pv,
          bot: job.bot,
          personality: job.personality,
          timeControlClass: job.timeControlClass,
          computeMs: Math.max(1, Date.now() - job.startedAt),
          targetBudgetMs: job.targetBudgetMs,
          isProvisional: depth < job.maxDepth,
          source: 'worker',
        });
        if (provisional) job.onProvisional(provisional);
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const parts = line.split(/\s+/);
      const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
      const lines = Array.from(job.lines.values());
      const top = lines[0] || null;
      this.activeJob = null;
      window.clearTimeout(job.timeoutId);
      const finalDepth = top?.depth ?? 1;
      job.resolve({
        bestUci: bm || top?.uci || null,
        scoreCp: top?.scoreCp ?? null,
        mateIn: top?.mateIn ?? null,
        depth: finalDepth,
        pvUci: top?.pv ?? (bm ? [bm] : []),
        lines,
        computeMs: Math.max(1, Date.now() - job.startedAt),
        isProvisional: job.hitDeadline && finalDepth < job.maxDepth,
      });
    }
  }

  public cancelCurrent() {
    this.currentEpoch += 1;
    if (this.serverAbort) {
      this.serverAbort.abort();
      this.serverAbort = null;
    }
    if (this.activeJob) {
      const job = this.activeJob;
      this.activeJob = null;
      window.clearTimeout(job.timeoutId);
      if (this.worker) {
        try {
          this.worker.postMessage('stop');
        } catch {
          // ignore
        }
      }
      job.resolve(null);
    }
  }

  public terminate() {
    this.cancelCurrent();
    this.ready = false;
    this.initPromise = null;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }

  public clearCache() {
    this.cache.clear();
  }

  private getCached(key: string): BrawlSuggestion | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  private setCached(key: string, value: BrawlSuggestion) {
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, value);
    while (this.cache.size > MAX_SUGGESTION_CACHE) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private fallbackSuggestion(
    fen: string,
    state: ChessState,
    bot: ChessBotProfile,
    personality: BrawlPersonality,
    timeControlClass: BrawlTimeControlClass,
    targetBudgetMs: number,
    isProvisional = true
  ): BrawlSuggestion | null {
    const legal = generateLegalMoves(state);
    if (legal.length === 0) return null;
    let best = legal[0];
    let bestWeight = -9999;
    for (const m of legal) {
      let w = 0;
      const cap = state.board[m.tr][m.tc];
      if (cap) w += PIECE_VALUES[cap.type];
      if (m.promo) w += PIECE_VALUES[m.promo];
      const next = applyMove(state, m);
      if (isInCheck(next.board, next.turn)) w += personality === 'aggressive' || personality === 'tactical' ? 180 : 120;
      if (m.tr >= 2 && m.tr <= 5 && m.tc >= 2 && m.tc <= 5) w += personality === 'positional' ? 60 : 25;
      if (m.castle && personality === 'defensive') w += 90;
      if (w > bestWeight) {
        bestWeight = w;
        best = m;
      }
    }
    const uci = `${coordToSquare(best.fr, best.fc)}${coordToSquare(best.tr, best.tc)}${best.promo || ''}`;
    return this.buildSuggestionObject({
      fen,
      state,
      uci,
      scoreCp: 0,
      mateIn: null,
      depth: 1,
      pvUci: [],
      bot,
      personality,
      timeControlClass,
      computeMs: 3,
      targetBudgetMs,
      isProvisional,
      source: 'fallback',
    });
  }

  public async suggestMove(params: {
    fen: string;
    botId: string;
    personality?: BrawlPersonality;
    timeControlClass?: BrawlTimeControlClass;
    requestedBudgetMs?: number;
    remainingClockSec?: number | null;
    eloOverride?: number | null;
    bypassCache?: boolean;
    onProvisional?: (suggestion: BrawlSuggestion) => void;
  }): Promise<BrawlSuggestion | null> {
    const state = fenToState(params.fen);
    if (!state) return null;
    const legal = generateLegalMoves(state);
    if (legal.length === 0) return null;

    const bot = getBotById(params.botId) || getBotById('bot_strategist_1800')!;
    const personality = params.personality || 'balanced';
    const timeControlClass = params.timeControlClass || 'blitz';
    const budget = computeAdaptiveTimeBudget({
      requestedBudgetMs: params.requestedBudgetMs ?? 500,
      timeControlClass,
      remainingClockSec: params.remainingClockSec,
      personality,
      legalMovesCount: legal.length,
    });

    const effectiveElo = params.eloOverride ?? (isInfinitBot(bot) ? 3500 : bot.rating);
    const cacheKey = `${params.fen}|${bot.id}|${personality}|${effectiveElo}|${budget.targetBudgetMs}`;

    if (!params.bypassCache) {
      const hit = this.getCached(cacheKey);
      if (hit) {
        return { ...hit, source: 'cache' };
      }
    }

    this.cancelCurrent();
    const epoch = this.currentEpoch;

    // Route ∞ INFINIT to multithreaded server Big-NNUE core (fallback to local WASM if unavailable)
    if (isInfinitBot(bot) && !params.eloOverride) {
      const ctrl = new AbortController();
      this.serverAbort = ctrl;
      const timeoutMs = Math.max(850, Math.min(3400, budget.targetBudgetMs + 650));
      const abortTimer = window.setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const resp = await fetch('/api/chess/brawl/suggest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            fen: params.fen,
            botId: bot.id,
            personality,
            movetimeMs: Math.max(400, Math.min(2800, budget.targetBudgetMs)),
            speed: budget.targetBudgetMs >= 900 ? 'deep' : 'fast',
          }),
        });
        window.clearTimeout(abortTimer);
        if (this.serverAbort === ctrl) this.serverAbort = null;
        if (this.currentEpoch !== epoch) return null;
        if (resp.ok) {
          const data = (await resp.json()) as {
            bestMoveUci?: string | null;
            scoreCp?: number | null;
            mateIn?: number | null;
            depth?: number;
            computeMs?: number;
            isProvisional?: boolean;
          };
          if (data?.bestMoveUci) {
            const mv = parseUciMove(state, data.bestMoveUci);
            if (mv) {
              const serverSuggestion = this.buildSuggestionObject({
                fen: params.fen,
                state,
                uci: data.bestMoveUci,
                scoreCp: typeof data.scoreCp === 'number' ? data.scoreCp : null,
                mateIn: typeof data.mateIn === 'number' ? data.mateIn : null,
                depth: typeof data.depth === 'number' ? data.depth : 14,
                pvUci: [data.bestMoveUci],
                bot,
                personality,
                timeControlClass,
                computeMs: typeof data.computeMs === 'number' ? data.computeMs : budget.targetBudgetMs,
                targetBudgetMs: budget.targetBudgetMs,
                isProvisional: Boolean(data.isProvisional),
                source: 'server_infinit',
              });
              if (serverSuggestion) {
                this.setCached(cacheKey, serverSuggestion);
                return serverSuggestion;
              }
            }
          }
        }
      } catch {
        window.clearTimeout(abortTimer);
        if (this.serverAbort === ctrl) this.serverAbort = null;
        if (this.currentEpoch !== epoch) return null;
      }
    }

    // Emit instant legal baseline only if caller wants progressive feedback immediately
    if (params.onProvisional && budget.targetBudgetMs <= 450) {
      const quick = this.fallbackSuggestion(
        params.fen,
        state,
        bot,
        personality,
        timeControlClass,
        budget.targetBudgetMs,
        true
      );
      if (quick) params.onProvisional(quick);
    }

    try {
      await Promise.race([
        this.ensureWorker(),
        new Promise<never>((_, rej) =>
          window.setTimeout(() => rej(new Error('Worker boot exceeded time budget')), Math.max(1500, budget.targetBudgetMs))
        ),
      ]);
    } catch {
      return this.fallbackSuggestion(
        params.fen,
        state,
        bot,
        personality,
        timeControlClass,
        budget.targetBudgetMs,
        true
      );
    }

    if (this.currentEpoch !== epoch || !this.worker) return null;

    const w = this.worker;
    const isFullStrength = effectiveElo >= 3000 || isInfinitBot(bot);
    const skillLevel = params.eloOverride
      ? Math.max(0, Math.min(20, Math.round(((effectiveElo - 400) / 3100) * 20)))
      : bot.skillLevel;
    const blunderRate = params.eloOverride
      ? effectiveElo < 1320
        ? Math.max(0, ((1320 - effectiveElo) / 920) * 0.4)
        : 0
      : bot.blunderRate;

    const botDepthCap =
      !isFullStrength && bot.maxDepth > 0
        ? Math.max(1, Math.min(budget.maxDepth, bot.maxDepth))
        : budget.maxDepth;
    const multiPv = blunderRate > 0.05 ? Math.max(budget.multiPv, Math.min(3, legal.length)) : budget.multiPv;

    const result = await new Promise<{
      bestUci: string | null;
      scoreCp: number | null;
      mateIn: number | null;
      depth: number;
      pvUci: string[];
      lines: ParsedPvCandidate[];
      computeMs: number;
      isProvisional: boolean;
    } | null>((resolve) => {
      // Strict hard deadline timer: stop Stockfish at targetBudgetMs so user is never kept waiting
      const timeoutId = window.setTimeout(() => {
        if (this.activeJob && this.activeJob.epoch === epoch) {
          this.activeJob.hitDeadline = true;
          try {
            w.postMessage('stop');
          } catch {
            // ignore
          }
          // Safety flush if WASM doesn't yield bestmove promptly
          window.setTimeout(() => {
            if (this.activeJob && this.activeJob.epoch === epoch) {
              const j = this.activeJob;
              this.activeJob = null;
              const lines = Array.from(j.lines.values());
              const top = lines[0] || null;
              resolve({
                bestUci: top?.uci || null,
                scoreCp: top?.scoreCp ?? null,
                mateIn: top?.mateIn ?? null,
                depth: top?.depth ?? 1,
                pvUci: top?.pv ?? [],
                lines,
                computeMs: Math.max(1, Date.now() - j.startedAt),
                isProvisional: true,
              });
            }
          }, 90);
        }
      }, budget.targetBudgetMs);

      this.activeJob = {
        epoch,
        fen: params.fen,
        state,
        turnSign: state.turn === 'b' ? -1 : 1,
        startedAt: Date.now(),
        targetBudgetMs: budget.targetBudgetMs,
        maxDepth: botDepthCap,
        hitDeadline: false,
        lines: new Map(),
        timeoutId,
        bot,
        personality,
        timeControlClass,
        onProvisional: params.onProvisional,
        lastEmittedDepth: 0,
        resolve,
      };

      w.postMessage(`setoption name Skill Level value ${skillLevel}`);
      if (!isFullStrength && effectiveElo >= 1320 && effectiveElo <= 2850) {
        w.postMessage('setoption name UCI_LimitStrength value true');
        w.postMessage(
          `setoption name UCI_Elo value ${Math.max(1320, Math.min(3190, Math.round(effectiveElo)))}`
        );
      } else {
        w.postMessage('setoption name UCI_LimitStrength value false');
      }
      w.postMessage(`setoption name MultiPV value ${multiPv}`);
      w.postMessage(`position fen ${params.fen}`);
      w.postMessage(`go depth ${botDepthCap} movetime ${budget.engineThinkMs}`);
    });

    if (!result || this.currentEpoch !== epoch) return null;

    let chosenUci = result.bestUci;
    let chosenScore = result.scoreCp;
    let chosenMate = result.mateIn;
    let chosenPvUci = result.pvUci;

    if (personality !== 'balanced' && result.lines.length > 1) {
      const top = result.lines[0];
      let bestPersonalityCand = top;
      let bestPersonalityScore = -1e12;
      for (const cand of result.lines) {
        const s = scoreCandidateForPersonality(state, cand, top, personality);
        if (s > bestPersonalityScore) {
          bestPersonalityScore = s;
          bestPersonalityCand = cand;
        }
      }
      if (bestPersonalityCand?.uci) {
        chosenUci = bestPersonalityCand.uci;
        chosenScore = bestPersonalityCand.scoreCp;
        chosenMate = bestPersonalityCand.mateIn;
        chosenPvUci = bestPersonalityCand.pv;
      }
    } else if (blunderRate > 0.08 && result.lines.length > 1 && Math.random() < blunderRate) {
      const alt = result.lines[Math.min(result.lines.length - 1, Math.random() < 0.6 ? 1 : 2)];
      if (alt?.uci) {
        chosenUci = alt.uci;
        chosenScore = alt.scoreCp;
        chosenMate = alt.mateIn;
        chosenPvUci = alt.pv;
      }
    }

    const suggestion = chosenUci
      ? this.buildSuggestionObject({
          fen: params.fen,
          state,
          uci: chosenUci,
          scoreCp: chosenScore,
          mateIn: chosenMate,
          depth: result.depth,
          pvUci: chosenPvUci,
          bot,
          personality,
          timeControlClass,
          computeMs: result.computeMs,
          targetBudgetMs: budget.targetBudgetMs,
          isProvisional: result.isProvisional,
          source: 'worker',
        })
      : null;

    if (!suggestion) {
      return this.fallbackSuggestion(
        params.fen,
        state,
        bot,
        personality,
        timeControlClass,
        budget.targetBudgetMs,
        true
      );
    }

    this.setCached(cacheKey, suggestion);
    return suggestion;
  }
}

export const brawlAnalysisEngine = new BrawlAnalysisEngine();
