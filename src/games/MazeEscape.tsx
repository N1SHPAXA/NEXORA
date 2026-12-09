import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, KeyRound, Eye, Compass } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

interface Cell {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

function generateMaze(size: number, rng: () => number = Math.random): Cell[][] {
  const grid: Cell[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => ({ top: true, right: true, bottom: true, left: true }))
  );
  const visited = Array.from({ length: size }, () => Array(size).fill(false));
  const stack: [number, number][] = [[0, 0]];
  visited[0][0] = true;

  while (stack.length > 0) {
    const [r, c] = stack[stack.length - 1];
    const neighbors: Array<[number, number, 'top' | 'right' | 'bottom' | 'left', 'top' | 'right' | 'bottom' | 'left']> = [];
    if (r > 0 && !visited[r - 1][c]) neighbors.push([r - 1, c, 'top', 'bottom']);
    if (c < size - 1 && !visited[r][c + 1]) neighbors.push([r, c + 1, 'right', 'left']);
    if (r < size - 1 && !visited[r + 1][c]) neighbors.push([r + 1, c, 'bottom', 'top']);
    if (c > 0 && !visited[r][c - 1]) neighbors.push([r, c - 1, 'left', 'right']);

    if (neighbors.length === 0) {
      stack.pop();
    } else {
      const [nr, nc, w1, w2] = neighbors[Math.floor(rng() * neighbors.length)];
      grid[r][c][w1] = false;
      grid[nr][nc][w2] = false;
      visited[nr][nc] = true;
      stack.push([nr, nc]);
    }
  }
  return grid;
}

