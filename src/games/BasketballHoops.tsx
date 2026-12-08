import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

const W = 760;
const H = 480;
const GRAVITY = 880;
const BALL_R = 16;

export function BasketballHoops({ onScoreSubmit }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>('menu');
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [timeLeft, setTimeLeft] = useState(60);

  const stateRef = useRef({
    bx: 170,
    by: 340,
    vx: 0,
    vy: 0,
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
    swishAnim: 0,
    startedAt: 0,
  });

  function resetBall() {
    const s = stateRef.current;
    s.bx = 120 + Math.random() * 130;
    s.by = 320 + Math.random() * 55;
    s.vx = 0;
    s.vy = 0;
    s.flying = false;
    s.scoredThisShot = false;
    s.touchedRim = false;
    s.dragStart = null;
    s.dragCurr = null;
  }

  function startRun() {
    const s = stateRef.current;
    s.score = 0;
    s.streak = 0;
    s.timeLeft = 60;
    s.hoopX = 610;
    s.hoopY = 205;
    s.swishAnim = 0;
    s.startedAt = Date.now();
    resetBall();
    setScore(0);
    setStreak(0);
    setTimeLeft(60);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  function getCanvasCoords(clientX: number, clientY: number): [number, number] {
    const canvas = canvasRef.current;
    if (!canvas) return [0, 0];
    const r = canvas.getBoundingClientRect();
    return [((clientX - r.left) / r.width) * W, ((clientY - r.top) / r.height) * H];
  }

  function onPointerDown(clientX: number, clientY: number) {
    if (phase !== 'playing' || stateRef.current.flying) return;
    const pt = getCanvasCoords(clientX, clientY);
    stateRef.current.dragStart = pt;
    stateRef.current.dragCurr = pt;
  }

  function onPointerMove(clientX: number, clientY: number) {
    if (!stateRef.current.dragStart) return;
    stateRef.current.dragCurr = getCanvasCoords(clientX, clientY);
  }

  function onPointerUp() {
    const s = stateRef.current;
    if (!s.dragStart || !s.dragCurr || s.flying) return;
    const dx = s.dragStart[0] - s.dragCurr[0];
    const dy = s.dragStart[1] - s.dragCurr[1];
    s.dragStart = null;
    s.dragCurr = null;
    if (Math.hypot(dx, dy) < 16) return;

    s.vx = Math.max(-900, Math.min(950, dx * 4.6));
    s.vy = Math.max(-1050, Math.min(200, dy * 4.6));
    s.flying = true;
    arcadeAudio.playFlip();
  }

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;

      s.timeLeft = Math.max(0, s.timeLeft - dt);
      setTimeLeft(Math.ceil(s.timeLeft));
      if (s.timeLeft <= 0) {
        setPhase('over');
        arcadeAudio.playWin();
        onScoreSubmit?.(s.score * 50, 60000);
        return;
      }

      // Moving hoop at higher scores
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

      if (s.flying) {
        const prevBy = s.by;
        s.vy += GRAVITY * dt;
        s.bx += s.vx * dt;
        s.by += s.vy * dt;

        // Backboard collision
        const boardX = s.hoopX + 38;
        if (
          s.bx + BALL_R > boardX &&
          s.bx - BALL_R < boardX + 10 &&
          s.by > s.hoopY - 76 &&
          s.by < s.hoopY + 20
        ) {
          s.bx = boardX - BALL_R;
          s.vx = -Math.abs(s.vx) * 0.68;
          s.touchedRim = true;
          arcadeAudio.playBounce();
        }

        // Rim edges collision (left rim & right rim)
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
          setScore(s.score);
          setStreak(s.streak);
          arcadeAudio.playCombo(s.streak);
        }

        // Reset after falling below court or leaving sides
        if (s.by > H + 40 || s.bx < -60 || s.bx > W + 60) {
          if (!s.scoredThisShot) {
            s.streak = 0;
            setStreak(0);
          }
          resetBall();
        }
      }

      // Draw court
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        const bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#0E172A');
        bg.addColorStop(1, '#1E293B');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);

        // Court floor
        ctx.fillStyle = '#78350F';
        ctx.fillRect(0, H - 56, W, 56);
        ctx.fillStyle = '#92400E';
        ctx.fillRect(0, H - 56, W, 6);

        // Pole & backboard
        ctx.fillStyle = '#475569';
        ctx.fillRect(s.hoopX + 46, s.hoopY - 25, 14, H - 56 - (s.hoopY - 25));
        ctx.fillStyle = 'rgba(226, 232, 240, 0.25)';
        ctx.fillRect(s.hoopX + 38, s.hoopY - 76, 10, 96);
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 3;
        ctx.strokeRect(s.hoopX + 38, s.hoopY - 76, 10, 96);

        // Net
        ctx.strokeStyle = s.swishAnim > 0 ? '#FBBF24' : 'rgba(255,255,255,0.65)';
        ctx.lineWidth = 2;
        const netShift = s.swishAnim * 8;
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.moveTo(s.hoopX + i * 13, s.hoopY);
          ctx.lineTo(s.hoopX + i * 8 + netShift, s.hoopY + 46);
          ctx.stroke();
        }

        // Rim
        ctx.strokeStyle = '#F97316';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(s.hoopX - 32, s.hoopY);
        ctx.lineTo(s.hoopX + 32, s.hoopY);
        ctx.stroke();

        // Trajectory preview while dragging
        if (s.dragStart && s.dragCurr && !s.flying) {
          const dx = s.dragStart[0] - s.dragCurr[0];
          const dy = s.dragStart[1] - s.dragCurr[1];
          const pvx = Math.max(-900, Math.min(950, dx * 4.6));
          const pvy = Math.max(-1050, Math.min(200, dy * 4.6));
          ctx.fillStyle = 'rgba(56, 189, 248, 0.75)';
          for (let step = 1; step <= 10; step++) {
            const t = step * 0.055;
            const px = s.bx + pvx * t;
            const py = s.by + pvy * t + 0.5 * GRAVITY * t * t;
            ctx.beginPath();
            ctx.arc(px, py, Math.max(2, 5 - step * 0.35), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Basketball
        ctx.fillStyle = s.streak >= 2 ? '#EF4444' : '#F97316';
        ctx.beginPath();
        ctx.arc(s.bx, s.by, BALL_R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#451A03';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(s.bx, s.by, BALL_R, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(s.bx - BALL_R, s.by);
        ctx.lineTo(s.bx + BALL_R, s.by);
        ctx.stroke();
      }

      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, onScoreSubmit]);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center justify-between w-full max-w-[760px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <span className="font-semibold text-white">Score: {score}</span>
        <span className="text-orange-400 font-semibold">
          {streak >= 2 ? `Fireball Streak x${streak}!` : `Swish Streak: ${streak}`}
        </span>
        <span className={`font-mono font-bold ${timeLeft <= 10 ? 'text-red-400' : 'text-sky-400'}`}>
          {timeLeft}s
        </span>
      </div>

      <div className="relative w-full max-w-[760px] aspect-[760/480] rounded-xl overflow-hidden border border-white/10 shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onMouseDown={(e) => onPointerDown(e.clientX, e.clientY)}
          onMouseMove={(e) => onPointerMove(e.clientX, e.clientY)}
          onMouseUp={onPointerUp}
          onTouchStart={(e) => e.touches[0] && onPointerDown(e.touches[0].clientX, e.touches[0].clientY)}
          onTouchMove={(e) => e.touches[0] && onPointerMove(e.touches[0].clientX, e.touches[0].clientY)}
          onTouchEnd={onPointerUp}
          className="w-full h-full block touch-none cursor-crosshair"
        />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/88 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Basketball Hoops</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-sm">
              Drag back anywhere to aim your shot arc and release. Chain clean swishes for Fireball bonus points.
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
