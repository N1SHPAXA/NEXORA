import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

const W = 760;
const H = 480;
const GRAVITY = 880;
const BALL_R = 16;

interface CourtBurst {
  x: number;
  y: number;
  text: string;
  life: number;
  maxLife: number;
}

export function BasketballHoops({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>(multiplayer ? 'playing' : 'menu');
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [timeLeft, setTimeLeft] = useState(60);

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
    bx: 170,
    by: 340,
    vx: 0,
    vy: 0,
    spinAngle: 0,
    flying: false,
    scoredThisShot: false,
    touchedRim: false,
    hoopX: 610,
    hoopY: 210,
    hoopDir: 1,
    dragStart: null as [number, number] | null,
    dragCurr: null as [number, number] | null,
    score: 0,
    streak: 0,
    timeLeft: 60,
    lastUiSec: 60,
    swishAnim: 0,
    bursts: [] as CourtBurst[],
    flames: [] as Array<{ x: number; y: number; r: number; life: number }>,
    startedAt: 0,
  });

  function resetBall() {
    const rng = rngRef.current;
    const s = stateRef.current;
    s.bx = 120 + rng() * 130;
    s.by = 320 + rng() * 55;
    s.vx = 0;
    s.vy = 0;
    s.spinAngle = 0;
    s.flying = false;
    s.scoredThisShot = false;
    s.touchedRim = false;
    s.dragStart = null;
    s.dragCurr = null;
  }

  function startRun() {
    rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
    const s = stateRef.current;
    s.score = 0;
    s.streak = 0;
    s.timeLeft = 60;
    s.lastUiSec = 60;
    s.hoopX = 610;
    s.hoopY = 205;
    s.swishAnim = 0;
    s.bursts = [];
    s.flames = [];
    s.startedAt = Date.now();
    resetBall();
    setScore(0);
    setStreak(0);
    setTimeLeft(60);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    if (multiplayer) {
      startRun();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  function getCanvasCoords(clientX: number, clientY: number): [number, number] {
    const canvas = canvasRef.current;
    if (!canvas) return [0, 0];
    const r = canvas.getBoundingClientRect();
    return [((clientX - r.left) / r.width) * W, ((clientY - r.top) / r.height) * H];
  }

  function onPointerDown(clientX: number, clientY: number) {
    if (pausedRef.current || phase !== 'playing' || stateRef.current.flying) return;
    const pt = getCanvasCoords(clientX, clientY);
    stateRef.current.dragStart = pt;
    stateRef.current.dragCurr = pt;
  }

  function onPointerMove(clientX: number, clientY: number) {
    if (pausedRef.current || !stateRef.current.dragStart) return;
    stateRef.current.dragCurr = getCanvasCoords(clientX, clientY);
  }

  function onPointerUp() {
    const s = stateRef.current;
    if (!s.dragStart || !s.dragCurr || s.flying) return;
    const dx = s.dragStart[0] - s.dragCurr[0];
    const dy = s.dragStart[1] - s.dragCurr[1];
    s.dragStart = null;
    s.dragCurr = null;
    if (pausedRef.current || Math.hypot(dx, dy) < 16) return;

    s.vx = Math.max(-900, Math.min(950, dx * 4.6));
    s.vy = Math.max(-1050, Math.min(200, dy * 4.6));
    s.flying = true;
    arcadeAudio.playFlip();
  }

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();

    const drawCourt = () => {
      const s = stateRef.current;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;

      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0B1222');
      bg.addColorStop(1, '#1A2438');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Arena spotlights
      const spot = ctx.createRadialGradient(s.hoopX, 40, 20, s.hoopX, 220, 320);
      spot.addColorStop(0, 'rgba(251, 191, 36, 0.12)');
      spot.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = spot;
      ctx.fillRect(0, 0, W, H);

      // Hardwood parquet floor
      ctx.fillStyle = '#7C3AED';
      ctx.fillStyle = '#78350F';
      ctx.fillRect(0, H - 56, W, 56);
      ctx.fillStyle = '#92400E';
      for (let px = 0; px < W; px += 48) {
        ctx.fillRect(px, H - 56, 22, 56);
      }
      ctx.fillStyle = '#B45309';
      ctx.fillRect(0, H - 56, W, 5);

      // Pole & glass backboard with red shooter box
      ctx.fillStyle = '#334155';
      ctx.fillRect(s.hoopX + 46, s.hoopY - 25, 14, H - 56 - (s.hoopY - 25));
      ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
      ctx.fillRect(s.hoopX + 38, s.hoopY - 78, 11, 98);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 3;
      ctx.strokeRect(s.hoopX + 38, s.hoopY - 78, 11, 98);
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(s.hoopX + 38, s.hoopY - 34, 4, 28);

      // Net with swish wave
      ctx.strokeStyle = s.swishAnim > 0 ? '#FBBF24' : 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      const netShift = s.swishAnim * 9;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(s.hoopX + i * 13, s.hoopY);
        ctx.lineTo(s.hoopX + i * 8 + netShift, s.hoopY + 46);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(s.hoopX - 24 + netShift * 0.4, s.hoopY + 20);
      ctx.lineTo(s.hoopX + 24 + netShift * 0.4, s.hoopY + 20);
      ctx.stroke();

      // Rim
      ctx.strokeStyle = '#F97316';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(s.hoopX - 32, s.hoopY);
      ctx.lineTo(s.hoopX + 32, s.hoopY);
      ctx.stroke();

      // Trajectory preview
      if (s.dragStart && s.dragCurr && !s.flying) {
        const dx = s.dragStart[0] - s.dragCurr[0];
        const dy = s.dragStart[1] - s.dragCurr[1];
        const pvx = Math.max(-900, Math.min(950, dx * 4.6));
        const pvy = Math.max(-1050, Math.min(200, dy * 4.6));
        ctx.fillStyle = 'rgba(56, 189, 248, 0.8)';
        for (let step = 1; step <= 11; step++) {
          const t = step * 0.055;
          const px = s.bx + pvx * t;
          const py = s.by + pvy * t + 0.5 * GRAVITY * t * t;
          ctx.beginPath();
          ctx.arc(px, py, Math.max(2, 5 - step * 0.32), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Fireball flames
      for (const fl of s.flames) {
        ctx.fillStyle = `rgba(249, 115, 22, ${Math.max(0, fl.life * 2.2)})`;
        ctx.beginPath();
        ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Basketball with spinning seams
      ctx.save();
      ctx.translate(s.bx, s.by);
      ctx.rotate(s.spinAngle);
      const ballGrad = ctx.createRadialGradient(-4, -4, 2, 0, 0, BALL_R);
      ballGrad.addColorStop(0, s.streak >= 2 ? '#F87171' : '#FB923C');
      ballGrad.addColorStop(1, s.streak >= 2 ? '#B91C1C' : '#C2410C');
      ctx.fillStyle = ballGrad;
      ctx.beginPath();
      ctx.arc(0, 0, BALL_R, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#451A03';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, BALL_R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-BALL_R, 0);
      ctx.lineTo(BALL_R, 0);
      ctx.moveTo(0, -BALL_R);
      ctx.lineTo(0, BALL_R);
      ctx.stroke();
      ctx.restore();

      // Floating shot bursts
      for (const b of s.bursts) {
        ctx.fillStyle = `rgba(251, 191, 36, ${Math.max(0, b.life / b.maxLife)})`;
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(b.text, b.x, b.y);
      }
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;

      if (pausedRef.current) {
        drawCourt();
        raf = requestAnimationFrame(loop);
        return;
      }

      const s = stateRef.current;

      s.timeLeft = Math.max(0, s.timeLeft - dt);
      const uiSec = Math.ceil(s.timeLeft);
      if (uiSec !== s.lastUiSec) {
        s.lastUiSec = uiSec;
        setTimeLeft(uiSec);
      }
      if (s.timeLeft <= 0) {
        setPhase('over');
        arcadeAudio.playWin();
        onScoreSubmitRef.current?.(s.score * 50, 60000);
        return;
      }

      if (s.score >= 8) {
        s.hoopY += s.hoopDir * 52 * dt;
        if (s.hoopY < 140) {
          s.hoopY = 140;
          s.hoopDir = 1;
        } else if (s.hoopY > 275) {
          s.hoopY = 275;
          s.hoopDir = -1;
        }
      }

      s.swishAnim = Math.max(0, s.swishAnim - dt * 2.5);
      for (const b of s.bursts) {
        b.y -= 32 * dt;
        b.life -= dt;
      }
      s.bursts = s.bursts.filter((b) => b.life > 0);
      for (const fl of s.flames) {
        fl.life -= dt;
        fl.r *= 0.96;
      }
      s.flames = s.flames.filter((fl) => fl.life > 0);

      if (s.flying) {
        const prevBy = s.by;
        s.vy += GRAVITY * dt;
        s.bx += s.vx * dt;
        s.by += s.vy * dt;
        s.spinAngle += (s.vx * 0.012) * dt;

        if (s.streak >= 2) {
          s.flames.push({
            x: s.bx + (Math.random() - 0.5) * 8,
            y: s.by + (Math.random() - 0.5) * 8,
            r: 8 + Math.random() * 5,
            life: 0.28,
          });
        }

        // Backboard collision
        const boardX = s.hoopX + 38;
        if (
          s.bx + BALL_R > boardX &&
          s.bx - BALL_R < boardX + 10 &&
          s.by > s.hoopY - 78 &&
          s.by < s.hoopY + 20
        ) {
          s.bx = boardX - BALL_R;
          s.vx = -Math.abs(s.vx) * 0.68;
          s.touchedRim = true;
          arcadeAudio.playBounce();
        }

        // Rim edges collision
        const rimLeftX = s.hoopX - 32;
        const rimRightX = s.hoopX + 32;
        for (const rx of [rimLeftX, rimRightX]) {
          const dx = s.bx - rx;
          const dy = s.by - s.hoopY;
          const dist = Math.hypot(dx, dy);
          if (dist < BALL_R + 4 && dist > 0.01) {
            const nx = dx / dist;
            const ny = dy / dist;
            s.bx = rx + nx * (BALL_R + 4);
            s.by = s.hoopY + ny * (BALL_R + 4);
            const dot = s.vx * nx + s.vy * ny;
            s.vx = (s.vx - 2 * dot * nx) * 0.72;
            s.vy = (s.vy - 2 * dot * ny) * 0.72;
            s.touchedRim = true;
            arcadeAudio.playBounce();
          }
        }

        // Basket detection
        if (
          !s.scoredThisShot &&
          s.vy > 0 &&
          prevBy <= s.hoopY &&
          s.by >= s.hoopY &&
          s.bx > rimLeftX + 4 &&
          s.bx < rimRightX - 4
        ) {
          s.scoredThisShot = true;
          const isSwish = !s.touchedRim;
          s.streak = isSwish ? s.streak + 1 : 0;
          const pts = isSwish && s.streak >= 2 ? 4 : isSwish ? 3 : 2;
          s.score += pts;
          s.swishAnim = 1;
          s.bursts.push({
            x: s.hoopX,
            y: s.hoopY - 26,
            text: isSwish && s.streak >= 2 ? `+${pts} FIREBALL!` : isSwish ? '+3 SWISH!' : '+2',
            life: 0.9,
            maxLife: 0.9,
          });
          setScore(s.score);
          setStreak(s.streak);
          arcadeAudio.playCombo(s.streak);
          const mp = multiplayerRef.current;
          if (mp) {
            mp.reportScore(s.score * 50, false);
            mp.sendGameEvent({
              kind: 'progress',
              detail: s.streak >= 2 ? `Fireball x${s.streak}` : `${Math.ceil(s.timeLeft)}s left`,
            });
          }
        }

        if (s.by > H + 40 || s.bx < -60 || s.bx > W + 60) {
          if (!s.scoredThisShot) {
            s.streak = 0;
            setStreak(0);
          }
          resetBall();
        }
      }

      drawCourt();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[760px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-orange-400 font-semibold">
          {streak >= 2 ? `Fireball Streak x${streak}!` : `Swish Streak: ${streak}`}
        </span>
        <div className="flex items-center gap-3">
          <span className={`font-mono font-bold ${timeLeft <= 10 ? 'text-red-400' : 'text-sky-400'}`}>
            {timeLeft}s
          </span>
          {phase === 'playing' && (
            <button
              type="button"
              onClick={startRun}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restart</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative w-full max-w-[760px] aspect-[760/480] rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={(e) => onPointerDown(e.clientX, e.clientY)}
          onPointerMove={(e) => onPointerMove(e.clientX, e.clientY)}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="w-full h-full block touch-none cursor-crosshair"
        />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Basketball Hoops</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-sm">
              Drag back anywhere to aim your shot arc and release. Chain clean swishes for Fireball bonus points!
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-orange-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-orange-400"
            >
              <Play className="h-4 w-4" />
              <span>Start Shootout</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Buzzer!</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">Final Score: {score} Points</p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-orange-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-orange-400"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Shoot Again</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
