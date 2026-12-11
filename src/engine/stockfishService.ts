import {
  applyMove,
  fenToState,
  generateLegalMoves,
  moveToUci,
  parseUciMove,
  toAlgebraic,
} from '../../shared/chessRules';
import { pickFallbackAiMove } from './chessEngine';
import type { ChessBotProfile } from '../types/chess';

export interface EnginePvLine {
  multipv: number;
  depth: number;
  scoreCp: number | null; // Normalized from White's perspective
  mateIn: number | null; // Positive = White mates in N, Negative = Black mates in N
  pvUci: string[];
  pvSan: string[];
  bestMoveUci: string;
}

export interface EngineAnalysisResult {
  fen: string;
  depth: number;
  bestMoveUci: string | null;
  scoreCp: number | null; // White's perspective
  mateIn: number | null; // White's perspective
  lines: EnginePvLine[];
  source: 'stockfish' | 'fallback';
}

interface SearchLineParsed {
  multipv: number;
  depth: number;
  scoreType: 'cp' | 'mate';
  scoreValue: number;
  pv: string[];
}

class StockfishService {
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private readyResolvers: Array<() => void> = [];
  private activeJob: {
    lines: Map<number, SearchLineParsed>;
    resolve: (res: { bestMove: string | null; lines: SearchLineParsed[]; depth: number }) => void;
    reject: (err: Error) => void;
    timeoutId: number;
    turn: 'w' | 'b';
  } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private workerBroken = false;
  private searchEpoch = 0;

