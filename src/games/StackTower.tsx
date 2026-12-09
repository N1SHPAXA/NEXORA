import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

const W = 560;
const H = 560;
const BLOCK_H = 28;
const BEST_KEY = 'nexus_stack_best';

interface StackBlock {
  x: number;
  w: number;
  y: number;
  hue: number;
}

interface FallingPiece {
  x: number;
  y: number;
  w: number;
  vy: number;
  vx: number;
  rot: number;
  vrot: number;
  hue: number;
}

interface FloatingBurst {
  x: number;
  y: number;
  text: string;
  life: number;
  maxLife: number;
}

export function StackTower({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>(multiplayer ? 'playing' : 'menu');
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => {
    try {
      return Number(localStorage.getItem(BEST_KEY) || '0') || 0;
    } catch {
      return 0;
    }
  });
  const [combo, setCombo] = useState(0);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const stateRef = useRef({
    stack: [] as StackBlock[],
    falling: [] as FallingPiece[],
    bursts: [] as FloatingBurst[],
    active: { x: 160, w: 220, y: 0, dir: 1, speed: 240, hue: 210 },
    camY: 0,
    targetCamY: 0,
    score: 0,
    combo: 0,
    flash: 0,
    startedAt: 0,
  });

  function startGame() {
    const s = stateRef.current;
    const baseW = 220;
    const baseX = (W - baseW) / 2;
    s.stack = [{ x: baseX, w: baseW, y: H - 64, hue: 205 }];
    s.falling = [];
    s.bursts = [];
    s.active = { x: 40, w: baseW, y: H - 64 - BLOCK_H, dir: 1, speed: 235, hue: 218 };
    s.camY = 0;
    s.targetCamY = 0;
    s.score = 0;
    s.combo = 0;
    s.flash = 0;
    s.startedAt = Date.now();
    setScore(0);
    setCombo(0);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    if (multiplayer) {
      startGame();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  const dropBlock = useCallback(() => {
    if (phase !== 'playing' || pausedRef.current) return;
    const s = stateRef.current;
    const top = s.stack[s.stack.length - 1];
    const act = s.active;
    const diff = act.x - top.x;

    // Tolerance for perfect drop
    if (Math.abs(diff) <= 6) {
      act.x = top.x;
      s.combo += 1;
      s.flash = 1;
      let newW = act.w;
      if (s.combo >= 4) {
        newW = Math.min(240, act.w + 10);
      }
      s.stack.push({ x: act.x, w: newW, y: act.y, hue: act.hue });
      s.score += 1 + Math.floor(s.combo / 2);
      s.bursts.push({
        x: act.x + newW / 2,
        y: act.y - 8,
        text: s.combo > 1 ? `PERFECT x${s.combo}!` : 'PERFECT!',
        life: 0.75,
        maxLife: 0.75,
      });
      setCombo(s.combo);
      arcadeAudio.playCombo(s.combo);
    } else {
      s.combo = 0;
      setCombo(0);
      const overlapLeft = Math.max(top.x, act.x);
      const overlapRight = Math.min(top.x + top.w, act.x + act.w);
      const overlapW = overlapRight - overlapLeft;

      if (overlapW <= 4) {
        s.falling.push({
          x: act.x,
          y: act.y,
          w: act.w,
          vy: 0,
          vx: diff > 0 ? 45 : -45,
          rot: 0,
          vrot: diff > 0 ? 2.2 : -2.2,
          hue: act.hue,
        });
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
        onScoreSubmit?.(s.score * 25, Date.now() - s.startedAt);
        return;
      }

      const cutX = diff > 0 ? overlapRight : act.x;
      const cutW = act.w - overlapW;
      s.falling.push({
        x: cutX,
        y: act.y,
        w: cutW,
        vy: 0,
        vx: diff > 0 ? 75 : -75,
        rot: 0,
        vrot: diff > 0 ? 3.2 : -3.2,
        hue: act.hue,
      });

      s.stack.push({ x: overlapLeft, w: overlapW, y: act.y, hue: act.hue });
      s.score += 1;
      arcadeAudio.playBounce();
    }

    setScore(s.score);
    if (multiplayer) {
      multiplayer.reportScore(s.score * 25, false);
      multiplayer.sendGameEvent({
        kind: 'progress',
        detail: `${s.stack.length - 1} blocks`,
      });
    }
    const nextTop = s.stack[s.stack.length - 1];
    const nextY = nextTop.y - BLOCK_H;
    const nextHue = (act.hue + 14) % 360;
    const nextSpeed = Math.min(490, 235 + s.stack.length * 7);
    const startLeft = s.stack.length % 2 === 0;

    s.active = {
      x: startLeft ? 20 : W - 20 - nextTop.w,
      w: nextTop.w,
      y: nextY,
      dir: startLeft ? 1 : -1,
      speed: nextSpeed,
      hue: nextHue,
    };

    if (nextY < H * 0.45) {
      s.targetCamY = H * 0.45 - nextY;
    }
  }, [phase, onScoreSubmit, multiplayer]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && phase === 'playing' && !pausedRef.current) {
        e.preventDefault();
        dropBlock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, dropBlock]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    const drawSlab = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, hue: number, bright = false) => {
      // Base bevel face
      ctx.fillStyle = `hsl(${hue}, ${bright ? 84 : 76}%, ${bright ? 58 : 52}%)`;
      ctx.beginPath();
      ctx.roundRect(x, y, w, BLOCK_H - 2, 4);
      ctx.fill();
      // Top lit rim
      ctx.fillStyle = `hsl(${hue}, 90%, ${bright ? 76 : 68}%)`;
      ctx.fillRect(x + 2, y + 1, Math.max(0, w - 4), 6);
      // Bottom shadow rim
      ctx.fillStyle = `hsl(${hue}, 68%, 34%)`;
      ctx.fillRect(x + 2, y + BLOCK_H - 7, Math.max(0, w - 4), 4);
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      if (!pausedRef.current) {
        if (phase === 'playing') {
          s.active.x += s.active.dir * s.active.speed * dt;
          if (s.active.x <= 12) {
            s.active.x = 12;
            s.active.dir = 1;
          } else if (s.active.x + s.active.w >= W - 12) {
            s.active.x = W - 12 - s.active.w;
            s.active.dir = -1;
          }
        }

        s.camY += (s.targetCamY - s.camY) * Math.min(1, dt * 8);
        s.flash = Math.max(0, s.flash - dt * 3);

        for (const f of s.falling) {
          f.vy += 680 * dt;
          f.x += f.vx * dt;
          f.y += f.vy * dt;
          f.rot += f.vrot * dt;
        }
        s.falling = s.falling.filter((f) => f.y - s.camY < H + 120);

        for (const b of s.bursts) {
          b.y -= 28 * dt;
          b.life -= dt;
        }
        s.bursts = s.bursts.filter((b) => b.life > 0);
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
        bgGrad.addColorStop(0, '#090E1C');
        bgGrad.addColorStop(1, '#1E1B4B');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // Subtle atmospheric stars
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        for (let i = 0; i < 24; i++) {
          const sx = (i * 137 + 40) % W;
          const sy = ((i * 97 + s.camY * 0.2) % H + H) % H;
          ctx.fillRect(sx, sy, 2, 2);
        }

        ctx.save();
        ctx.translate(0, s.camY);

        for (const b of s.stack) {
          drawSlab(ctx, b.x, b.y, b.w, b.hue);
        }

        if (phase === 'playing') {
          const top = s.stack[s.stack.length - 1];
          // Subtle alignment guide ticks
          if (top) {
            ctx.strokeStyle = 'rgba(255,255,255,0.08)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(top.x, top.y - 60);
            ctx.lineTo(top.x, top.y);
            ctx.moveTo(top.x + top.w, top.y - 60);
            ctx.lineTo(top.x + top.w, top.y);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          const a = s.active;
          drawSlab(ctx, a.x, a.y, a.w, a.hue, true);
        }

        for (const f of s.falling) {
          ctx.save();
          ctx.translate(f.x + f.w / 2, f.y + BLOCK_H / 2);
          ctx.rotate(f.rot);
          drawSlab(ctx, -f.w / 2, -BLOCK_H / 2, f.w, f.hue);
          ctx.restore();
        }

        for (const b of s.bursts) {
          const alpha = Math.max(0, b.life / b.maxLife);
          ctx.fillStyle = `rgba(253, 224, 71, ${alpha})`;
          ctx.font = 'bold 14px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(b.text, b.x, b.y);
        }

        ctx.restore();

        if (s.flash > 0) {
          ctx.fillStyle = `rgba(255, 255, 255, ${s.flash * 0.16})`;
          ctx.fillRect(0, 0, W, H);
        }
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[560px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-amber-400 font-semibold">
          {combo > 1 ? `Perfect Streak x${combo}` : `Best: ${best}`}
        </span>
        {phase === 'playing' && (
          <button
            type="button"
            onClick={startGame}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restart</span>
          </button>
        )}
      </div>

      <div className="relative w-full max-w-[560px] aspect-square rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={dropBlock}
          className="w-full h-full block cursor-pointer touch-manipulation"
        />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Stack Tower</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-xs">
              Click, tap, or press Spacebar to drop each slab cleanly onto the tower. Chain perfect drops to widen your slab!
            </p>
            <button
              type="button"
              onClick={startGame}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
            >
              <Play className="h-4 w-4" />
              <span>Start Stacking</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Tower Collapsed</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Height Score: {score} · Personal Best: {best}
            </p>
            <button
              type="button"
              onClick={startGame}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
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
