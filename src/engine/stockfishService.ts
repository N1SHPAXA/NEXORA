import {
  applyMove,
  fenToState,
  generateLegalMoves,
  moveToUci,
  parseUciMove,
  toAlgebraic,
} from '../../shared/chessRules';
import { apiRequest } from '../services/api';
import { pickFallbackAiMove } from './chessEngine';
import type {
  ChessBotProfile,
  InfinitAiExplanation,
  InfinitCapabilities,
  InfinitSearchSnapshot,
} from '../types/chess';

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
        }, 4500);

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
    if (this.activeJob) {
      const stalledJob = this.activeJob;
      if (this.worker) {
        this.worker.postMessage('stop');
      }
      window.setTimeout(() => {
        if (this.activeJob === stalledJob) {
          this.activeJob = null;
          window.clearTimeout(stalledJob.timeoutId);
          stalledJob.resolve({ bestMove: null, lines: [], depth: 0 });
        }
      }, 150);
    }
    for (const [id, entry] of this.activeInfinitSlots.entries()) {
      if (entry.slot === 'default') {
        entry.controller.abort();
        this.activeInfinitSlots.delete(id);
        void fetch('/api/chess/infinit/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ searchId: id, slot: 'default' }),
        }).catch(() => {});
      }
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
        if (this.activeJob && this.activeJob.resolve === resolve) {
          w.postMessage('stop');
          const pending = this.activeJob;
          window.setTimeout(() => {
            if (this.activeJob === pending) {
              this.activeJob = null;
              const sortedLines = Array.from(pending.lines.values()).sort((a, b) => a.multipv - b.multipv);
              const maxDepth = sortedLines.reduce((acc, l) => Math.max(acc, l.depth), 0);
              pending.resolve({
                bestMove: sortedLines[0]?.pv[0] ?? null,
                lines: sortedLines,
                depth: maxDepth,
              });
            }
          }, 220);
        }
      }, params.movetimeMs + 350);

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
    options?: {
      isCustomStart?: boolean;
      targetResponseMs?: number;
      maxResponseMs?: number;
    }
  ): Promise<{
    uci: string | null;
    evalCp: number | null;
    source: 'stockfish' | 'fallback' | 'book';
    aborted?: boolean;
    timedOut?: boolean;
    elapsedMs?: number;
  }> {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const getElapsed = () =>
      Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt));

    const epochAtStart = this.searchEpoch;
    const st = fenToState(fen);
    if (!st) return { uci: null, evalCp: null, source: 'fallback', elapsedMs: getElapsed() };
    const legal = generateLegalMoves(st);
    if (legal.length === 0) return { uci: null, evalCp: 0, source: 'fallback', elapsedMs: getElapsed() };

    const hasBudget =
      typeof options?.maxResponseMs === 'number' || typeof options?.targetResponseMs === 'number';
    const rawTarget = options?.targetResponseMs ?? options?.maxResponseMs ?? bot.moveTimeMs ?? 500;
    const rawMax = options?.maxResponseMs ?? rawTarget;
    const budgetMs = hasBudget ? Math.max(80, Math.min(rawTarget, rawMax)) : null;

    // 0. If INFINIT entity is routed through getBotMove directly, delegate to INFINIT stream under strict deadline
    if (bot.isInfinit || bot.id === 'bot_infinit') {
      const infinitBudget = budgetMs !== null ? Math.max(60, Math.floor(budgetMs * 0.85)) : Math.max(500, bot.moveTimeMs || 3000);
      let latestProvisional: InfinitSearchSnapshot | null = null;
      const streamHandle = this.streamInfinitSearch({
        fen,
        movetimeMs: infinitBudget,
        maxDepth: bot.maxDepth || 0,
        multiPv: 1,
        onProgress: (snap) => {
          latestProvisional = snap;
        },
      });

      let deadlineTimer: number | null = null;
      let hitDeadline = false;
      const raceTarget = budgetMs !== null
        ? Promise.race([
            streamHandle.promise,
            new Promise<InfinitSearchSnapshot>((resolve) => {
              deadlineTimer = window.setTimeout(() => {
                hitDeadline = true;
                streamHandle.cancel();
                if (latestProvisional) {
                  resolve({ ...latestProvisional, cancelled: false });
                  return;
                }
                const fb = pickFallbackAiMove(st, bot.rating || 3500);
                const fbUci = fb.move ? moveToUci(fb.move) : null;
                resolve({
                  searchId: streamHandle.searchId,
                  fen,
                  depth: 2,
                  seldepth: 2,
                  nodes: 0,
                  nps: 0,
                  hashfull: 0,
                  thinkingTimeMs: getElapsed(),
                  bestMoveUci: fbUci,
                  bestMoveSan: null,
                  scoreCp: fb.evalCp,
                  mateIn: null,
                  wdl: null,
                  lines: [],
                  engineConfig: {
                    engineName: 'Stockfish 17.1 (Deadline Fallback)',
                    threads: 1,
                    hashMb: 16,
                    nnueFiles: [],
                    skillLevel: 20,
                    limitStrength: false,
                  },
                  cancelled: false,
                  source: 'local-fallback',
                });
              }, Math.max(40, budgetMs - 15));
            }),
          ])
        : streamHandle.promise;

      const res = await raceTarget;
      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);
      if (epochAtStart !== this.searchEpoch && !hitDeadline) {
        return { uci: null, evalCp: null, source: 'stockfish', aborted: true, elapsedMs: getElapsed() };
      }
      if (res.cancelled && !hitDeadline) {
        return { uci: null, evalCp: null, source: 'stockfish', aborted: true, elapsedMs: getElapsed() };
      }
      if (res.bestMoveUci && parseUciMove(st, res.bestMoveUci)) {
        return {
          uci: res.bestMoveUci,
          evalCp: res.scoreCp,
          source: res.source === 'local-fallback' ? 'fallback' : 'stockfish',
          timedOut: hitDeadline,
          elapsedMs: getElapsed(),
        };
      }
    }

    // 1. Opening repertoire probe for early moves from standard starting setup only
    if (
      !options?.isCustomStart &&
      !(bot.isInfinit || bot.id === 'bot_infinit') &&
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
        return { uci: picked, evalCp: null, source: 'book', elapsedMs: getElapsed() };
      }
    }

    // 2. Calibrated Stockfish search with strict response-time deadline
    const searchMovetimeMs =
      budgetMs !== null
        ? Math.max(35, Math.floor(budgetMs * 0.8))
        : bot.moveTimeMs;

    let hitDeadline = false;
    let deadlineTimer: number | null = null;
    try {
      const searchPromise = this.runSerialized(async () => {
        const isSub1320 = bot.rating < 1320 && !bot.isInfinit;
        const isMaxPower = bot.rating >= 3050 || Boolean(bot.isInfinit);
        return this.executeSearch({
          fen,
          multiPv: isSub1320 ? 5 : 1,
          limitStrength: !isMaxPower,
          uciElo: Math.max(1320, Math.min(3190, bot.limitStrengthElo)),
          skillLevel: isMaxPower ? 20 : bot.skillLevel,
          depth: bot.maxDepth > 0 ? bot.maxDepth : undefined,
          movetimeMs: searchMovetimeMs,
          epoch: epochAtStart,
        });
      });

      const searchResult = await (budgetMs !== null
        ? Promise.race([
            searchPromise,
            new Promise<{ bestMove: string | null; lines: SearchLineParsed[]; depth: number }>((resolve) => {
              deadlineTimer = window.setTimeout(() => {
                hitDeadline = true;
                const provisionalLines = this.activeJob
                  ? Array.from(this.activeJob.lines.values()).sort((a, b) => a.multipv - b.multipv)
                  : [];
                const topMove = provisionalLines[0]?.pv[0] ?? null;
                if (this.worker && this.activeJob) {
                  this.worker.postMessage('stop');
                }
                resolve({
                  bestMove: topMove,
                  lines: provisionalLines,
                  depth: provisionalLines[0]?.depth ?? 0,
                });
              }, Math.max(40, budgetMs - 16));
            }),
          ])
        : searchPromise);

      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);

      if (epochAtStart !== this.searchEpoch && !hitDeadline) {
        return { uci: null, evalCp: null, source: 'stockfish', aborted: true, elapsedMs: getElapsed() };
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
              timedOut: hitDeadline,
              elapsedMs: getElapsed(),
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
          timedOut: hitDeadline,
          elapsedMs: getElapsed(),
        };
      }
    } catch {
      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);
      if (epochAtStart !== this.searchEpoch && !hitDeadline) {
        return { uci: null, evalCp: null, source: 'stockfish', aborted: true, elapsedMs: getElapsed() };
      }
    }

    const fb = pickFallbackAiMove(st, bot.rating);
    return {
      uci: fb.move ? moveToUci(fb.move) : null,
      evalCp: fb.evalCp,
      source: 'fallback',
      timedOut: hitDeadline,
      elapsedMs: getElapsed(),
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

  private infinitCapabilitiesCache: InfinitCapabilities | null = null;
  private activeInfinitSearchId: string | null = null;
  private activeInfinitAbort: AbortController | null = null;
  private activeInfinitSlots = new Map<string, { controller: AbortController; slot: string }>();

  public async getInfinitCapabilities(forceRefresh = false): Promise<InfinitCapabilities> {
    if (this.infinitCapabilitiesCache && !forceRefresh) {
      return this.infinitCapabilitiesCache;
    }
    try {
      const res = await apiRequest<{ capabilities: InfinitCapabilities }>(
        '/api/chess/infinit/capabilities'
      );
      if (res?.capabilities) {
        this.infinitCapabilitiesCache = res.capabilities;
        return res.capabilities;
      }
    } catch {
      // Fall back to local browser telemetry if server probe fails
    }

    const browserCores =
      typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
        ? Math.max(1, navigator.hardwareConcurrency)
        : 1;
    const browserMemGb =
      typeof navigator !== 'undefined' && typeof (navigator as { deviceMemory?: number }).deviceMemory === 'number'
        ? Number((navigator as { deviceMemory?: number }).deviceMemory)
        : 2;
    const totalMemMb = Math.round(browserMemGb * 1024);
    const fallback: InfinitCapabilities = {
      engineName: 'Stockfish 17.1 WASM',
      binaryVariant: 'lite-single',
      nnueFiles: ['nn-37f18f62d772.nnue'],
      cpuCores: browserCores,
      totalMemoryMb: totalMemMb,
      freeMemoryMb: Math.round(totalMemMb * 0.5),
      safeMaxThreads: 1,
      recommendedThreads: 1,
      safeMaxHashMb: 128,
      recommendedHashMb: 64,
      supportsMultithreading: false,
      supportsWdl: false,
    };
    return fallback;
  }

  public async stopInfinitSearch(searchId?: string, slotOverride?: string): Promise<void> {
    const targetId = searchId || this.activeInfinitSearchId;
    let resolvedSlot = slotOverride || 'default';
    if (targetId && this.activeInfinitSlots.has(targetId)) {
      const entry = this.activeInfinitSlots.get(targetId)!;
      resolvedSlot = slotOverride || entry.slot;
      entry.controller.abort();
      this.activeInfinitSlots.delete(targetId);
    }
    if (this.activeInfinitAbort && (!targetId || targetId === this.activeInfinitSearchId)) {
      this.activeInfinitAbort.abort();
      this.activeInfinitAbort = null;
    }
    if (resolvedSlot === 'default') {
      this.stopActiveSearch();
    }
    if (targetId) {
      try {
        await fetch('/api/chess/infinit/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ searchId: targetId, slot: resolvedSlot }),
        });
      } catch {
        // ignore network cancellation errors
      }
    }
  }

  public streamInfinitSearch(params: {
    fen: string;
    movetimeMs?: number;
    maxDepth?: number;
    multiPv?: number;
    threads?: number;
    hashMb?: number;
    slot?: 'default' | 'brawl_w' | 'brawl_b';
    signal?: AbortSignal;
    onProgress?: (snap: InfinitSearchSnapshot) => void;
  }): { searchId: string; promise: Promise<InfinitSearchSnapshot>; cancel: () => void } {
    const searchId = `inf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    const resolvedSlot = params.slot || 'default';
    let userCancelled = false;
    let latestSnapshot: InfinitSearchSnapshot | null = null;

    for (const [prevId, entry] of this.activeInfinitSlots.entries()) {
      if (entry.slot === resolvedSlot) {
        entry.controller.abort();
        this.activeInfinitSlots.delete(prevId);
      }
    }
    this.activeInfinitSlots.set(searchId, { controller, slot: resolvedSlot });
    this.activeInfinitAbort = controller;
    this.activeInfinitSearchId = searchId;

    if (params.signal) {
      if (params.signal.aborted) {
        userCancelled = true;
        controller.abort();
      } else {
        params.signal.addEventListener(
          'abort',
          () => {
            userCancelled = true;
            controller.abort();
            this.activeInfinitSlots.delete(searchId);
            void fetch('/api/chess/infinit/stop', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ searchId, slot: resolvedSlot }),
            }).catch(() => {});
          },
          { once: true }
        );
      }
    }

    const validateSnapshotMove = (snap: InfinitSearchSnapshot): InfinitSearchSnapshot => {
      const st = fenToState(params.fen);
      if (!st) return snap;
      const legal = generateLegalMoves(st);
      if (legal.length === 0) {
        return { ...snap, bestMoveUci: null, bestMoveSan: null };
      }
      if (snap.bestMoveUci && parseUciMove(st, snap.bestMoveUci)) {
        return snap;
      }
      const lineMove = snap.lines.find((l) => l.bestMoveUci && parseUciMove(st, l.bestMoveUci));
      if (lineMove) {
        const mv = parseUciMove(st, lineMove.bestMoveUci)!;
        return {
          ...snap,
          bestMoveUci: lineMove.bestMoveUci,
          bestMoveSan: toAlgebraic(st, mv, applyMove(st, mv)),
        };
      }
      return snap;
    };

    const runLocalUnrestrictedFallback = async (): Promise<InfinitSearchSnapshot> => {
      const st = fenToState(params.fen);
      const localRes = await this.analyzePosition(params.fen, {
        depth: params.maxDepth && params.maxDepth > 0 ? Math.min(20, params.maxDepth) : 16,
        movetimeMs: Math.min(4500, Math.max(60, params.movetimeMs ?? 2000)),
        multiPv: Math.min(3, Math.max(1, params.multiPv ?? 1)),
      });
      const mv = st && localRes.bestMoveUci ? parseUciMove(st, localRes.bestMoveUci) : null;
      const bestMoveSan = st && mv ? toAlgebraic(st, mv, applyMove(st, mv)) : null;
      return {
        searchId,
        fen: params.fen,
        depth: localRes.depth,
        seldepth: localRes.depth,
        nodes: 0,
        nps: 0,
        hashfull: 0,
        thinkingTimeMs: Math.min(4500, params.movetimeMs ?? 2000),
        bestMoveUci: localRes.bestMoveUci,
        bestMoveSan,
        scoreCp: localRes.scoreCp,
        mateIn: localRes.mateIn,
        wdl: null,
        lines: localRes.lines.map((l) => ({
          multipv: l.multipv,
          depth: l.depth,
          seldepth: l.depth,
          scoreCp: l.scoreCp,
          mateIn: l.mateIn,
          wdl: null,
          nodes: 0,
          nps: 0,
          hashfull: 0,
          timeMs: 0,
          pvUci: l.pvUci,
          pvSan: l.pvSan,
          bestMoveUci: l.bestMoveUci,
        })),
        engineConfig: {
          engineName: 'Stockfish 17.1 WASM (Local Fallback)',
          threads: 1,
          hashMb: 16,
          nnueFiles: ['nn-37f18f62d772.nnue'],
          skillLevel: 20,
          limitStrength: false,
        },
        cancelled: userCancelled,
        source: 'local-fallback',
      };
    };

    const promise = (async (): Promise<InfinitSearchSnapshot> => {
      try {
        const res = await fetch('/api/chess/infinit/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            searchId,
            slot: params.slot || 'default',
            fen: params.fen,
            movetimeMs: params.movetimeMs ?? 3000,
            maxDepth: params.maxDepth ?? 0,
            multiPv: params.multiPv ?? 1,
            threads: params.threads,
            hashMb: params.hashMb,
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`INFINIT stream returned status ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let completedSnapshot: InfinitSearchSnapshot | null = null;
        let streamError: string | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';
          for (const block of blocks) {
            const lines = block.split('\n');
            let eventType = 'message';
            const dataParts: string[] = [];
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataParts.push(line.slice(5).trim());
              }
            }
            if (dataParts.length === 0) continue;
            const rawJson = dataParts.join('\n');
            try {
              const payload = JSON.parse(rawJson) as Record<string, unknown>;
              if (eventType === 'progress') {
                const snap = validateSnapshotMove({
                  ...(payload as unknown as InfinitSearchSnapshot),
                  source: 'server-infinit',
                });
                latestSnapshot = snap;
                params.onProgress?.(snap);
              } else if (eventType === 'complete') {
                completedSnapshot = validateSnapshotMove({
                  ...(payload as unknown as InfinitSearchSnapshot),
                  source: 'server-infinit',
                });
              } else if (eventType === 'engine_error') {
                streamError = typeof payload.error === 'string' ? payload.error : 'Engine error';
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }

        if (streamError && !completedSnapshot) {
          throw new Error(streamError);
        }
        if (completedSnapshot) {
          return completedSnapshot;
        }
        if (latestSnapshot) {
          return { ...latestSnapshot, cancelled: userCancelled };
        }
        throw new Error('INFINIT stream completed without result.');
      } catch (err) {
        if (userCancelled || (err instanceof Error && err.name === 'AbortError')) {
          if (latestSnapshot) {
            return { ...latestSnapshot, cancelled: true };
          }
          return {
            searchId,
            fen: params.fen,
            depth: 0,
            seldepth: 0,
            nodes: 0,
            nps: 0,
            hashfull: 0,
            thinkingTimeMs: 0,
            bestMoveUci: null,
            bestMoveSan: null,
            scoreCp: null,
            mateIn: null,
            wdl: null,
            lines: [],
            engineConfig: {
              engineName: 'Stockfish 17.1 WASM Multithreaded',
              threads: params.threads || 1,
              hashMb: params.hashMb || 256,
              nnueFiles: [],
              skillLevel: 20,
              limitStrength: false,
            },
            cancelled: true,
            source: 'server-infinit',
          };
        }
        return runLocalUnrestrictedFallback();
      } finally {
        this.activeInfinitSlots.delete(searchId);
        if (this.activeInfinitSearchId === searchId) {
          this.activeInfinitSearchId = null;
          this.activeInfinitAbort = null;
        }
      }
    })();

    const cancel = () => {
      userCancelled = true;
      void this.stopInfinitSearch(searchId, resolvedSlot);
    };

    return { searchId, promise, cancel };
  }

  public async requestInfinitAiExplanation(payload: {
    fen: string;
    sideToMove: 'w' | 'b';
    depth: number;
    evalLabel: string;
    wdlText?: string;
    bestMoveSan: string;
    lines: Array<{ scoreLabel: string; pvSanText: string }>;
  }): Promise<InfinitAiExplanation> {
    const res = await apiRequest<{ explanation: InfinitAiExplanation }>('/api/chess/infinit/explain', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res.explanation;
  }
}

export const stockfishService = new StockfishService();
