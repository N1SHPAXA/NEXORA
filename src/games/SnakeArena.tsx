import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

const COLS = 22;
const ROWS = 22;
const CELL = 24;
const W = COLS * CELL;
const H = ROWS * CELL;

type Pt = [number, number];

export function SnakeArena({ onScoreSubmit }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>('menu');
  const [score, setScore] = useState(0);
  const [level, setLevel] = useState(1);
  const [best, setBest] = useState(0);

  const stateRef = useRef({
    snake: [[10, 11], [9, 11], [8, 11]] as Pt[],
    dir: [1, 0] as Pt,
    nextDir: [1, 0] as Pt,
    food: [15, 11] as Pt,
    bonusFood: null as { pos: Pt; expiresAt: number } | null,
    obstacles: [] as Pt[],
    score: 0,
    level: 1,
    eaten: 0,
    startedAt: 0,
  });

  function randomFreeCell(snake: Pt[], obstacles: Pt[]): Pt {
    for (let attempt = 0; attempt < 200; attempt++) {
      const x = Math.floor(Math.random() * COLS);
      const y = Math.floor(Math.random() * ROWS);
      if (
        !snake.some((p) => p[0] === x && p[1] === y) &&
        !obstacles.some((p) => p[0] === x && p[1] === y)
      ) {
        return [x, y];
      }
    }
    return [1, 1];
  }

  function buildObstacles(lvl: number): Pt[] {
    if (lvl <= 1) return [];
    const obs: Pt[] = [];
    const clusters = Math.min(6, lvl);
    for (let i = 0; i < clusters; i++) {
      const cx = 4 + ((i * 5) % (COLS - 8));
      const cy = 4 + ((i * 7) % (ROWS - 8));
      if (Math.abs(cx - 10) < 3 && Math.abs(cy - 11) < 3) continue;
      obs.push([cx, cy], [cx + 1, cy]);
    }
    return obs;
  }

  function startRun() {
    const s = stateRef.current;
    s.snake = [[10, 11], [9, 11], [8, 11]];
    s.dir = [1, 0];
    s.nextDir = [1, 0];
    s.obstacles = [];
    s.food = randomFreeCell(s.snake, s.obstacles);
    s.bonusFood = null;
    s.score = 0;
    s.level = 1;
    s.eaten = 0;
    s.startedAt = Date.now();
    setScore(0);
    setLevel(1);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  function setDirection(dx: number, dy: number) {
    const s = stateRef.current;
    if (s.dir[0] + dx === 0 && s.dir[1] + dy === 0) return;
    s.nextDir = [dx, dy];
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase !== 'playing') return;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setDirection(0, -1);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setDirection(0, 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        setDirection(-1, 0);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        setDirection(1, 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let accum = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const s = stateRef.current;
      const stepTime = Math.max(0.068, 0.14 - (s.level - 1) * 0.011);
      accum += dt;

      if (accum >= stepTime) {
        accum -= stepTime;
        s.dir = s.nextDir;
        const head: Pt = [s.snake[0][0] + s.dir[0], s.snake[0][1] + s.dir[1]];

        const hitWall = head[0] < 0 || head[0] >= COLS || head[1] < 0 || head[1] >= ROWS;
        const hitSelf = s.snake.some((p) => p[0] === head[0] && p[1] === head[1]);
        const hitObs = s.obstacles.some((p) => p[0] === head[0] && p[1] === head[1]);

        if (hitWall || hitSelf || hitObs) {
          setPhase('over');
          setBest((b) => Math.max(b, s.score));
          arcadeAudio.playGameOver();
          onScoreSubmit?.(s.score, Date.now() - s.startedAt);
          return;
        }

        s.snake.unshift(head);

        if (head[0] === s.food[0] && head[1] === s.food[1]) {
          s.eaten += 1;
          s.score += 10 * s.level;
          setScore(s.score);
          arcadeAudio.playScore();

          if (s.eaten % 5 === 0) {
            s.level += 1;
            setLevel(s.level);
            s.obstacles = buildObstacles(s.level);
            arcadeAudio.playCombo(s.level);
          }

          s.food = randomFreeCell(s.snake, s.obstacles);
          if (!s.bonusFood && Math.random() < 0.3) {
            s.bonusFood = {
              pos: randomFreeCell(s.snake, s.obstacles),
              expiresAt: Date.now() + 6500,
            };
          }
        } else if (
          s.bonusFood &&
          head[0] === s.bonusFood.pos[0] &&
          head[1] === s.bonusFood.pos[1]
        ) {
          s.score += 50 * s.level;
          setScore(s.score);
          s.bonusFood = null;
          arcadeAudio.playWin();
        } else {
          s.snake.pop();
        }

        if (s.bonusFood && Date.now() > s.bonusFood.expiresAt) {
          s.bonusFood = null;
        }
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0D1322';
        ctx.fillRect(0, 0, W, H);

        // Subtle grid
        ctx.strokeStyle = 'rgba(255,255,255,0.035)';
        ctx.lineWidth = 1;
        for (let i = 0; i <= COLS; i++) {
          ctx.beginPath();
          ctx.moveTo(i * CELL, 0);
          ctx.lineTo(i * CELL, H);
          ctx.stroke();
        }
        for (let j = 0; j <= ROWS; j++) {
          ctx.beginPath();
          ctx.moveTo(0, j * CELL);
          ctx.lineTo(W, j * CELL);
          ctx.stroke();
        }

        // Obstacles
        ctx.fillStyle = '#475569';
        for (const [ox, oy] of s.obstacles) {
          ctx.beginPath();
          ctx.roundRect(ox * CELL + 2, oy * CELL + 2, CELL - 4, CELL - 4, 4);
          ctx.fill();
        }

        // Food
        ctx.fillStyle = '#10B981';
        ctx.beginPath();
        ctx.arc(s.food[0] * CELL + CELL / 2, s.food[1] * CELL + CELL / 2, CELL * 0.36, 0, Math.PI * 2);
        ctx.fill();

        // Bonus Food
        if (s.bonusFood) {
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(
            s.bonusFood.pos[0] * CELL + CELL / 2,
            s.bonusFood.pos[1] * CELL + CELL / 2,
            CELL * 0.42,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }

        // Snake
        s.snake.forEach(([sx, sy], idx) => {
          ctx.fillStyle = idx === 0 ? '#38BDF8' : '#6366F1';
          ctx.beginPath();
          ctx.roundRect(sx * CELL + 2, sy * CELL + 2, CELL - 4, CELL - 4, idx === 0 ? 7 : 5);
          ctx.fill();
        });
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, onScoreSubmit]);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[528px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-emerald-400 font-semibold">Arena Lv.{level}</span>
        <span className="text-amber-400 font-semibold">Best: {best}</span>
      </div>

      <div className="relative w-full max-w-[528px] aspect-square rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas ref={canvasRef} width={W} height={H} className="w-full h-full block" />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Snake Arena</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-xs">
              Collect energy orbs and timed gold boosts. Stone arena walls appear as levels increase.
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              <Play className="h-4 w-4" />
              <span>Start Arena</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Arena Crash!</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Score: {score} · Reached Level {level}
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Play Again</span>
            </button>
          </div>
        )}
      </div>

      {/* Touch D-Pad for mobile/tablet */}
      <div className="grid grid-cols-3 gap-2 w-40 sm:hidden">
        <div />
        <button type="button" onClick={() => setDirection(0, -1)} className="h-11 rounded-lg bg-white/10 text-white font-bold">▲</button>
        <div />
        <button type="button" onClick={() => setDirection(-1, 0)} className="h-11 rounded-lg bg-white/10 text-white font-bold">◀</button>
        <button type="button" onClick={() => setDirection(0, 1)} className="h-11 rounded-lg bg-white/10 text-white font-bold">▼</button>
        <button type="button" onClick={() => setDirection(1, 0)} className="h-11 rounded-lg bg-white/10 text-white font-bold">▶</button>
      </div>
    </div>
  );
}
