import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

const W = 720;
const H = 480;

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

export function FlappyChallenge({ onScoreSubmit }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>('menu');
  const [score, setScore] = useState(0);
  const [level, setLevel] = useState(1);
  const [best, setBest] = useState(0);

  const stateRef = useRef({
    birdY: H / 2,
    vy: 0,
    gates: [] as Gate[],
    score: 0,
    level: 1,
    scroll: 0,
    startedAt: 0,
  });

  function spawnGate(x: number, lvl: number): Gate {
    const gapH = Math.max(104, 154 - lvl * 7);
    const gapY = 95 + Math.random() * (H - 190 - gapH);
    return {
      x,
      gapY,
      gapH,
      passed: false,
      oscAmp: lvl >= 3 ? Math.min(44, (lvl - 2) * 12) : 0,
      oscPhase: Math.random() * Math.PI * 2,
      starOffset: (Math.random() - 0.5) * (gapH * 0.4),
      starTaken: false,
    };
  }

  function startRun() {
    const s = stateRef.current;
    s.birdY = H / 2;
    s.vy = -260;
    s.score = 0;
    s.level = 1;
    s.scroll = 0;
    s.startedAt = Date.now();
    s.gates = [spawnGate(W + 120, 1), spawnGate(W + 380, 1), spawnGate(W + 640, 1)];
    setScore(0);
    setLevel(1);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  function flap() {
    if (phase !== 'playing') return;
    stateRef.current.vy = -340;
    arcadeAudio.playFlip();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.code === 'Space' || e.key === 'ArrowUp') && phase === 'playing') {
        e.preventDefault();
        flap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      const speed = 195 + (s.level - 1) * 22;
      s.scroll += speed * dt;
      s.vy += 920 * dt;
      s.birdY += s.vy * dt;

      const birdX = 160;
      const birdR = 15;

      if (s.birdY - birdR < 0 || s.birdY + birdR > H - 24) {
        setPhase('over');
        setBest((b) => Math.max(b, s.score));
        arcadeAudio.playGameOver();
        onScoreSubmit?.(s.score * 20, Date.now() - s.startedAt);
        return;
      }

      for (const g of s.gates) {
        g.x -= speed * dt;
        const currGapY = g.gapY + Math.sin(now * 0.0025 + g.oscPhase) * g.oscAmp;

        // Check gate collision
        if (birdX + birdR > g.x && birdX - birdR < g.x + 56) {
          if (s.birdY - birdR < currGapY || s.birdY + birdR > currGapY + g.gapH) {
            setPhase('over');
            setBest((b) => Math.max(b, s.score));
            arcadeAudio.playGameOver();
            onScoreSubmit?.(s.score * 20, Date.now() - s.startedAt);
            return;
          }
        }

        // Check star coin
        const starY = currGapY + g.gapH / 2 + g.starOffset;
        if (!g.starTaken && Math.hypot(birdX - (g.x + 28), s.birdY - starY) < 26) {
          g.starTaken = true;
          s.score += 3;
          setScore(s.score);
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
          arcadeAudio.playScore();
        }
      }

      if (s.gates[0] && s.gates[0].x < -80) {
        s.gates.shift();
        const lastX = s.gates[s.gates.length - 1].x;
        s.gates.push(spawnGate(lastX + 260, s.level));
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        const sky = ctx.createLinearGradient(0, 0, 0, H);
        sky.addColorStop(0, '#0C1933');
        sky.addColorStop(1, '#1E3A5F');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, W, H);

        // Parallax skyline
        ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
        for (let i = 0; i < 12; i++) {
          const bx = ((i * 90 - s.scroll * 0.25) % (W + 120) + (W + 120)) % (W + 120) - 90;
          const bh = 80 + (i % 4) * 38;
          ctx.fillRect(bx, H - 24 - bh, 66, bh);
        }

        // Gates & stars
        for (const g of s.gates) {
          const currGapY = g.gapY + Math.sin(now * 0.0025 + g.oscPhase) * g.oscAmp;
          ctx.fillStyle = '#10B981';
          ctx.fillRect(g.x, 0, 56, currGapY);
          ctx.fillRect(g.x, currGapY + g.gapH, 56, H - 24 - (currGapY + g.gapH));

          ctx.fillStyle = '#34D399';
          ctx.fillRect(g.x - 4, currGapY - 14, 64, 14);
          ctx.fillRect(g.x - 4, currGapY + g.gapH, 64, 14);

          if (!g.starTaken) {
            ctx.fillStyle = '#FBBF24';
            ctx.beginPath();
            ctx.arc(g.x + 28, currGapY + g.gapH / 2 + g.starOffset, 9, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Ground strip
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, H - 24, W, 24);

        // Flyer
        ctx.save();
        ctx.translate(birdX, s.birdY);
        ctx.rotate(Math.max(-0.5, Math.min(0.65, s.vy * 0.0014)));
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.arc(0, 0, birdR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.ellipse(-4, 2, 8, 5, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(6, -4, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, onScoreSubmit]);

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
          onClick={flap}
          className="w-full h-full block cursor-pointer touch-manipulation"
        />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Flappy Challenge</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-sm">
              Click, tap, or press Space to pulse upward. Moving gates unlock at Stage 3!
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
