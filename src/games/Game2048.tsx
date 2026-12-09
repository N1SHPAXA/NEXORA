import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, Undo2 } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

type Grid = number[][];
type Dir = 'up' | 'down' | 'left' | 'right';

const BEST_KEY = 'nexus_2048_best';

const TILE_STYLES: Record<number, string> = {
  0: 'bg-[#172033] text-transparent border border-white/[0.03]',
  2: 'bg-slate-200 text-slate-900 shadow-inner border border-white/60',
  4: 'bg-slate-300 text-slate-900 shadow-inner border border-white/60',
  8: 'bg-gradient-to-br from-orange-300 to-orange-400 text-slate-950 shadow-md',
  16: 'bg-gradient-to-br from-orange-400 to-orange-500 text-white shadow-md',
  32: 'bg-gradient-to-br from-orange-500 to-red-500 text-white shadow-md',
  64: 'bg-gradient-to-br from-red-500 to-rose-600 text-white shadow-lg',
  128: 'bg-gradient-to-br from-yellow-300 to-amber-400 text-slate-950 shadow-lg shadow-amber-500/20',
  256: 'bg-gradient-to-br from-amber-400 to-yellow-500 text-slate-950 shadow-lg shadow-amber-500/25',
  512: 'bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-lg shadow-emerald-500/25',
  1024: 'bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-lg shadow-sky-500/25',
  2048: 'bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 text-white shadow-xl shadow-indigo-500/40',
};

function emptyGrid(size: number): Grid {
  return Array.from({ length: size }, () => Array(size).fill(0));
}

function addRandomTile(
  g: Grid,
  rng: () => number = Math.random
): { grid: Grid; spawned: [number, number] | null } {
  const next = g.map((r) => [...r]);
  const empty: [number, number][] = [];
  for (let r = 0; r < next.length; r++) {
    for (let c = 0; c < next.length; c++) {
      if (next[r][c] === 0) empty.push([r, c]);
    }
  }
  if (empty.length > 0) {
    const [r, c] = empty[Math.floor(rng() * empty.length)];
    next[r][c] = rng() < 0.9 ? 2 : 4;
    return { grid: next, spawned: [r, c] };
  }
  return { grid: next, spawned: null };
}

function initGrid(size: number, rng: () => number = Math.random): Grid {
  const first = addRandomTile(emptyGrid(size), rng).grid;
  return addRandomTile(first, rng).grid;
}

function slideLine(line: number[]): { result: number[]; gained: number; changed: boolean } {
  const nonZero = line.filter((v) => v !== 0);
  const out: number[] = [];
  let gained = 0;
  for (let i = 0; i < nonZero.length; i++) {
    if (i + 1 < nonZero.length && nonZero[i] === nonZero[i + 1]) {
      const merged = nonZero[i] * 2;
      out.push(merged);
      gained += merged;
      i++;
    } else {
      out.push(nonZero[i]);
    }
  }
  while (out.length < line.length) out.push(0);
  const changed = out.some((v, idx) => v !== line[idx]);
  return { result: out, gained, changed };
}

function hasMoves(g: Grid): boolean {
  const n = g.length;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (g[r][c] === 0) return true;
      if (r + 1 < n && g[r][c] === g[r + 1][c]) return true;
      if (c + 1 < n && g[r][c] === g[r][c + 1]) return true;
    }
  }
  return false;
}

