import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Wrench, Fuel, Package } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

const W = 820;
const H = 500;
const WORLD_W = 2400;
const WORLD_H = 1800;

interface Mission {
  title: string;
  pickup: [number, number];
  dropoff: [number, number];
  reward: number;
}

interface ExhaustParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
}

const MISSIONS: Mission[] = [
  { title: 'Port Electronics Crate', pickup: [360, 360], dropoff: [1980, 360], reward: 220 },
  { title: 'Highway Steel Coils', pickup: [1980, 360], dropoff: [1980, 1420], reward: 300 },
  { title: 'Medical Cold-Chain', pickup: [1980, 1420], dropoff: [360, 1420], reward: 340 },
  { title: 'Night Refinery Fuel', pickup: [360, 1420], dropoff: [1180, 900], reward: 400 },
];

const BLOCKS: Array<[number, number, number, number]> = [
  [140, 120, 160, 110],
  [580, 110, 320, 120],
  [1260, 110, 420, 120],
  [560, 480, 380, 260],
  [1340, 480, 420, 260],
  [560, 1080, 380, 260],
  [1340, 1080, 420, 260],
];

const FUEL_PADS: Array<[number, number]> = [
  [1180, 900],
  [400, 900],
  [2000, 900],
];

export function TruckSimulator({ onScoreSubmit, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'menu' | 'playing' | 'over'>('menu');
  const [cash, setCash] = useState(0);
  const [deliveries, setDeliveries] = useState(0);
  const [fuel, setFuel] = useState(100);
  const [hull, setHull] = useState(100);
  const [cargoLoaded, setCargoLoaded] = useState(false);
  const [missionTitle, setMissionTitle] = useState(MISSIONS[0].title);
  const [upgrades, setUpgrades] = useState({ engine: 1, brakes: 1, tank: 1 });
  const [shopOpen, setShopOpen] = useState(false);

  const pausedRef = useRef(paused);
  const pauseStartedRef = useRef<number | null>(null);
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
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
    x: 420,
    y: 440,
    angle: 0,
    speed: 0,
    trailerAngle: 0,
    fuel: 100,
    hull: 100,
    lastUiFuel: 100,
    lastUiHull: 100,
    cash: 0,
    deliveries: 0,
    missionIdx: 0,
    loaded: false,
    braking: false,
    keys: new Set<string>(),
    touch: { up: false, down: false, left: false, right: false },
    traffic: [] as Array<{ x: number; y: number; vx: number; vy: number; color: string }>,
    exhaust: [] as ExhaustParticle[],
    exhaustTimer: 0,
    hitFlash: 0,
    startedAt: 0,
  });

  function spawnTraffic() {
    const colors = ['#38BDF8', '#F59E0B', '#EC4899', '#10B981', '#E2E8F0'];
    const cars = [];
    const lanesY = [285, 335, 875, 925, 1475, 1525];
    for (let i = 0; i < 14; i++) {
      const y = lanesY[i % lanesY.length];
      const dir = i % 2 === 0 ? 1 : -1;
      cars.push({
        x: (i * 190 + 120) % WORLD_W,
        y,
        vx: dir * (110 + (i % 4) * 28),
        vy: 0,
        color: colors[i % colors.length],
      });
    }
    return cars;
  }

  function startRun() {
    const s = stateRef.current;
    s.x = 420;
    s.y = 430;
    s.angle = 0;
    s.trailerAngle = 0;
    s.speed = 0;
    s.fuel = 100;
    s.hull = 100;
    s.lastUiFuel = 100;
    s.lastUiHull = 100;
    s.cash = 0;
    s.deliveries = 0;
    s.missionIdx = 0;
    s.loaded = false;
    s.braking = false;
    s.traffic = spawnTraffic();
    s.exhaust = [];
    s.exhaustTimer = 0;
    s.hitFlash = 0;
    s.startedAt = Date.now();
    setCash(0);
    setDeliveries(0);
    setFuel(100);
    setHull(100);
    setCargoLoaded(false);
    setMissionTitle(MISSIONS[0].title);
    setShopOpen(false);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  function buyUpgrade(key: 'engine' | 'brakes' | 'tank') {
    const cost = upgrades[key] * 200;
    const s = stateRef.current;
    if (s.cash < cost || upgrades[key] >= 4) return;
    s.cash -= cost;
    setCash(s.cash);
    setUpgrades((prev) => ({ ...prev, [key]: prev[key] + 1 }));
    if (key === 'tank') {
      s.fuel = 100;
      s.lastUiFuel = 100;
      setFuel(100);
    }
    arcadeAudio.playScore();
  }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && phase === 'playing') {
        e.preventDefault();
      }
      stateRef.current.keys.add(e.key.toLowerCase());
    };
    const up = (e: KeyboardEvent) => {
      stateRef.current.keys.delete(e.key.toLowerCase());
    };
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

    const drawWorld = (now: number) => {
      const s = stateRef.current;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;

      const mission = MISSIONS[s.missionIdx % MISSIONS.length];
      const target = s.loaded ? mission.dropoff : mission.pickup;
      const camX = Math.max(0, Math.min(WORLD_W - W, s.x - W / 2));
      const camY = Math.max(0, Math.min(WORLD_H - H, s.y - H / 2));

      // Terrain gradient
      ctx.fillStyle = '#132218';
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.translate(-camX, -camY);

      // Highway & city road shoulders + asphalt grid
      ctx.fillStyle = '#475569';
      [254, 844, 1444].forEach((ry) => ctx.fillRect(0, ry, WORLD_W, 122));
      [314, 1114, 1914].forEach((rx) => ctx.fillRect(rx, 0, 122, WORLD_H));

      ctx.fillStyle = '#1F2937';
      [260, 850, 1450].forEach((ry) => ctx.fillRect(0, ry, WORLD_W, 110));
      [320, 1120, 1920].forEach((rx) => ctx.fillRect(rx, 0, 110, WORLD_H));

      // Road lane markings
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 3;
      ctx.setLineDash([24, 22]);
      [315, 905, 1505].forEach((ry) => {
        ctx.beginPath();
        ctx.moveTo(0, ry);
        ctx.lineTo(WORLD_W, ry);
        ctx.stroke();
      });
      [375, 1175, 1975].forEach((rx) => {
        ctx.beginPath();
        ctx.moveTo(rx, 0);
        ctx.lineTo(rx, WORLD_H);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // City warehouses & 3D roofs
      for (const [bx, by, bw, bh] of BLOCKS) {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(bx + 10, by + 12, bw, bh);
        ctx.fillStyle = '#334155';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(bx + 10, by + 10, bw - 20, bh - 20);
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx, by, bw, bh);
        // Rooftop vents
        ctx.fillStyle = '#475569';
        ctx.fillRect(bx + 22, by + 22, 26, 18);
        if (bw > 240) ctx.fillRect(bx + bw - 56, by + 22, 28, 22);
      }

      // Fuel pads
      for (const [fx, fy] of FUEL_PADS) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
        ctx.beginPath();
        ctx.arc(fx, fy, 46, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#34D399';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('FUEL PAD', fx, fy + 4);
      }

      // Mission beacon
      const pulseR = 44 + Math.sin(now * 0.008) * 6;
      ctx.fillStyle = s.loaded ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.14)';
      ctx.beginPath();
      ctx.arc(target[0], target[1], pulseR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = s.loaded ? '#10B981' : '#F59E0B';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = s.loaded ? '#6EE7B7' : '#FCD34D';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.loaded ? 'DROP-OFF' : 'PICKUP', target[0], target[1] + 4);

      // Traffic cars with headlights & windshields
      for (const car of s.traffic) {
        const dir = car.vx >= 0 ? 1 : -1;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.roundRect(car.x - 16, car.y - 7, 36, 20, 4);
        ctx.fill();
        ctx.fillStyle = car.color;
        ctx.beginPath();
        ctx.roundRect(car.x - 18, car.y - 10, 36, 20, 4);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(car.x + dir * 4 - 4, car.y - 7, 8, 14);
        // Headlight beams
        ctx.fillStyle = 'rgba(254, 240, 138, 0.16)';
        ctx.beginPath();
        ctx.moveTo(car.x + dir * 18, car.y - 8);
        ctx.lineTo(car.x + dir * 68, car.y - 18);
        ctx.lineTo(car.x + dir * 68, car.y + 18);
        ctx.lineTo(car.x + dir * 18, car.y + 8);
        ctx.closePath();
        ctx.fill();
      }

      // Exhaust smoke puffs
      for (const ex of s.exhaust) {
        const a = Math.max(0, ex.life / ex.maxLife) * 0.45;
        ctx.fillStyle = `rgba(203, 213, 225, ${a})`;
        ctx.beginPath();
        ctx.arc(ex.x, ex.y, ex.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Articulated Trailer with shadow & cargo straps
      ctx.save();
      ctx.translate(s.x - Math.cos(s.angle) * 14, s.y - Math.sin(s.angle) * 14);
      ctx.rotate(s.trailerAngle);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      ctx.roundRect(-60, -9, 54, 26, 3);
      ctx.fill();
      ctx.fillStyle = s.loaded ? '#0284C7' : '#64748B';
      ctx.beginPath();
      ctx.roundRect(-64, -13, 54, 26, 3);
      ctx.fill();
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-62, -11, 50, 22);
      if (s.loaded) {
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(-48, -12, 4, 24);
        ctx.fillRect(-30, -12, 4, 24);
      }
      ctx.restore();

      // Truck Cab + Headlights & Brake lights
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      // Headlight cones
      const beamGrad = ctx.createLinearGradient(16, 0, 120, 0);
      beamGrad.addColorStop(0, 'rgba(254, 249, 195, 0.35)');
      beamGrad.addColorStop(1, 'rgba(254, 249, 195, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(18, -11);
      ctx.lineTo(125, -36);
      ctx.lineTo(125, 36);
      ctx.lineTo(18, 11);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      ctx.roundRect(-12, -10, 34, 28, 5);
      ctx.fill();
      ctx.fillStyle = s.hitFlash > 0 ? '#EF4444' : '#F97316';
      ctx.beginPath();
      ctx.roundRect(-14, -14, 34, 28, 5);
      ctx.fill();
      ctx.fillStyle = '#BAE6FD';
      ctx.fillRect(6, -10, 8, 20);
      if (s.braking) {
        ctx.fillStyle = '#EF4444';
        ctx.fillRect(-15, -12, 3, 6);
        ctx.fillRect(-15, 6, 3, 6);
      }
      ctx.restore();

      ctx.restore();

      // Radar Minimap (top-left)
      const mmW = 128;
      const mmH = 96;
      const mmX = 14;
      const mmY = 14;
      ctx.fillStyle = 'rgba(11, 15, 25, 0.84)';
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(mmX, mmY, mmW, mmH, 8);
      ctx.fill();
      ctx.stroke();

      const sx = mmW / WORLD_W;
      const sy = mmH / WORLD_H;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
      [260, 850, 1450].forEach((ry) => ctx.fillRect(mmX, mmY + ry * sy, mmW, 6));
      [320, 1120, 1920].forEach((rx) => ctx.fillRect(mmX + rx * sx, mmY, 6, mmH));
      for (const [fx, fy] of FUEL_PADS) {
        ctx.fillStyle = '#10B981';
        ctx.beginPath();
        ctx.arc(mmX + fx * sx, mmY + fy * sy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = s.loaded ? '#34D399' : '#FBBF24';
      ctx.beginPath();
      ctx.arc(mmX + target[0] * sx, mmY + target[1] * sy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(mmX + s.x * sx, mmY + s.y * sy, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Directional GPS Arrow HUD (top-right)
      const angToTarget = Math.atan2(target[1] - s.y, target[0] - s.x);
      const distMeters = Math.round(Math.hypot(target[0] - s.x, target[1] - s.y) / 4);
      ctx.save();
      ctx.translate(W - 58, 56);
      ctx.fillStyle = 'rgba(11, 15, 25, 0.85)';
      ctx.strokeStyle = 'rgba(255,255,255,0.15)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.rotate(angToTarget);
      ctx.fillStyle = s.loaded ? '#10B981' : '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-10, -10);
      ctx.lineTo(-6, 0);
      ctx.lineTo(-10, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#E2E8F0';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${distMeters}m`, W - 58, 104);
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;

      if (pausedRef.current) {
        drawWorld(now);
        raf = requestAnimationFrame(loop);
        return;
      }

      const s = stateRef.current;

      const accelInput = s.keys.has('w') || s.keys.has('arrowup') || s.touch.up ? 1 : 0;
      const brakeInput = s.keys.has('s') || s.keys.has('arrowdown') || s.touch.down ? 1 : 0;
      const leftInput = s.keys.has('a') || s.keys.has('arrowleft') || s.touch.left ? 1 : 0;
      const rightInput = s.keys.has('d') || s.keys.has('arrowright') || s.touch.right ? 1 : 0;
      s.braking = Boolean(brakeInput);
      s.hitFlash = Math.max(0, s.hitFlash - dt * 4);

      const maxSpeed = 240 + upgrades.engine * 45;
      const accelRate = 175 + upgrades.engine * 35;
      const brakeRate = 240 + upgrades.brakes * 45;

      if (s.fuel > 0) {
        if (accelInput) s.speed += accelRate * dt;
        else if (brakeInput) s.speed -= brakeRate * dt;
        else s.speed *= Math.pow(0.45, dt);
      } else {
        s.speed *= Math.pow(0.25, dt);
      }

      s.speed = Math.max(-110, Math.min(maxSpeed, s.speed));

      const steerDir = rightInput - leftInput;
      if (Math.abs(s.speed) > 8) {
        const turnFactor = (s.speed / maxSpeed) * 2.35;
        s.angle += steerDir * turnFactor * dt;
      }

      s.x += Math.cos(s.angle) * s.speed * dt;
      s.y += Math.sin(s.angle) * s.speed * dt;
      s.x = Math.max(40, Math.min(WORLD_W - 40, s.x));
      s.y = Math.max(40, Math.min(WORLD_H - 40, s.y));

      // Exhaust smoke puffs while accelerating
      s.exhaustTimer += dt;
      if (Math.abs(s.speed) > 40 && s.exhaustTimer > 0.08) {
        s.exhaustTimer = 0;
        s.exhaust.push({
          x: s.x - Math.cos(s.angle) * 16,
          y: s.y - Math.sin(s.angle) * 16,
          vx: (Math.random() - 0.5) * 18,
          vy: (Math.random() - 0.5) * 18,
          r: 4 + Math.random() * 3,
          life: 0.45,
          maxLife: 0.45,
        });
      }
      for (const ex of s.exhaust) {
        ex.x += ex.vx * dt;
        ex.y += ex.vy * dt;
        ex.r += dt * 7;
        ex.life -= dt;
      }
      s.exhaust = s.exhaust.filter((ex) => ex.life > 0);

      // Articulated trailer follow angle
      const angleDiff = Math.atan2(Math.sin(s.angle - s.trailerAngle), Math.cos(s.angle - s.trailerAngle));
      s.trailerAngle += angleDiff * Math.min(1, dt * (2.6 + Math.abs(s.speed) * 0.015));

      // Fuel consumption
      const drain = (Math.abs(s.speed) * 0.0085) / (1 + (upgrades.tank - 1) * 0.25);
      s.fuel = Math.max(0, s.fuel - drain * dt);

      // Refuel stations
      for (const [fx, fy] of FUEL_PADS) {
        if (Math.hypot(s.x - fx, s.y - fy) < 55 && s.fuel < 99) {
          s.fuel = Math.min(100, s.fuel + 35 * dt);
        }
      }

      // City building collision boxes
      for (const [bx, by, bw, bh] of BLOCKS) {
        if (s.x > bx - 18 && s.x < bx + bw + 18 && s.y > by - 18 && s.y < by + bh + 18) {
          s.speed *= -0.45;
          s.x = s.x < bx ? bx - 20 : s.x > bx + bw ? bx + bw + 20 : s.x;
          s.y = s.y < by ? by - 20 : s.y > by + bh ? by + bh + 20 : s.y;
          s.hull = Math.max(0, s.hull - 8);
          s.hitFlash = 1;
          arcadeAudio.playHit();
        }
      }

      // Traffic AI & collisions
      for (const car of s.traffic) {
        car.x += car.vx * dt;
        if (car.x > WORLD_W + 60) car.x = -60;
        if (car.x < -60) car.x = WORLD_W + 60;
        if (Math.hypot(car.x - s.x, car.y - s.y) < 34) {
          s.speed *= -0.5;
          s.x += (s.x - car.x) * 0.6;
          s.y += (s.y - car.y) * 0.6;
          s.hull = Math.max(0, s.hull - 12);
          s.hitFlash = 1;
          arcadeAudio.playHit();
        }
      }

      // Mission pickup & delivery
      const mission = MISSIONS[s.missionIdx % MISSIONS.length];
      if (!s.loaded && Math.hypot(s.x - mission.pickup[0], s.y - mission.pickup[1]) < 52) {
        s.loaded = true;
        setCargoLoaded(true);
        arcadeAudio.playScore();
      } else if (s.loaded && Math.hypot(s.x - mission.dropoff[0], s.y - mission.dropoff[1]) < 56) {
        s.loaded = false;
        s.cash += mission.reward;
        s.deliveries += 1;
        s.missionIdx = (s.missionIdx + 1) % MISSIONS.length;
        setCargoLoaded(false);
        setCash(s.cash);
        setDeliveries(s.deliveries);
        setMissionTitle(MISSIONS[s.missionIdx].title);
        arcadeAudio.playWin();
        onScoreSubmitRef.current?.(s.cash, Date.now() - s.startedAt);
      }

      // Throttled React HUD updates (only on integer change)
      const uiFuel = Math.round(s.fuel);
      if (uiFuel !== s.lastUiFuel) {
        s.lastUiFuel = uiFuel;
        setFuel(uiFuel);
      }
      const uiHull = Math.round(s.hull);
      if (uiHull !== s.lastUiHull) {
        s.lastUiHull = uiHull;
        setHull(uiHull);
      }

      if (s.hull <= 0 || (s.fuel <= 0 && Math.abs(s.speed) < 3)) {
        setPhase('over');
        arcadeAudio.playGameOver();
        onScoreSubmitRef.current?.(s.cash, Date.now() - s.startedAt);
        return;
      }

      drawWorld(now);
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, upgrades]);

  const bindTouchHold = (key: 'up' | 'down' | 'left' | 'right') => ({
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
      <div className="flex flex-wrap items-center justify-between gap-3 w-full max-w-[820px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-4 tabular-nums">
          <span className="font-semibold text-amber-400 flex items-center gap-1.5">
            <Package className="h-3.5 w-3.5" />
            {missionTitle} ({cargoLoaded ? 'Delivering' : 'Go to Pickup'})
          </span>
          <span className="text-emerald-400 font-semibold">${cash}</span>
          <span className="text-slate-300">Jobs: {deliveries}</span>
        </div>
        <div className="flex items-center gap-4 tabular-nums">
          <span className="text-sky-300 flex items-center gap-1">
            <Fuel className="h-3.5 w-3.5" /> {fuel}%
          </span>
          <span className={hull < 35 ? 'text-red-400 font-semibold' : 'text-slate-300'}>
            Hull: {hull}%
          </span>
          {phase === 'playing' && (
            <button
              type="button"
              onClick={() => setShopOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-white hover:bg-white/10"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>Garage</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative w-full max-w-[820px] aspect-[820/500] rounded-xl overflow-hidden border border-white/10 bg-[#132218] shadow-xl">
        <canvas ref={canvasRef} width={W} height={H} className="w-full h-full block" />

        {shopOpen && phase === 'playing' && (
          <div className="absolute top-3 left-3 rounded-xl border border-white/15 bg-[#0B0F19]/95 p-4 w-64 shadow-2xl space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Truck Upgrades</span>
              <span className="text-emerald-400 font-mono">${cash}</span>
            </div>
            {(['engine', 'brakes', 'tank'] as const).map((k) => {
              const lvl = upgrades[k];
              const cost = lvl * 200;
              return (
                <div key={k} className="flex items-center justify-between gap-2">
                  <span className="capitalize text-slate-300">{k} Lv.{lvl}</span>
                  <button
                    type="button"
                    disabled={cash < cost || lvl >= 4}
                    onClick={() => buyUpgrade(k)}
                    className="rounded bg-indigo-500 px-2.5 py-1 font-semibold text-white disabled:opacity-40"
                  >
                    {lvl >= 4 ? 'MAX' : `$${cost}`}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {phase === 'menu' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Truck Simulator</h3>
            <p className="mt-1 text-xs text-slate-300 max-w-md">
              Use the radar minimap and GPS arrow to load freight, weave through highway traffic, refuel at green pads, and upgrade your rig.
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              <Play className="h-4 w-4" />
              <span>Start Hauling</span>
            </button>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">Shift Ended</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Deliveries: {deliveries} · Total Earnings: ${cash}
            </p>
            <button
              type="button"
              onClick={startRun}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Drive Again</span>
            </button>
          </div>
        )}
      </div>

      {/* Touch & mobile controls */}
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
            {...bindTouchHold('down')}
            className="h-12 px-4 rounded-lg border border-red-500/30 bg-red-500/15 text-red-200 text-xs font-bold select-none touch-none"
          >
            Brake
          </button>
          <button
            type="button"
            {...bindTouchHold('up')}
            className="h-12 px-4 rounded-lg border border-emerald-500/30 bg-emerald-500/20 text-emerald-200 text-xs font-bold select-none touch-none"
          >
            Gas
          </button>
        </div>
      </div>
    </div>
  );
}
