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
import { resolveApiUrl } from '../services/api';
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
  const target = Math.max(250, Math.min(3000, Math.round(params.requestedBudgetMs || 1000)));

  let effectiveTarget = target;
  if (typeof params.remainingClockSec === 'number' && params.remainingClockSec > 0) {
    if (params.remainingClockSec < 30) {
      effectiveTarget = Math.min(effectiveTarget, 650);
    } else if (params.remainingClockSec < 90) {
      effectiveTarget = Math.min(effectiveTarget, 1500);
    }
  }

  effectiveTarget = Math.max(250, Math.round(effectiveTarget));
  // Reserve a small margin so deadline returns the best validated move collected in time.
  const engineThinkMs = Math.max(180, effectiveTarget - 35);
  // Scale depth ceiling cleanly with budget so higher response times genuinely search deeper.
  const maxDepth =
    effectiveTarget >= 2500
      ? 22
      : effectiveTarget >= 1500
        ? 20
        : effectiveTarget >= 900
          ? 18
          : effectiveTarget >= 450
            ? 15
            : 12;

  const multiPv = 1;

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

export function getPieceDisplayName(piece: PieceType): string {
  return PIECE_TITLES[piece] || 'Piece';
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

class BrawlAnalysisEngine {
  private worker: Worker | null = null;
  private ready = false;
  private readyResolvers: Array<() => void> = [];
  private needsFlush = false;
  private lastOptionsSignature: string | null = null;
  private lastStrengthSignature: string | null = null;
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

  private waitReady(timeoutMs = 1500): Promise<boolean> {
    if (!this.worker) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let done = false;
      const onReady = () => {
        if (done) return;
        done = true;
        window.clearTimeout(guard);
        resolve(true);
      };
      const guard = window.setTimeout(() => {
        if (done) return;
        done = true;
        this.readyResolvers = this.readyResolvers.filter((fn) => fn !== onReady);
        resolve(false);
      }, timeoutMs);
      this.readyResolvers.push(onReady);
      try {
        this.worker?.postMessage('isready');
      } catch {
        this.readyResolvers = this.readyResolvers.filter((fn) => fn !== onReady);
        window.clearTimeout(guard);
        done = true;
        resolve(false);
      }
    });
  }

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
        }, 15_000);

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
            const pending = this.readyResolvers.splice(0, this.readyResolvers.length);
            pending.forEach((fn) => fn());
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
    const opp = params.state.turn === 'w' ? 'b' : 'w';
    const isCheck = isInCheck(nextState.board, opp);
    const isCheckmate = isCheck && generateLegalMoves(nextState).length === 0;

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
      isCheck,
      isCheckmate,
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
      const sortedEntries = Array.from(job.lines.entries()).sort((a, b) => a[0] - b[0]);
      const lines = sortedEntries.map((entry) => entry[1]);
      const top = job.lines.get(1) || lines[0] || null;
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
      this.needsFlush = true;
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
    this.readyResolvers = [];
    this.needsFlush = false;
    this.lastOptionsSignature = null;
    this.lastStrengthSignature = null;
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


  public async suggestMove(params: {
    fen: string;
    botId: string;
    brawlActive: boolean;
    boardContext?: string;
    personality?: BrawlPersonality;
    timeControlClass?: BrawlTimeControlClass;
    requestedBudgetMs?: number;
    remainingClockSec?: number | null;
    eloOverride?: number | null;
    bypassCache?: boolean;
    onProvisional?: (suggestion: BrawlSuggestion) => void;
  }): Promise<BrawlSuggestion | null> {
    if (params.brawlActive !== true) return null;
    if (params.boardContext === 'pvp_live') return null;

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

    // Route ∞ INFINIT to multithreaded server Big-NNUE core when online (fallback to local WASM if unavailable)
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const isAndroidWebView =
      typeof navigator !== 'undefined' && /(Nexora|Nexus)(AndroidApp|FloatingBrawl)\//i.test(navigator.userAgent);
    if (isInfinitBot(bot) && !params.eloOverride && isOnline) {
      const ctrl = new AbortController();
      this.serverAbort = ctrl;
      const baseTimeout = Math.max(850, Math.min(16000, budget.targetBudgetMs + 900));
      const timeoutMs = isAndroidWebView ? Math.min(1800, baseTimeout) : baseTimeout;
      const abortTimer = window.setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const resp = await fetch(resolveApiUrl('/api/chess/brawl/suggest'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            fen: params.fen,
            botId: bot.id,
            personality,
            movetimeMs: Math.max(250, Math.min(15000, budget.targetBudgetMs)),
            speed: budget.targetBudgetMs >= 900 ? 'deep' : 'fast',
            brawlActive: true,
            boardContext: params.boardContext || 'analysis',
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

    try {
      await Promise.race([
        this.ensureWorker(),
        new Promise<never>((_, rej) =>
          window.setTimeout(() => rej(new Error('Worker boot exceeded time budget')), Math.max(15000, budget.targetBudgetMs))
        ),
      ]);
    } catch {
      // Strictly on-device verified legal fallback when a restricted OEM WebView blocks Web Workers
      if (typeof window !== 'undefined') {
        try {
          const wWin = window as Window & {
            NexusAndroid?: { evaluatePositionNative?: (fen: string, botId: string, personality: string) => string };
            NexusFloatingBridge?: { evaluatePositionNative?: (fen: string, botId: string, personality: string) => string };
          };
          const nativeFn = wWin.NexusAndroid?.evaluatePositionNative || wWin.NexusFloatingBridge?.evaluatePositionNative;
          if (typeof nativeFn === 'function') {
            const rawJson = nativeFn(params.fen, bot.id, personality);
            if (rawJson) {
              const parsed = JSON.parse(rawJson) as { uci?: string; evaluationText?: string; depth?: number; computeMs?: number };
              if (parsed.uci) {
                const mv = parseUciMove(state, parsed.uci);
                if (mv) {
                  const nativeSuggestion = this.buildSuggestionObject({
                    fen: params.fen,
                    state,
                    uci: parsed.uci,
                    scoreCp: null,
                    mateIn: null,
                    depth: typeof parsed.depth === 'number' ? parsed.depth : 2,
                    pvUci: [parsed.uci],
                    bot,
                    personality,
                    timeControlClass,
                    computeMs: typeof parsed.computeMs === 'number' ? parsed.computeMs : 50,
                    targetBudgetMs: budget.targetBudgetMs,
                    isProvisional: false,
                    source: 'worker',
                  });
                  if (nativeSuggestion) {
                    if (typeof parsed.evaluationText === 'string' && parsed.evaluationText.trim()) {
                      nativeSuggestion.evalLabel = parsed.evaluationText.trim();
                    }
                    this.setCached(cacheKey, nativeSuggestion);
                    return nativeSuggestion;
                  }
                }
              }
            }
          }
        } catch {
          // ignore native fallback error
        }
      }
      return null;
    }

    if (this.currentEpoch !== epoch || !this.worker) return null;

    if (this.needsFlush) {
      const synced = await this.waitReady(2800);
      if (!synced) {
        this.terminate();
        try {
          await this.ensureWorker();
        } catch {
          return null;
        }
      }
      this.needsFlush = false;
    }

    if (this.currentEpoch !== epoch || !this.worker) return null;

    const w = this.worker;
    const isFullStrength = effectiveElo >= 3000 || isInfinitBot(bot);
    const skillLevel = params.eloOverride
      ? Math.max(0, Math.min(20, Math.round(((effectiveElo - 400) / 3100) * 20)))
      : bot.skillLevel;
    const botDepthCap =
      !isFullStrength && bot.maxDepth > 0
        ? Math.max(1, Math.min(budget.maxDepth, bot.maxDepth))
        : budget.maxDepth;
    const multiPv = 1;
    const useLimit = !isFullStrength && effectiveElo >= 1320 && effectiveElo <= 2850;
    const clampedElo = Math.max(1320, Math.min(3190, Math.round(effectiveElo)));
    const strengthSig = `${skillLevel}|${useLimit}|${useLimit ? clampedElo : 0}`;
    const optSig = `${strengthSig}|${multiPv}`;

    if (optSig !== this.lastOptionsSignature) {
      w.postMessage(`setoption name Skill Level value ${skillLevel}`);
      if (useLimit) {
        w.postMessage('setoption name UCI_LimitStrength value true');
        w.postMessage(`setoption name UCI_Elo value ${clampedElo}`);
      } else {
        w.postMessage('setoption name UCI_LimitStrength value false');
      }
      w.postMessage(`setoption name MultiPV value ${multiPv}`);
      if (strengthSig !== this.lastStrengthSignature) {
        w.postMessage('ucinewgame');
        this.lastStrengthSignature = strengthSig;
      }
      const synced = await this.waitReady(3000);
      if (!synced) {
        this.terminate();
        return null;
      }
      this.lastOptionsSignature = optSig;
      if (this.currentEpoch !== epoch || !this.worker) return null;
    }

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
              this.needsFlush = true;
              const sortedEntries = Array.from(j.lines.entries()).sort((a, b) => a[0] - b[0]);
              const lines = sortedEntries.map((entry) => entry[1]);
              const top = j.lines.get(1) || lines[0] || null;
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

      w.postMessage(`position fen ${params.fen}`);
      w.postMessage(`go depth ${botDepthCap} movetime ${budget.engineThinkMs}`);
    });

    if (!result || this.currentEpoch !== epoch) return null;

    const chosenUci = result.bestUci;
    const chosenScore = result.scoreCp;
    const chosenMate = result.mateIn;
    const chosenPvUci = result.pvUci;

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
      return null;
    }

    this.setCached(cacheKey, suggestion);
    return suggestion;
  }
}

export const brawlAnalysisEngine = new BrawlAnalysisEngine();
