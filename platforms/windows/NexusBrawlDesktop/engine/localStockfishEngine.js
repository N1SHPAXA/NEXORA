'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharedCore = require('../core/sharedCore.cjs');

const {
  PIECE_VALUES,
  OFFICIAL_NEXUS_BOT_SPECS,
  applyMove,
  coordToSquare,
  generateLegalMoves,
  getOfficialBotSpecById,
  isInCheck,
  isSquareAttacked,
  mapBotStyleToPersonality,
  parseUciMove,
  toAlgebraic,
  validateChessPosition,
} = sharedCore;

const DESKTOP_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..', '..', '..');

function resolveStockfishBinary(preferFullNnue = false) {
  const resourcesRoot = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  const unpackedDesktop = path.join(resourcesRoot, 'app.asar.unpacked');
  const candidates = preferFullNnue
    ? [
        path.join(resourcesRoot, 'stockfish/stockfish-17.1-8e4d048.js'),
        path.join(unpackedDesktop, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js'),
        path.join(DESKTOP_ROOT, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js'),
        path.join(REPO_ROOT, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js'),
        path.join(resourcesRoot, 'stockfish/stockfish-17.1-lite-single-03e3232.js'),
        path.join(unpackedDesktop, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'),
        path.join(DESKTOP_ROOT, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'),
        path.join(REPO_ROOT, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'),
        path.join(REPO_ROOT, 'public/stockfish/stockfish-17.1-lite-single-03e3232.js'),
      ]
    : [
        path.join(resourcesRoot, 'stockfish/stockfish-17.1-lite-single-03e3232.js'),
        path.join(unpackedDesktop, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'),
        path.join(DESKTOP_ROOT, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'),
        path.join(REPO_ROOT, 'node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js'),
        path.join(REPO_ROOT, 'public/stockfish/stockfish-17.1-lite-single-03e3232.js'),
        path.join(resourcesRoot, 'stockfish/stockfish-17.1-8e4d048.js'),
        path.join(unpackedDesktop, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js'),
        path.join(DESKTOP_ROOT, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js'),
        path.join(REPO_ROOT, 'node_modules/stockfish/src/stockfish-17.1-8e4d048.js'),
      ];

  for (const candidate of candidates) {
    if (!candidate || candidate.includes(`app.asar${path.sep}`) || candidate.includes('app.asar/')) {
      continue;
    }
    if (fs.existsSync(candidate)) {
      return {
        path: candidate,
        isFull: candidate.includes('8e4d048'),
      };
    }
  }
  return null;
}

const PIECE_NAMES = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};
const FILES = 'abcdefgh';

function formatEvalShort(scoreCp, mateIn) {
  if (typeof mateIn === 'number' && mateIn !== 0) {
    return `${mateIn > 0 ? '+' : '-'}M${Math.abs(mateIn)}`;
  }
  if (typeof scoreCp !== 'number' || !Number.isFinite(scoreCp)) return '0.00';
  const pawns = scoreCp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function explainMove(state, move, san, scoreCp, mateIn, pvSan) {
  const movedPiece = state.board[move.fr]?.[move.fc];
  if (!movedPiece) return `Plays ${san}.`;

  const after = applyMove(state, move);
  const opp = state.turn === 'w' ? 'b' : 'w';
  const oppLegal = generateLegalMoves(after);
  const givesCheck = isInCheck(after.board, opp);
  const isMate = givesCheck && oppLegal.length === 0;
  const captured = move.enPassant ? 'p' : state.board[move.tr]?.[move.tc]?.type || null;

  if (isMate) return `${san} delivers checkmate.`;
  if (typeof mateIn === 'number' && mateIn !== 0 && Math.abs(mateIn) <= 6) {
    return `${san} forces mate in ${Math.abs(mateIn)}.`;
  }

  const reasons = [];
  if (move.castle === 'K') {
    reasons.push('Castles kingside for king safety and rook activation');
  } else if (move.castle === 'Q') {
    reasons.push('Castles queenside to shelter the king and centralize the rook');
  } else if (move.promo) {
    reasons.push(`Promotes the pawn to a ${PIECE_NAMES[move.promo]}`);
  } else if (captured) {
    const gain = PIECE_VALUES[captured] - PIECE_VALUES[movedPiece.type];
    if (gain >= 100) {
      reasons.push(`Wins material by capturing the ${PIECE_NAMES[captured]}`);
    } else {
      reasons.push(`Captures the ${PIECE_NAMES[captured]} on ${coordToSquare(move.tr, move.tc)}`);
    }
  }

  if (givesCheck && !isMate) {
    reasons.push('Forces the enemy king into check');
  }

  const destSq = coordToSquare(move.tr, move.tc);
  if (['d4', 'e4', 'd5', 'e5'].includes(destSq) && !captured) {
    reasons.push(`Claims central square ${destSq}`);
  }

  if (!captured && typeof isSquareAttacked === 'function') {
    let highestAttacked = null;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const target = after.board[r]?.[c];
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
    let ownPawn = false;
    for (let r = 0; r < 8; r++) {
      const cell = after.board[r]?.[move.tc];
      if (cell && cell.color === movedPiece.color && cell.type === 'p') {
        ownPawn = true;
        break;
      }
    }
    if (!ownPawn) reasons.push(`Activates rook on open ${FILES[move.tc]}-file`);
  }

  if (reasons.length === 0) {
    const reply = pvSan.length > 1 ? ` (line: ${pvSan.slice(0, 3).join(' ')})` : '';
    const advantage =
      typeof scoreCp === 'number' &&
      ((state.turn === 'w' && scoreCp > 120) || (state.turn === 'b' && scoreCp < -120))
        ? 'presses the advantage'
        : 'keeps the position balanced';
    return `${san} ${advantage}${reply}.`;
  }
  return `${reasons.slice(0, 2).join(' and ')}.`;
}

function scoreCandidateForPersonality(state, cand, topCand, personality) {
  const mv = parseUciMove(state, cand.uci);
  if (!mv) return -1e9;

  const myCp = cand.mateIn ? (cand.mateIn > 0 ? 10000 : -10000) : cand.scoreCp ?? 0;
  const topCp = topCand.mateIn ? (topCand.mateIn > 0 ? 10000 : -10000) : topCand.scoreCp ?? 0;
  const sideSign = state.turn === 'w' ? 1 : -1;
  const cpLoss = (topCp - myCp) * sideSign;
  if (cpLoss > 95) return -1e6 + myCp * sideSign;

  let score = myCp * sideSign;
  const after = applyMove(state, mv);
  const opp = state.turn === 'w' ? 'b' : 'w';
  const piece = state.board[mv.fr]?.[mv.fc];
  const captured = mv.enPassant ? 'p' : state.board[mv.tr]?.[mv.tc]?.type || null;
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
    default:
      break;
  }
  return score;
}

class LocalStockfishEngine {
  constructor() {
    this.proc = null;
    this.initPromise = null;
    this.readyResolvers = [];
    this.stdoutBuf = '';
    this.activeSearch = null;
    this.queue = Promise.resolve();
    this.configuredMultiPv = -1;
    this.configuredSkill = 20;
    this.configuredLimitElo = null;
    this.isFullBinary = false;
    this.cache = new Map();
    this.maxCache = 240;
    this.searchSeq = 0;
  }

  getBots() {
    return OFFICIAL_NEXUS_BOT_SPECS.map((b) => ({
      id: b.id,
      name: b.name,
      title: b.title || '',
      rating: b.rating,
      tier: b.tier,
      style: b.style,
      isInfinit: Boolean(b.isInfinit),
      isUnrated: Boolean(b.isUnrated),
      isFinalBoss: Boolean(b.isFinalBoss),
    }));
  }

  getStatus() {
    const bin = resolveStockfishBinary(false);
    return {
      available: Boolean(bin),
      running: Boolean(this.proc && !this.proc.killed),
      binaryType: this.isFullBinary ? 'stockfish-17.1-nnue' : 'stockfish-17.1-lite',
      cpuCores: Math.max(1, os.cpus()?.length || 1),
    };
  }

  ensureProcess(preferFullNnue = false) {
    if (this.proc && !this.proc.killed && this.initPromise) {
      return this.initPromise;
    }

    const resolved = resolveStockfishBinary(preferFullNnue);
    if (!resolved) {
      return Promise.reject(new Error('Stockfish binary not found in local dependencies.'));
    }

    this.isFullBinary = resolved.isFull;
    const binDir = path.dirname(resolved.path);

    this.initPromise = new Promise((resolve, reject) => {
      try {
        const child = spawn(process.execPath, [resolved.path], {
          cwd: binDir,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.proc = child;
        this.stdoutBuf = '';
        this.configuredMultiPv = -1;
        this.configuredSkill = 20;
        this.configuredLimitElo = null;

        let uciOk = false;
        let settled = false;

        const bootTimeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.resetProcess();
            reject(new Error('Local Stockfish initialization timed out.'));
          }
        }, 12000);

        child.stdout.on('data', (chunk) => {
          this.stdoutBuf += chunk.toString('utf8');
          const lines = this.stdoutBuf.split(/\r?\n/);
          this.stdoutBuf = lines.pop() ?? '';

          for (const raw of lines) {
            const line = raw.trim();
            if (!line) continue;

            if (line === 'uciok' && !uciOk) {
              uciOk = true;
              this.sendRaw('setoption name Hash value 32');
              this.sendRaw('setoption name UCI_ShowWDL value true');
              this.sendRaw('setoption name Ponder value false');
              if (resolved.isFull) {
                const threads = Math.max(1, Math.min(4, os.cpus()?.length || 1));
                this.sendRaw(`setoption name Threads value ${threads}`);
              }
              this.sendRaw('isready');
              continue;
            }

            if (line === 'readyok') {
              if (!settled) {
                settled = true;
                clearTimeout(bootTimeout);
                resolve();
              }
              const waiters = this.readyResolvers.splice(0, this.readyResolvers.length);
              for (const fn of waiters) fn();
              continue;
            }

            this.handleLine(line);
          }
        });

        child.stderr.on('data', () => {
          // ignore Stockfish stderr noise
        });

        child.on('exit', () => {
          clearTimeout(bootTimeout);
          const pending = this.activeSearch;
          this.activeSearch = null;
          this.proc = null;
          this.initPromise = null;
          const waiters = this.readyResolvers.splice(0, this.readyResolvers.length);
          for (const fn of waiters) fn();
          if (!settled) {
            settled = true;
            reject(new Error('Stockfish process exited during startup.'));
          }
          if (pending) {
            clearTimeout(pending.timeoutId);
            pending.resolve(this.buildSnapshot(pending, null));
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
        this.proc = null;
        this.initPromise = null;
        reject(err);
      }
    });

    return this.initPromise;
  }

  sendRaw(cmd) {
    if (this.proc && !this.proc.killed && this.proc.stdin.writable) {
      this.proc.stdin.write(`${cmd}\n`);
    }
  }

  resetProcess() {
    if (this.proc) {
      try {
        this.sendRaw('quit');
        this.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.proc = null;
    this.initPromise = null;
    this.stdoutBuf = '';
  }

  waitReady() {
    if (!this.proc || this.proc.killed) {
      return Promise.reject(new Error('Engine not running'));
    }
    return new Promise((resolve) => {
      const guard = setTimeout(resolve, 4000);
      this.readyResolvers.push(() => {
        clearTimeout(guard);
        resolve();
      });
      this.sendRaw('isready');
    });
  }

  handleLine(line) {
    const job = this.activeSearch;
    if (!job) return;

    if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
      if (/\b(lowerbound|upperbound)\b/.test(line)) return;
      const depthMatch = line.match(/\bdepth (\d+)\b/);
      const multiPvMatch = line.match(/\bmultipv (\d+)\b/);
      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)\b/);
      const wdlMatch = line.match(/\bwdl (\d+) (\d+) (\d+)\b/);
      const nodesMatch = line.match(/\bnodes (\d+)\b/);
      const npsMatch = line.match(/\bnps (\d+)\b/);
      const pvIdx = line.indexOf(' pv ');
      if (!scoreMatch || pvIdx === -1) return;

      const depth = depthMatch ? Number.parseInt(depthMatch[1], 10) : 1;
      const multipv = multiPvMatch ? Number.parseInt(multiPvMatch[1], 10) : 1;
      const scoreType = scoreMatch[1];
      const scoreValue = Number.parseInt(scoreMatch[2], 10);
      const nodes = nodesMatch ? Number.parseInt(nodesMatch[1], 10) : job.nodes;
      const nps = npsMatch ? Number.parseInt(npsMatch[1], 10) : job.nps;
      const wdlRaw = wdlMatch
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
      job.nodes = Math.max(job.nodes, nodes);
      if (nps > 0) job.nps = nps;

      const prev = job.lines.get(multipv);
      if (!prev || depth >= prev.depth) {
        job.lines.set(multipv, {
          multipv,
          depth,
          scoreCp: scoreType === 'cp' ? scoreValue * job.turnSign : null,
          mateIn: scoreType === 'mate' ? scoreValue * job.turnSign : null,
          wdlRaw,
          pv,
        });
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

  buildSnapshot(job, bestMoveRaw) {
    const sorted = Array.from(job.lines.values()).sort((a, b) => a.multipv - b.multipv);
    const candidates = sorted.map((line) => {
      const pvSan = [];
      let cursor = job.state;
      for (const uci of line.pv.slice(0, 8)) {
        const mv = parseUciMove(cursor, uci);
        if (!mv) break;
        const next = applyMove(cursor, mv);
        pvSan.push(toAlgebraic(cursor, mv, next));
        cursor = next;
      }

      let wdl = null;
      if (line.wdlRaw) {
        const [wP, dP, lP] = line.wdlRaw;
        const sW = Math.round(wP / 10);
        const sD = Math.round(dP / 10);
        const sL = Math.round(lP / 10);
        wdl = job.turnSign === 1 ? { white: sW, draw: sD, black: sL } : { white: sL, draw: sD, black: sW };
      }

      const firstUci = line.pv[0] || '';
      return {
        multipv: line.multipv,
        uci: firstUci,
        san: pvSan[0] || firstUci,
        from: firstUci.slice(0, 2),
        to: firstUci.slice(2, 4),
        scoreCp: line.scoreCp,
        mateIn: line.mateIn,
        evalLabel: formatEvalShort(line.scoreCp, line.mateIn),
        wdl,
        depth: line.depth,
        pv: line.pv,
        pvSan,
      };
    });

    return {
      bestMoveRaw,
      candidates,
      depth: job.maxDepth || candidates[0]?.depth || 0,
      nodes: job.nodes,
      nps: job.nps,
      computeMs: Math.max(1, Date.now() - job.startedAtMs),
    };
  }

  stopSearch() {
    if (!this.activeSearch) return;
    if (!this.activeSearch.stoppedSent) {
      this.activeSearch.stoppedSent = true;
      this.sendRaw('stop');
    }
  }

  suspend() {
    this.stopSearch();
    this.resetProcess();
  }

  shutdown() {
    this.suspend();
  }

  runSerialized(task) {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  fallbackHeuristic(state, botSpec, personality, startedAt) {
    const legal = generateLegalMoves(state);
    if (legal.length === 0) return null;
    let best = legal[0];
    let bestW = -9999;
    for (const m of legal) {
      let w = 0;
      const cap = state.board[m.tr]?.[m.tc];
      if (cap) w += PIECE_VALUES[cap.type];
      if (m.promo) w += PIECE_VALUES[m.promo];
      const next = applyMove(state, m);
      if (isInCheck(next.board, next.turn)) w += 120;
      if (m.tr >= 2 && m.tr <= 5 && m.tc >= 2 && m.tc <= 5) w += 30;
      if (w > bestW) {
        bestW = w;
        best = m;
      }
    }
    const next = applyMove(state, best);
    const san = toAlgebraic(state, best, next);
    const uci = `${coordToSquare(best.fr, best.fc)}${coordToSquare(best.tr, best.tc)}${best.promo || ''}`;
    return {
      valid: true,
      bestMoveUci: uci,
      bestMoveSan: san,
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promo: best.promo || null,
      scoreCp: 0,
      mateIn: null,
      evalLabel: '0.00',
      wdl: null,
      depth: 1,
      nodes: 0,
      nps: 0,
      pvSan: [san],
      topMoves: [
        {
          uci,
          san,
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          evalLabel: '0.00',
          depth: 1,
          pvSan: [san],
        },
      ],
      computeMs: Math.max(1, Date.now() - startedAt),
      botId: botSpec.id,
      botName: botSpec.name,
      rating: botSpec.rating,
      tier: botSpec.tier,
      personality,
      legalMovesCount: legal.length,
      engineSource: 'local-heuristic',
      isProvisional: true,
      explanation: `${san} (fast fallback move).`,
    };
  }

  async analyzePosition(params) {
    const rawFen = typeof params?.fen === 'string' ? params.fen.trim() : '';
    const validation = validateChessPosition(rawFen);
    if (!validation.valid || !validation.state) {
      return {
        valid: false,
        error: validation.reason || 'Invalid chess position.',
      };
    }

    const state = validation.state;
    const legal = generateLegalMoves(state);
    const botSpec = getOfficialBotSpecById(params?.botId);
    const personality = params?.personality || mapBotStyleToPersonality(botSpec.style);
    const multiPv = Math.max(1, Math.min(3, Math.round(params?.multiPv || 3), legal.length || 1));
    const requestedBudget =
      typeof params?.movetimeMs === 'number' && Number.isFinite(params.movetimeMs)
        ? Math.max(200, Math.min(5000, Math.round(params.movetimeMs)))
        : Math.max(260, Math.min(2500, botSpec.moveTimeMs || 650));

    if (legal.length === 0) {
      const inCheckNow = isInCheck(state.board, state.turn);
      return {
        valid: true,
        gameOver: true,
        bestMoveUci: null,
        bestMoveSan: null,
        from: null,
        to: null,
        scoreCp: inCheckNow ? (state.turn === 'w' ? -10000 : 10000) : 0,
        mateIn: null,
        evalLabel: inCheckNow ? (state.turn === 'w' ? '-M0' : '+M0') : '0.00',
        wdl: null,
        depth: 0,
        nodes: 0,
        nps: 0,
        pvSan: [],
        topMoves: [],
        computeMs: 0,
        botId: botSpec.id,
        botName: botSpec.name,
        rating: botSpec.rating,
        tier: botSpec.tier,
        personality,
        legalMovesCount: 0,
        engineSource: 'local-stockfish',
        explanation: inCheckNow ? 'Checkmate — no legal moves remain.' : 'Stalemate — no legal moves remain.',
      };
    }

    const cacheKey = `${validation.fen}|${botSpec.id}|${personality}|${multiPv}|${requestedBudget}`;
    if (!params?.bypassCache && this.cache.has(cacheKey)) {
      const cached = this.cache.get(cacheKey);
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return { ...cached, cached: true };
    }

    const mySeq = ++this.searchSeq;
    const startedAt = Date.now();

    return this.runSerialized(async () => {
      if (mySeq !== this.searchSeq && !params?.force) {
        return { valid: false, cancelled: true };
      }

      try {
        await this.ensureProcess(false);
      } catch {
        return this.fallbackHeuristic(state, botSpec, personality, startedAt);
      }

      const isFullStrength = Boolean(botSpec.isInfinit || botSpec.rating >= 3000);
      const skillLevel = Math.max(0, Math.min(20, botSpec.skillLevel));
      const limitElo =
        !isFullStrength && botSpec.rating >= 1320 && botSpec.rating <= 2950
          ? botSpec.limitStrengthElo
          : null;

      if (multiPv !== this.configuredMultiPv) {
        this.sendRaw(`setoption name MultiPV value ${multiPv}`);
        this.configuredMultiPv = multiPv;
      }
      if (skillLevel !== this.configuredSkill) {
        this.sendRaw(`setoption name Skill Level value ${skillLevel}`);
        this.configuredSkill = skillLevel;
      }
      if (limitElo !== this.configuredLimitElo) {
        if (limitElo !== null) {
          this.sendRaw('setoption name UCI_LimitStrength value true');
          this.sendRaw(`setoption name UCI_Elo value ${limitElo}`);
        } else {
          this.sendRaw('setoption name UCI_LimitStrength value false');
        }
        this.configuredLimitElo = limitElo;
      }

      await this.waitReady();

      const depthCap =
        isFullStrength || botSpec.maxDepth === 0
          ? requestedBudget >= 1800
            ? 18
            : requestedBudget >= 900
              ? 14
              : 10
          : Math.max(1, Math.min(botSpec.maxDepth, requestedBudget <= 350 ? 7 : 14));

      const snap = await new Promise((resolve) => {
        const timeoutId = setTimeout(() => {
          if (this.activeSearch) {
            this.activeSearch.stoppedSent = true;
            this.sendRaw('stop');
            setTimeout(() => {
              if (this.activeSearch) {
                const j = this.activeSearch;
                this.activeSearch = null;
                resolve(this.buildSnapshot(j, null));
              }
            }, 350);
          }
        }, requestedBudget + 400);

        this.activeSearch = {
          state,
          turnSign: state.turn === 'b' ? -1 : 1,
          startedAtMs: Date.now(),
          lines: new Map(),
          maxDepth: 0,
          nodes: 0,
          nps: 0,
          stoppedSent: false,
          timeoutId,
          resolve,
        };

        this.sendRaw(`position fen ${validation.fen}`);
        this.sendRaw(`go depth ${depthCap} movetime ${Math.max(160, requestedBudget - 40)}`);
      });

      const candidates = snap.candidates || [];
      let chosen = candidates[0] || null;

      if (personality !== 'balanced' && candidates.length > 1) {
        const top = candidates[0];
        let bestScore = -1e12;
        for (const cand of candidates) {
          const s = scoreCandidateForPersonality(state, cand, top, personality);
          if (s > bestScore) {
            bestScore = s;
            chosen = cand;
          }
        }
      } else if (botSpec.blunderRate > 0.08 && candidates.length > 1 && Math.random() < botSpec.blunderRate) {
        chosen = candidates[Math.min(candidates.length - 1, Math.random() < 0.6 ? 1 : 2)];
      }

      const rawUci = chosen?.uci || snap.bestMoveRaw;
      const mv = rawUci ? parseUciMove(state, rawUci) : null;
      if (!mv) {
        return this.fallbackHeuristic(state, botSpec, personality, startedAt);
      }

      const nextState = applyMove(state, mv);
      const san = chosen?.san || toAlgebraic(state, mv, nextState);
      const uci = `${coordToSquare(mv.fr, mv.fc)}${coordToSquare(mv.tr, mv.tc)}${mv.promo || ''}`;
      const pvSan = chosen?.pvSan?.length ? chosen.pvSan : [san];
      const scoreCp = chosen?.scoreCp ?? null;
      const mateIn = chosen?.mateIn ?? null;

      const result = {
        valid: true,
        fen: validation.fen,
        bestMoveUci: uci,
        bestMoveSan: san,
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promo: mv.promo || null,
        scoreCp,
        mateIn,
        evalLabel: formatEvalShort(scoreCp, mateIn),
        wdl: chosen?.wdl || null,
        depth: snap.depth || chosen?.depth || 1,
        nodes: snap.nodes || 0,
        nps: snap.nps || 0,
        pvSan,
        topMoves: candidates.slice(0, 3).map((c) => ({
          uci: c.uci,
          san: c.san,
          from: c.from,
          to: c.to,
          evalLabel: c.evalLabel,
          depth: c.depth,
          pvSan: c.pvSan.slice(0, 4),
        })),
        computeMs: Math.max(1, Date.now() - startedAt),
        botId: botSpec.id,
        botName: botSpec.name,
        rating: botSpec.rating,
        tier: botSpec.tier,
        personality,
        legalMovesCount: legal.length,
        engineSource: 'local-stockfish',
        isProvisional: false,
        explanation: explainMove(state, mv, san, scoreCp, mateIn, pvSan),
      };

      this.cache.set(cacheKey, result);
      while (this.cache.size > this.maxCache) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }

      return result;
    });
  }
}

module.exports = { LocalStockfishEngine };
