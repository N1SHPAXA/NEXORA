import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

const COLS = 22;
const ROWS = 22;
const CELL = 24;
const W = COLS * CELL;
const H = ROWS * CELL;
const BEST_KEY = 'nexus_snake_best';

type Pt = [number, number];

interface EatParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

export function SnakeArena({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>(multiplayer ? 'playing' : 'menu');
  const [score, setScore] = useState(0);
  const [level, setLevel] = useState(1);
  const [best, setBest] = useState(() => {
    try {
      return Number(localStorage.getItem(BEST_KEY) || '0') || 0;
    } catch {
      return 0;
    }
  });

  const pausedRef = useRef(paused);
  const pauseStartedRef = useRef<number | null>(null);
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const rngRef = useRef<() => number>(
    multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random
  );
  useEffect(() => {
    const s = stateRef.current;
    if (paused && !pausedRef.current) {
      pauseStartedRef.current = Date.now();
    } else if (!paused && pausedRef.current && pauseStartedRef.current !== null) {
      const delta = Date.now() - pauseStartedRef.current;
      s.startedAt += delta;
      if (s.bonusFood) s.bonusFood.expiresAt += delta;
      pauseStartedRef.current = null;
    }
    pausedRef.current = paused;
  }, [paused]);

  const touchStartRef = useRef<[number, number] | null>(null);

  const stateRef = useRef({
    snake: [[10, 11], [9, 11], [8, 11]] as Pt[],
    prevSnake: [[10, 11], [9, 11], [8, 11]] as Pt[],
    dir: [1, 0] as Pt,
    nextDir: [1, 0] as Pt,
    food: [15, 11] as Pt,
    bonusFood: null as { pos: Pt; expiresAt: number } | null,
    obstacles: [] as Pt[],
    particles: [] as EatParticle[],
    score: 0,
    level: 1,
    eaten: 0,
    startedAt: 0,
  });

  function spawnParticles(gx: number, gy: number, color: string) {
    const cx = gx * CELL + CELL / 2;
    const cy = gy * CELL + CELL / 2;
    for (let i = 0; i < 14; i++) {
      const a = (Math.PI * 2 * i) / 14 + Math.random() * 0.3;
      const spd = 50 + Math.random() * 110;
      stateRef.current.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.4,
        maxLife: 0.4,
        color,
      });
    }
  }

  function randomFreeCell(snake: Pt[], obstacles: Pt[]): Pt {
    const rng = rngRef.current;
    for (let attempt = 0; attempt < 200; attempt++) {
      const x = Math.floor(rng() * COLS);
      const y = Math.floor(rng() * ROWS);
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
    rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
    const s = stateRef.current;
    s.snake = [[10, 11], [9, 11], [8, 11]];
    s.prevSnake = [[10, 11], [9, 11], [8, 11]];
    s.dir = [1, 0];
    s.nextDir = [1, 0];
    s.obstacles = [];
    s.particles = [];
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

  useEffect(() => {
    if (multiplayer) {
      startRun();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  function setDirection(dx: number, dy: number) {
    if (pausedRef.current) return;
    const s = stateRef.current;
    if (s.dir[0] + dx === 0 && s.dir[1] + dy === 0) return;
    s.nextDir = [dx, dy];
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase !== 'playing' || pausedRef.current) return;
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

      if (!pausedRef.current) {
        accum += dt;

        for (const p of s.particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life -= dt;
        }
        s.particles = s.particles.filter((p) => p.life > 0);

        if (accum >= stepTime) {
          accum -= stepTime;
          s.prevSnake = s.snake.map((pt) => [pt[0], pt[1]]);
          s.dir = s.nextDir;
          const head: Pt = [s.snake[0][0] + s.dir[0], s.snake[0][1] + s.dir[1]];

          const hitWall = head[0] < 0 || head[0] >= COLS || head[1] < 0 || head[1] >= ROWS;
          const hitSelf = s.snake.some((p) => p[0] === head[0] && p[1] === head[1]);
          const hitObs = s.obstacles.some((p) => p[0] === head[0] && p[1] === head[1]);

          if (hitWall || hitSelf || hitObs) {
            setPhase('over');
            setBest((b) => {
              const nb = Math.max(b, s.score);
              try {
                localStorage.setItem(BEST_KEY, String(nb));
              } catch {
                // ignore
              }
              return nb;
            });
            arcadeAudio.playGameOver();
            onScoreSubmitRef.current?.(s.score, Date.now() - s.startedAt);
            return;
          }

          s.snake.unshift(head);

          if (head[0] === s.food[0] && head[1] === s.food[1]) {
            s.eaten += 1;
            s.score += 10 * s.level;
            setScore(s.score);
            spawnParticles(head[0], head[1], '#10B981');
            arcadeAudio.playScore();

            if (s.eaten % 5 === 0) {
              s.level += 1;
              setLevel(s.level);
              s.obstacles = buildObstacles(s.level);
              arcadeAudio.playCombo(s.level);
            }

            const mp = multiplayerRef.current;
            if (mp) {
              mp.reportScore(s.score, false);
              mp.sendGameEvent({
                kind: 'progress',
                detail: `Lv.${s.level} · Len ${s.snake.length}`,
              });
            }

            s.food = randomFreeCell(s.snake, s.obstacles);
            if (!s.bonusFood && rngRef.current() < 0.3) {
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
            spawnParticles(head[0], head[1], '#F59E0B');
            s.bonusFood = null;
            multiplayerRef.current?.reportScore(s.score, false);
            arcadeAudio.playWin();
          } else {
            s.snake.pop();
          }

          if (s.bonusFood && Date.now() > s.bonusFood.expiresAt) {
            s.bonusFood = null;
          }
        }
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        const interp = Math.min(1, accum / stepTime);

        const bgGrad = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.7);
        bgGrad.addColorStop(0, '#111A2E');
        bgGrad.addColorStop(1, '#090E1A');
        ctx.fillStyle = bgGrad;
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

        // Obstacles with bevel
        for (const [ox, oy] of s.obstacles) {
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.roundRect(ox * CELL + 2, oy * CELL + 2, CELL - 4, CELL - 4, 4);
          ctx.fill();
          ctx.fillStyle = '#64748B';
          ctx.fillRect(ox * CELL + 4, oy * CELL + 3, CELL - 8, 4);
        }

        // Food with glowing aura
        const fx = s.food[0] * CELL + CELL / 2;
        const fy = s.food[1] * CELL + CELL / 2;
        const pulse = 1 + Math.sin(now * 0.008) * 0.14;
        const foodGlow = ctx.createRadialGradient(fx, fy, 2, fx, fy, CELL * 0.85);
        foodGlow.addColorStop(0, 'rgba(16, 185, 129, 0.55)');
        foodGlow.addColorStop(1, 'rgba(16, 185, 129, 0)');
        ctx.fillStyle = foodGlow;
        ctx.beginPath();
        ctx.arc(fx, fy, CELL * 0.85, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#10B981';
        ctx.beginPath();
        ctx.arc(fx, fy, CELL * 0.34 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#A7F3D0';
        ctx.beginPath();
        ctx.arc(fx - 2.5, fy - 2.5, CELL * 0.1, 0, Math.PI * 2);
        ctx.fill();

        // Bonus Food
        if (s.bonusFood) {
          const bx = s.bonusFood.pos[0] * CELL + CELL / 2;
          const by = s.bonusFood.pos[1] * CELL + CELL / 2;
          const bGlow = ctx.createRadialGradient(bx, by, 2, bx, by, CELL * 0.95);
          bGlow.addColorStop(0, 'rgba(245, 158, 11, 0.65)');
          bGlow.addColorStop(1, 'rgba(245, 158, 11, 0)');
          ctx.fillStyle = bGlow;
          ctx.beginPath();
          ctx.arc(bx, by, CELL * 0.95, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(bx, by, CELL * 0.4 * pulse, 0, Math.PI * 2);
          ctx.fill();
        }

        // Particles
        for (const p of s.particles) {
          ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Smoothly interpolated snake segments
        for (let idx = s.snake.length - 1; idx >= 0; idx--) {
          const [sx, sy] = s.snake[idx];
          const prev = s.prevSnake[Math.min(idx, s.prevSnake.length - 1)] || [sx, sy];
          const ix = prev[0] + (sx - prev[0]) * interp;
          const iy = prev[1] + (sy - prev[1]) * interp;
          const px = ix * CELL;
          const py = iy * CELL;
          const taper = idx === 0 ? 0 : Math.min(4, (idx / s.snake.length) * 4);

          ctx.fillStyle = idx === 0 ? '#38BDF8' : `hsl(${228 - Math.min(40, idx * 2)}, 80%, ${62 - Math.min(18, idx)}%)`;
          ctx.beginPath();
          ctx.roundRect(
            px + 2 + taper * 0.5,
            py + 2 + taper * 0.5,
            CELL - 4 - taper,
            CELL - 4 - taper,
            idx === 0 ? 8 : 5
          );
          ctx.fill();

          if (idx === 0) {
            // Directional eyes
            const cx = px + CELL / 2;
            const cy = py + CELL / 2;
            const ex1 = cx + s.dir[0] * 4 - s.dir[1] * 4;
            const ey1 = cy + s.dir[1] * 4 + s.dir[0] * 4;
            const ex2 = cx + s.dir[0] * 4 + s.dir[1] * 4;
            const ey2 = cy + s.dir[1] * 4 - s.dir[0] * 4;
            ctx.fillStyle = '#0F172A';
            ctx.beginPath();
            ctx.arc(ex1, ey1, 2.4, 0, Math.PI * 2);
            ctx.arc(ex2, ey2, 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[528px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-emerald-400 font-semibold">Arena Lv.{level}</span>
        <span className="text-amber-400 font-semibold">Best: {best}</span>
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
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
          if (Math.abs(dx) > Math.abs(dy)) setDirection(dx > 0 ? 1 : -1, 0);
          else setDirection(0, dy > 0 ? 1 : -1);
        }}
        className="relative w-full max-w-[528px] aspect-square rounded-xl overflow-hidden border border-white/10 shadow-xl touch-none"
      >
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
