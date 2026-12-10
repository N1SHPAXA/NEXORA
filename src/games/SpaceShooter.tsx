import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

const W = 640;
const H = 560;

interface Enemy {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  kind: 'scout' | 'zig' | 'boss';
  shootCd: number;
  hitFlash: number;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
}

interface PowerUp {
  x: number;
  y: number;
  kind: 'spread' | 'shield' | 'rapid';
}

interface ExplosionParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
  color: string;
}

export function SpaceShooter({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>(multiplayer ? 'playing' : 'menu');
  const [score, setScore] = useState(0);
  const [wave, setWave] = useState(1);
  const [hp, setHp] = useState(100);
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const rngRef = useRef<() => number>(
    multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random
  );

  const stateRef = useRef({
    px: W / 2,
    py: H - 64,
    prevPx: W / 2,
    hp: 100,
    shieldUntil: 0,
    spreadUntil: 0,
    rapidUntil: 0,
    score: 0,
    wave: 1,
    shake: 0,
    enemies: [] as Enemy[],
    bullets: [] as Bullet[],
    powerUps: [] as PowerUp[],
    particles: [] as ExplosionParticle[],
    stars: Array.from({ length: 70 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      spd: 40 + Math.random() * 100,
      sz: 1 + Math.random() * 2,
    })),
    keys: new Set<string>(),
    pointer: null as [number, number] | null,
    fireCd: 0,
    startedAt: 0,
  });

  const pausedRef = useRef(paused);
  const pauseStartedRef = useRef<number | null>(null);
  useEffect(() => {
    const s = stateRef.current;
    if (paused && !pausedRef.current) {
      pauseStartedRef.current = performance.now();
    } else if (!paused && pausedRef.current && pauseStartedRef.current !== null) {
      const delta = performance.now() - pauseStartedRef.current;
      s.shieldUntil += delta;
      s.spreadUntil += delta;
      s.rapidUntil += delta;
      s.startedAt += delta;
      pauseStartedRef.current = null;
    }
    pausedRef.current = paused;
  }, [paused]);

  function spawnExplosion(x: number, y: number, color: string, count = 16) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 180;
      stateRef.current.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        r: 2 + Math.random() * 3,
        life: 0.45 + Math.random() * 0.2,
        maxLife: 0.65,
        color,
      });
    }
  }

  function spawnWave(waveNum: number) {
    const s = stateRef.current;
    s.enemies = [];
    if (waveNum % 3 === 0) {
      s.enemies.push({
        x: W / 2,
        y: 80,
        vx: 115,
        vy: 0,
        hp: 16 + waveNum * 4,
        maxHp: 16 + waveNum * 4,
        kind: 'boss',
        shootCd: 0.9,
        hitFlash: 0,
      });
    } else {
      const count = Math.min(14, 5 + waveNum * 2);
      for (let i = 0; i < count; i++) {
        const col = i % 5;
        const row = Math.floor(i / 5);
        s.enemies.push({
          x: 100 + col * 110,
          y: 64 + row * 56,
          vx: (i % 2 === 0 ? 1 : -1) * (55 + waveNum * 12),
          vy: 14 + waveNum * 3,
          hp: waveNum >= 4 ? 2 : 1,
          maxHp: waveNum >= 4 ? 2 : 1,
          kind: i % 3 === 0 ? 'zig' : 'scout',
          shootCd: 1.2 + rngRef.current() * 2,
          hitFlash: 0,
        });
      }
    }
  }

  function startRun() {
    rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
    const s = stateRef.current;
    s.px = W / 2;
    s.prevPx = W / 2;
    s.py = H - 64;
    s.hp = 100;
    s.score = 0;
    s.wave = 1;
    s.shake = 0;
    s.shieldUntil = 0;
    s.spreadUntil = 0;
    s.rapidUntil = 0;
    s.bullets = [];
    s.powerUps = [];
    s.particles = [];
    s.startedAt = Date.now();
    spawnWave(1);
    setScore(0);
    setWave(1);
    setHp(100);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    if (multiplayer) {
      startRun();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key) && phase === 'playing') {
        e.preventDefault();
      }
      stateRef.current.keys.add(e.key.toLowerCase());
    };
    const up = (e: KeyboardEvent) => stateRef.current.keys.delete(e.key.toLowerCase());
    const onBlur = () => stateRef.current.keys.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', onBlur);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();

    const drawSpace = (now: number) => {
      const s = stateRef.current;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;

      ctx.save();
      if (s.shake > 0) {
        ctx.translate((Math.random() - 0.5) * s.shake * 10, (Math.random() - 0.5) * s.shake * 10);
      }

      const bg = ctx.createRadialGradient(W / 2, H * 0.35, 30, W / 2, H * 0.5, W * 0.8);
      bg.addColorStop(0, '#0D1833');
      bg.addColorStop(1, '#050814');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = '#CBD5E1';
      for (const st of s.stars) {
        ctx.globalAlpha = 0.35 + (st.sz / 3) * 0.5;
        ctx.fillRect(st.x, st.y, st.sz, st.sz);
      }
      ctx.globalAlpha = 1;

      // Power-ups
      for (const pu of s.powerUps) {
        const color = pu.kind === 'spread' ? '#38BDF8' : pu.kind === 'rapid' ? '#F59E0B' : '#10B981';
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pu.x, pu.y, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(pu.kind[0].toUpperCase(), pu.x, pu.y + 4);
      }

      // Enemies
      for (const en of s.enemies) {
        const baseColor = en.hitFlash > 0 ? '#FFFFFF' : en.kind === 'boss' ? '#EC4899' : en.kind === 'zig' ? '#F59E0B' : '#6366F1';
        ctx.fillStyle = baseColor;
        const sz = en.kind === 'boss' ? 30 : 16;
        ctx.beginPath();
        ctx.moveTo(en.x, en.y + sz);
        ctx.lineTo(en.x - sz, en.y - sz * 0.7);
        ctx.lineTo(en.x, en.y - sz * 0.35);
        ctx.lineTo(en.x + sz, en.y - sz * 0.7);
        ctx.closePath();
        ctx.fill();
        if (en.kind === 'boss') {
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(en.x - 36, en.y - 44, 72, 7);
          ctx.fillStyle = '#EC4899';
          ctx.fillRect(en.x - 36, en.y - 44, 72 * (en.hp / en.maxHp), 7);
        }
      }

      // Bullets with glow
      for (const b of s.bullets) {
        ctx.fillStyle = b.fromPlayer ? '#38BDF8' : '#FB7185';
        ctx.fillRect(b.x - 2.5, b.y - 7, 5, 14);
      }

      // Explosion particles
      for (const p of s.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Player ship with thruster flame & tilt
      if (now < s.shieldUntil) {
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.8)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(s.px, s.py, 27, 0, Math.PI * 2);
        ctx.stroke();
      }

      const tilt = Math.max(-0.22, Math.min(0.22, (s.px - s.prevPx) * 0.03));
      ctx.save();
      ctx.translate(s.px, s.py);
      ctx.rotate(tilt);

      // Engine thruster
      const flameH = 12 + Math.random() * 8;
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(-6, 13);
      ctx.lineTo(0, 13 + flameH);
      ctx.lineTo(6, 13);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(0, -21);
      ctx.lineTo(-18, 16);
      ctx.lineTo(0, 9);
      ctx.lineTo(18, 16);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(-4, 2);
      ctx.lineTo(4, 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.restore();
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;

      if (pausedRef.current) {
        drawSpace(now);
        raf = requestAnimationFrame(loop);
        return;
      }

      const s = stateRef.current;
      s.shake = Math.max(0, s.shake - dt * 3);
      s.prevPx = s.px;

      for (const st of s.stars) {
        st.y += st.spd * dt;
        if (st.y > H) {
          st.y = 0;
          st.x = Math.random() * W;
        }
      }

      for (const p of s.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
      }
      s.particles = s.particles.filter((p) => p.life > 0);

      if (s.pointer) {
        s.px += (s.pointer[0] - s.px) * Math.min(1, dt * 16);
        s.py += (s.pointer[1] - s.py) * Math.min(1, dt * 16);
      } else {
        const spd = 335;
        if (s.keys.has('a') || s.keys.has('arrowleft')) s.px -= spd * dt;
        if (s.keys.has('d') || s.keys.has('arrowright')) s.px += spd * dt;
        if (s.keys.has('w') || s.keys.has('arrowup')) s.py -= spd * dt;
        if (s.keys.has('s') || s.keys.has('arrowdown')) s.py += spd * dt;
      }
      s.px = Math.max(24, Math.min(W - 24, s.px));
      s.py = Math.max(120, Math.min(H - 28, s.py));

      s.fireCd -= dt;
      const fireInterval = now < s.rapidUntil ? 0.11 : 0.2;
      if (s.fireCd <= 0) {
        s.fireCd = fireInterval;
        s.bullets.push({ x: s.px, y: s.py - 18, vx: 0, vy: -560, fromPlayer: true });
        if (now < s.spreadUntil) {
          s.bullets.push({ x: s.px - 8, y: s.py - 14, vx: -130, vy: -530, fromPlayer: true });
          s.bullets.push({ x: s.px + 8, y: s.py - 14, vx: 130, vy: -530, fromPlayer: true });
        }
        arcadeAudio.playLaser();
      }

      for (const en of s.enemies) {
        en.hitFlash = Math.max(0, en.hitFlash - dt * 6);
        en.x += en.vx * dt;
        en.y += en.vy * dt;
        if (en.x < 34 || en.x > W - 34) {
          en.vx *= -1;
          en.x = Math.max(34, Math.min(W - 34, en.x));
        }
        if (en.y > H - 90 && en.kind !== 'boss') {
          en.y = 40;
        }
        en.shootCd -= dt;
        if (en.shootCd <= 0) {
          en.shootCd = en.kind === 'boss' ? 0.65 : Math.max(1.1, 2.6 - s.wave * 0.15);
          s.bullets.push({ x: en.x, y: en.y + 18, vx: 0, vy: 260 + s.wave * 18, fromPlayer: false });
          if (en.kind === 'boss') {
            s.bullets.push({ x: en.x - 16, y: en.y + 16, vx: -85, vy: 250, fromPlayer: false });
            s.bullets.push({ x: en.x + 16, y: en.y + 16, vx: 85, vy: 250, fromPlayer: false });
          }
        }
      }

      const remainingBullets: Bullet[] = [];
      for (const b of s.bullets) {
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.y < -20 || b.y > H + 20 || b.x < -20 || b.x > W + 20) continue;

        if (b.fromPlayer) {
          let hit = false;
          for (const en of s.enemies) {
            const rad = en.kind === 'boss' ? 32 : 18;
            if (Math.hypot(b.x - en.x, b.y - en.y) < rad) {
              en.hp -= 1;
              en.hitFlash = 1;
              hit = true;
              if (en.hp <= 0) {
                s.score += en.kind === 'boss' ? 350 : 40;
                setScore(s.score);
                multiplayerRef.current?.reportScore(s.score, false);
                spawnExplosion(
                  en.x,
                  en.y,
                  en.kind === 'boss' ? '#EC4899' : '#F59E0B',
                  en.kind === 'boss' ? 30 : 14
                );
                arcadeAudio.playScore();
                if (rngRef.current() < 0.24) {
                  const kinds: PowerUp['kind'][] = ['spread', 'shield', 'rapid'];
                  s.powerUps.push({
                    x: en.x,
                    y: en.y,
                    kind: kinds[Math.floor(rngRef.current() * kinds.length)],
                  });
                }
              }
              break;
            }
          }
          if (!hit) remainingBullets.push(b);
        } else {
          if (Math.hypot(b.x - s.px, b.y - s.py) < 18) {
            if (now >= s.shieldUntil) {
              s.hp = Math.max(0, s.hp - 20);
              s.shake = 1;
              spawnExplosion(s.px, s.py, '#EF4444', 10);
              setHp(s.hp);
              arcadeAudio.playHit();
            } else {
              arcadeAudio.playBounce();
            }
          } else {
            remainingBullets.push(b);
          }
        }
      }
      s.bullets = remainingBullets;
      s.enemies = s.enemies.filter((e) => e.hp > 0);

      s.powerUps = s.powerUps.filter((pu) => {
        pu.y += 120 * dt;
        if (Math.hypot(pu.x - s.px, pu.y - s.py) < 26) {
          if (pu.kind === 'spread') s.spreadUntil = now + 8000;
          else if (pu.kind === 'rapid') s.rapidUntil = now + 8000;
          else s.shieldUntil = now + 7000;
          arcadeAudio.playCombo(3);
          return false;
        }
        return pu.y < H + 20;
      });

      if (s.hp <= 0) {
        setPhase('over');
        arcadeAudio.playGameOver();
        onScoreSubmitRef.current?.(s.score, Date.now() - s.startedAt);
        return;
      }

      if (s.enemies.length === 0) {
        s.wave += 1;
        setWave(s.wave);
        spawnWave(s.wave);
        multiplayerRef.current?.sendGameEvent({ kind: 'progress', detail: `Stage ${s.wave}` });
      }

      drawSpace(now);
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  function movePointer(clientX: number, clientY: number) {
    if (pausedRef.current) return;
    const c = canvasRef.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    stateRef.current.pointer = [((clientX - r.left) / r.width) * W, ((clientY - r.top) / r.height) * H];
  }

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[640px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-sky-400 font-semibold">Stage {wave}</span>
        <span className={hp <= 40 ? 'text-red-400 font-semibold' : 'text-emerald-400 font-semibold'}>
          Hull: {hp}%
        </span>
      </div>

      <div className="relative w-full max-w-[640px] aspect-[640/560] rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerMove={(e) => movePointer(e.clientX, e.clientY)}
          onPointerLeave={() => {
            stateRef.current.pointer = null;
          }}
          className="w-full h-full block touch-none"
        />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Space Shooter</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-sm">
              Pilot with mouse, touch drag, or WASD/Arrows. Collect Spread, Rapid, and Shield orbs. Boss every 3 stages!
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-sky-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-sky-400"
            >
              <Play className="h-4 w-4" />
              <span>Launch Fighter</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Hull Breached</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Score: {score} · Reached Stage {wave}
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-sky-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-sky-400"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Fly Again</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
