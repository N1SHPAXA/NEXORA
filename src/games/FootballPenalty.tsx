import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

const W = 760;
const H = 480;

type Difficulty = 'easy' | 'medium' | 'pro';

interface Confetti {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
}

export function FootballPenalty({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'aiming' | 'kicking' | 'over'>(
    multiplayer ? 'aiming' : 'menu'
  );
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [round, setRound] = useState(1);
  const [goals, setGoals] = useState(0);
  const [saves, setSaves] = useState(0);
  const [banner, setBanner] = useState('');

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const resolveTimerRef = useRef<number | null>(null);
  const rngRef = useRef<() => number>(
    multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random
  );

  const stateRef = useRef({
    ballX: W / 2,
    ballY: H - 72,
    ballScale: 1,
    ballSpin: 0,
    targetX: W / 2,
    targetY: 160,
    startX: W / 2,
    startY: H - 72,
    hoverAim: null as [number, number] | null,
    t: 0,
    keeperX: W / 2,
    keeperTargetX: W / 2,
    keeperDiveDir: 0,
    netRipple: 0,
    confetti: [] as Confetti[],
    resolved: false,
    round: 1,
    goals: 0,
    saves: 0,
    startedAt: 0,
  });

  function clearResolveTimer() {
    if (resolveTimerRef.current !== null) {
      window.clearTimeout(resolveTimerRef.current);
      resolveTimerRef.current = null;
    }
  }

  useEffect(() => {
    return () => clearResolveTimer();
  }, []);

  function resetShot() {
    const s = stateRef.current;
    s.ballX = W / 2;
    s.ballY = H - 72;
    s.ballScale = 1;
    s.ballSpin = 0;
    s.t = 0;
    s.keeperX = W / 2;
    s.keeperTargetX = W / 2;
    s.keeperDiveDir = 0;
    s.netRipple = 0;
    s.resolved = false;
  }

  function startMatch(diff: Difficulty = difficulty) {
    clearResolveTimer();
    rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
    setDifficulty(diff);
    const s = stateRef.current;
    s.round = 1;
    s.goals = 0;
    s.saves = 0;
    s.confetti = [];
    s.startedAt = Date.now();
    resetShot();
    setRound(1);
    setGoals(0);
    setSaves(0);
    setBanner('');
    setPhase('aiming');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    if (multiplayer) {
      startMatch('medium');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  function getCanvasCoords(clientX: number, clientY: number): [number, number] | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return [((clientX - r.left) / r.width) * W, ((clientY - r.top) / r.height) * H];
  }

  function shootAt(clientX: number, clientY: number) {
    if (pausedRef.current || phase !== 'aiming') return;
    const pt = getCanvasCoords(clientX, clientY);
    if (!pt) return;

    const tx = Math.max(150, Math.min(W - 150, pt[0]));
    const ty = Math.max(85, Math.min(245, pt[1]));

    const s = stateRef.current;
    s.startX = W / 2;
    s.startY = H - 72;
    s.targetX = tx;
    s.targetY = ty;
    s.t = 0;
    s.resolved = false;

    const rng = rngRef.current;
    const accuracy = difficulty === 'easy' ? 0.25 : difficulty === 'medium' ? 0.5 : 0.72;
    if (rng() < accuracy) {
      s.keeperTargetX = tx + (rng() - 0.5) * 48;
    } else {
      const side = rng() < 0.5 ? -1 : 1;
      s.keeperTargetX = W / 2 + side * (70 + rng() * 110);
    }
    s.keeperTargetX = Math.max(185, Math.min(W - 185, s.keeperTargetX));
    s.keeperDiveDir = Math.sign(s.keeperTargetX - W / 2);

    setBanner('');
    setPhase('kicking');
    arcadeAudio.playFlip();
  }

  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      if (!pausedRef.current) {
        s.netRipple = Math.max(0, s.netRipple - dt * 2.2);
        for (const c of s.confetti) {
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.vy += 280 * dt;
          c.life -= dt;
        }
        s.confetti = s.confetti.filter((c) => c.life > 0);

        if (phase === 'kicking') {
          s.t = Math.min(1, s.t + dt * 1.85);
          const ease = 1 - Math.pow(1 - s.t, 2);
          const curve = Math.sin(s.t * Math.PI) * ((s.targetX - W / 2) * 0.14);
          s.ballX = s.startX + (s.targetX - s.startX) * ease + curve;
          s.ballY = s.startY + (s.targetY - s.startY) * ease;
          s.ballScale = 1 - 0.42 * ease;
          s.ballSpin += dt * 11;

          const keeperSpd = difficulty === 'easy' ? 230 : difficulty === 'medium' ? 350 : 470;
          const kDiff = s.keeperTargetX - s.keeperX;
          if (Math.abs(kDiff) > 3) {
            s.keeperX += Math.sign(kDiff) * Math.min(Math.abs(kDiff), keeperSpd * dt);
          }

          if (s.t >= 1 && !s.resolved) {
            s.resolved = true;
            const insideGoal = s.targetX >= 176 && s.targetX <= W - 176 && s.targetY >= 100 && s.targetY <= 235;
            const keeperCaught = Math.abs(s.targetX - s.keeperX) < 36 && s.targetY > 125;

            if (!insideGoal) {
              setBanner('WIDE / OVER!');
              s.saves += 1;
              setSaves(s.saves);
              arcadeAudio.playHit();
            } else if (keeperCaught) {
              setBanner('SAVED BY KEEPER!');
              s.saves += 1;
              setSaves(s.saves);
              arcadeAudio.playBounce();
            } else {
              setBanner('GOAL!');
              s.goals += 1;
              s.netRipple = 1;
              const palette = ['#10B981', '#FBBF24', '#38BDF8', '#FFFFFF'];
              for (let i = 0; i < 24; i++) {
                s.confetti.push({
                  x: s.targetX,
                  y: s.targetY,
                  vx: (Math.random() - 0.5) * 240,
                  vy: -80 - Math.random() * 160,
                  color: palette[i % palette.length],
                  life: 0.9,
                });
              }
              setGoals(s.goals);
              arcadeAudio.playScore();
            }

            const mp = multiplayerRef.current;
            if (mp) {
              mp.reportScore(s.goals * 200, false);
              mp.sendGameEvent({
                kind: 'progress',
                detail: `Kick ${s.round}/5 · ${s.goals}G`,
              });
            }

            clearResolveTimer();
            resolveTimerRef.current = window.setTimeout(() => {
              resolveTimerRef.current = null;
              if (s.round >= 5) {
                setPhase('over');
                if (s.goals >= 3) arcadeAudio.playWin();
                else arcadeAudio.playGameOver();
                onScoreSubmitRef.current?.(s.goals * 200, Date.now() - s.startedAt);
              } else {
                s.round += 1;
                setRound(s.round);
                resetShot();
                setBanner('');
                setPhase('aiming');
              }
            }, 950);
          }
        }
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        // Stadium night sky & floodlight beams
        ctx.fillStyle = '#091122';
        ctx.fillRect(0, 0, W, 195);
        for (const lx of [140, W - 140]) {
          const beam = ctx.createRadialGradient(lx, 20, 8, lx, 160, 220);
          beam.addColorStop(0, 'rgba(226, 232, 240, 0.22)');
          beam.addColorStop(1, 'rgba(226, 232, 240, 0)');
          ctx.fillStyle = beam;
          ctx.fillRect(0, 0, W, 240);
          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(lx - 14, 14, 28, 7);
        }

        // Pitch turf & mowed grass stripes
        const pitch = ctx.createLinearGradient(0, 195, 0, H);
        pitch.addColorStop(0, '#15803D');
        pitch.addColorStop(1, '#14532D');
        ctx.fillStyle = pitch;
        ctx.fillRect(0, 195, W, H - 195);
        ctx.fillStyle = 'rgba(255,255,255,0.04)';
        for (let y = 210; y < H; y += 44) {
          ctx.fillRect(0, y, W, 22);
        }

        // Penalty box lines & penalty spot
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 3;
        ctx.strokeRect(120, 235, W - 240, 210);
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(W / 2, H - 72, 4, 0, Math.PI * 2);
        ctx.fill();

        // Goal net with ripple
        const rip = Math.sin(now * 0.03) * s.netRipple * 8;
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(174, 100, W - 348, 135);
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1;
        for (let gx = 190; gx < W - 180; gx += 20) {
          ctx.beginPath();
          ctx.moveTo(gx, 100);
          ctx.quadraticCurveTo(gx + rip, 168, gx, 235);
          ctx.stroke();
        }
        for (let gy = 118; gy < 235; gy += 18) {
          ctx.beginPath();
          ctx.moveTo(174, gy);
          ctx.quadraticCurveTo(W / 2, gy + rip * 0.6, W - 174, gy);
          ctx.stroke();
        }

        // Goal frame
        ctx.strokeStyle = '#F8FAFC';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(174, 235);
        ctx.lineTo(174, 100);
        ctx.lineTo(W - 174, 100);
        ctx.lineTo(W - 174, 235);
        ctx.stroke();

        // Hover aim reticle
        if (phase === 'aiming' && s.hoverAim) {
          const ax = Math.max(150, Math.min(W - 150, s.hoverAim[0]));
          const ay = Math.max(85, Math.min(245, s.hoverAim[1]));
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ax, ay, 14, 0, Math.PI * 2);
          ctx.moveTo(ax - 20, ay);
          ctx.lineTo(ax + 20, ay);
          ctx.moveTo(ax, ay - 20);
          ctx.lineTo(ax, ay + 20);
          ctx.stroke();
        }

        // Goalkeeper
        ctx.save();
        ctx.translate(s.keeperX, 192);
        if (phase === 'kicking') {
          ctx.rotate(s.keeperDiveDir * 0.45);
        }
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.roundRect(-16, -24, 32, 46, 8);
        ctx.fill();
        ctx.fillStyle = '#FDE68A';
        ctx.beginPath();
        ctx.arc(0, -34, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-26, -12, 7, 0, Math.PI * 2);
        ctx.arc(26, -12, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Confetti
        for (const c of s.confetti) {
          ctx.fillStyle = c.color;
          ctx.fillRect(c.x - 3, c.y - 3, 6, 6);
        }

        // Ball shadow & soccer ball
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(s.ballX, s.ballY + 18 * s.ballScale, 15 * s.ballScale, 6 * s.ballScale, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.translate(s.ballX, s.ballY);
        ctx.scale(s.ballScale, s.ballScale);
        ctx.rotate(s.ballSpin);
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(0, 0, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 0; i < 5; i++) {
          const a = (i * Math.PI * 2) / 5;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * 12, Math.sin(a) * 12, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, difficulty]);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[760px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Kick {round}/5</span>
        <span className="text-emerald-400 font-semibold">Goals: {goals}</span>
        <span className="text-slate-300">Saved / Missed: {saves}</span>
      </div>

      <div className="relative w-full max-w-[760px] aspect-[760/480] rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerMove={(e) => {
            const pt = getCanvasCoords(e.clientX, e.clientY);
            if (pt) stateRef.current.hoverAim = pt;
          }}
          onPointerLeave={() => {
            stateRef.current.hoverAim = null;
          }}
          onPointerDown={(e) => shootAt(e.clientX, e.clientY)}
          className="w-full h-full block cursor-crosshair"
        />

        {banner && phase === 'kicking' && (
          <div className="pointer-events-none absolute top-6 left-1/2 -translate-x-1/2 rounded-lg bg-[#0B0F19]/90 border border-white/15 px-5 py-2 font-display text-lg font-bold text-white">
            {banner}
          </div>
        )}

        {phase === 'aiming' && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg bg-[#0B0F19]/80 px-4 py-1.5 text-xs text-slate-200">
            Click or tap inside the goal frame to shoot
          </div>
        )}

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Football Penalty</h3>
            <p className="mt-1 text-xs text-slate-300">Choose goalkeeper AI difficulty and score in 5 shootout rounds.</p>
            <div className="mt-4 flex gap-2">
              {(['easy', 'medium', 'pro'] as Difficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold capitalize border ${
                    difficulty === d
                      ? 'border-emerald-400 bg-emerald-500/20 text-white'
                      : 'border-white/15 bg-white/5 text-slate-300'
                  }`}
                >
                  {d} Keeper
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => startMatch(difficulty)}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              <Play className="h-4 w-4" />
              <span>Kick Off</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">
              {goals >= 3 ? 'Shootout Victory!' : 'Keeper Wins Shootout'}
            </h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Scored {goals} of 5 penalties ({difficulty} keeper)
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => startMatch(difficulty)}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Play Again</span>
              </button>
              <button
                type="button"
                onClick={() => setPhase('menu')}
                className="rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white"
              >
                Difficulty
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
