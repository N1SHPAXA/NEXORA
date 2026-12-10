import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

const W = 720;
const H = 480;
const BEST_KEY = 'nexus_flappy_best';

interface Gate {
  x: number;
  gapY: number;
  gapH: number;
  passed: boolean;
  oscAmp: number;
  oscPhase: number;
  starOffset: number;
  starTaken: boolean;
}

interface TrailPuff {
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
  color: string;
}

export function FlappyChallenge({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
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
  pausedRef.current = paused;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const rngRef = useRef<() => number>(
    multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random
  );

  const stateRef = useRef({
    birdY: H / 2,
    vy: 0,
    gates: [] as Gate[],
    puffs: [] as TrailPuff[],
    score: 0,
    level: 1,
    scroll: 0,
    simTime: 0,
    wingPhase: 0,
    startedAt: 0,
  });

  function spawnGate(x: number, lvl: number): Gate {
    const rng = rngRef.current;
    const gapH = Math.max(106, 156 - lvl * 7);
    const gapY = 95 + rng() * (H - 190 - gapH);
    return {
      x,
      gapY,
      gapH,
      passed: false,
      oscAmp: lvl >= 3 ? Math.min(44, (lvl - 2) * 12) : 0,
      oscPhase: rng() * Math.PI * 2,
      starOffset: (rng() - 0.5) * (gapH * 0.4),
      starTaken: false,
    };
  }

  function startRun() {
    rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
    const s = stateRef.current;
    s.birdY = H / 2;
    s.vy = -260;
    s.score = 0;
    s.level = 1;
    s.scroll = 0;
    s.simTime = 0;
    s.wingPhase = 0;
    s.puffs = [];
    s.startedAt = Date.now();
    s.gates = [spawnGate(W + 120, 1), spawnGate(W + 380, 1), spawnGate(W + 640, 1)];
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

  const flap = useCallback(() => {
    if (phase !== 'playing' || pausedRef.current) return;
    const s = stateRef.current;
    s.vy = -340;
    s.wingPhase = Math.PI;
    for (let i = 0; i < 4; i++) {
      s.puffs.push({
        x: 148 - Math.random() * 6,
        y: s.birdY + (Math.random() - 0.5) * 10,
        r: 4 + Math.random() * 3,
        life: 0.35,
        maxLife: 0.35,
        color: 'rgba(254, 243, 199, 0.85)',
      });
    }
    arcadeAudio.playFlip();
  }, [phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.code === 'Space' || e.key === 'ArrowUp') && phase === 'playing' && !pausedRef.current) {
        e.preventDefault();
        flap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, flap]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();

    const saveBest = (val: number) => {
      setBest((b) => {
        const nb = Math.max(b, val);
        try {
          localStorage.setItem(BEST_KEY, String(nb));
        } catch {
          // ignore
        }
        return nb;
      });
    };

    const drawScene = () => {
      const s = stateRef.current;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;

      const birdX = 160;
      const birdR = 15;

      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#09152B');
      sky.addColorStop(0.7, '#183459');
      sky.addColorStop(1, '#1E3A5F');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      // Stars
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      for (let i = 0; i < 20; i++) {
        const sx = ((i * 113 - s.scroll * 0.08) % W + W) % W;
        const sy = 25 + ((i * 59) % 180);
        ctx.fillRect(sx, sy, 2, 2);
      }

      // Parallax skyline
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      for (let i = 0; i < 12; i++) {
        const bx = ((i * 90 - s.scroll * 0.25) % (W + 120) + (W + 120)) % (W + 120) - 90;
        const bh = 80 + (i % 4) * 38;
        ctx.fillRect(bx, H - 24 - bh, 66, bh);
      }

      // Gates & spinning star coins
      for (const g of s.gates) {
        const currGapY = g.gapY + Math.sin(s.simTime * 2.5 + g.oscPhase) * g.oscAmp;
        const pipeGrad = ctx.createLinearGradient(g.x, 0, g.x + 56, 0);
        pipeGrad.addColorStop(0, '#047857');
        pipeGrad.addColorStop(0.35, '#10B981');
        pipeGrad.addColorStop(1, '#065F46');
        ctx.fillStyle = pipeGrad;
        ctx.fillRect(g.x, 0, 56, currGapY);
        ctx.fillRect(g.x, currGapY + g.gapH, 56, H - 24 - (currGapY + g.gapH));

        ctx.fillStyle = '#34D399';
        ctx.beginPath();
        ctx.roundRect(g.x - 4, currGapY - 14, 64, 14, 3);
        ctx.roundRect(g.x - 4, currGapY + g.gapH, 64, 14, 3);
        ctx.fill();

        if (!g.starTaken) {
          const sy = currGapY + g.gapH / 2 + g.starOffset;
          const sx = g.x + 28;
          const glow = ctx.createRadialGradient(sx, sy, 2, sx, sy, 20);
          glow.addColorStop(0, 'rgba(251, 191, 36, 0.65)');
          glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(sx, sy, 20, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.translate(sx, sy);
          ctx.scale(Math.max(0.35, Math.abs(Math.cos(s.simTime * 4))), 1);
          ctx.fillStyle = '#FBBF24';
          ctx.beginPath();
          ctx.arc(0, 0, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FEF3C7';
          ctx.beginPath();
          ctx.arc(-2, -2, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Ground strip with scrolling stripes
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, H - 24, W, 24);
      ctx.fillStyle = '#1E293B';
      for (let gx = -((s.scroll * 1) % 32); gx < W; gx += 32) {
        ctx.fillRect(gx, H - 24, 16, 6);
      }

      // Wing & star puffs
      for (const p of s.puffs) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Flyer
      ctx.save();
      ctx.translate(birdX, s.birdY);
      ctx.rotate(Math.max(-0.5, Math.min(0.65, s.vy * 0.0014)));
      // Body
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(0, 0, birdR, 0, Math.PI * 2);
      ctx.fill();
      // Beak
      ctx.fillStyle = '#FB923C';
      ctx.beginPath();
      ctx.moveTo(12, -2);
      ctx.lineTo(22, 2);
      ctx.lineTo(12, 6);
      ctx.closePath();
      ctx.fill();
      // Animated flapping wing
      const wingY = Math.sin(s.simTime * 14 + s.wingPhase) * 4;
      ctx.fillStyle = '#FEF3C7';
      ctx.beginPath();
      ctx.ellipse(-4, 2 + wingY * 0.4, 9, 5, -0.25 + wingY * 0.08, 0, Math.PI * 2);
      ctx.fill();
      // Eye
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(6, -5, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(7.5, -5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;

      if (pausedRef.current) {
        drawScene();
        raf = requestAnimationFrame(loop);
        return;
      }

      const s = stateRef.current;
      s.simTime += dt;
      s.wingPhase = Math.max(0, s.wingPhase - dt * 8);

      const speed = 195 + (s.level - 1) * 22;
      s.scroll += speed * dt;
      s.vy += 920 * dt;
      s.birdY += s.vy * dt;

      for (const p of s.puffs) {
        p.x -= speed * 0.65 * dt;
        p.life -= dt;
      }
      s.puffs = s.puffs.filter((p) => p.life > 0);

      const birdX = 160;
      const birdR = 15;

      if (s.birdY - birdR < 0 || s.birdY + birdR > H - 24) {
        setPhase('over');
        saveBest(s.score);
        arcadeAudio.playGameOver();
        onScoreSubmitRef.current?.(s.score * 20, Date.now() - s.startedAt);
        return;
      }

      for (const g of s.gates) {
        g.x -= speed * dt;
        const currGapY = g.gapY + Math.sin(s.simTime * 2.5 + g.oscPhase) * g.oscAmp;

        if (birdX + birdR > g.x && birdX - birdR < g.x + 56) {
          if (s.birdY - birdR < currGapY || s.birdY + birdR > currGapY + g.gapH) {
            setPhase('over');
            saveBest(s.score);
            arcadeAudio.playGameOver();
            onScoreSubmitRef.current?.(s.score * 20, Date.now() - s.startedAt);
            return;
          }
        }

        const starY = currGapY + g.gapH / 2 + g.starOffset;
        if (!g.starTaken && Math.hypot(birdX - (g.x + 28), s.birdY - starY) < 26) {
          g.starTaken = true;
          s.score += 3;
          setScore(s.score);
          multiplayerRef.current?.reportScore(s.score * 20, false);
          for (let i = 0; i < 10; i++) {
            s.puffs.push({
              x: g.x + 28 + (Math.random() - 0.5) * 14,
              y: starY + (Math.random() - 0.5) * 14,
              r: 3.5,
              life: 0.45,
              maxLife: 0.45,
              color: '#FBBF24',
            });
          }
          arcadeAudio.playCombo(2);
        }

        if (!g.passed && g.x + 56 < birdX) {
          g.passed = true;
          s.score += 1;
          setScore(s.score);
          const nextLvl = 1 + Math.floor(s.score / 8);
          if (nextLvl !== s.level) {
            s.level = nextLvl;
            setLevel(nextLvl);
          }
          const mp = multiplayerRef.current;
          if (mp) {
            mp.reportScore(s.score * 20, false);
            mp.sendGameEvent({ kind: 'progress', detail: `Stage ${nextLvl}` });
          }
          arcadeAudio.playScore();
        }
      }

      if (s.gates[0] && s.gates[0].x < -80) {
        s.gates.shift();
        const lastX = s.gates[s.gates.length - 1].x;
        s.gates.push(spawnGate(lastX + 260, s.level));
      }

      drawScene();
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const medal = score >= 35 ? 'Platinum' : score >= 20 ? 'Gold' : score >= 10 ? 'Silver' : 'Bronze';

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[720px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-emerald-400 font-semibold">Stage {level}</span>
        <span className="text-amber-400 font-semibold">Best: {best}</span>
      </div>

      <div className="relative w-full max-w-[720px] aspect-[3/2] rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={flap}
          className="w-full h-full block cursor-pointer touch-manipulation"
        />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Flappy Challenge</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-sm">
              Click, tap, or press Space to pulse upward. Collect bonus gold stars and survive moving gates starting Stage 3!
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              <Play className="h-4 w-4" />
              <span>Take Flight</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <p className="text-xs font-semibold text-amber-400 uppercase tracking-wider">{medal} Medal</p>
            <h3 className="mt-1 font-display text-2xl font-bold text-white">Flight Ended</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Score: {score} · Stage Reached: {level}
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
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
