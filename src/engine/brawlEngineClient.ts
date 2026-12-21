import {
  applyMove,
  fenToState,
  generateLegalMoves,
  moveToUci,
  parseUciMove,
  toAlgebraic,
  type ChessState,
  type Color,
  type Move,
} from '../../shared/chessRules';
import { isInfinitBot } from '../data/chessBots';
import { resolveApiUrl } from '../services/api';
import { pickFallbackAiMove } from './chessEngine';
import { stockfishService } from './stockfishService';
import type {
  BrawlSideConfig,
  InfinitCapabilities,
  InfinitSearchSnapshot,
} from '../types/chess';

interface WorkerSearchResult {
  bestMove: string | null;
  scoreCp: number | null;
  mateIn: number | null;
  depth: number;
  nps: number;
  nodes: number;
  bestLineSan: string[];
  aborted?: boolean;
}

interface WorkerSearchJob {
  lines: Map<number, { multipv: number; depth: number; scoreType: 'cp' | 'mate'; scoreValue: number; pv: string[] }>;
  resolve: (res: WorkerSearchResult) => void;
  reject: (err: Error) => void;
  timeoutId: number;
  flushTimerId: number | null;
  state: ChessState;
  epoch: number;
}

class IndependentStockfishWorkerSlot {
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private readyResolvers: Array<() => void> = [];
  private activeJob: WorkerSearchJob | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private lastFailureAt = 0;
  private consecutiveFailures = 0;
  private needsFlush = false;
  private lastOptionsSignature: string | null = null;
  private lastStrengthSignature: string | null = null;

