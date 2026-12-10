import { useEffect, useRef, useState } from 'react';
import { RotateCcw, ArrowUp, ArrowDown, ArrowLeft, ArrowRight } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

interface Obstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'car' | 'pillar' | 'cone' | 'wall';
  color?: string;
}

interface LevelDef {
  id: number;
  name: string;
  startX: number;
  startY: number;
  startAngle: number;
  bay: { x: number; y: number; w: number; h: number; targetAngle: number };
  obstacles: Obstacle[];
  parTime: number;
}

const W = 720;
const H = 480;

const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: 'Garage Entry Bay',
    startX: 110,
    startY: 360,
    startAngle: -Math.PI / 2,
    bay: { x: 520, y: 120, w: 86, h: 48, targetAngle: 0 },
    parTime: 22,
    obstacles: [
      { x: 260, y: 160, w: 32, h: 220, kind: 'wall' },
      { x: 430, y: 50, w: 72, h: 38, kind: 'car', color: '#ef4444' },
      { x: 520, y: 190, w: 72, h: 38, kind: 'car', color: '#3b82f6' },
      { x: 350, y: 310, w: 18, h: 18, kind: 'cone' },
      { x: 390, y: 260, w: 18, h: 18, kind: 'cone' },
    ],
  },
  {
    id: 2,
    name: 'Parallel Street Pocket',
    startX: 110,
    startY: 255,
    startAngle: 0,
    bay: { x: 360, y: 345, w: 94, h: 48, targetAngle: 0 },
    parTime: 28,
    obstacles: [
      { x: 220, y: 348, w: 82, h: 42, kind: 'car', color: '#f59e0b' },
      { x: 505, y: 348, w: 82, h: 42, kind: 'car', color: '#10b981' },
      { x: 180, y: 95, w: 82, h: 42, kind: 'car', color: '#6366f1' },
      { x: 340, y: 95, w: 82, h: 42, kind: 'car', color: '#ec4899' },
      { x: 500, y: 95, w: 82, h: 42, kind: 'car', color: '#06b6d4' },
      { x: 318, y: 245, w: 22, h: 22, kind: 'cone' },
      { x: 465, y: 245, w: 22, h: 22, kind: 'cone' },
    ],
  },
  {
    id: 3,
    name: 'Underground Chicane',
    startX: 95,
    startY: 110,
    startAngle: 0,
    bay: { x: 575, y: 355, w: 50, h: 86, targetAngle: Math.PI / 2 },
    parTime: 35,
    obstacles: [
      { x: 215, y: 40, w: 28, h: 255, kind: 'pillar' },
      { x: 410, y: 185, w: 28, h: 255, kind: 'pillar' },
      { x: 505, y: 360, w: 46, h: 80, kind: 'car', color: '#e11d48' },
      { x: 642, y: 360, w: 46, h: 80, kind: 'car', color: '#0ea5e9' },
      { x: 315, y: 140, w: 20, h: 20, kind: 'cone' },
      { x: 315, y: 310, w: 20, h: 20, kind: 'cone' },
    ],
  },
  {
    id: 4,
    name: 'Master Reverse Dock',
    startX: 590,
    startY: 105,
    startAngle: Math.PI,
    bay: { x: 115, y: 355, w: 92, h: 48, targetAngle: Math.PI },
    parTime: 38,
    obstacles: [
      { x: 310, y: 40, w: 26, h: 175, kind: 'wall' },
      { x: 310, y: 285, w: 26, h: 155, kind: 'wall' },
      { x: 465, y: 175, w: 26, h: 160, kind: 'pillar' },
      { x: 115, y: 270, w: 78, h: 40, kind: 'car', color: '#8b5cf6' },
      { x: 225, y: 358, w: 46, h: 78, kind: 'car', color: '#f97316' },
      { x: 190, y: 130, w: 20, h: 20, kind: 'cone' },
      { x: 390, y: 110, w: 20, h: 20, kind: 'cone' },
    ],
  },
];