export function MazeEscape({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const [level, setLevel] = useState(1);
  const size = Math.min(23, 9 + (level - 1) * 3);
  const [maze, setMaze] = useState<Cell[][]>(() =>
    generateMaze(9, multiplayer ? createSeededRng(multiplayer.matchSeed + 9973) : Math.random)
  );
  const [pos, setPos] = useState<[number, number]>([0, 0]);
  const [oppPos, setOppPos] = useState<{ r: number; c: number; level: number; hasKey: boolean } | null>(null);
  const [visitedTrail, setVisitedTrail] = useState<Set<string>>(() => new Set(['0,0']));
  const [keyPos, setKeyPos] = useState<[number, number]>([4, 4]);
  const [hasKey, setHasKey] = useState(false);
  const [torchMode, setTorchMode] = useState(false);
  const [moves, setMoves] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cleared, setCleared] = useState(false);
  const startedAtRef = useRef(Date.now());
  const pauseStartedRef = useRef<number | null>(null);
  const touchStartRef = useRef<[number, number] | null>(null);

  useEffect(() => {
    if (paused && pauseStartedRef.current === null) {
      pauseStartedRef.current = Date.now();
    } else if (!paused && pauseStartedRef.current !== null) {
      startedAtRef.current += Date.now() - pauseStartedRef.current;
      pauseStartedRef.current = null;
    }
  }, [paused]);

  const initLevel = useCallback((lvl: number) => {
    const sz = Math.min(23, 9 + (lvl - 1) * 3);
    const rng = multiplayer ? createSeededRng(multiplayer.matchSeed + lvl * 9973) : Math.random;
    setLevel(lvl);
    setMaze(generateMaze(sz, rng));
    setPos([0, 0]);
    setVisitedTrail(new Set(['0,0']));
    setKeyPos([Math.floor(sz / 2), Math.floor(sz / 2)]);
    setHasKey(false);
    setMoves(0);
    setElapsedSec(0);
    setCleared(false);
    startedAtRef.current = Date.now();
    pauseStartedRef.current = null;
  }, [multiplayer?.matchSeed]);

  useEffect(() => {
    if (!multiplayer) {
      setOppPos(null);
      return;
    }
    const unsub = multiplayer.subscribeGameEvents((fromUserId, _slot, raw) => {
      if (fromUserId === multiplayer.myUserId || !raw || typeof raw !== 'object') return;
      const ev = raw as Record<string, unknown>;
      if (ev.kind === 'maze_pos' && typeof ev.r === 'number' && typeof ev.c === 'number') {
        setOppPos({
          r: ev.r,
          c: ev.c,
          level: Number(ev.level || 1),
          hasKey: Boolean(ev.hasKey),
        });
      }
    });
    return () => unsub();
  }, [multiplayer?.roomCode, multiplayer?.matchSeed, multiplayer?.myUserId]);

  useEffect(() => {
    if (cleared || paused) return;
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [cleared, level, paused]);

  const step = useCallback(
    (dr: number, dc: number) => {
      if (cleared || paused) return;
      const [r, c] = pos;
      const cell = maze[r]?.[c];
      if (!cell) return;
      if (dr === -1 && cell.top) return;
      if (dr === 1 && cell.bottom) return;
      if (dc === -1 && cell.left) return;
      if (dc === 1 && cell.right) return;

      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) return;

      setPos([nr, nc]);
      setVisitedTrail((prev) => {
        const next = new Set(prev);
        next.add(`${nr},${nc}`);
        return next;
      });
      setMoves((m) => m + 1);
      arcadeAudio.playMove();

      let keyCollected = hasKey;
      if (!hasKey && nr === keyPos[0] && nc === keyPos[1]) {
        keyCollected = true;
        setHasKey(true);
        arcadeAudio.playScore();
        if (multiplayer) {
          multiplayer.reportScore(120 * level, false);
        }
      }

      if (multiplayer) {
        multiplayer.sendGameEvent({ kind: 'maze_pos', r: nr, c: nc, level, hasKey: keyCollected });
        multiplayer.sendGameEvent({
          kind: 'progress',
          detail: keyCollected ? 'Keycard Found · Heading to Exit' : `Exploring L${level}`,
        });
      }

      if (keyCollected && nr === size - 1 && nc === size - 1) {
        setCleared(true);
        arcadeAudio.playWin();
        const elapsedMs = Date.now() - startedAtRef.current;
        const pts = Math.max(100, level * 300 - moves * 2);
        onScoreSubmit?.(pts, elapsedMs);
      }
    },
    [cleared, paused, pos, maze, size, hasKey, keyPos, level, moves, onScoreSubmit, multiplayer]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paused) return;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        step(-1, 0);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        step(1, 0);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        step(0, -1);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        step(0, 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, paused]);

  const targetCell: [number, number] = hasKey ? [size - 1, size - 1] : keyPos;
  const dirLabel = (() => {
    const dr = targetCell[0] - pos[0];
    const dc = targetCell[1] - pos[1];
    if (dr === 0 && dc === 0) return 'Here';
    const vert = dr < 0 ? 'N' : dr > 0 ? 'S' : '';
    const horiz = dc < 0 ? 'W' : dc > 0 ? 'E' : '';
    return `${vert}${horiz}`;
  })();

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 w-full max-w-[540px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-white">Level {level} ({size}x{size})</span>
          <span className={hasKey ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
            {hasKey ? 'Exit Unlocked' : 'Find Keycard'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 text-cyan-300 font-mono" title="Objective compass">
            <Compass className="h-3.5 w-3.5" />
            {dirLabel}
          </span>
          <span className="text-slate-300">{moves} moves · {elapsedSec}s</span>
          <button
            type="button"
            onClick={() => setTorchMode((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 ${
              torchMode ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-white/15 bg-white/5 text-slate-300'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Torch</span>
          </button>
          <button
            type="button"
            onClick={() => initLevel(level)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        onTouchStart={(e) => {
          if (!paused && e.touches[0]) touchStartRef.current = [e.touches[0].clientX, e.touches[0].clientY];
        }}
        onTouchEnd={(e) => {
          if (paused || !touchStartRef.current || !e.changedTouches[0]) return;
          const dx = e.changedTouches[0].clientX - touchStartRef.current[0];
          const dy = e.changedTouches[0].clientY - touchStartRef.current[1];
          touchStartRef.current = null;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
          if (Math.abs(dx) > Math.abs(dy)) step(0, dx > 0 ? 1 : -1);
          else step(dy > 0 ? 1 : -1, 0);
        }}
        className="relative w-full max-w-[540px] aspect-square rounded-xl border border-white/10 bg-[#0B0F19] p-3 shadow-xl touch-none"
      >
        <div
          className={`grid w-full h-full transition-opacity ${paused ? 'opacity-10' : 'opacity-100'}`}
          style={{
            gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${size}, minmax(0, 1fr))`,
          }}
        >
          {maze.map((row, r) =>
            row.map((cell, c) => {
              const dist = Math.hypot(r - pos[0], c - pos[1]);
              const hidden = torchMode && dist > 3.6;
              const dim = torchMode && dist > 2.2 && !hidden;
              const isPlayer = pos[0] === r && pos[1] === c;
              const isOpponent =
                Boolean(oppPos) && oppPos!.level === level && oppPos!.r === r && oppPos!.c === c;
              const isKey = !hasKey && keyPos[0] === r && keyPos[1] === c;
              const isExit = r === size - 1 && c === size - 1;
              const isTrail = visitedTrail.has(`${r},${c}`);

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onClick={() => {
                    const dr = r - pos[0];
                    const dc = c - pos[1];
                    if (Math.abs(dr) + Math.abs(dc) === 1) step(dr, dc);
                  }}
                  style={{
                    borderTopWidth: cell.top ? 2 : 0,
                    borderRightWidth: cell.right ? 2 : 0,
                    borderBottomWidth: cell.bottom ? 2 : 0,
                    borderLeftWidth: cell.left ? 2 : 0,
                  }}
                  className={`relative flex items-center justify-center border-cyan-400/35 ${
                    hidden
                      ? 'bg-[#04060C] border-transparent'
                      : isExit
                        ? hasKey
                          ? 'bg-emerald-500/25'
                          : 'bg-red-500/15'
                        : dim
                          ? 'bg-[#0B1120] border-slate-700/60'
                          : 'bg-[#121C32]'
                  }`}
                >
                  {!hidden && isTrail && !isPlayer && !isOpponent && !isKey && !isExit && (
                    <span className="h-[22%] w-[22%] rounded-full bg-sky-400/25" />
                  )}
                  {!hidden && isOpponent && !isPlayer && (
                    <span
                      title={multiplayer?.opponent?.username || 'Opponent'}
                      className="h-[54%] w-[54%] rounded-full bg-amber-400/85 ring-2 ring-amber-200/60 shadow-[0_0_10px_rgba(251,191,36,0.75)]"
                    />
                  )}
                  {!hidden && isPlayer && (
                    <span className="h-[64%] w-[64%] rounded-full bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.8)] ring-2 ring-white/50" />
                  )}
                  {!hidden && isKey && !isPlayer && (
                    <KeyRound className="h-[62%] w-[62%] text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.75)]" />
                  )}
                  {!hidden && isExit && !isPlayer && (
                    <span
                      className={`h-[58%] w-[58%] rounded-sm ${
                        hasKey
                          ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.75)]'
                          : 'bg-red-400/60'
                      }`}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {cleared && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-emerald-400">Maze Escaped!</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Cleared Level {level} in {moves} moves ({elapsedSec}s)
            </p>
            <button
              type="button"
              onClick={() => initLevel(level + 1)}
              className="mt-5 rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              Next Labyrinth (Level {level + 1})
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2 w-40 sm:hidden">
        <div />
        <button type="button" onClick={() => step(-1, 0)} className="h-11 rounded-lg bg-white/10 text-white font-bold">▲</button>
        <div />
        <button type="button" onClick={() => step(0, -1)} className="h-11 rounded-lg bg-white/10 text-white font-bold">◀</button>
        <button type="button" onClick={() => step(1, 0)} className="h-11 rounded-lg bg-white/10 text-white font-bold">▼</button>
        <button type="button" onClick={() => step(0, 1)} className="h-11 rounded-lg bg-white/10 text-white font-bold">▶</button>
      </div>
    </div>
  );
}