  public prewarm(): void {
    void this.ensureWorker().catch(() => {});
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private ensureWorker(): Promise<void> {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      return Promise.reject(new Error('Web Worker unavailable'));
    }
    if (this.consecutiveFailures >= 3 && Date.now() - this.lastFailureAt < 10_000) {
      return Promise.reject(new Error('Stockfish worker cooling down after repeated errors'));
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      try {
        const w = new Worker('/stockfish/stockfish-17.1-lite-single-03e3232.js');
        this.worker = w;
        let uciOk = false;

        const failTimer = window.setTimeout(() => {
          if (!uciOk && !settled) {
            settled = true;
            this.consecutiveFailures += 1;
            this.lastFailureAt = Date.now();
            this.resetWorker();
            reject(new Error('Stockfish worker boot timed out'));
          }
        }, 12_000);

        w.onmessage = (ev: MessageEvent<string>) => {
          const raw = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
          for (const rawLine of raw.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line) continue;
            if (line === 'uciok') {
              uciOk = true;
              w.postMessage('isready');
              continue;
            }
            if (line === 'readyok') {
              window.clearTimeout(failTimer);
              this.consecutiveFailures = 0;
              const fns = this.readyResolvers.splice(0, this.readyResolvers.length);
              fns.forEach((f) => f());
              if (!settled) {
                settled = true;
                resolve();
              }
              continue;
            }
            this.handleLine(line);
          }
        };

        w.onerror = () => {
          window.clearTimeout(failTimer);
          this.consecutiveFailures += 1;
          this.lastFailureAt = Date.now();
          const pending = this.activeJob;
          this.resetWorker();
          if (pending) {
            window.clearTimeout(pending.timeoutId);
            if (pending.flushTimerId !== null) window.clearTimeout(pending.flushTimerId);
            pending.reject(new Error('Independent Stockfish worker crashed'));
          }
          if (!settled) {
            settled = true;
            reject(new Error('Stockfish worker error'));
          }
        };

        w.postMessage('uci');
      } catch (err) {
        this.consecutiveFailures += 1;
        this.lastFailureAt = Date.now();
        this.initPromise = null;
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error('Worker creation failed'));
        }
      }
    });

    return this.initPromise;
  }

  private waitReady(timeoutMs = 2800): Promise<boolean> {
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

  private handleLine(line: string) {
    const job = this.activeJob;
    if (!job) return;

    if (line.startsWith('info ') && line.includes(' pv ') && line.includes(' score ')) {
      if (/\b(lowerbound|upperbound)\b/.test(line)) return;
      const depthMatch = line.match(/\bdepth (\d+)\b/);
      const multipvMatch = line.match(/\bmultipv (\d+)\b/);
      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)\b/);
      const pvIdx = line.indexOf(' pv ');
      if (!scoreMatch || pvIdx === -1) return;

      const depth = depthMatch ? Number.parseInt(depthMatch[1], 10) : 1;
      const multipv = multipvMatch ? Number.parseInt(multipvMatch[1], 10) : 1;
      const scoreType = scoreMatch[1] as 'cp' | 'mate';
      const scoreValue = Number.parseInt(scoreMatch[2], 10);
      const pv = line
        .slice(pvIdx + 4)
        .trim()
        .split(/\s+/)
        .filter((tok) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(tok));

      if (pv.length > 0) {
        const prev = job.lines.get(multipv);
        if (!prev || depth >= prev.depth) {
          job.lines.set(multipv, { multipv, depth, scoreType, scoreValue, pv });
        }
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const parts = line.split(/\s+/);
      const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
      this.activeJob = null;
      window.clearTimeout(job.timeoutId);
      if (job.flushTimerId !== null) window.clearTimeout(job.flushTimerId);

      const primary = job.lines.get(1);
      const turnSign = job.state.turn === 'b' ? -1 : 1;
      const scoreCp = primary && primary.scoreType === 'cp' ? primary.scoreValue * turnSign : null;
      const mateIn = primary && primary.scoreType === 'mate' ? primary.scoreValue * turnSign : null;

      const bestLineSan: string[] = [];
      if (primary) {
        let cur = job.state;
        for (const u of primary.pv.slice(0, 6)) {
          const mv = parseUciMove(cur, u);
          if (!mv) break;
          const next = applyMove(cur, mv);
          bestLineSan.push(toAlgebraic(cur, mv, next));
          cur = next;
        }
      }

      job.resolve({
        bestMove: bm,
        scoreCp,
        mateIn,
        depth: primary?.depth || 1,
        nps: 0,
        nodes: 0,
        bestLineSan,
        aborted: job.epoch !== this.epoch,
      });
    }
  }

  public stop() {
    this.epoch += 1;
    const job = this.activeJob;
    if (job) {
      this.activeJob = null;
      this.needsFlush = true;
      window.clearTimeout(job.timeoutId);
      if (job.flushTimerId !== null) window.clearTimeout(job.flushTimerId);
      if (this.worker) {
        try {
          this.worker.postMessage('stop');
        } catch {
          // ignore
        }
      }
      job.resolve({
        bestMove: null,
        scoreCp: null,
        mateIn: null,
        depth: 0,
        nps: 0,
        nodes: 0,
        bestLineSan: [],
        aborted: true,
      });
    }
  }

  public newGame() {
    if (this.worker) {
      this.worker.postMessage('ucinewgame');
    }
  }

  public resetWorker() {
    this.epoch += 1;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
    }
    this.worker = null;
    this.initPromise = null;
    this.readyResolvers = [];
    this.needsFlush = false;
    this.lastOptionsSignature = null;
    this.lastStrengthSignature = null;
    if (this.activeJob) {
      const pending = this.activeJob;
      this.activeJob = null;
      window.clearTimeout(pending.timeoutId);
      if (pending.flushTimerId !== null) window.clearTimeout(pending.flushTimerId);
      pending.resolve({
        bestMove: null,
        scoreCp: null,
        mateIn: null,
        depth: 0,
        nps: 0,
        nodes: 0,
        bestLineSan: [],
        aborted: true,
      });
    }
  }

  public search(params: {
    fen: string;
    skillLevel: number;
    limitStrength: boolean;
    uciElo: number;
    movetimeMs: number;
    maxDepth?: number;
    multiPv?: number;
  }): Promise<WorkerSearchResult> {
    const myEpoch = ++this.epoch;
    if (this.activeJob) {
      const staleJob = this.activeJob;
      this.activeJob = null;
      this.needsFlush = true;
      window.clearTimeout(staleJob.timeoutId);
      if (staleJob.flushTimerId !== null) window.clearTimeout(staleJob.flushTimerId);
      if (this.worker) {
        try {
          this.worker.postMessage('stop');
        } catch {
          // ignore
        }
      }
      staleJob.resolve({
        bestMove: null,
        scoreCp: null,
        mateIn: null,
        depth: 0,
        nps: 0,
        nodes: 0,
        bestLineSan: [],
        aborted: true,
      });
    }

    return this.runSerialized(async (): Promise<WorkerSearchResult> => {
      if (myEpoch !== this.epoch) {
        return { bestMove: null, scoreCp: null, mateIn: null, depth: 0, nps: 0, nodes: 0, bestLineSan: [], aborted: true };
      }
      const state = fenToState(params.fen);
      if (!state) throw new Error('Invalid FEN position.');

      await this.ensureWorker();
      if (myEpoch !== this.epoch || !this.worker) {
        return { bestMove: null, scoreCp: null, mateIn: null, depth: 0, nps: 0, nodes: 0, bestLineSan: [], aborted: true };
      }

      // Ensure any prior 'stop' bestmove has flushed cleanly before starting new position/go
      if (this.needsFlush) {
        const synced = await this.waitReady(2800);
        if (!synced) {
          this.resetWorker();
          await this.ensureWorker();
        }
        this.needsFlush = false;
      }
      if (myEpoch !== this.epoch || !this.worker) {
        return { bestMove: null, scoreCp: null, mateIn: null, depth: 0, nps: 0, nodes: 0, bestLineSan: [], aborted: true };
      }

      const w = this.worker;
      const multiPv = Math.max(1, Math.min(4, params.multiPv ?? 1));
      const skillLevel = Math.max(0, Math.min(20, params.skillLevel));
      const uciElo = Math.max(1320, Math.min(3190, Math.round(params.uciElo)));
      const strengthSignature = `${skillLevel}|${params.limitStrength}|${params.limitStrength ? uciElo : 0}`;
      const optionsSignature = `${multiPv}|${strengthSignature}`;
      if (optionsSignature !== this.lastOptionsSignature) {
        w.postMessage(`setoption name MultiPV value ${multiPv}`);
        w.postMessage(`setoption name Skill Level value ${skillLevel}`);
        w.postMessage(`setoption name UCI_LimitStrength value ${params.limitStrength ? 'true' : 'false'}`);
        if (params.limitStrength) {
          w.postMessage(`setoption name UCI_Elo value ${uciElo}`);
        }
        if (strengthSignature !== this.lastStrengthSignature) {
          w.postMessage('ucinewgame');
          this.lastStrengthSignature = strengthSignature;
        }
        const ok = await this.waitReady(2800);
        if (!ok) {
          this.resetWorker();
          throw new Error('Stockfish worker stalled while configuring options');
        }
        this.lastOptionsSignature = optionsSignature;
      }

      if (myEpoch !== this.epoch || !this.worker) {
        return { bestMove: null, scoreCp: null, mateIn: null, depth: 0, nps: 0, nodes: 0, bestLineSan: [], aborted: true };
      }

      return new Promise<WorkerSearchResult>((resolve, reject) => {
        const job: WorkerSearchJob = {
          lines: new Map(),
          resolve,
          reject,
          timeoutId: 0,
          flushTimerId: null,
          state,
          epoch: myEpoch,
        };
        job.timeoutId = window.setTimeout(() => {
          if (this.activeJob === job) {
            this.needsFlush = true;
            try {
              w.postMessage('stop');
            } catch {
              // ignore
            }
            job.flushTimerId = window.setTimeout(() => {
              if (this.activeJob === job) {
                this.activeJob = null;
                const primary = job.lines.get(1);
                const turnSign = job.state.turn === 'b' ? -1 : 1;
                job.resolve({
                  bestMove: primary?.pv[0] ?? null,
                  scoreCp: primary && primary.scoreType === 'cp' ? primary.scoreValue * turnSign : null,
                  mateIn: primary && primary.scoreType === 'mate' ? primary.scoreValue * turnSign : null,
                  depth: primary?.depth || 1,
                  nps: 0,
                  nodes: 0,
                  bestLineSan: [],
                  aborted: false,
                });
              }
            }, 350);
          }
        }, params.movetimeMs + 1200);

        this.activeJob = job;

        w.postMessage(`position fen ${params.fen}`);
        if (params.maxDepth && params.maxDepth > 0) {
          w.postMessage(`go depth ${params.maxDepth} movetime ${params.movetimeMs}`);
        } else {
          w.postMessage(`go movetime ${params.movetimeMs}`);
        }
      });
    });
  }
}

