import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Zap } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

const W = 820;
const H = 500;

interface TrackDef {
  id: string;
  name: string;
  bg: string;
  asphalt: string;
  waypoints: [number, number][];
}

interface SkidMark {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number;
}

const TRACKS: TrackDef[] = [
  {
    id: 'azure',
    name: 'Circuit Azure',
    bg: '#0E241C',
    asphalt: '#283142',
    waypoints: [
      [200, 120],
      [620, 120],
      [710, 250],
      [620, 390],
      [200, 390],
      [110, 250],
    ],
  },
  {
    id: 'canyon',
    name: 'Canyon Hairpins',
    bg: '#2B1B12',
    asphalt: '#333842',
    waypoints: [
      [140, 110],
      [670, 105],
      [700, 235],
      [440, 250],
      [670, 395],
      [140, 395],
    ],
  },
  {
    id: 'midnight',
    name: 'Midnight GP',
    bg: '#0C1021',
    asphalt: '#22283B',
    waypoints: [
      [170, 105],
      [430, 175],
      [670, 105],
      [705, 340],
      [410, 405],
      [120, 340],
    ],
  },
];

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
}

export function CarRacing({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const seededTrack = multiplayer ? Math.abs(multiplayer.matchSeed) % TRACKS.length : 0;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>(multiplayer ? 'playing' : 'menu');
  const [trackIdx, setTrackIdx] = useState(seededTrack);
  const [lap, setLap] = useState(1);
  const [nitro, setNitro] = useState(100);
  const [position, setPosition] = useState(1);
  const [elapsedMs, setElapsedMs] = useState(0);

  const pausedRef = useRef(paused);
  const pauseStartedRef = useRef<number | null>(null);
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  useEffect(() => {
    if (paused && !pausedRef.current) {
      pauseStartedRef.current = Date.now();
    } else if (!paused && pausedRef.current && pauseStartedRef.current !== null) {
      stateRef.current.startedAt += Date.now() - pauseStartedRef.current;
      pauseStartedRef.current = null;
    }
    pausedRef.current = paused;
  }, [paused]);

  const stateRef = useRef({
    px: 200,
    py: 120,
    pAngle: 0,
    pSpeed: 0,
    pWp: 1,
    pLap: 1,
    nitro: 100,
    lastUiNitro: 100,
    lastUiRank: 1,
    lastUiClockAt: 0,
    skids: [] as SkidMark[],
    ai: [] as Array<{ x: number; y: number; angle: number; speed: number; wp: number; lap: number; color: string; maxSpd: number }>,
    keys: new Set<string>(),
    touch: { up: false, down: false, left: false, right: false, boost: false },
    startedAt: 0,
  });

  function startRace(idx = trackIdx) {
    const tr = TRACKS[idx];
    const w0 = tr.waypoints[0];
    const w1 = tr.waypoints[1];
    const startAngle = Math.atan2(w1[1] - w0[1], w1[0] - w0[0]);

    const s = stateRef.current;
    s.px = w0[0];
    s.py = w0[1] - 14;
    s.pAngle = startAngle;
    s.pSpeed = 0;
    s.pWp = 1;
    s.pLap = 1;
    s.nitro = 100;
    s.lastUiNitro = 100;
    s.lastUiRank = 1;
    s.lastUiClockAt = 0;
    s.skids = [];
    s.startedAt = Date.now();
    s.ai = [
      { x: w0[0] - 26, y: w0[1] + 12, angle: startAngle, speed: 0, wp: 1, lap: 1, color: '#F59E0B', maxSpd: 215 + idx * 14 },
      { x: w0[0] - 48, y: w0[1] - 12, angle: startAngle, speed: 0, wp: 1, lap: 1, color: '#10B981', maxSpd: 204 + idx * 14 },
      { x: w0[0] - 68, y: w0[1] + 12, angle: startAngle, speed: 0, wp: 1, lap: 1, color: '#EC4899', maxSpd: 192 + idx * 14 },
    ];
    setTrackIdx(idx);
    setLap(1);
    setNitro(100);
    setPosition(1);
    setElapsedMs(0);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    if (multiplayer) {
      startRace(Math.abs(multiplayer.matchSeed) % TRACKS.length);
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
    const tr = TRACKS[trackIdx];
    const wps = tr.waypoints;

    const drawRace = (boosting: boolean) => {
      const s = stateRef.current;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = tr.bg;
      ctx.fillRect(0, 0, W, H);

      // Subtle trackside turf rings
      ctx.fillStyle = 'rgba(255,255,255,0.02)';
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(80 + i * 140, (i % 2) * 390 + 55, 22, 0, Math.PI * 2);
        ctx.fill();
      }

      // Outer red/white alternating curbs
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 88;
      ctx.beginPath();
      wps.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = '#E11D48';
      ctx.lineWidth = 88;
      ctx.setLineDash([18, 18]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Asphalt surface
      ctx.strokeStyle = tr.asphalt;
      ctx.lineWidth = 74;
      ctx.stroke();

      // Center dashed line
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      ctx.setLineDash([16, 16]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Tire skid marks
      for (const sk of s.skids) {
        ctx.strokeStyle = `rgba(15, 23, 42, ${sk.alpha})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sk.x1, sk.y1);
        ctx.lineTo(sk.x2, sk.y2);
        ctx.stroke();
      }

      // Checkered start/finish gate
      for (let row = -3; row < 4; row++) {
        ctx.fillStyle = row % 2 === 0 ? '#FFFFFF' : '#0F172A';
        ctx.fillRect(wps[0][0] - 4, wps[0][1] + row * 10 - 5, 8, 10);
      }

      // Draw AI cars with shadow & windshield
      for (const ai of s.ai) {
        ctx.save();
        ctx.translate(ai.x, ai.y);
        ctx.rotate(ai.angle);
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.beginPath();
        ctx.roundRect(-12, -6, 28, 18, 4);
        ctx.fill();
        ctx.fillStyle = ai.color;
        ctx.beginPath();
        ctx.roundRect(-14, -9, 28, 18, 4);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(2, -6, 6, 12);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(-13, -7, 3, 14);
        ctx.restore();
      }

      // Draw Player car with shadow, stripe & nitro flame
      ctx.save();
      ctx.translate(s.px, s.py);
      ctx.rotate(s.pAngle);
      if (boosting) {
        const flameLen = 26 + Math.random() * 10;
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.moveTo(-14, -5);
        ctx.lineTo(-flameLen, 0);
        ctx.lineTo(-14, 5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FDE047';
        ctx.beginPath();
        ctx.moveTo(-14, -2.5);
        ctx.lineTo(-flameLen * 0.65, 0);
        ctx.lineTo(-14, 2.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      ctx.roundRect(-13, -6, 30, 18, 4);
      ctx.fill();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.roundRect(-15, -9, 30, 18, 4);
      ctx.fill();
      ctx.fillStyle = '#E0F2FE';
      ctx.fillRect(-10, -2, 22, 4);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(2, -6, 7, 12);
      ctx.restore();
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;

      if (pausedRef.current) {
        drawRace(false);
        raf = requestAnimationFrame(loop);
        return;
      }

      const s = stateRef.current;

      const gas = s.keys.has('w') || s.keys.has('arrowup') || s.touch.up;
      const brake = s.keys.has('s') || s.keys.has('arrowdown') || s.touch.down;
      const left = s.keys.has('a') || s.keys.has('arrowleft') || s.touch.left;
      const right = s.keys.has('d') || s.keys.has('arrowright') || s.touch.right;
      const boostReq = s.keys.has(' ') || s.touch.boost;

      const boosting = boostReq && s.nitro > 4;
      if (boosting) s.nitro = Math.max(0, s.nitro - 48 * dt);
      else s.nitro = Math.min(100, s.nitro + 14 * dt);

      let minRoadDist = Infinity;
      for (let i = 0; i < wps.length; i++) {
        const a = wps[i];
        const b = wps[(i + 1) % wps.length];
        minRoadDist = Math.min(minRoadDist, distToSegment(s.px, s.py, a[0], a[1], b[0], b[1]));
      }
      const offRoad = minRoadDist > 42;
      const maxSpd = (offRoad ? 145 : 244) + (boosting ? 95 : 0);

      if (gas) s.pSpeed += (boosting ? 365 : 245) * dt;
      else if (brake) s.pSpeed -= 265 * dt;
      else s.pSpeed *= Math.pow(0.42, dt);
      s.pSpeed = Math.max(-90, Math.min(maxSpd, s.pSpeed));

      const steer = (right ? 1 : 0) - (left ? 1 : 0);
      if (Math.abs(s.pSpeed) > 10) {
        s.pAngle += steer * 3.15 * (s.pSpeed > 0 ? 1 : -1) * dt;
      }

      const prevX = s.px;
      const prevY = s.py;
      s.px = Math.max(24, Math.min(W - 24, s.px + Math.cos(s.pAngle) * s.pSpeed * dt));
      s.py = Math.max(24, Math.min(H - 24, s.py + Math.sin(s.pAngle) * s.pSpeed * dt));

      if ((Math.abs(steer) > 0 && Math.abs(s.pSpeed) > 180) || (offRoad && Math.abs(s.pSpeed) > 90)) {
        s.skids.push({ x1: prevX, y1: prevY, x2: s.px, y2: s.py, alpha: 0.45 });
        if (s.skids.length > 90) s.skids.shift();
      }
      for (const sk of s.skids) sk.alpha = Math.max(0, sk.alpha - dt * 0.14);
      s.skids = s.skids.filter((sk) => sk.alpha > 0.02);

      // AI racers & subtle car-to-car bump
      for (const ai of s.ai) {
        const awp = wps[ai.wp];
        const desired = Math.atan2(awp[1] - ai.y, awp[0] - ai.x);
        const diff = Math.atan2(Math.sin(desired - ai.angle), Math.cos(desired - ai.angle));
        ai.angle += diff * Math.min(1, dt * 4.6);
        ai.speed += (ai.maxSpd - ai.speed) * Math.min(1, dt * 2.2);
        ai.x += Math.cos(ai.angle) * ai.speed * dt;
        ai.y += Math.sin(ai.angle) * ai.speed * dt;
        if (Math.hypot(ai.x - awp[0], ai.y - awp[1]) < 48) {
          ai.wp = (ai.wp + 1) % wps.length;
          if (ai.wp === 1) ai.lap += 1;
        }

        const dx = s.px - ai.x;
        const dy = s.py - ai.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0 && dist < 24) {
          const push = (24 - dist) * 0.5;
          s.px += (dx / dist) * push;
          s.py += (dy / dist) * push;
          ai.x -= (dx / dist) * push;
          ai.y -= (dy / dist) * push;
          s.pSpeed *= 0.94;
        }
      }

      // Compute player race rank
      const pProgress = s.pLap * 100 + ((s.pWp === 0 ? wps.length : s.pWp) * 10);
      let rank = 1;
      for (const ai of s.ai) {
        const aProg = ai.lap * 100 + ((ai.wp === 0 ? wps.length : ai.wp) * 10);
        if (aProg > pProgress) rank += 1;
      }

      // Waypoint & lap tracking for player
      const targetWp = wps[s.pWp];
      if (Math.hypot(s.px - targetWp[0], s.py - targetWp[1]) < 56) {
        s.pWp = (s.pWp + 1) % wps.length;
        const mp = multiplayerRef.current;
        if (mp) {
          const racePts = (s.pLap - 1) * 350 + (s.pWp === 0 ? wps.length : s.pWp) * 50;
          mp.reportScore(racePts, false);
          mp.sendGameEvent({
            kind: 'progress',
            detail: `Lap ${s.pLap}/3 · P${rank}`,
          });
        }
        if (s.pWp === 1) {
          if (s.pLap >= 3) {
            const totalMs = Date.now() - s.startedAt;
            setPosition(rank);
            setElapsedMs(totalMs);
            setPhase('over');
            arcadeAudio.playWin();
            const pts = Math.max(200, (5 - rank) * 350 - Math.floor(totalMs / 100));
            onScoreSubmitRef.current?.(pts, totalMs);
            return;
          }
          s.pLap += 1;
          setLap(s.pLap);
          arcadeAudio.playScore();
        }
      }

      if (rank !== s.lastUiRank) {
        s.lastUiRank = rank;
        setPosition(rank);
      }
      const uiNitro = Math.round(s.nitro);
      if (uiNitro !== s.lastUiNitro) {
        s.lastUiNitro = uiNitro;
        setNitro(uiNitro);
      }
      if (now - s.lastUiClockAt >= 100) {
        s.lastUiClockAt = now;
        setElapsedMs(Date.now() - s.startedAt);
      }

      drawRace(boosting);
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, trackIdx]);

  const bindTouchHold = (key: 'up' | 'down' | 'left' | 'right' | 'boost') => ({
    onPointerDown: () => {
      stateRef.current.touch[key] = true;
    },
    onPointerUp: () => {
      stateRef.current.touch[key] = false;
    },
    onPointerLeave: () => {
      stateRef.current.touch[key] = false;
    },
    onPointerCancel: () => {
      stateRef.current.touch[key] = false;
    },
  });

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex flex-wrap items-center justify-between gap-4 w-full max-w-[820px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs tabular-nums">
        <div className="flex items-center gap-4">
          <span className="font-semibold text-white">Pos: {position}/4</span>
          <span className="text-sky-400 font-semibold">Lap: {lap}/3</span>
          <span className="font-mono text-slate-300">{(elapsedMs / 1000).toFixed(1)}s</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-amber-400 font-semibold">
            <Zap className="h-3.5 w-3.5" /> Nitro {nitro}%
          </span>
          {phase === 'playing' && (
            <button
              type="button"
              onClick={() => startRace(trackIdx)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restart</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative w-full max-w-[820px] aspect-[820/500] rounded-xl overflow-hidden border border-white/10 bg-[#0C1021] shadow-xl">
        <canvas ref={canvasRef} width={W} height={H} className="w-full h-full block" />

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Car Racing</h3>
            <p className="mt-1 text-xs text-slate-300">Select a circuit and race 3 laps against rival AI drivers. Hold Space for Nitro.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {TRACKS.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTrackIdx(i)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold border ${
                    trackIdx === i
                      ? 'border-sky-400 bg-sky-500/20 text-white'
                      : 'border-white/15 bg-white/5 text-slate-300'
                  }`}
                >
                  {t.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => startRace(trackIdx)}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
            >
              <Play className="h-4 w-4" />
              <span>Start Race</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">
              Finished #{position} Place!
            </h3>
            <p className="mt-1 text-sm text-slate-300 font-mono tabular-nums">
              Time: {(elapsedMs / 1000).toFixed(2)}s
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => startRace(trackIdx)}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Race Again</span>
              </button>
              <button
                type="button"
                onClick={() => setPhase('menu')}
                className="rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white"
              >
                Tracks
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex sm:hidden items-center justify-between w-full max-w-[420px] gap-4">
        <div className="flex gap-2">
          <button
            type="button"
            {...bindTouchHold('left')}
            className="h-12 w-14 rounded-lg border border-white/15 bg-white/5 text-white font-bold select-none touch-none"
          >
            ◀
          </button>
          <button
            type="button"
            {...bindTouchHold('right')}
            className="h-12 w-14 rounded-lg border border-white/15 bg-white/5 text-white font-bold select-none touch-none"
          >
            ▶
          </button>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            {...bindTouchHold('boost')}
            className="h-12 px-3 rounded-lg border border-amber-500/30 bg-amber-500/20 text-amber-200 text-xs font-bold select-none touch-none"
          >
            Nitro
          </button>
          <button
            type="button"
            {...bindTouchHold('up')}
            className="h-12 px-4 rounded-lg border border-sky-500/30 bg-sky-500/20 text-sky-200 text-xs font-bold select-none touch-none"
          >
            Gas
          </button>
        </div>
      </div>
    </div>
  );
}