function circleRectDist(cx: number, cy: number, rx: number, ry: number, rw: number, rh: number): number {
  const nearestX = Math.max(rx, Math.min(cx, rx + rw));
  const nearestY = Math.max(ry, Math.min(cy, ry + rh));
  return Math.hypot(cx - nearestX, cy - nearestY);
}

export function CarParkingMaster({ onScoreSubmit, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [levelIdx, setLevelIdx] = useState(0);
  const [damage, setDamage] = useState(0);
  const [score, setScore] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [phase, setPhase] = useState<'playing' | 'parked' | 'crashed' | 'won'>('playing');

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;

  const keysRef = useRef<Record<string, boolean>>({});
  const stateRef = useRef({
    x: LEVELS[0].startX,
    y: LEVELS[0].startY,
    angle: LEVELS[0].startAngle,
    speed: 0,
    steer: 0,
    damage: 0,
    hitCooldown: 0,
    parkProgress: 0,
    elapsed: 0,
    lastUiSec: 0,
    minSensorDist: 99,
    totalScore: 0,
  });

  function loadLevel(idx: number, resetScore = false) {
    const lvl = LEVELS[idx];
    stateRef.current = {
      x: lvl.startX,
      y: lvl.startY,
      angle: lvl.startAngle,
      speed: 0,
      steer: 0,
      damage: 0,
      hitCooldown: 0,
      parkProgress: 0,
      elapsed: 0,
      lastUiSec: 0,
      minSensorDist: 99,
      totalScore: resetScore ? 0 : stateRef.current.totalScore,
    };
    setLevelIdx(idx);
    setDamage(0);
    setElapsed(0);
    if (resetScore) setScore(0);
    setPhase('playing');
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      keysRef.current[e.key.toLowerCase()] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.key.toLowerCase()] = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    function checkRotatedCarCollision(x: number, y: number, angle: number, obstacles: Obstacle[]) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const samples = [-15, 0, 15];
      const radius = 14.5;
      let hit = false;
      let nearestClearance = 999;

      for (const offset of samples) {
        const cx = x + cos * offset;
        const cy = y + sin * offset;
        if (cx - radius < 26 || cx + radius > W - 26 || cy - radius < 26 || cy + radius > H - 26) {
          hit = true;
          nearestClearance = 0;
          break;
        }
        const wallDist = Math.min(cx - 26, W - 26 - cx, cy - 26, H - 26 - cy) - radius;
        if (wallDist < nearestClearance) nearestClearance = wallDist;

        for (const obs of obstacles) {
          const d = circleRectDist(cx, cy, obs.x, obs.y, obs.w, obs.h) - radius;
          if (d < nearestClearance) nearestClearance = d;
          if (d < 0) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      return { hit, clearance: Math.max(0, nearestClearance) };
    }

    function step(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const lvl = LEVELS[levelIdx];
      const st = stateRef.current;

      if (phase === 'playing' && !pausedRef.current) {
        st.elapsed += dt;
        const uiSec = Math.floor(st.elapsed);
        if (uiSec !== st.lastUiSec) {
          st.lastUiSec = uiSec;
          setElapsed(uiSec);
        }
        if (st.hitCooldown > 0) st.hitCooldown = Math.max(0, st.hitCooldown - dt);

        const k = keysRef.current;
        const accelInput = (k['w'] || k['arrowup'] ? 1 : 0) - (k['s'] || k['arrowdown'] ? 1 : 0);
        const steerInput = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
        const braking = Boolean(k[' ']);

        if (braking) {
          st.speed *= Math.pow(0.03, dt);
        } else if (accelInput !== 0) {
          st.speed += accelInput * 240 * dt;
        } else {
          st.speed *= Math.pow(0.18, dt);
        }
        st.speed = Math.max(-130, Math.min(185, st.speed));
        if (Math.abs(st.speed) < 2 && accelInput === 0) st.speed = 0;

        st.steer += (steerInput * 2.7 - st.steer) * Math.min(1, dt * 10);
        if (Math.abs(st.speed) > 4) {
          const dir = st.speed >= 0 ? 1 : -1;
          st.angle += st.steer * (Math.abs(st.speed) / 145) * dir * dt * 1.45;
        }

        const prevX = st.x;
        const prevY = st.y;
        st.x += Math.cos(st.angle) * st.speed * dt;
        st.y += Math.sin(st.angle) * st.speed * dt;

        const { hit, clearance } = checkRotatedCarCollision(st.x, st.y, st.angle, lvl.obstacles);
        st.minSensorDist = clearance;

        if (hit) {
          st.x = prevX;
          st.y = prevY;
          st.speed = -st.speed * 0.4;
          if (st.hitCooldown <= 0) {
            st.damage += 1;
            st.hitCooldown = 0.65;
            setDamage(st.damage);
            arcadeAudio.playHit();
            if (st.damage >= 3) {
              setPhase('crashed');
              arcadeAudio.playGameOver();
              if (st.totalScore > 0) onScoreSubmitRef.current?.(st.totalScore);
            }
          }
        }

        // Check parking bay alignment
        const bayCx = lvl.bay.x + lvl.bay.w / 2;
        const bayCy = lvl.bay.y + lvl.bay.h / 2;
        const dist = Math.hypot(st.x - bayCx, st.y - bayCy);
        const angleDiff = Math.abs(
          Math.atan2(Math.sin(st.angle - lvl.bay.targetAngle), Math.cos(st.angle - lvl.bay.targetAngle))
        );
        const angleFlipDiff = Math.abs(
          Math.atan2(
            Math.sin(st.angle - (lvl.bay.targetAngle + Math.PI)),
            Math.cos(st.angle - (lvl.bay.targetAngle + Math.PI))
          )
        );
        const aligned = Math.min(angleDiff, angleFlipDiff) < 0.24;

        if (dist < 22 && aligned && Math.abs(st.speed) < 22) {
          st.parkProgress = Math.min(1, st.parkProgress + dt * 1.4);
          if (st.parkProgress >= 1) {
            const levelPoints = Math.max(120, Math.round(400 - st.elapsed * 6 - st.damage * 60));
            st.totalScore += levelPoints;
            setScore(st.totalScore);
            arcadeAudio.playWin();
            if (levelIdx + 1 >= LEVELS.length) {
              setPhase('won');
              onScoreSubmitRef.current?.(st.totalScore, Math.round(st.elapsed * 1000));
            } else {
              setPhase('parked');
            }
          }
        } else {
          st.parkProgress = Math.max(0, st.parkProgress - dt * 2);
        }
      }

      // Draw scene
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#141923';
        ctx.fillRect(0, 0, W, H);

        // Asphalt grid markings
        ctx.strokeStyle = 'rgba(255,255,255,0.04)';
        ctx.lineWidth = 1;
        for (let gx = 40; gx < W; gx += 40) {
          ctx.beginPath();
          ctx.moveTo(gx, 24);
          ctx.lineTo(gx, H - 24);
          ctx.stroke();
        }
        for (let gy = 40; gy < H; gy += 40) {
          ctx.beginPath();
          ctx.moveTo(24, gy);
          ctx.lineTo(W - 24, gy);
          ctx.stroke();
        }

        // Outer curb
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 10;
        ctx.strokeRect(20, 20, W - 40, H - 40);

        // Target Parking Bay
        const bay = lvl.bay;
        ctx.save();
        ctx.fillStyle = st.parkProgress > 0.1 ? 'rgba(16,185,129,0.24)' : 'rgba(56,189,248,0.12)';
        ctx.fillRect(bay.x, bay.y, bay.w, bay.h);
        ctx.strokeStyle = st.parkProgress > 0.1 ? '#34d399' : '#38bdf8';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(bay.x, bay.y, bay.w, bay.h);
        ctx.setLineDash([]);
        ctx.fillStyle = '#e0f2fe';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('P', bay.x + bay.w / 2, bay.y + bay.h / 2);
        ctx.restore();

        // Obstacles
        for (const obs of lvl.obstacles) {
          if (obs.kind === 'car') {
            ctx.fillStyle = 'rgba(0,0,0,0.35)';
            ctx.beginPath();
            ctx.roundRect(obs.x + 3, obs.y + 4, obs.w, obs.h, 6);
            ctx.fill();
            ctx.fillStyle = obs.color || '#ef4444';
            ctx.beginPath();
            ctx.roundRect(obs.x, obs.y, obs.w, obs.h, 6);
            ctx.fill();
            ctx.fillStyle = 'rgba(15,23,42,0.65)';
            ctx.fillRect(obs.x + obs.w * 0.2, obs.y + obs.h * 0.18, obs.w * 0.6, obs.h * 0.64);
          } else if (obs.kind === 'cone') {
            ctx.fillStyle = '#f97316';
            ctx.beginPath();
            ctx.arc(obs.x + obs.w / 2, obs.y + obs.h / 2, obs.w * 0.45, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(obs.x + obs.w / 2, obs.y + obs.h / 2, obs.w * 0.18, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = '#334155';
            ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 2;
            ctx.strokeRect(obs.x + 1, obs.y + 1, obs.w - 2, obs.h - 2);
          }
        }

        // Proximity parking sensor ring if very close to an obstacle
        if (st.minSensorDist < 22) {
          const danger = st.minSensorDist < 8 ? 'rgba(239,68,68,0.6)' : 'rgba(251,191,36,0.45)';
          ctx.strokeStyle = danger;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.arc(st.x, st.y, 35, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Player car with steerable front wheels & headlight beams
        ctx.save();
        ctx.translate(st.x, st.y);
        ctx.rotate(st.angle);

        // Headlight beams
        const beamGrad = ctx.createLinearGradient(25, 0, 105, 0);
        beamGrad.addColorStop(0, 'rgba(254, 240, 138, 0.28)');
        beamGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(26, -12);
        ctx.lineTo(105, -28);
        ctx.lineTo(105, 28);
        ctx.lineTo(26, 12);
        ctx.closePath();
        ctx.fill();

        // Steerable front tires
        for (const wy of [-17, 17]) {
          ctx.save();
          ctx.translate(16, wy);
          ctx.rotate(st.steer * 0.18);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(-5, -2.5, 10, 5);
          ctx.restore();
        }

        // Shadow
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.beginPath();
        ctx.roundRect(-27, -14, 56, 32, 7);
        ctx.fill();
        // Body
        ctx.fillStyle = st.hitCooldown > 0 ? '#fca5a5' : '#22d3ee';
        ctx.beginPath();
        ctx.roundRect(-28, -16, 56, 32, 7);
        ctx.fill();
        // Windshield & roof
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.roundRect(-12, -12, 28, 24, 4);
        ctx.fill();
        ctx.fillStyle = '#0891b2';
        ctx.fillRect(-10, -10, 14, 20);
        // Headlights
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(25, -13, 3, 6);
        ctx.fillRect(25, 7, 3, 6);
        // Reverse lights
        if (st.speed < -5) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-28, -13, 3, 5);
          ctx.fillRect(-28, 8, 3, 5);
        }
        ctx.restore();

        // Hold-to-park progress ring
        if (st.parkProgress > 0.02 && phase === 'playing') {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(bay.x + bay.w / 2, bay.y + bay.h / 2, 22, -Math.PI / 2, -Math.PI / 2 + st.parkProgress * Math.PI * 2);
          ctx.stroke();
        }
      }

      raf = requestAnimationFrame(step);
    }

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [levelIdx, phase]);

  const setHold = (key: string, down: boolean) => {
    keysRef.current[key] = down;
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full select-none">
      <div className="flex flex-wrap items-center justify-between w-full max-w-[720px] gap-2 px-3 py-2 rounded-xl bg-slate-900/90 border border-white/10 text-sm">
        <div className="flex items-center gap-4">
          <span className="font-semibold text-white">
            Stage {levelIdx + 1}/{LEVELS.length} · <span className="text-cyan-300">{LEVELS[levelIdx].name}</span>
          </span>
          <span className="font-mono text-slate-300 tabular-nums">Time: {elapsed}s</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="font-mono text-amber-300 tabular-nums">
            Bumps: {damage}/3
          </span>
          <span className="font-mono font-bold text-emerald-400 tabular-nums">Score: {score}</span>
          <button
            type="button"
            onClick={() => loadLevel(levelIdx, false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      </div>

      <div className="relative w-full max-w-[720px] aspect-[3/2] rounded-xl overflow-hidden border border-white/15 bg-slate-950">
        <canvas ref={canvasRef} width={W} height={H} className="w-full h-full block" />

        {phase !== 'playing' && (
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">
              {phase === 'parked'
                ? 'Cleanly Parked!'
                : phase === 'won'
                  ? 'All Stages Mastered!'
                  : 'Too Many Scrapes!'}
            </h3>
            <p className="mt-2 text-sm text-slate-300 font-mono tabular-nums">
              Total Score: {score} · Stage Time: {elapsed}s
            </p>
            <div className="mt-5 flex gap-3">
              {phase === 'parked' && (
                <button
                  type="button"
                  onClick={() => loadLevel(levelIdx + 1, false)}
                  className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-5 py-2.5 text-sm"
                >
                  Next Stage
                </button>
              )}
              <button
                type="button"
                onClick={() => loadLevel(phase === 'won' ? 0 : levelIdx, phase === 'won')}
                className="rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-5 py-2.5 text-sm"
              >
                {phase === 'won' ? 'Play Again' : 'Retry Stage'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mobile / Mouse Touch Steering Controls */}
      <div className="flex items-center justify-between w-full max-w-[720px] gap-4 px-2">
        <div className="flex gap-2">
          <button
            type="button"
            aria-label="Steer left"
            onPointerDown={() => setHold('a', true)}
            onPointerUp={() => setHold('a', false)}
            onPointerLeave={() => setHold('a', false)}
            onPointerCancel={() => setHold('a', false)}
            className="h-12 w-14 rounded-lg bg-slate-800 active:bg-cyan-500 active:text-slate-950 border border-white/10 flex items-center justify-center text-white touch-none"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Steer right"
            onPointerDown={() => setHold('d', true)}
            onPointerUp={() => setHold('d', false)}
            onPointerLeave={() => setHold('d', false)}
            onPointerCancel={() => setHold('d', false)}
            className="h-12 w-14 rounded-lg bg-slate-800 active:bg-cyan-500 active:text-slate-950 border border-white/10 flex items-center justify-center text-white touch-none"
          >
            <ArrowRight className="h-5 w-5" />
          </button>
        </div>
        <span className="hidden sm:inline text-xs text-slate-400">
          Stop straight inside the glowing <strong className="text-sky-300">P</strong> bay · Space to Brake
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            aria-label="Reverse"
            onPointerDown={() => setHold('s', true)}
            onPointerUp={() => setHold('s', false)}
            onPointerLeave={() => setHold('s', false)}
            onPointerCancel={() => setHold('s', false)}
            className="h-12 px-4 rounded-lg bg-slate-800 active:bg-amber-400 active:text-slate-950 border border-white/10 flex items-center gap-1 text-xs font-semibold text-white touch-none"
          >
            <ArrowDown className="h-4 w-4" />
            REV
          </button>
          <button
            type="button"
            aria-label="Accelerate"
            onPointerDown={() => setHold('w', true)}
            onPointerUp={() => setHold('w', false)}
            onPointerLeave={() => setHold('w', false)}
            onPointerCancel={() => setHold('w', false)}
            className="h-12 px-4 rounded-lg bg-emerald-600 active:bg-emerald-400 active:text-slate-950 border border-white/10 flex items-center gap-1 text-xs font-semibold text-white touch-none"
          >
            <ArrowUp className="h-4 w-4" />
            GAS
          </button>
        </div>
      </div>
    </div>
  );
}