export interface BrawlMoveSearchOutcome {
  move: Move;
  uci: string;
  scoreCp: number | null;
  mateIn: number | null;
  depth: number;
  nodes: number;
  nps: number;
  bestLineSan: string[];
  source: 'server-infinit' | 'worker-stockfish' | 'fallback';
}

export interface BrawlEvalResult {
  scoreCp: number | null;
  mateIn: number | null;
  depth: number;
  bestLineSan: string[];
}

class BrawlEngineOrchestrator {
  private whiteSlot = new IndependentStockfishWorkerSlot();
  private blackSlot = new IndependentStockfishWorkerSlot();
  private refereeSlot = new IndependentStockfishWorkerSlot();
  private sideEpochs: Record<Color, number> = { w: 0, b: 0 };
  private sideAbortControllers: Record<Color, AbortController | null> = { w: null, b: null };
  private sideSearchIds: Record<Color, string | null> = { w: null, b: null };

  public prewarm() {
    this.whiteSlot.prewarm();
    this.blackSlot.prewarm();
  }

  public resetForNewMatch() {
    this.stopAll();
    this.whiteSlot.newGame();
    this.blackSlot.newGame();
    this.refereeSlot.newGame();
  }

  public stopSide(side: Color) {
    this.sideEpochs[side] += 1;
    (side === 'w' ? this.whiteSlot : this.blackSlot).stop();
    const ac = this.sideAbortControllers[side];
    if (ac) {
      ac.abort();
      this.sideAbortControllers[side] = null;
    }
    const sid = this.sideSearchIds[side];
    if (sid) {
      this.sideSearchIds[side] = null;
      void fetch(resolveApiUrl('/api/chess/infinit/stop'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchId: sid,
          slot: side === 'w' ? 'brawl_w' : 'brawl_b',
        }),
      }).catch(() => {});
    }
  }

  public stopAll() {
    const hadAnyServerSearch = Boolean(this.sideSearchIds.w || this.sideSearchIds.b);
    this.stopSide('w');
    this.stopSide('b');
    this.refereeSlot.stop();
    if (hadAnyServerSearch) {
      void fetch(resolveApiUrl('/api/chess/infinit/stop'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stopAllBrawl: true }),
      }).catch(() => {});
    }
  }

  public shutdownWorkers() {
    this.stopAll();
    this.whiteSlot.resetWorker();
    this.blackSlot.resetWorker();
    this.refereeSlot.resetWorker();
  }

  public async evaluatePosition(fen: string): Promise<BrawlEvalResult> {
    const state = fenToState(fen);
    if (!state || generateLegalMoves(state).length === 0) {
      return { scoreCp: 0, mateIn: null, depth: 0, bestLineSan: [] };
    }
    try {
      const res = await this.refereeSlot.search({
        fen,
        skillLevel: 20,
        limitStrength: false,
        uciElo: 3200,
        movetimeMs: 220,
        maxDepth: 11,
        multiPv: 1,
      });
      return {
        scoreCp: res.scoreCp,
        mateIn: res.mateIn,
        depth: res.depth,
        bestLineSan: res.bestLineSan,
      };
    } catch {
      return { scoreCp: 0, mateIn: null, depth: 0, bestLineSan: [] };
    }
  }

  public async computeMoveForSide(params: {
    side: Color;
    sideConfig: BrawlSideConfig;
    opponentIsInfinit: boolean;
    fen: string;
    state?: ChessState;
    legalMoves?: Move[];
    moveHistoryUci: string[];
    capabilities: InfinitCapabilities | null;
    onProgress?: (snap: Partial<InfinitSearchSnapshot>) => void;
  }): Promise<BrawlMoveSearchOutcome> {
    const state = params.state || fenToState(params.fen);
    if (!state) throw new Error('Invalid game state FEN.');
    const legal = params.legalMoves || generateLegalMoves(state);
    if (legal.length === 0) throw new Error('No legal moves available.');

    const mySideEpoch = this.sideEpochs[params.side];
    const ensureNotCancelled = () => {
      if (mySideEpoch !== this.sideEpochs[params.side]) {
        throw new Error('Battle paused or stopped');
      }
    };

    const bot = params.sideConfig.bot;
    const isInf = isInfinitBot(bot);
    const isInstantBudget = params.sideConfig.thinkTimeMs <= 60;

    // 1. If INFINIT, use independent server-side slot ('brawl_w' or 'brawl_b') except in Instant mode where local unrestricted worker eliminates network roundtrip latency
    if (isInf) {
      if (!isInstantBudget) {
        const slot = params.side === 'w' ? 'brawl_w' : 'brawl_b';
        const maxThreads = params.capabilities?.safeMaxThreads || 2;
        const equalThreads = params.opponentIsInfinit
          ? Math.max(1, Math.floor(maxThreads / 2))
          : params.sideConfig.threads || params.capabilities?.recommendedThreads || 4;
        const equalHash = params.opponentIsInfinit
          ? Math.min(params.sideConfig.hashMb || 192, 192)
          : params.sideConfig.hashMb || params.capabilities?.recommendedHashMb || 256;

        const searchId = `brawl_${slot}_${Date.now()}`;
        this.sideSearchIds[params.side] = searchId;
        const ac = new AbortController();
        this.sideAbortControllers[params.side] = ac;

        try {
          const stream = stockfishService.streamInfinitSearch({
            fen: params.fen,
            movetimeMs: params.sideConfig.thinkTimeMs,
            maxDepth: params.sideConfig.maxDepth,
            multiPv: 1,
            threads: equalThreads,
            hashMb: equalHash,
            slot,
            signal: ac.signal,
            onProgress: (s) => {
              if (mySideEpoch === this.sideEpochs[params.side]) {
                params.onProgress?.(s);
              }
            },
          });
          const snap = await stream.promise;

          if (this.sideAbortControllers[params.side] === ac) {
            this.sideAbortControllers[params.side] = null;
          }
          if (this.sideSearchIds[params.side] === searchId) {
            this.sideSearchIds[params.side] = null;
          }
          ensureNotCancelled();
          if (snap.cancelled || ac.signal.aborted) {
            throw new Error('Battle paused or stopped');
          }

          if (snap.bestMoveUci) {
            const parsed = parseUciMove(state, snap.bestMoveUci);
            if (parsed) {
              return {
                move: parsed,
                uci: moveToUci(parsed),
                scoreCp: snap.scoreCp,
                mateIn: snap.mateIn,
                depth: snap.depth,
                nodes: snap.nodes,
                nps: snap.nps,
                bestLineSan: snap.lines[0]?.pvSan || [],
                source: snap.source === 'server-infinit' ? 'server-infinit' : 'worker-stockfish',
              };
            }
          }
        } catch (err) {
          if (this.sideAbortControllers[params.side] === ac) {
            this.sideAbortControllers[params.side] = null;
          }
          if (this.sideSearchIds[params.side] === searchId) {
            this.sideSearchIds[params.side] = null;
          }
          if (ac.signal.aborted || mySideEpoch !== this.sideEpochs[params.side]) {
            throw new Error('Battle paused or stopped');
          }
          // Fallback smoothly to unrestricted local slot worker if server SSE disconnected
          void err;
        }
      }

      ensureNotCancelled();
      const fallbackSlot = params.side === 'w' ? this.whiteSlot : this.blackSlot;
      try {
        const localRes = await fallbackSlot.search({
          fen: params.fen,
          skillLevel: 20,
          limitStrength: false,
          uciElo: 3500,
          movetimeMs: params.sideConfig.thinkTimeMs,
          maxDepth: params.sideConfig.maxDepth || 18,
        });
        ensureNotCancelled();
        if (localRes.aborted) {
          throw new Error('Battle paused or stopped');
        }
        const parsed = localRes.bestMove ? parseUciMove(state, localRes.bestMove) : null;
        if (parsed) {
          return {
            move: parsed,
            uci: moveToUci(parsed),
            scoreCp: localRes.scoreCp,
            mateIn: localRes.mateIn,
            depth: localRes.depth,
            nodes: localRes.nodes,
            nps: localRes.nps,
            bestLineSan: localRes.bestLineSan,
            source: 'worker-stockfish',
          };
        }
      } catch (err) {
        if (mySideEpoch !== this.sideEpochs[params.side]) {
          throw err instanceof Error ? err : new Error('Battle paused or stopped');
        }
        fallbackSlot.resetWorker();
      }
      ensureNotCancelled();
      const fb = pickFallbackAiMove(state, 3200);
      const move = fb.move || legal[0];
      return {
        move,
        uci: moveToUci(move),
        scoreCp: fb.evalCp,
        mateIn: null,
        depth: 2,
        nodes: 0,
        nps: 0,
        bestLineSan: [],
        source: 'fallback',
      };
    }

    // 2. Standard Bot: check preferred opening book sequence only if not customized depth/time override
    const ply = params.moveHistoryUci.length;
    if (ply < 10 && bot.preferredOpenings.length > 0 && Math.random() < 0.72) {
      const historyPrefix = params.moveHistoryUci.join(' ');
      const candidates = bot.preferredOpenings
        .map((line) => line.split(/\s+/))
        .filter((parts) => {
          if (parts.length <= ply) return false;
          if (ply === 0) return true;
          return parts.slice(0, ply).join(' ') === historyPrefix;
        });

      if (candidates.length > 0) {
        const picked = candidates[Math.floor(Math.random() * candidates.length)][ply];
        const parsedBook = parseUciMove(state, picked);
        if (parsedBook) {
          const bookDelayMs =
            params.sideConfig.bookDelayMs !== undefined
              ? Math.max(0, params.sideConfig.bookDelayMs)
              : Math.min(180, Math.max(25, Math.round(params.sideConfig.thinkTimeMs * 0.3)));
          if (bookDelayMs > 0) {
            await new Promise((r) => setTimeout(r, bookDelayMs));
          }
          ensureNotCancelled();
          return {
            move: parsedBook,
            uci: moveToUci(parsedBook),
            scoreCp: null,
            mateIn: null,
            depth: 0,
            nodes: 0,
            nps: 0,
            bestLineSan: [],
            source: 'worker-stockfish',
          };
        }
      }
    }

    // 3. Dedicated independent Stockfish Worker for White vs Black
    ensureNotCancelled();
    const slotWorker = params.side === 'w' ? this.whiteSlot : this.blackSlot;
    const useLimitStrength = bot.rating >= 1320 && bot.rating < 3050;
    const effectiveTime = Math.max(25, params.sideConfig.thinkTimeMs);
    const effectiveDepth = params.sideConfig.maxDepth > 0 ? params.sideConfig.maxDepth : bot.maxDepth;

    try {
      const res = await slotWorker.search({
        fen: params.fen,
        skillLevel: bot.skillLevel,
        limitStrength: useLimitStrength,
        uciElo: bot.limitStrengthElo,
        movetimeMs: effectiveTime,
        maxDepth: effectiveDepth,
        multiPv: bot.blunderRate > 0 ? 3 : 1,
      });

      ensureNotCancelled();
      if (res.aborted) {
        throw new Error('Battle paused or stopped');
      }

      // Calibrated beginner imperfection for sub-1320 bots
      if (bot.blunderRate > 0 && legal.length > 2 && Math.random() < bot.blunderRate) {
        const move = legal[Math.floor(Math.random() * Math.min(legal.length, 6))];
        return {
          move,
          uci: moveToUci(move),
          scoreCp: res.scoreCp,
          mateIn: res.mateIn,
          depth: res.depth,
          nodes: res.nodes,
          nps: res.nps,
          bestLineSan: res.bestLineSan,
          source: 'worker-stockfish',
        };
      }

      const parsed = res.bestMove ? parseUciMove(state, res.bestMove) : null;
      if (parsed) {
        return {
          move: parsed,
          uci: moveToUci(parsed),
          scoreCp: res.scoreCp,
          mateIn: res.mateIn,
          depth: res.depth,
          nodes: res.nodes,
          nps: res.nps,
          bestLineSan: res.bestLineSan,
          source: 'worker-stockfish',
        };
      }
    } catch (err) {
      if (mySideEpoch !== this.sideEpochs[params.side]) {
        throw err instanceof Error ? err : new Error('Battle paused or stopped');
      }
      // Crash recovery: reset crashed worker and fall back safely
      slotWorker.resetWorker();
    }

    ensureNotCancelled();
    const fb = pickFallbackAiMove(state, bot.rating || 1200);
    const fallbackMove = fb.move || legal[0];
    return {
      move: fallbackMove,
      uci: moveToUci(fallbackMove),
      scoreCp: fb.evalCp,
      mateIn: null,
      depth: 1,
      nodes: 0,
      nps: 0,
      bestLineSan: [],
      source: 'fallback',
    };
  }
}

export const brawlEngine = new BrawlEngineOrchestrator();
