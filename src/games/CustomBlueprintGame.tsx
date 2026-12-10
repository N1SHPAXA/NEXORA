import { useEffect, useRef, useState } from 'react';
import { RotateCcw, ArrowUp, ArrowDown, ArrowLeft, ArrowRight } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { BlueprintBgStyle, CustomGameBlueprint } from '../types';
import type { PlayableGameProps } from './GameProps';

interface Props extends PlayableGameProps {
  blueprint: CustomGameBlueprint;
  title?: string;
}

const W = 720;
const H = 460;

const BG_PALETTES: Record<BlueprintBgStyle, [string, string]> = {
  midnight: ['#090b1a', '#161b33'],
  slate: ['#0f172a', '#1e293b'],
  forest: ['#071b14', '#102d22'],
  sunset: ['#1f0e1c', '#331524'],
  ocean: ['#061926', '#0c2d42'],
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
}

export function CustomBlueprintGame({ blueprint, onScoreSubmit, multiplayer, paused = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(blueprint.lives);
  const [status, setStatus] = useState<'playing' | 'won' | 'lost'>('playing');
  const [runSeed, setRunSeed] = useState(1);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  useEffect(() => {
    if (paused) {
      pointerRef.current.active = false;
      keysRef.current = {};
    }
  }, [paused]);

  const keysRef = useRef<Record<string, boolean>>({});
  const pointerRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: W / 2,
    y: H / 2,
  });

  function restart() {
    setScore(0);
    setLives(blueprint.lives);
    setStatus('playing');
    setRunSeed((n) => n + 1);
  }

  useEffect(() => {
    setScore(0);
    setLives(blueprint.lives);
    setStatus('playing');
  }, [blueprint, multiplayer?.roomCode, multiplayer?.matchSeed]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      keysRef.current[e.key.toLowerCase()] = true;
    };
    const up = (e: KeyboardEvent) => {
      keysRef.current[e.key.toLowerCase()] = false;
    };
    const onBlur = () => {
      keysRef.current = {};
      pointerRef.current.active = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    const mp = multiplayerRef.current;
    const rng = mp ? createSeededRng(mp.matchSeed) : Math.random;
    const mult = blueprint.specialRule === 'double_points' ? 2 : 1;
    const turboBoost = blueprint.specialRule === 'turbo' ? 1.38 : 1;
    const diffMult = blueprint.difficulty === 'hard' ? 1.35 : blueprint.difficulty === 'easy' ? 0.8 : 1;
    const pSpeed = (160 + blueprint.playerSpeed * 28) * turboBoost;
    const eSpeed = (75 + blueprint.enemySpeed * 24) * diffMult;
    const [bgTop, bgBot] = BG_PALETTES[blueprint.bgStyle] || BG_PALETTES.midnight;

    const obstacles = blueprint.obstacles.map((o) => ({
      x: (o.x / 100) * W,
      y: (o.y / 100) * H,
      w: (o.w / 100) * W,
      h: (o.h / 100) * H,
    }));

    const state = {
      px: blueprint.template === 'sky_runner' ? 110 : W / 2,
      py:
        blueprint.template === 'brick_breaker'
          ? H - 36
          : blueprint.template === 'space_wave'
            ? H - 54
            : H / 2,
      pvy: 0,
      lives: blueprint.lives,
      shieldTime: blueprint.specialRule === 'shield_start' ? 5 : 0,
      score: 0,
      over: false,
      fireCd: 0,
      particles: [] as Particle[],
      orb: { x: 160 + rng() * (W - 320), y: 80 + rng() * (H - 160) },
      enemies: Array.from({ length: blueprint.enemyCount }, (_, i) => {
        const angle = (i / Math.max(1, blueprint.enemyCount)) * Math.PI * 2;
        return {
          x: blueprint.template === 'space_wave' ? 60 + ((i * 85) % (W - 120)) : 70 + ((i * 113) % (W - 140)),
          y: blueprint.template === 'space_wave' ? 50 + Math.floor(i / 6) * 48 : 60 + ((i * 71) % 140),
          vx: Math.cos(angle) * eSpeed,
          vy: blueprint.template === 'space_wave' ? eSpeed * 0.45 : Math.sin(angle) * eSpeed,
          r: 14,
          alive: true,
        };
      }),
      bullets: [] as { x: number; y: number; vy: number }[],
      ball: { x: W / 2, y: H - 58, vx: eSpeed * 1.15, vy: -eSpeed * 1.25 },
      bricks: Array.from({ length: 4 * 9 }, (_, i) => ({
        x: 42 + (i % 9) * 72,
        y: 44 + Math.floor(i / 9) * 28,
        w: 64,
        h: 18,
        alive: true,
      })),
      gates: Array.from({ length: 4 }, (_, i) => ({
        x: W + i * 210,
        gapY: 110 + ((i * 95) % 210),
        gapH: blueprint.difficulty === 'hard' ? 115 : blueprint.difficulty === 'easy' ? 165 : 140,
        scored: false,
      })),
    };

    let raf = 0;
    let last = performance.now();

    function spawnBurst(x: number, y: number, color: string, count = 12) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 60 + Math.random() * 140;
        state.particles.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          color,
          life: 0.4,
          maxLife: 0.4,
        });
      }
    }

    function finish(won: boolean) {
      if (state.over) return;
      state.over = true;
      setStatus(won ? 'won' : 'lost');
      if (won) arcadeAudio.playWin();
      else arcadeAudio.playGameOver();
      if (state.score > 0) onScoreSubmitRef.current?.(state.score);
    }

    function damagePlayer() {
      if (state.shieldTime > 0 || state.over) return;
      state.lives -= 1;
      state.shieldTime = 1.4;
      spawnBurst(state.px, state.py, '#fb7185', 14);
      setLives(state.lives);
      arcadeAudio.playHit();
      if (state.lives <= 0) finish(false);
    }

    function addScore(pts: number) {
      state.score += pts * mult;
      setScore(state.score);
      arcadeAudio.playScore();
      const mp = multiplayerRef.current;
      if (mp) {
        mp.reportScore(state.score, false);
        mp.sendGameEvent({
          kind: 'progress',
          detail: `${state.score}/${blueprint.targetScore} pts`,
        });
      }
      if (state.score >= blueprint.targetScore) {
        finish(true);
      }
    }

    function tick(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const k = keysRef.current;

      if (!state.over && !pausedRef.current) {
        if (state.shieldTime > 0) state.shieldTime = Math.max(0, state.shieldTime - dt);

        state.particles = state.particles.filter((p) => {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life -= dt;
          return p.life > 0;
        });

        if (blueprint.template === 'dodge_arena') {
          let mx = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
          let my = (k['s'] || k['arrowdown'] ? 1 : 0) - (k['w'] || k['arrowup'] ? 1 : 0);
          if (pointerRef.current.active) {
            const dx = pointerRef.current.x - state.px;
            const dy = pointerRef.current.y - state.py;
            const d = Math.hypot(dx, dy);
            if (d > 6) {
              mx = dx / d;
              my = dy / d;
            }
          }
          const nx = Math.max(18, Math.min(W - 18, state.px + mx * pSpeed * dt));
          const ny = Math.max(18, Math.min(H - 18, state.py + my * pSpeed * dt));
          const blocked = obstacles.some(
            (o) => nx + 14 > o.x && nx - 14 < o.x + o.w && ny + 14 > o.y && ny - 14 < o.y + o.h
          );
          if (!blocked) {
            state.px = nx;
            state.py = ny;
          }

          if (Math.hypot(state.px - state.orb.x, state.py - state.orb.y) < 28) {
            spawnBurst(state.orb.x, state.orb.y, blueprint.accentColor, 12);
            addScore(25);
            state.orb = {
              x: 45 + rng() * (W - 90),
              y: 45 + rng() * (H - 90),
            };
          }

          for (const e of state.enemies) {
            e.x += e.vx * dt;
            e.y += e.vy * dt;
            if (e.x < 18 || e.x > W - 18) e.vx *= -1;
            if (e.y < 18 || e.y > H - 18) e.vy *= -1;
            if (Math.hypot(e.x - state.px, e.y - state.py) < 26) damagePlayer();
          }
        } else if (blueprint.template === 'brick_breaker') {
          const mx = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
          if (pointerRef.current.active) {
            state.px += (pointerRef.current.x - state.px) * Math.min(1, dt * 14);
          } else {
            state.px += mx * pSpeed * 1.45 * dt;
          }
          state.px = Math.max(58, Math.min(W - 58, state.px));

          state.ball.x += state.ball.vx * dt;
          state.ball.y += state.ball.vy * dt;
          if (state.ball.x < 10 || state.ball.x > W - 10) {
            state.ball.vx *= -1;
            state.ball.x = Math.max(10, Math.min(W - 10, state.ball.x));
            arcadeAudio.playBounce();
          }
          if (state.ball.y < 10) {
            state.ball.vy = Math.abs(state.ball.vy);
            arcadeAudio.playBounce();
          }
          if (
            state.ball.vy > 0 &&
            state.ball.y >= state.py - 12 &&
            state.ball.y <= state.py + 10 &&
            Math.abs(state.ball.x - state.px) <= 60
          ) {
            const offset = (state.ball.x - state.px) / 56;
            state.ball.vx = offset * eSpeed * 1.65;
            state.ball.vy = -Math.abs(state.ball.vy);
            arcadeAudio.playBounce();
          }
          for (const b of state.bricks) {
            if (!b.alive) continue;
            if (
              state.ball.x + 8 > b.x &&
              state.ball.x - 8 < b.x + b.w &&
              state.ball.y + 8 > b.y &&
              state.ball.y - 8 < b.y + b.h
            ) {
              b.alive = false;
              state.ball.vy *= -1;
              spawnBurst(b.x + b.w / 2, b.y + b.h / 2, blueprint.accentColor, 10);
              addScore(20);
              break;
            }
          }
          for (const o of obstacles) {
            if (
              state.ball.x + 8 > o.x &&
              state.ball.x - 8 < o.x + o.w &&
              state.ball.y + 8 > o.y &&
              state.ball.y - 8 < o.y + o.h
            ) {
              state.ball.vy *= -1;
              arcadeAudio.playBounce();
            }
          }
          if (state.bricks.every((b) => !b.alive)) {
            state.bricks.forEach((b) => (b.alive = true));
          }
          if (state.ball.y > H + 12) {
            damagePlayer();
            state.ball = { x: state.px, y: state.py - 26, vx: eSpeed * 1.1, vy: -eSpeed * 1.2 };
          }
        } else if (blueprint.template === 'sky_runner') {
          if (k[' '] || k['w'] || k['arrowup'] || pointerRef.current.active) {
            state.pvy = -255;
            pointerRef.current.active = false;
            arcadeAudio.playMove();
          }
          state.pvy += 680 * dt;
          state.py += state.pvy * dt;
          if (state.py < 16 || state.py > H - 16) {
            state.py = H / 2;
            state.pvy = 0;
            damagePlayer();
          }
          for (const g of state.gates) {
            g.x -= eSpeed * 1.15 * dt;
            if (g.x < -46) {
              g.x = W + 90;
              g.gapY = 85 + rng() * (H - 220);
              g.scored = false;
            }
            if (!g.scored && g.x + 22 < state.px) {
              g.scored = true;
              addScore(25);
            }
            if (
              state.px + 13 > g.x &&
              state.px - 13 < g.x + 42 &&
              (state.py - 13 < g.gapY || state.py + 13 > g.gapY + g.gapH)
            ) {
              state.py = g.gapY + g.gapH / 2;
              state.pvy = 0;
              damagePlayer();
            }
          }
        } else if (blueprint.template === 'space_wave') {
          const mx = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
          if (pointerRef.current.active) {
            state.px += (pointerRef.current.x - state.px) * Math.min(1, dt * 14);
          } else {
            state.px += mx * pSpeed * 1.35 * dt;
          }
          state.px = Math.max(24, Math.min(W - 24, state.px));

          state.fireCd -= dt;
          if (state.fireCd <= 0) {
            state.bullets.push({ x: state.px, y: state.py - 18, vy: -480 });
            state.fireCd = 0.24;
          }

          for (const bul of state.bullets) {
            bul.y += bul.vy * dt;
          }
          state.bullets = state.bullets.filter((b) => b.y > -20);

          for (const e of state.enemies) {
            if (!e.alive) continue;
            e.x += e.vx * 0.65 * dt;
            e.y += e.vy * 0.55 * dt;
            if (e.x < 22 || e.x > W - 22) e.vx *= -1;
            if (e.y > H - 40) {
              e.y = 36;
              damagePlayer();
            }
            for (const bul of state.bullets) {
              if (Math.hypot(bul.x - e.x, bul.y - e.y) < 19) {
                bul.y = -999;
                spawnBurst(e.x, e.y, '#fb7185', 10);
                e.y = 28;
                e.x = 40 + rng() * (W - 80);
                addScore(25);
              }
            }
          }
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, bgTop);
        grad.addColorStop(1, bgBot);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // Subtle arena grid
        ctx.strokeStyle = 'rgba(255,255,255,0.03)';
        ctx.lineWidth = 1;
        for (let gx = 40; gx < W; gx += 40) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, H);
          ctx.stroke();
        }
        for (let gy = 40; gy < H; gy += 40) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(W, gy);
          ctx.stroke();
        }

        // Obstacles
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.strokeStyle = blueprint.accentColor;
        ctx.lineWidth = 2;
        for (const o of obstacles) {
          ctx.fillRect(o.x, o.y, o.w, o.h);
          ctx.strokeRect(o.x, o.y, o.w, o.h);
        }

        if (blueprint.template === 'dodge_arena') {
          const glow = ctx.createRadialGradient(state.orb.x, state.orb.y, 2, state.orb.x, state.orb.y, 24);
          glow.addColorStop(0, blueprint.accentColor);
          glow.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(state.orb.x, state.orb.y, 24, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = blueprint.accentColor;
          ctx.beginPath();
          ctx.arc(state.orb.x, state.orb.y, 11, 0, Math.PI * 2);
          ctx.fill();

          for (const e of state.enemies) {
            ctx.fillStyle = '#fb7185';
            ctx.beginPath();
            ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (blueprint.template === 'brick_breaker') {
          for (const b of state.bricks) {
            if (!b.alive) continue;
            ctx.fillStyle = blueprint.accentColor;
            ctx.beginPath();
            ctx.roundRect(b.x, b.y, b.w, b.h, 4);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.25)';
            ctx.fillRect(b.x + 2, b.y + 1, b.w - 4, 4);
          }
          ctx.fillStyle = '#fff';
          ctx.beginPath();
          ctx.arc(state.ball.x, state.ball.y, 8, 0, Math.PI * 2);
          ctx.fill();
        } else if (blueprint.template === 'sky_runner') {
          ctx.fillStyle = blueprint.accentColor;
          for (const g of state.gates) {
            ctx.fillRect(g.x, 0, 42, g.gapY);
            ctx.fillRect(g.x, g.gapY + g.gapH, 42, H - (g.gapY + g.gapH));
          }
        } else if (blueprint.template === 'space_wave') {
          ctx.fillStyle = blueprint.accentColor;
          for (const b of state.bullets) {
            ctx.fillRect(b.x - 2, b.y - 8, 4, 14);
          }
          ctx.fillStyle = '#fb7185';
          for (const e of state.enemies) {
            if (!e.alive) continue;
            ctx.beginPath();
            ctx.moveTo(e.x, e.y + 14);
            ctx.lineTo(e.x - 14, e.y - 10);
            ctx.lineTo(e.x + 14, e.y - 10);
            ctx.closePath();
            ctx.fill();
          }
        }

        // Particles
        for (const p of state.particles) {
          ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Player entity
        ctx.save();
        ctx.globalAlpha = state.shieldTime > 0 ? 0.65 : 1;
        ctx.fillStyle = blueprint.themeColor;
        if (blueprint.template === 'brick_breaker') {
          ctx.beginPath();
          ctx.roundRect(state.px - 56, state.py - 8, 112, 16, 8);
          ctx.fill();
        } else if (blueprint.template === 'space_wave') {
          ctx.beginPath();
          ctx.moveTo(state.px, state.py - 18);
          ctx.lineTo(state.px - 16, state.py + 14);
          ctx.lineTo(state.px + 16, state.py + 14);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(state.px, state.py, 15, 0, Math.PI * 2);
          ctx.fill();
        }
        if (state.shieldTime > 0) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(state.px, state.py, 22, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      raf = requestAnimationFrame(tick);
    }

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [blueprint, runSeed, multiplayer?.roomCode, multiplayer?.matchSeed]);

  const setHold = (k: string, down: boolean) => {
    keysRef.current[k] = down;
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full select-none">
      <div className="flex flex-wrap items-center justify-between w-full max-w-[720px] gap-2 px-3 py-2 rounded-xl bg-slate-900/90 border border-white/10 text-sm">
        <div className="flex items-center gap-4">
          <span className="font-mono font-bold text-emerald-400 tabular-nums">
            Score: {score} / {blueprint.targetScore}
          </span>
          <span className="font-mono text-rose-300 tabular-nums">
            Lives: {lives}/{blueprint.lives}
          </span>
        </div>
        <button
          type="button"
          onClick={restart}
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Restart
        </button>
      </div>

      <div className="relative w-full max-w-[720px] aspect-[720/460] rounded-xl overflow-hidden border border-white/15 bg-slate-950">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={(e) => {
            if (pausedRef.current) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            pointerRef.current = {
              active: true,
              x: ((e.clientX - rect.left) / rect.width) * W,
              y: ((e.clientY - rect.top) / rect.height) * H,
            };
          }}
          onPointerMove={(e) => {
            if (pausedRef.current || (!pointerRef.current.active && e.buttons === 0)) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            pointerRef.current.x = ((e.clientX - rect.left) / rect.width) * W;
            pointerRef.current.y = ((e.clientY - rect.top) / rect.height) * H;
          }}
          onPointerUp={() => {
            pointerRef.current.active = false;
          }}
          onPointerCancel={() => {
            pointerRef.current.active = false;
          }}
          className="w-full h-full block touch-none"
        />

        {status !== 'playing' && (
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">
              {status === 'won' ? 'Target Score Reached!' : 'Game Over'}
            </h3>
            <p className="mt-2 font-mono text-emerald-400 tabular-nums">Final Score: {score}</p>
            <button
              type="button"
              onClick={restart}
              className="mt-5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-5 py-2.5 text-sm"
            >
              Play Again
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-center gap-2 sm:hidden">
        <button
          type="button"
          onPointerDown={() => setHold('a', true)}
          onPointerUp={() => setHold('a', false)}
          onPointerCancel={() => setHold('a', false)}
          className="h-11 w-12 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-white touch-none"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onPointerDown={() => setHold('w', true)}
          onPointerUp={() => setHold('w', false)}
          onPointerCancel={() => setHold('w', false)}
          className="h-11 w-12 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-white touch-none"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
        <button
          type="button"
          onPointerDown={() => setHold('s', true)}
          onPointerUp={() => setHold('s', false)}
          onPointerCancel={() => setHold('s', false)}
          className="h-11 w-12 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-white touch-none"
        >
          <ArrowDown className="h-5 w-5" />
        </button>
        <button
          type="button"
          onPointerDown={() => setHold('d', true)}
          onPointerUp={() => setHold('d', false)}
          onPointerCancel={() => setHold('d', false)}
          className="h-11 w-12 rounded-lg bg-slate-800 border border-white/10 flex items-center justify-center text-white touch-none"
        >
          <ArrowRight className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
