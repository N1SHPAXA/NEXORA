import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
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

export function SpaceShooter({ onScoreSubmit }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>('menu');
  const [score, setScore] = useState(0);
  const [wave, setWave] = useState(1);
  const [hp, setHp] = useState(100);

  const stateRef = useRef({
    px: W / 2,
    py: H - 64,
    hp: 100,
    shieldUntil: 0,
    spreadUntil: 0,
    rapidUntil: 0,
    score: 0,
    wave: 1,
    enemies: [] as Enemy[],
    bullets: [] as Bullet[],
    powerUps: [] as PowerUp[],
    stars: Array.from({ length: 60 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      spd: 40 + Math.random() * 90,
      sz: 1 + Math.random() * 2,
    })),
    keys: new Set<string>(),
    pointer: null as [number, number] | null,
    fireCd: 0,
    startedAt: 0,
  });

  function spawnWave(waveNum: number) {
    const s = stateRef.current;
    s.enemies = [];
    if (waveNum % 3 === 0) {
      s.enemies.push({
        x: W / 2,
        y: 80,
        vx: 110,
        vy: 0,
        hp: 16 + waveNum * 4,
        maxHp: 16 + waveNum * 4,
        kind: 'boss',
        shootCd: 0.9,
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
          shootCd: 1.2 + Math.random() * 2,
        });
      }
    }
  }

  function startRun() {
    const s = stateRef.current;
    s.px = W / 2;
    s.py = H - 64;
    s.hp = 100;
    s.score = 0;
    s.wave = 1;
    s.shieldUntil = 0;
    s.spreadUntil = 0;
    s.rapidUntil = 0;
    s.bullets = [];
    s.powerUps = [];
    s.startedAt = Date.now();
    spawnWave(1);
    setScore(0);
    setWave(1);
    setHp(100);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key) && phase === 'playing') {
        e.preventDefault();
      }
      stateRef.current.keys.add(e.key.toLowerCase());
    };
    const up = (e: KeyboardEvent) => stateRef.current.keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      // Stars parallax
      for (const st of s.stars) {
        st.y += st.spd * dt;
        if (st.y > H) {
          st.y = 0;
          st.x = Math.random() * W;
        }
      }

      // Ship movement
      if (s.pointer) {
        s.px += (s.pointer[0] - s.px) * Math.min(1, dt * 15);
        s.py += (s.pointer[1] - s.py) * Math.min(1, dt * 15);
      } else {
        const spd = 330;
        if (s.keys.has('a') || s.keys.has('arrowleft')) s.px -= spd * dt;
        if (s.keys.has('d') || s.keys.has('arrowright')) s.px += spd * dt;
        if (s.keys.has('w') || s.keys.has('arrowup')) s.py -= spd * dt;
        if (s.keys.has('s') || s.keys.has('arrowdown')) s.py += spd * dt;
      }
      s.px = Math.max(24, Math.min(W - 24, s.px));
      s.py = Math.max(120, Math.min(H - 28, s.py));

      // Auto-fire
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

      // Enemies update
      for (const en of s.enemies) {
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

      // Bullets & collisions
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
              hit = true;
              if (en.hp <= 0) {
                s.score += en.kind === 'boss' ? 350 : 40;
                setScore(s.score);
                arcadeAudio.playScore();
                if (Math.random() < 0.22) {
                  const kinds: PowerUp['kind'][] = ['spread', 'shield', 'rapid'];
                  s.powerUps.push({
                    x: en.x,
                    y: en.y,
                    kind: kinds[Math.floor(Math.random() * kinds.length)],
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

      // Power-ups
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
        onScoreSubmit?.(s.score, Date.now() - s.startedAt);
        return;
      }

      if (s.enemies.length === 0) {
        s.wave += 1;
        setWave(s.wave);
        spawnWave(s.wave);
      }

      // Render
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#070B19';
        ctx.fillRect(0, 0, W, H);

        ctx.fillStyle = '#94A3B8';
        for (const st of s.stars) {
          ctx.fillRect(st.x, st.y, st.sz, st.sz);
        }

        // Power-ups
        for (const pu of s.powerUps) {
          ctx.fillStyle = pu.kind === 'spread' ? '#38BDF8' : pu.kind === 'rapid' ? '#F59E0B' : '#10B981';
          ctx.beginPath();
          ctx.arc(pu.x, pu.y, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#0F172A';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(pu.kind[0].toUpperCase(), pu.x, pu.y + 3);
        }

        // Enemies
        for (const en of s.enemies) {
          ctx.fillStyle = en.kind === 'boss' ? '#EC4899' : en.kind === 'zig' ? '#F59E0B' : '#6366F1';
          const sz = en.kind === 'boss' ? 30 : 16;
          ctx.beginPath();
          ctx.moveTo(en.x, en.y + sz);
          ctx.lineTo(en.x - sz, en.y - sz * 0.7);
          ctx.lineTo(en.x + sz, en.y - sz * 0.7);
          ctx.closePath();
          ctx.fill();
          if (en.kind === 'boss') {
            ctx.fillStyle = '#1E293B';
            ctx.fillRect(en.x - 32, en.y - 42, 64, 6);
            ctx.fillStyle = '#EC4899';
            ctx.fillRect(en.x - 32, en.y - 42, 64 * (en.hp / en.maxHp), 6);
          }
        }

        // Bullets
        for (const b of s.bullets) {
          ctx.fillStyle = b.fromPlayer ? '#38BDF8' : '#FB7185';
          ctx.fillRect(b.x - 2.5, b.y - 7, 5, 14);
        }

        // Player ship
        if (now < s.shieldUntil) {
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.75)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(s.px, s.py, 26, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.moveTo(s.px, s.py - 20);
        ctx.lineTo(s.px - 18, s.py + 16);
        ctx.lineTo(s.px, s.py + 9);
        ctx.lineTo(s.px + 18, s.py + 16);
        ctx.closePath();
        ctx.fill();
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, onScoreSubmit]);

  function movePointer(clientX: number, clientY: number) {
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
          onMouseMove={(e) => movePointer(e.clientX, e.clientY)}
          onMouseLeave={() => (stateRef.current.pointer = null)}
          onTouchMove={(e) => e.touches[0] && movePointer(e.touches[0].clientX, e.touches[0].clientY)}
          onTouchEnd={() => (stateRef.current.pointer = null)}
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