  private ensureWorker(): Promise<void> {
    if (typeof window === 'undefined' || typeof Worker === 'undefined' || this.workerBroken) {
      return Promise.reject(new Error('Stockfish Web Worker unavailable'));
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        const w = new Worker('/stockfish/stockfish-17.1-lite-single-03e3232.js');
        this.worker = w;
        let uciOk = false;

        const failTimer = window.setTimeout(() => {
          if (!uciOk) {
            this.workerBroken = true;
            this.initPromise = null;
            reject(new Error('Stockfish initialization timed out'));
          }
        }, 15000);

        w.onmessage = (event: MessageEvent<string>) => {
          const raw = typeof event.data === 'string' ? event.data : String(event.data || '');
          const lines = raw.split(/\r?\n/);
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            if (trimmed === 'uciok') {
              uciOk = true;
              w.postMessage('isready');
              continue;
            }
            if (trimmed === 'readyok') {
              window.clearTimeout(failTimer);
              const resolvers = this.readyResolvers.splice(0, this.readyResolvers.length);
              resolvers.forEach((fn) => fn());
              resolve();
              continue;
            }
            this.handleSearchLine(trimmed);
          }
        };

        w.onerror = () => {
          window.clearTimeout(failTimer);
          this.workerBroken = true;
          this.initPromise = null;
          if (this.activeJob) {
            const job = this.activeJob;
            this.activeJob = null;
            window.clearTimeout(job.timeoutId);
            job.reject(new Error('Stockfish worker error'));
          }
          reject(new Error('Stockfish worker failed to load'));
        };

        w.postMessage('uci');
      } catch (err) {
        this.workerBroken = true;
        this.initPromise = null;
        reject(err instanceof Error ? err : new Error('Failed to spawn Stockfish worker'));
      }
    });

    return this.initPromise;
  }

  private waitReady(): Promise<void> {
    if (!this.worker) return Promise.reject(new Error('No worker'));
    return new Promise<void>((resolve) => {
      this.readyResolvers.push(resolve);
      this.worker?.postMessage('isready');
    });
  }

  private handleSearchLine(line: string) {
    const job = this.activeJob;
    if (!job) return;

    if (line.startsWith('info ') && line.includes(' pv ') && line.includes(' score ')) {
      const depthMatch = line.match(/\bdepth (\d+)\b/);
      const multiPvMatch = line.match(/\bmultipv (\d+)\b/);
      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)\b/);
      const pvIndex = line.indexOf(' pv ');
      if (!scoreMatch || pvIndex === -1) return;
      if (/\b(lowerbound|upperbound)\b/.test(line)) return;

      const depth = depthMatch ? Number.parseInt(depthMatch[1], 10) : 1;
      const multipv = multiPvMatch ? Number.parseInt(multiPvMatch[1], 10) : 1;
      const scoreType = scoreMatch[1] as 'cp' | 'mate';
      const scoreValue = Number.parseInt(scoreMatch[2], 10);
      const pv = line
        .slice(pvIndex + 4)
        .trim()
        .split(/\s+/)
        .filter((tok) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(tok));

      if (pv.length > 0) {
        const existing = job.lines.get(multipv);
        if (!existing || depth >= existing.depth) {
          job.lines.set(multipv, {
            multipv,
            depth,
            scoreType,
            scoreValue,
            pv,
          });
        }
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const parts = line.split(/\s+/);
      const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
      this.activeJob = null;
      window.clearTimeout(job.timeoutId);
      const sortedLines = Array.from(job.lines.values()).sort((a, b) => a.multipv - b.multipv);
      const maxDepth = sortedLines.reduce((acc, l) => Math.max(acc, l.depth), 0);
      job.resolve({ bestMove: bm, lines: sortedLines, depth: maxDepth });
    }
  }

  public stopActiveSearch() {
    this.searchEpoch += 1;
    if (this.worker && this.activeJob) {
      this.worker.postMessage('stop');
    }
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async executeSearch(params: {
    fen: string;
    multiPv: number;
    limitStrength: boolean;
    uciElo: number;
    skillLevel: number;
    depth?: number;
    movetimeMs: number;
    epoch: number;
  }): Promise<{ bestMove: string | null; lines: SearchLineParsed[]; depth: number }> {
    if (params.epoch !== this.searchEpoch) {
      return { bestMove: null, lines: [], depth: 0 };
    }
    await this.ensureWorker();
    if (params.epoch !== this.searchEpoch) {
      return { bestMove: null, lines: [], depth: 0 };
    }
    const w = this.worker;
    if (!w) throw new Error('Stockfish worker missing');

    const st = fenToState(params.fen);
    const turn = st?.turn || 'w';

    w.postMessage('stop');
    w.postMessage(`setoption name MultiPV value ${Math.max(1, Math.min(6, params.multiPv))}`);
    w.postMessage(`setoption name Skill Level value ${Math.max(0, Math.min(20, params.skillLevel))}`);
    w.postMessage(`setoption name UCI_LimitStrength value ${params.limitStrength ? 'true' : 'false'}`);
    if (params.limitStrength) {
      const clampedElo = Math.max(1320, Math.min(3190, Math.round(params.uciElo)));
      w.postMessage(`setoption name UCI_Elo value ${clampedElo}`);
    }
    await this.waitReady();

    if (params.epoch !== this.searchEpoch) {
      return { bestMove: null, lines: [], depth: 0 };
    }

    return new Promise((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        if (this.activeJob) {
          w.postMessage('stop');
        }
      }, params.movetimeMs + 2500);

      this.activeJob = {
        lines: new Map(),
        resolve,
        reject,
        timeoutId,
        turn,
      };

      w.postMessage(`position fen ${params.fen}`);
      if (params.depth && params.depth > 0) {
        w.postMessage(`go depth ${params.depth} movetime ${params.movetimeMs}`);
      } else {
        w.postMessage(`go movetime ${params.movetimeMs}`);
      }
    });
  }

  public async getBotMove(
    fen: string,
    bot: ChessBotProfile,
    playedMovesUci: string[] = [],
    options?: { isCustomStart?: boolean }
  ): Promise<{ uci: string | null; evalCp: number | null; source: 'stockfish' | 'fallback' | 'book'; aborted?: boolean }> {
    const epochAtStart = this.searchEpoch;
    const st = fenToState(fen);
    if (!st) return { uci: null, evalCp: null, source: 'fallback' };
    const legal = generateLegalMoves(st);
    if (legal.length === 0) return { uci: null, evalCp: 0, source: 'fallback' };

    // 1. Opening repertoire probe for early moves from standard starting setup only
    if (
      !options?.isCustomStart &&
      playedMovesUci.length < 10 &&
      bot.preferredOpenings.length > 0 &&
      Math.random() < 0.85
    ) {
      const candidates: string[] = [];
      for (const line of bot.preferredOpenings) {
        const tokens = line.trim().split(/\s+/);
        if (playedMovesUci.length >= tokens.length) continue;
        let matches = true;
        for (let i = 0; i < playedMovesUci.length; i++) {
          if (tokens[i] !== playedMovesUci[i]) {
            matches = false;
            break;
          }
        }
        if (matches) {
          const nextUci = tokens[playedMovesUci.length];
          if (parseUciMove(st, nextUci)) {
            candidates.push(nextUci);
          }
        }
      }
      if (candidates.length > 0) {
        const picked = candidates[Math.floor(Math.random() * candidates.length)];
        return { uci: picked, evalCp: null, source: 'book' };
      }
    }

    // 2. Calibrated Stockfish search (unrestricted Skill Level 20 for Elite / 3500 Final Boss)
    try {
      const searchResult = await this.runSerialized(async () => {
        const isSub1320 = bot.rating < 1320;
        const isMaxPower = bot.rating >= 3050;
        return this.executeSearch({
          fen,
          multiPv: isSub1320 ? 5 : 1,
          limitStrength: !isMaxPower,
          uciElo: Math.max(1320, Math.min(3190, bot.limitStrengthElo)),
          skillLevel: bot.skillLevel,
          depth: bot.maxDepth > 0 ? bot.maxDepth : undefined,
          movetimeMs: bot.moveTimeMs,
          epoch: epochAtStart,
        });
      });

      if (epochAtStart !== this.searchEpoch) {
        return { uci: null, evalCp: null, source: 'stockfish', aborted: true };
      }

      if (bot.rating < 1320 && searchResult.lines.length > 1) {
        const roll = Math.random();
        if (roll < bot.blunderRate) {
          const pool = searchResult.lines.slice(1);
          const pick =
            bot.rating < 650
              ? pool[Math.floor(Math.random() * pool.length)]
              : pool[Math.floor(Math.random() * Math.min(2, pool.length))];
          if (pick?.pv[0] && parseUciMove(st, pick.pv[0])) {
            return {
              uci: pick.pv[0],
              evalCp: pick.scoreType === 'cp' ? pick.scoreValue : null,
              source: 'stockfish',
            };
          }
        }
      }

      if (searchResult.bestMove && parseUciMove(st, searchResult.bestMove)) {
        const top = searchResult.lines[0];
        return {
          uci: searchResult.bestMove,
          evalCp: top?.scoreType === 'cp' ? top.scoreValue : null,
          source: 'stockfish',
        };
      }
    } catch {
      if (epochAtStart !== this.searchEpoch) {
        return { uci: null, evalCp: null, source: 'stockfish', aborted: true };
      }
    }

    const fb = pickFallbackAiMove(st, bot.rating);
    return {
      uci: fb.move ? moveToUci(fb.move) : null,
      evalCp: fb.evalCp,
      source: 'fallback',
    };
  }

  public async analyzePosition(
    fen: string,
    options?: { depth?: number; movetimeMs?: number; multiPv?: number }
  ): Promise<EngineAnalysisResult> {
    const st = fenToState(fen);
    const turnSign = st?.turn === 'b' ? -1 : 1;
    const multiPv = Math.max(1, Math.min(3, options?.multiPv ?? 3));
    const depth = options?.depth ?? 14;
    const movetimeMs = options?.movetimeMs ?? 650;

    const epochAtStart = this.searchEpoch;
    try {
      const raw = await this.runSerialized(() =>
        this.executeSearch({
          fen,
          multiPv,
          limitStrength: false,
          uciElo: 3190,
          skillLevel: 20,
          depth,
          movetimeMs,
          epoch: epochAtStart,
        })
      );

      const lines: EnginePvLine[] = raw.lines.map((line) => {
        const pvSan: string[] = [];
        if (st) {
          let cursor = st;
          for (const uci of line.pv.slice(0, 8)) {
            const mv = parseUciMove(cursor, uci);
            if (!mv) break;
            const next = applyMove(cursor, mv);
            pvSan.push(toAlgebraic(cursor, mv, next));
            cursor = next;
          }
        }
        return {
          multipv: line.multipv,
          depth: line.depth,
          scoreCp: line.scoreType === 'cp' ? line.scoreValue * turnSign : null,
          mateIn: line.scoreType === 'mate' ? line.scoreValue * turnSign : null,
          pvUci: line.pv,
          pvSan,
          bestMoveUci: line.pv[0] || '',
        };
      });

      const bestLine = lines[0];
      return {
        fen,
        depth: raw.depth,
        bestMoveUci: raw.bestMove || bestLine?.bestMoveUci || null,
        scoreCp: bestLine?.scoreCp ?? null,
        mateIn: bestLine?.mateIn ?? null,
        lines,
        source: 'stockfish',
      };
    } catch {
      if (!st) {
        return {
          fen,
          depth: 0,
          bestMoveUci: null,
          scoreCp: 0,
          mateIn: null,
          lines: [],
          source: 'fallback',
        };
      }
      const fb = pickFallbackAiMove(st, 2000);
      const uci = fb.move ? moveToUci(fb.move) : null;
      const san = fb.move ? toAlgebraic(st, fb.move, applyMove(st, fb.move)) : null;
      return {
        fen,
        depth: 3,
        bestMoveUci: uci,
        scoreCp: fb.evalCp,
        mateIn: null,
        lines: uci
          ? [
              {
                multipv: 1,
                depth: 3,
                scoreCp: fb.evalCp,
                mateIn: null,
                pvUci: [uci],
                pvSan: san ? [san] : [],
                bestMoveUci: uci,
              },
            ]
          : [],
        source: 'fallback',
      };
    }
  }
}

export const stockfishService = new StockfishService();
