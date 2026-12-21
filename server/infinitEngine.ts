import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyMove,
  fenToState,
  generateLegalMoves,
  parseUciMove,
  toAlgebraic,
  type ChessState,
} from '../shared/chessRules.ts';

const DIRNAME = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(DIRNAME, '..');
const FULL_NNUE_BINARY = path.resolve(ROOT_DIR, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js');
const LITE_BINARY = path.resolve(ROOT_DIR, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js');

export interface InfinitCapabilities {
  engineName: string;
  binaryVariant: 'multithreaded-full-nnue' | 'lite-single';
  nnueFiles: string[];
  cpuCores: number;
  totalMemoryMb: number;
  freeMemoryMb: number;
  safeMaxThreads: number;
  recommendedThreads: number;
  safeMaxHashMb: number;
  recommendedHashMb: number;
  supportsMultithreading: boolean;
  supportsWdl: boolean;
}

export interface InfinitPvLineServer {
  multipv: number;
  depth: number;
  seldepth: number;
  scoreCp: number | null; // White's perspective
  mateIn: number | null; // White's perspective
  wdl: { white: number; draw: number; black: number } | null; // White's perspective percentages 0..100
  nodes: number;
  nps: number;
  hashfull: number; // permille 0..1000
  timeMs: number;
  pvUci: string[];
  pvSan: string[];
  bestMoveUci: string;
}

export interface InfinitSearchSnapshot {
  searchId: string;
  fen: string;
  depth: number;
  seldepth: number;
  nodes: number;
  nps: number;
  hashfull: number;
  thinkingTimeMs: number;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  scoreCp: number | null;
  mateIn: number | null;
  wdl: { white: number; draw: number; black: number } | null;
  lines: InfinitPvLineServer[];
  engineConfig: {
    engineName: string;
    threads: number;
    hashMb: number;
    nnueFiles: string[];
    skillLevel: number;
    limitStrength: boolean;
  };
  cancelled: boolean;
}

interface ParsedInfoLine {
  multipv: number;
  depth: number;
  seldepth: number;
  scoreType: 'cp' | 'mate';
  scoreValue: number;
  wdlRaw: [number, number, number] | null; // [sideToMoveWin, draw, sideToMoveLoss] in permille
  nodes: number;
  nps: number;
  hashfull: number;
  timeMs: number;
  pv: string[];
}

interface ActiveEngineSearch {
  searchId: string;
  fen: string;
  state: ChessState;
  turnSign: 1 | -1;
  multiPv: number;
  threads: number;
  hashMb: number;
  skillLevel: number;
  limitStrength: boolean;
  startedAtMs: number;
  lastProgressEmitAt: number;
  lines: Map<number, ParsedInfoLine>;
  maxDepth: number;
  maxSeldepth: number;
  latestNodes: number;
  latestNps: number;
  latestHashfull: number;
  cancelled: boolean;
  stoppedSent: boolean;
  timeoutId: NodeJS.Timeout;
  onProgress?: (snap: InfinitSearchSnapshot) => void;
  resolve: (snap: InfinitSearchSnapshot) => void;
  reject: (err: Error) => void;
}

export function detectInfinitCapabilities(): InfinitCapabilities {
  const cpuCores = Math.max(1, os.cpus()?.length || 1);
  const totalMemoryMb = Math.max(256, Math.round(os.totalmem() / (1024 * 1024)));
  const freeMemoryMb = Math.max(128, Math.round(os.freemem() / (1024 * 1024)));
  const hasFull = fs.existsSync(FULL_NNUE_BINARY);
  const safeMaxThreads = hasFull ? Math.max(1, Math.min(32, cpuCores)) : 1;
  const recommendedThreads = safeMaxThreads;

  // Safe upper bound: 25% of total RAM rounded down to 16MB steps, max 1024MB
  const safeMaxHashMb = Math.min(1024, Math.max(64, Math.floor((totalMemoryMb * 0.25) / 16) * 16));
  // Recommended warm persistent hash: ~256MB on 4GB host (never starves Node/Vite/SQLite)
  const targetDefault = Math.floor(Math.min(freeMemoryMb * 0.14, totalMemoryMb * 0.08) / 16) * 16;
  const recommendedHashMb = Math.min(safeMaxHashMb, Math.max(128, Math.min(512, targetDefault || 256)));

  return {
    engineName: hasFull ? 'Stockfish 17.1 WASM Multithreaded' : 'Stockfish 17.1 WASM',
    binaryVariant: hasFull ? 'multithreaded-full-nnue' : 'lite-single',
    nnueFiles: hasFull
      ? ['nn-1c0000000000.nnue (133MiB)', 'nn-37f18f62d772.nnue (6MiB)']
      : ['nn-37f18f62d772.nnue'],
    cpuCores,
    totalMemoryMb,
    freeMemoryMb,
    safeMaxThreads,
    recommendedThreads,
    safeMaxHashMb,
    recommendedHashMb,
    supportsMultithreading: hasFull && safeMaxThreads > 1,
    supportsWdl: true,
  };
}

class InfinitEngineManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private initPromise: Promise<void> | null = null;
  private readyResolvers: Array<() => void> = [];
  private stdoutBuf = '';
  private activeSearch: ActiveEngineSearch | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private configuredThreads = -1;
  private configuredHashMb = -1;
  private configuredMultiPv = -1;
  private configuredSkillLevel = 20;
  private configuredLimitElo: number | null = null;
  private configuredBaseOptions = false;
  private isInitialized = false;
  private nnueBannerFiles: string[] = [];

  public isReady(): boolean {
    return Boolean(this.proc && !this.proc.killed && this.isInitialized);
  }

  private getBinaryPath(): { path: string; isFull: boolean } {
    if (fs.existsSync(FULL_NNUE_BINARY)) {
      return { path: FULL_NNUE_BINARY, isFull: true };
    }
    return { path: LITE_BINARY, isFull: false };
  }

  private ensureProcess(initialThreads?: number, initialHashMb?: number): Promise<void> {
    if (this.proc && !this.proc.killed && this.initPromise) {
      return this.initPromise;
    }

    const { path: binPath, isFull } = this.getBinaryPath();
    if (!fs.existsSync(binPath)) {
      return Promise.reject(new Error('Stockfish binary is missing on server.'));
    }

    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        const child = spawn(process.execPath, [binPath], {
          cwd: ROOT_DIR,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.proc = child;
        this.stdoutBuf = '';
        this.configuredThreads = -1;
        this.configuredHashMb = -1;
        this.configuredMultiPv = -1;
        this.configuredBaseOptions = false;
        this.isInitialized = false;
        this.nnueBannerFiles = isFull
          ? ['nn-1c0000000000.nnue (133MiB)', 'nn-37f18f62d772.nnue (6MiB)']
          : ['nn-37f18f62d772.nnue'];

        let uciOk = false;
        let settled = false;

        const bootTimeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.resetProcess();
            reject(new Error('INFINIT engine boot timed out.'));
          }
        }, 15_000);

        child.stdout.on('data', (chunk: Buffer) => {
          this.stdoutBuf += chunk.toString('utf8');
          const lines = this.stdoutBuf.split(/\r?\n/);
          this.stdoutBuf = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;

            if (line === 'uciok' && !uciOk) {
              uciOk = true;
              const caps = detectInfinitCapabilities();
              const bootThreads = caps.supportsMultithreading
                ? Math.max(1, Math.min(caps.safeMaxThreads, Math.round(initialThreads ?? caps.recommendedThreads)))
                : 1;
              const bootHashMb = Math.max(16, Math.min(caps.safeMaxHashMb, Math.round(initialHashMb ?? caps.recommendedHashMb)));
              this.sendRaw('setoption name Skill Level value 20');
              this.sendRaw('setoption name UCI_LimitStrength value false');
              this.sendRaw('setoption name UCI_ShowWDL value true');
              this.sendRaw('setoption name Ponder value false');
              if (caps.supportsMultithreading) {
                this.sendRaw(`setoption name Threads value ${bootThreads}`);
                this.configuredThreads = bootThreads;
              } else {
                this.configuredThreads = 1;
              }
              this.sendRaw(`setoption name Hash value ${bootHashMb}`);
              this.configuredHashMb = bootHashMb;
              this.sendRaw('isready');
              continue;
            }

            if (line === 'readyok') {
              this.isInitialized = true;
              if (!settled) {
                settled = true;
                clearTimeout(bootTimeout);
                resolve();
              }
              const waiters = this.readyResolvers.splice(0, this.readyResolvers.length);
              for (const fn of waiters) fn();
              continue;
            }

            if (line.startsWith('info string NNUE evaluation using ')) {
              const nnueFile = line.slice('info string NNUE evaluation using '.length).trim();
              if (nnueFile && !this.nnueBannerFiles.includes(nnueFile)) {
                this.nnueBannerFiles = Array.from(new Set([...this.nnueBannerFiles, nnueFile]));
              }
              continue;
            }

            this.handleEngineLine(line);
          }
        });

        child.stderr.on('data', () => {
          // Stockfish WASM rarely writes diagnostics to stderr; avoid crashing on stderr noise
        });

        child.on('exit', () => {
          clearTimeout(bootTimeout);
          const pending = this.activeSearch;
          this.activeSearch = null;
          this.proc = null;
          this.initPromise = null;
          this.isInitialized = false;
          const waiters = this.readyResolvers.splice(0, this.readyResolvers.length);
          for (const fn of waiters) fn();
          if (!settled) {
            settled = true;
            reject(new Error('INFINIT engine exited unexpectedly during initialization.'));
          }
          if (pending) {
            clearTimeout(pending.timeoutId);
            pending.reject(new Error('INFINIT engine process terminated during search.'));
          }
        });

        child.on('error', (err) => {
          clearTimeout(bootTimeout);
          if (!settled) {
            settled = true;
            reject(err);
          }
          this.resetProcess();
        });

        this.sendRaw('uci');
      } catch (err) {
        this.initPromise = null;
        this.proc = null;
        reject(err instanceof Error ? err : new Error('Failed to start INFINIT process.'));
      }
    });

    return this.initPromise;
  }

  private sendRaw(cmd: string) {
    if (this.proc && !this.proc.killed && this.proc.stdin.writable) {
      this.proc.stdin.write(`${cmd}\n`);
    }
  }

  private resetProcess() {
    if (this.proc) {
      try {
        this.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.proc = null;
    this.initPromise = null;
    this.stdoutBuf = '';
    this.configuredBaseOptions = false;
    this.isInitialized = false;
  }

  private waitReady(): Promise<void> {
    if (!this.proc || this.proc.killed) {
      return Promise.reject(new Error('Engine not running'));
    }
    return new Promise<void>((resolve) => {
      const guard = setTimeout(resolve, 6000);
      this.readyResolvers.push(() => {
        clearTimeout(guard);
        resolve();
      });
      this.sendRaw('isready');
    });
  }

  private buildSnapshot(job: ActiveEngineSearch, bestMoveRaw: string | null): InfinitSearchSnapshot {
    const caps = detectInfinitCapabilities();
    const sortedParsed = Array.from(job.lines.values()).sort((a, b) => a.multipv - b.multipv);

    const lines: InfinitPvLineServer[] = sortedParsed.map((line) => {
      const pvSan: string[] = [];
      let cursor = job.state;
      for (const uci of line.pv.slice(0, 12)) {
        const mv = parseUciMove(cursor, uci);
        if (!mv) break;
        const next = applyMove(cursor, mv);
        pvSan.push(toAlgebraic(cursor, mv, next));
        cursor = next;
      }

      let wdl: { white: number; draw: number; black: number } | null = null;
      if (line.wdlRaw) {
        const [wPermille, dPermille, lPermille] = line.wdlRaw;
        const sideW = Math.round((wPermille / 10) * 10) / 10;
        const sideD = Math.round((dPermille / 10) * 10) / 10;
        const sideL = Math.round((lPermille / 10) * 10) / 10;
        wdl =
          job.turnSign === 1
            ? { white: sideW, draw: sideD, black: sideL }
            : { white: sideL, draw: sideD, black: sideW };
      }

      return {
        multipv: line.multipv,
        depth: line.depth,
        seldepth: line.seldepth,
        scoreCp: line.scoreType === 'cp' ? line.scoreValue * job.turnSign : null,
        mateIn: line.scoreType === 'mate' ? line.scoreValue * job.turnSign : null,
        wdl,
        nodes: line.nodes,
        nps: line.nps,
        hashfull: line.hashfull,
        timeMs: line.timeMs,
        pvUci: line.pv,
        pvSan,
        bestMoveUci: line.pv[0] || '',
      };
    });

    const primary = lines[0] || null;
    // Strictly validate bestMove against legal moves on the exact board state
    let validatedBestMoveUci: string | null = null;
    if (bestMoveRaw && parseUciMove(job.state, bestMoveRaw)) {
      validatedBestMoveUci = bestMoveRaw;
    } else if (primary?.bestMoveUci && parseUciMove(job.state, primary.bestMoveUci)) {
      validatedBestMoveUci = primary.bestMoveUci;
    }

    let bestMoveSan: string | null = null;
    if (validatedBestMoveUci) {
      const mv = parseUciMove(job.state, validatedBestMoveUci);
      if (mv) {
        bestMoveSan = toAlgebraic(job.state, mv, applyMove(job.state, mv));
      }
    }

    return {
      searchId: job.searchId,
      fen: job.fen,
      depth: job.maxDepth || primary?.depth || 0,
      seldepth: job.maxSeldepth || primary?.seldepth || 0,
      nodes: job.latestNodes || primary?.nodes || 0,
      nps: job.latestNps || primary?.nps || 0,
      hashfull: job.latestHashfull || primary?.hashfull || 0,
      thinkingTimeMs: Math.max(0, Date.now() - job.startedAtMs),
      bestMoveUci: validatedBestMoveUci,
      bestMoveSan,
      scoreCp: primary?.scoreCp ?? null,
      mateIn: primary?.mateIn ?? null,
      wdl: primary?.wdl ?? null,
      lines,
      engineConfig: {
        engineName: caps.engineName,
        threads: job.threads,
        hashMb: job.hashMb,
        nnueFiles: this.nnueBannerFiles.length > 0 ? this.nnueBannerFiles : caps.nnueFiles,
        skillLevel: job.skillLevel,
        limitStrength: job.limitStrength,
      },
      cancelled: job.cancelled,
    };
  }

  private handleEngineLine(line: string) {
    const job = this.activeSearch;
    if (!job) return;

    if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
      if (/\b(lowerbound|upperbound)\b/.test(line)) return;
      const depthMatch = line.match(/\bdepth (\d+)\b/);
      const seldepthMatch = line.match(/\bseldepth (\d+)\b/);
      const multiPvMatch = line.match(/\bmultipv (\d+)\b/);
      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)\b/);
      const wdlMatch = line.match(/\bwdl (\d+) (\d+) (\d+)\b/);
      const nodesMatch = line.match(/\bnodes (\d+)\b/);
      const npsMatch = line.match(/\bnps (\d+)\b/);
      const hashfullMatch = line.match(/\bhashfull (\d+)\b/);
      const timeMatch = line.match(/\btime (\d+)\b/);
      const pvIdx = line.indexOf(' pv ');
      if (!scoreMatch || pvIdx === -1) return;

      const depth = depthMatch ? Number.parseInt(depthMatch[1], 10) : 1;
      const seldepth = seldepthMatch ? Number.parseInt(seldepthMatch[1], 10) : depth;
      const multipv = multiPvMatch ? Number.parseInt(multiPvMatch[1], 10) : 1;
      const scoreType = scoreMatch[1] as 'cp' | 'mate';
      const scoreValue = Number.parseInt(scoreMatch[2], 10);
      const nodes = nodesMatch ? Number.parseInt(nodesMatch[1], 10) : job.latestNodes;
      const nps = npsMatch ? Number.parseInt(npsMatch[1], 10) : job.latestNps;
      const hashfull = hashfullMatch ? Number.parseInt(hashfullMatch[1], 10) : job.latestHashfull;
      const timeMs = timeMatch ? Number.parseInt(timeMatch[1], 10) : Date.now() - job.startedAtMs;
      const wdlRaw: [number, number, number] | null = wdlMatch
        ? [
            Number.parseInt(wdlMatch[1], 10),
            Number.parseInt(wdlMatch[2], 10),
            Number.parseInt(wdlMatch[3], 10),
          ]
        : null;
      const pv = line
        .slice(pvIdx + 4)
        .trim()
        .split(/\s+/)
        .filter((tok) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(tok));

      if (pv.length === 0) return;

      job.maxDepth = Math.max(job.maxDepth, depth);
      job.maxSeldepth = Math.max(job.maxSeldepth, seldepth);
      job.latestNodes = Math.max(job.latestNodes, nodes);
      if (nps > 0) job.latestNps = nps;
      job.latestHashfull = hashfull;

      const prev = job.lines.get(multipv);
      if (!prev || depth >= prev.depth) {
        job.lines.set(multipv, {
          multipv,
          depth,
          seldepth,
          scoreType,
          scoreValue,
          wdlRaw,
          nodes,
          nps,
          hashfull,
          timeMs,
          pv,
        });
      }

      const now = Date.now();
      if (job.onProgress && (now - job.lastProgressEmitAt >= 120 || multipv === 1)) {
        job.lastProgressEmitAt = now;
        job.onProgress(this.buildSnapshot(job, null));
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const parts = line.split(/\s+/);
      const bm = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
      this.activeSearch = null;
      clearTimeout(job.timeoutId);
      job.resolve(this.buildSnapshot(job, bm));
    }
  }

  public stopSearch(searchId?: string): boolean {
    if (!this.activeSearch) return false;
    if (searchId && this.activeSearch.searchId !== searchId) return false;
    this.activeSearch.cancelled = true;
    if (!this.activeSearch.stoppedSent) {
      this.activeSearch.stoppedSent = true;
      this.sendRaw('stop');
    }
    return true;
  }

  public shutdown() {
    this.stopSearch();
    this.resetProcess();
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public startSearch(params: {
    searchId: string;
    fen: string;
    movetimeMs?: number;
    maxDepth?: number;
    multiPv?: number;
    threads?: number;
    hashMb?: number;
    skillLevel?: number;
    limitStrengthElo?: number | null;
    onProgress?: (snap: InfinitSearchSnapshot) => void;
  }): { promise: Promise<InfinitSearchSnapshot>; cancel: () => void } {
    let cancelledBeforeStart = false;

    const promise = this.runSerialized(async (): Promise<InfinitSearchSnapshot> => {
      const state = fenToState(params.fen);
      if (!state) {
        throw new Error('Invalid FEN position.');
      }
      const legalMoves = generateLegalMoves(state);
      const caps = detectInfinitCapabilities();
      const threads = Math.max(1, Math.min(caps.safeMaxThreads, Math.round(params.threads ?? caps.recommendedThreads)));
      const hashMb = Math.max(16, Math.min(caps.safeMaxHashMb, Math.round(params.hashMb ?? caps.recommendedHashMb)));
      const multiPv = Math.max(1, Math.min(5, Math.round(params.multiPv ?? 1)));
      const movetimeMs = Math.max(20, Math.min(30_000, Math.round(params.movetimeMs ?? 3000)));
      const maxDepth = params.maxDepth && params.maxDepth > 0 ? Math.max(1, Math.min(36, Math.round(params.maxDepth))) : 0;
      const skillLevel =
        typeof params.skillLevel === 'number' && Number.isFinite(params.skillLevel)
          ? Math.max(0, Math.min(20, Math.round(params.skillLevel)))
          : 20;
      const limitElo =
        typeof params.limitStrengthElo === 'number' &&
        Number.isFinite(params.limitStrengthElo) &&
        params.limitStrengthElo >= 1320 &&
        params.limitStrengthElo <= 3190
          ? Math.round(params.limitStrengthElo)
          : null;
      const limitStrength = limitElo !== null;

      if (legalMoves.length === 0 || cancelledBeforeStart) {
        return {
          searchId: params.searchId,
          fen: params.fen,
          depth: 0,
          seldepth: 0,
          nodes: 0,
          nps: 0,
          hashfull: 0,
          thinkingTimeMs: 0,
          bestMoveUci: null,
          bestMoveSan: null,
          scoreCp: 0,
          mateIn: null,
          wdl: null,
          lines: [],
          engineConfig: {
            engineName: caps.engineName,
            threads,
            hashMb,
            nnueFiles: caps.nnueFiles,
            skillLevel: 20,
            limitStrength: false,
          },
          cancelled: cancelledBeforeStart,
        };
      }

      await this.ensureProcess(threads, hashMb);
      if (cancelledBeforeStart) {
        return {
          searchId: params.searchId,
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
            engineName: caps.engineName,
            threads,
            hashMb,
            nnueFiles: this.nnueBannerFiles,
            skillLevel: 20,
            limitStrength: false,
          },
          cancelled: true,
        };
      }

      // Stop any stray job before reconfiguring
      if (this.activeSearch) {
        this.stopSearch();
      }

      let optionsChanged = false;
      if (caps.supportsMultithreading && threads !== this.configuredThreads) {
        this.sendRaw(`setoption name Threads value ${threads}`);
        this.configuredThreads = threads;
        optionsChanged = true;
      }
      if (hashMb !== this.configuredHashMb) {
        this.sendRaw(`setoption name Hash value ${hashMb}`);
        this.configuredHashMb = hashMb;
        optionsChanged = true;
      }
      if (multiPv !== this.configuredMultiPv) {
        this.sendRaw(`setoption name MultiPV value ${multiPv}`);
        this.configuredMultiPv = multiPv;
        optionsChanged = true;
      }
      const strengthChanged =
        !this.configuredBaseOptions ||
        skillLevel !== this.configuredSkillLevel ||
        limitElo !== this.configuredLimitElo;
      if (optionsChanged || strengthChanged) {
        this.sendRaw(`setoption name Skill Level value ${skillLevel}`);
        this.configuredSkillLevel = skillLevel;
        if (limitElo !== null) {
          this.sendRaw('setoption name UCI_LimitStrength value true');
          this.sendRaw(`setoption name UCI_Elo value ${limitElo}`);
        } else {
          this.sendRaw('setoption name UCI_LimitStrength value false');
        }
        this.configuredLimitElo = limitElo;
        this.sendRaw('setoption name UCI_ShowWDL value true');
        this.configuredBaseOptions = true;
        if (strengthChanged) {
          this.sendRaw('ucinewgame');
        }
      }

      await this.waitReady();

      if (cancelledBeforeStart) {
        return {
          searchId: params.searchId,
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
            engineName: caps.engineName,
            threads,
            hashMb,
            nnueFiles: this.nnueBannerFiles,
            skillLevel: 20,
            limitStrength: false,
          },
          cancelled: true,
        };
      }

      return new Promise<InfinitSearchSnapshot>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          if (this.activeSearch && this.activeSearch.searchId === params.searchId) {
            this.activeSearch.stoppedSent = true;
            this.sendRaw('stop');
            // Safety hard resolve if child stalls after stop
            setTimeout(() => {
              if (this.activeSearch && this.activeSearch.searchId === params.searchId) {
                const job = this.activeSearch;
                this.activeSearch = null;
                const snap = this.buildSnapshot(job, null);
                this.resetProcess();
                resolve(snap);
              }
            }, 2500);
          }
        }, movetimeMs + 4000);

        this.activeSearch = {
          searchId: params.searchId,
          fen: params.fen,
          state,
          turnSign: state.turn === 'b' ? -1 : 1,
          multiPv,
          threads,
          hashMb,
          skillLevel,
          limitStrength,
          startedAtMs: Date.now(),
          lastProgressEmitAt: 0,
          lines: new Map(),
          maxDepth: 0,
          maxSeldepth: 0,
          latestNodes: 0,
          latestNps: 0,
          latestHashfull: 0,
          cancelled: false,
          stoppedSent: false,
          timeoutId,
          onProgress: params.onProgress,
          resolve,
          reject,
        };

        this.sendRaw(`position fen ${params.fen}`);
        if (maxDepth > 0) {
          this.sendRaw(`go depth ${maxDepth} movetime ${movetimeMs}`);
        } else {
          this.sendRaw(`go movetime ${movetimeMs}`);
        }
      });
    });

    const cancel = () => {
      cancelledBeforeStart = true;
      this.stopSearch(params.searchId);
    };

    return { promise, cancel };
  }
}

export const infinitEngine = new InfinitEngineManager();
const brawlWhiteInfinitEngine = new InfinitEngineManager();
const brawlBlackInfinitEngine = new InfinitEngineManager();
const brawlAssistInfinitEngine = new InfinitEngineManager();

export function getInfinitEngineForSlot(slot?: string | null): InfinitEngineManager {
  if (slot === 'brawl_w') return brawlWhiteInfinitEngine;
  if (slot === 'brawl_b') return brawlBlackInfinitEngine;
  if (slot === 'brawl_assist') return brawlAssistInfinitEngine;
  return infinitEngine;
}

export function stopBrawlInfinitEngines() {
  brawlWhiteInfinitEngine.stopSearch();
  brawlBlackInfinitEngine.stopSearch();
}

function shutdownAllInfinitEngines() {
  infinitEngine.shutdown();
  brawlWhiteInfinitEngine.shutdown();
  brawlBlackInfinitEngine.shutdown();
  brawlAssistInfinitEngine.shutdown();
}

process.once('exit', shutdownAllInfinitEngines);
process.once('SIGINT', shutdownAllInfinitEngines);
process.once('SIGTERM', shutdownAllInfinitEngines);