export function Game2048({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const rngRef = useRef<() => number>(
    multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random
  );
  const [size, setSize] = useState<4 | 5>(4);
  const [grid, setGrid] = useState<Grid>(() => initGrid(4, rngRef.current));
  const [prevSnapshot, setPrevSnapshot] = useState<{ grid: Grid; score: number } | null>(null);
  const [score, setScore] = useState(0);
  const [lastGain, setLastGain] = useState(0);
  const [spawnKey, setSpawnKey] = useState<string | null>(null);
  const [best, setBest] = useState(() => {
    try {
      return Number(localStorage.getItem(BEST_KEY) || '0') || 0;
    } catch {
      return 0;
    }
  });
  const [won, setWon] = useState(false);
  const [keepGoing, setKeepGoing] = useState(false);
  const [over, setOver] = useState(false);
  const touchStartRef = useRef<[number, number] | null>(null);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    if (multiplayer) {
      rngRef.current = createSeededRng(multiplayer.matchSeed);
      setSize(4);
      setGrid(initGrid(4, rngRef.current));
      setPrevSnapshot(null);
      setScore(0);
      setLastGain(0);
      setSpawnKey(null);
      setWon(false);
      setKeepGoing(false);
      setOver(false);
      startedAtRef.current = Date.now();
    }
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  const resetGame = useCallback(
    (newSize: 4 | 5 = size) => {
      rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
      setSize(newSize);
      setGrid(initGrid(newSize, rngRef.current));
      setPrevSnapshot(null);
      setScore(0);
      setLastGain(0);
      setSpawnKey(null);
      setWon(false);
      setKeepGoing(false);
      setOver(false);
      startedAtRef.current = Date.now();
      arcadeAudio.playClick();
    },
    [size, multiplayer]
  );

  const move = useCallback(
    (dir: Dir) => {
      if (paused || over || (won && !keepGoing)) return;
      const n = grid.length;
      const next = grid.map((r) => [...r]);
      let anyChanged = false;
      let gainedTotal = 0;

      if (dir === 'left' || dir === 'right') {
        for (let r = 0; r < n; r++) {
          const line = dir === 'left' ? next[r] : [...next[r]].reverse();
          const { result, gained, changed } = slideLine(line);
          if (changed) anyChanged = true;
          gainedTotal += gained;
          next[r] = dir === 'left' ? result : result.reverse();
        }
      } else {
        for (let c = 0; c < n; c++) {
          const col = Array.from({ length: n }, (_, r) => next[r][c]);
          const line = dir === 'up' ? col : [...col].reverse();
          const { result, gained, changed } = slideLine(line);
          if (changed) anyChanged = true;
          gainedTotal += gained;
          const finalCol = dir === 'up' ? result : result.reverse();
          for (let r = 0; r < n; r++) next[r][c] = finalCol[r];
        }
      }

      if (!anyChanged) return;

      setPrevSnapshot({ grid, score });
      const { grid: withTile, spawned } = addRandomTile(next, rngRef.current);
      const newScore = score + gainedTotal;
      setGrid(withTile);
      setScore(newScore);
      setLastGain(gainedTotal);
      setSpawnKey(spawned ? `${spawned[0]}-${spawned[1]}-${Date.now()}` : null);
      setBest((b) => {
        const nb = Math.max(b, newScore);
        try {
          localStorage.setItem(BEST_KEY, String(nb));
        } catch {
          // ignore
        }
        return nb;
      });

      if (gainedTotal > 0) {
        arcadeAudio.playScore();
        if (multiplayer) {
          multiplayer.reportScore(newScore, false);
          let maxTile = 0;
          for (const row of withTile) for (const v of row) if (v > maxTile) maxTile = v;
          multiplayer.sendGameEvent({ kind: 'progress', detail: `Max ${maxTile}` });
        }
      } else {
        arcadeAudio.playMove();
      }

      if (!won && withTile.some((row) => row.some((v) => v >= 2048))) {
        setWon(true);
        arcadeAudio.playWin();
        onScoreSubmit?.(newScore, Date.now() - startedAtRef.current);
      } else if (!hasMoves(withTile)) {
        setOver(true);
        arcadeAudio.playGameOver();
        onScoreSubmit?.(newScore, Date.now() - startedAtRef.current);
      }
    },
    [grid, score, over, won, keepGoing, paused, onScoreSubmit, multiplayer]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paused) return;
      const map: Record<string, Dir> = {
        ArrowUp: 'up',
        w: 'up',
        W: 'up',
        ArrowDown: 'down',
        s: 'down',
        S: 'down',
        ArrowLeft: 'left',
        a: 'left',
        A: 'left',
        ArrowRight: 'right',
        d: 'right',
        D: 'right',
      };
      const dir = map[e.key];
      if (dir) {
        e.preventDefault();
        move(dir);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, paused]);

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 w-full max-w-[480px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-white">Score: {score}</span>
          {lastGain > 0 && <span className="text-emerald-400 font-semibold">+{lastGain}</span>}
          <span className="text-amber-400 font-semibold">Best: {best}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => resetGame(size === 4 ? 5 : 4)}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-slate-200 hover:bg-white/10"
          >
            {size}x{size}
          </button>
          <button
            type="button"
            disabled={!prevSnapshot || paused}
            onClick={() => {
              if (!prevSnapshot) return;
              setGrid(prevSnapshot.grid);
              setScore(prevSnapshot.score);
              setLastGain(0);
              setPrevSnapshot(null);
              setOver(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-slate-200 hover:bg-white/10 disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            onClick={() => resetGame(size)}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2.5 py-1 font-semibold text-white hover:bg-indigo-400"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>New</span>
          </button>
        </div>
      </div>

      <div
        onTouchStart={(e) => {
          if (!paused && e.touches[0]) {
            touchStartRef.current = [e.touches[0].clientX, e.touches[0].clientY];
          }
        }}
        onTouchEnd={(e) => {
          if (paused || !touchStartRef.current || !e.changedTouches[0]) return;
          const dx = e.changedTouches[0].clientX - touchStartRef.current[0];
          const dy = e.changedTouches[0].clientY - touchStartRef.current[1];
          touchStartRef.current = null;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
          if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 'right' : 'left');
          else move(dy > 0 ? 'down' : 'up');
        }}
        className="relative w-full max-w-[480px] aspect-square rounded-2xl border border-white/10 bg-[#0D1322] p-3 shadow-2xl touch-none select-none"
      >
        <div
          className={`grid gap-2.5 w-full h-full transition-opacity ${paused ? 'opacity-10' : 'opacity-100'} ${
            size === 4 ? 'grid-cols-4 grid-rows-4' : 'grid-cols-5 grid-rows-5'
          }`}
        >
          {grid.map((row, r) =>
            row.map((val, c) => {
              const isNew = spawnKey?.startsWith(`${r}-${c}-`);
              return (
                <div
                  key={`${r}-${c}`}
                  className={`flex items-center justify-center rounded-xl font-display font-bold tabular-nums transition-all duration-150 ${
                    isNew ? 'scale-105 ring-2 ring-cyan-400/50' : 'scale-100'
                  } ${
                    TILE_STYLES[val] || 'bg-gradient-to-br from-fuchsia-500 to-purple-700 text-white shadow-xl'
                  } ${size === 4 ? 'text-2xl sm:text-3xl' : 'text-lg sm:text-2xl'}`}
                >
                  {val > 0 ? val : ''}
                </div>
              );
            })
          )}
        </div>

        {won && !keepGoing && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 rounded-2xl p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-amber-400">You Reached 2048!</h3>
            <p className="mt-1 text-sm text-slate-300 tabular-nums">Score: {score}</p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setKeepGoing(true)}
                className="rounded-lg bg-indigo-500 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-400"
              >
                Keep Going
              </button>
              <button
                type="button"
                onClick={() => resetGame(size)}
                className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white"
              >
                New Game
              </button>
            </div>
          </div>
        )}

        {over && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 rounded-2xl p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">No Moves Left</h3>
            <p className="mt-1 text-sm text-slate-300 tabular-nums">Final Score: {score}</p>
            <button
              type="button"
              onClick={() => resetGame(size)}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Play Again</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
