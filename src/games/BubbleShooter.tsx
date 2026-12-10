import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { createSeededRng } from '../engine/multiplayerSdk';
import type { PlayableGameProps } from './GameProps';

const W = 540;
const H = 620;
const COLS = 11;
const R = 22;
const ROW_H = R * 1.74;
const PALETTE = ['#ef4444', '#38bdf8', '#22c55e', '#facc15', '#a855f7'];

type BubbleKind = 'normal' | 'bomb' | 'rainbow';

interface Cell {
  colorIdx: number;
  kind: BubbleKind;
}

export function BubbleShooter({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [score, setScore] = useState(0);
  const [stage, setStage] = useState(1);
  const [shotsLeft, setShotsLeft] = useState(0);
  const [phase, setPhase] = useState<'playing' | 'won' | 'lost'>('playing');

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const rngRef = useRef<() => number>(
    multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random
  );

  const gameRef = useRef<{
    grid: (Cell | null)[][];
    aimAngle: number;
    currentBubble: Cell;
    nextBubble: Cell;
    projectile: { x: number; y: number; vx: number; vy: number; cell: Cell } | null;
    score: number;
    stage: number;
    shots: number;
    particles: { x: number; y: number; vx: number; vy: number; color: string; life: number; maxLife: number }[];
    shockwaves: { x: number; y: number; r: number; color: string; life: number }[];
  } | null>(null);

  function randomBubble(stageNum: number): Cell {
    const rng = rngRef.current;
    const roll = rng();
    if (roll < 0.06) return { colorIdx: 0, kind: 'bomb' };
    if (roll < 0.12) return { colorIdx: 0, kind: 'rainbow' };
    const count = Math.min(PALETTE.length, 4 + Math.floor((stageNum - 1) / 2));
    return { colorIdx: Math.floor(rng() * count), kind: 'normal' };
  }

  function createStageGrid(stageNum: number): (Cell | null)[][] {
    const rng = rngRef.current;
    const rows = 12;
    const filled = Math.min(7, 4 + stageNum);
    const grid: (Cell | null)[][] = [];
    const colorCount = Math.min(PALETTE.length, 4 + Math.floor((stageNum - 1) / 2));
    for (let r = 0; r < rows; r++) {
      const colsInRow = r % 2 === 1 ? COLS - 1 : COLS;
      const row: (Cell | null)[] = [];
      for (let c = 0; c < colsInRow; c++) {
        if (r < filled) {
          row.push({ colorIdx: Math.floor(rng() * colorCount), kind: 'normal' });
        } else {
          row.push(null);
        }
      }
      grid.push(row);
    }
    return grid;
  }

  function initGame(stageNum = 1, keepScore = 0) {
    if (stageNum === 1 && keepScore === 0) {
      rngRef.current = multiplayer ? createSeededRng(multiplayer.matchSeed) : Math.random;
    }
    gameRef.current = {
      grid: createStageGrid(stageNum),
      aimAngle: -Math.PI / 2,
      currentBubble: randomBubble(stageNum),
      nextBubble: randomBubble(stageNum),
      projectile: null,
      score: keepScore,
      stage: stageNum,
      shots: 0,
      particles: [],
      shockwaves: [],
    };
    setStage(stageNum);
    setScore(keepScore);
    setShotsLeft(0);
    setPhase('playing');
  }

  useEffect(() => {
    initGame(1, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiplayer?.roomCode, multiplayer?.matchSeed]);

  function cellPos(r: number, c: number) {
    const offset = r % 2 === 1 ? R : 0;
    const totalW = COLS * R * 2;
    const startX = (W - totalW) / 2 + R;
    return {
      x: startX + c * R * 2 + offset,
      y: 34 + r * ROW_H,
    };
  }

  function getNeighbors(r: number, c: number, grid: (Cell | null)[][]): [number, number][] {
    const odd = r % 2 === 1;
    const dirs: [number, number][] = odd
      ? [
          [0, -1],
          [0, 1],
          [-1, 0],
          [-1, 1],
          [1, 0],
          [1, 1],
        ]
      : [
          [0, -1],
          [0, 1],
          [-1, -1],
          [-1, 0],
          [1, -1],
          [1, 0],
        ];
    const out: [number, number][] = [];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < grid.length && nc >= 0 && nc < grid[nr].length) {
        out.push([nr, nc]);
      }
    }
    return out;
  }

  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    function dropFloatingClusters(g: NonNullable<typeof gameRef.current>) {
      const anchored = new Set<string>();
      const q: [number, number][] = [];
      for (let c = 0; c < g.grid[0].length; c++) {
        if (g.grid[0][c]) {
          anchored.add(`0,${c}`);
          q.push([0, c]);
        }
      }
      while (q.length > 0) {
        const [cr, cc] = q.shift()!;
        for (const [nr, nc] of getNeighbors(cr, cc, g.grid)) {
          const key = `${nr},${nc}`;
          if (!anchored.has(key) && g.grid[nr][nc]) {
            anchored.add(key);
            q.push([nr, nc]);
          }
        }
      }
      let dropped = 0;
      for (let r = 0; r < g.grid.length; r++) {
        for (let c = 0; c < g.grid[r].length; c++) {
          if (g.grid[r][c] && !anchored.has(`${r},${c}`)) {
            const pos = cellPos(r, c);
            g.particles.push({
              x: pos.x,
              y: pos.y,
              vx: (Math.random() - 0.5) * 90,
              vy: 140,
              color: PALETTE[g.grid[r][c]!.colorIdx],
              life: 0.55,
              maxLife: 0.55,
            });
            g.grid[r][c] = null;
            dropped++;
          }
        }
      }
      return dropped;
    }

    function resolveImpact(
      g: NonNullable<typeof gameRef.current>,
      px: number,
      py: number,
      cell: Cell
    ) {
      let bestR = 0;
      let bestC = 0;
      let bestDist = Infinity;
      for (let r = 0; r < g.grid.length; r++) {
        for (let c = 0; c < g.grid[r].length; c++) {
          if (g.grid[r][c] !== null) continue;
          const pos = cellPos(r, c);
          const d = Math.hypot(pos.x - px, pos.y - py);
          if (d < bestDist) {
            bestDist = d;
            bestR = r;
            bestC = c;
          }
        }
      }

      if (bestR >= g.grid.length - 1) {
        setPhase('lost');
        arcadeAudio.playGameOver();
        if (g.score > 0) onScoreSubmitRef.current?.(g.score);
        return;
      }

      let matched: [number, number][] = [];
      if (cell.kind === 'bomb') {
        matched = [[bestR, bestC], ...getNeighbors(bestR, bestC, g.grid)];
        const bPos = cellPos(bestR, bestC);
        g.shockwaves.push({ x: bPos.x, y: bPos.y, r: R, color: '#f97316', life: 0.35 });
      } else {
        let targetColor = cell.colorIdx;
        if (cell.kind === 'rainbow') {
          const neigh = getNeighbors(bestR, bestC, g.grid)
            .map(([nr, nc]) => g.grid[nr][nc])
            .find((n): n is Cell => n !== null);
          targetColor = neigh ? neigh.colorIdx : 0;
        }
        g.grid[bestR][bestC] = { colorIdx: targetColor, kind: 'normal' };

        const visited = new Set<string>();
        const queue: [number, number][] = [[bestR, bestC]];
        visited.add(`${bestR},${bestC}`);
        while (queue.length > 0) {
          const [cr, cc] = queue.shift()!;
          matched.push([cr, cc]);
          for (const [nr, nc] of getNeighbors(cr, cc, g.grid)) {
            const key = `${nr},${nc}`;
            const nb = g.grid[nr][nc];
            if (!visited.has(key) && nb && nb.colorIdx === targetColor) {
              visited.add(key);
              queue.push([nr, nc]);
            }
          }
        }
        if (matched.length < 3) matched = [];
      }

      let popped = 0;
      if (matched.length > 0) {
        for (const [mr, mc] of matched) {
          const b = g.grid[mr][mc];
          if (b) {
            const pos = cellPos(mr, mc);
            for (let k = 0; k < 7; k++) {
              g.particles.push({
                x: pos.x,
                y: pos.y,
                vx: (Math.random() - 0.5) * 190,
                vy: (Math.random() - 0.5) * 190,
                color: PALETTE[b.colorIdx],
                life: 0.45,
                maxLife: 0.45,
              });
            }
            g.shockwaves.push({ x: pos.x, y: pos.y, r: R * 0.6, color: PALETTE[b.colorIdx], life: 0.25 });
            g.grid[mr][mc] = null;
            popped++;
          }
        }
        g.grid[bestR][bestC] = null;
        const dropped = dropFloatingClusters(g);
        const gained = popped * 20 + dropped * 40;
        g.score += gained;
        setScore(g.score);
        const mp = multiplayerRef.current;
        if (mp) {
          mp.reportScore(g.score, false);
          mp.sendGameEvent({ kind: 'progress', detail: `Stage ${g.stage}` });
        }
        arcadeAudio.playCombo(Math.min(10, popped + dropped));
      } else {
        arcadeAudio.playBounce();
      }

      const anyRemaining = g.grid.some((row) => row.some((c) => c !== null));
      if (!anyRemaining) {
        g.score += 300 * g.stage;
        setScore(g.score);
        setPhase('won');
        arcadeAudio.playWin();
        onScoreSubmitRef.current?.(g.score);
        return;
      }

      g.shots += 1;
      setShotsLeft(g.shots % 7);
      if (g.shots % 7 === 0) {
        const lastRowOccupied = g.grid[g.grid.length - 2].some((c) => c !== null);
        if (lastRowOccupied) {
          setPhase('lost');
          arcadeAudio.playGameOver();
          onScoreSubmitRef.current?.(g.score);
          return;
        }
        for (let r = g.grid.length - 1; r > 0; r--) {
          for (let c = 0; c < Math.min(g.grid[r].length, g.grid[r - 1].length); c++) {
            g.grid[r][c] = g.grid[r - 1][c];
          }
        }
        const colorCount = Math.min(PALETTE.length, 4 + Math.floor((g.stage - 1) / 2));
        for (let c = 0; c < g.grid[0].length; c++) {
          g.grid[0][c] = { colorIdx: Math.floor(rngRef.current() * colorCount), kind: 'normal' };
        }
        dropFloatingClusters(g);
      }

      g.currentBubble = g.nextBubble;
      g.nextBubble = randomBubble(g.stage);
    }

    function loop(now: number) {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const g = gameRef.current;
      const ctx = canvasRef.current?.getContext('2d');

      if (g && ctx) {
        if (!pausedRef.current) {
          if (g.projectile && phaseRef.current === 'playing') {
            const p = g.projectile;
            const stepCount = 4;
            const subDt = dt / stepCount;
            let collided = false;
            for (let s = 0; s < stepCount; s++) {
              p.x += p.vx * subDt;
              p.y += p.vy * subDt;
              if (p.x <= R + 12) {
                p.x = R + 12;
                p.vx = Math.abs(p.vx);
                arcadeAudio.playMove();
              } else if (p.x >= W - R - 12) {
                p.x = W - R - 12;
                p.vx = -Math.abs(p.vx);
                arcadeAudio.playMove();
              }
              if (p.y <= 34) {
                collided = true;
                break;
              }
              for (let r = 0; r < g.grid.length && !collided; r++) {
                for (let c = 0; c < g.grid[r].length; c++) {
                  if (!g.grid[r][c]) continue;
                  const pos = cellPos(r, c);
                  if (Math.hypot(pos.x - p.x, pos.y - p.y) <= R * 1.88) {
                    collided = true;
                    break;
                  }
                }
              }
              if (collided) break;
            }
            if (collided) {
              const proj = g.projectile;
              g.projectile = null;
              resolveImpact(g, proj.x, proj.y, proj.cell);
            }
          }

          g.particles = g.particles.filter((pt) => {
            pt.x += pt.vx * dt;
            pt.y += pt.vy * dt;
            pt.life -= dt;
            return pt.life > 0;
          });

          g.shockwaves = g.shockwaves.filter((sw) => {
            sw.r += 110 * dt;
            sw.life -= dt;
            return sw.life > 0;
          });
        }

        // Render arena
        const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
        bgGrad.addColorStop(0, '#090F1E');
        bgGrad.addColorStop(1, '#111A30');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // Danger line
        ctx.strokeStyle = 'rgba(244,63,94,0.4)';
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(16, H - 106);
        ctx.lineTo(W - 16, H - 106);
        ctx.stroke();
        ctx.setLineDash([]);

        const drawBubble = (x: number, y: number, cell: Cell) => {
          ctx.save();
          if (cell.kind === 'bomb') {
            ctx.fillStyle = '#1e293b';
            ctx.beginPath();
            ctx.arc(x, y, R - 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#f97316';
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.fillStyle = '#f97316';
            ctx.font = 'bold 16px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('💣', x, y + 1);
          } else if (cell.kind === 'rainbow') {
            const grad = ctx.createLinearGradient(x - R, y - R, x + R, y + R);
            grad.addColorStop(0, '#ef4444');
            grad.addColorStop(0.35, '#facc15');
            grad.addColorStop(0.7, '#22c55e');
            grad.addColorStop(1, '#38bdf8');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(x, y, R - 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 13px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('★', x, y + 1);
          } else {
            const col = PALETTE[cell.colorIdx];
            const sphereGrad = ctx.createRadialGradient(x - 6, y - 6, 2, x, y, R - 2);
            sphereGrad.addColorStop(0, '#ffffff');
            sphereGrad.addColorStop(0.28, col);
            sphereGrad.addColorStop(1, '#090d18');
            ctx.fillStyle = sphereGrad;
            ctx.beginPath();
            ctx.arc(x, y, R - 2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        };

        for (let r = 0; r < g.grid.length; r++) {
          for (let c = 0; c < g.grid[r].length; c++) {
            const cell = g.grid[r][c];
            if (!cell) continue;
            const pos = cellPos(r, c);
            drawBubble(pos.x, pos.y, cell);
          }
        }

        // Laser ricochet guide
        const originX = W / 2;
        const originY = H - 52;
        if (phaseRef.current === 'playing' && !g.projectile) {
          ctx.save();
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          let lx = originX;
          let ly = originY;
          let dx = Math.cos(g.aimAngle);
          let dy = Math.sin(g.aimAngle);
          ctx.moveTo(lx, ly);
          for (let step = 0; step < 38; step++) {
            lx += dx * 12;
            ly += dy * 12;
            if (lx <= R + 12) {
              lx = R + 12;
              dx = Math.abs(dx);
            } else if (lx >= W - R - 12) {
              lx = W - R - 12;
              dx = -Math.abs(dx);
            }
            ctx.lineTo(lx, ly);
            if (ly < 40) break;
          }
          ctx.stroke();
          ctx.restore();
        }

        // Cannon turret barrel
        ctx.save();
        ctx.translate(originX, originY);
        ctx.rotate(g.aimAngle + Math.PI / 2);
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.roundRect(-10, -42, 20, 42, 6);
        ctx.fill();
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();

        drawBubble(originX, originY, g.currentBubble);
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('NEXT', originX - 88, originY - 26);
        drawBubble(originX - 88, originY, g.nextBubble);

        if (g.projectile) {
          drawBubble(g.projectile.x, g.projectile.y, g.projectile.cell);
        }

        for (const sw of g.shockwaves) {
          ctx.strokeStyle = sw.color;
          ctx.globalAlpha = Math.max(0, sw.life * 2.5);
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;

        for (const pt of g.particles) {
          ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      raf = requestAnimationFrame(loop);
    }

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  function updateAim(clientX: number, clientY: number) {
    if (pausedRef.current) return;
    const canvas = canvasRef.current;
    const g = gameRef.current;
    if (!canvas || !g) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    let angle = Math.atan2(y - (H - 52), x - W / 2);
    angle = Math.max(-Math.PI + 0.16, Math.min(-0.16, angle));
    g.aimAngle = angle;
  }

  function shoot() {
    if (pausedRef.current) return;
    const g = gameRef.current;
    if (!g || g.projectile || phase !== 'playing') return;
    const speed = 780;
    g.projectile = {
      x: W / 2,
      y: H - 52,
      vx: Math.cos(g.aimAngle) * speed,
      vy: Math.sin(g.aimAngle) * speed,
      cell: g.currentBubble,
    };
    arcadeAudio.playLaser();
  }

  return (
    <div className="flex flex-col items-center gap-3 w-full select-none">
      <div className="flex flex-wrap items-center justify-between w-full max-w-[540px] gap-2 px-3 py-2 rounded-xl bg-slate-900/90 border border-white/10 text-sm">
        <div className="flex items-center gap-4">
          <span className="font-semibold text-white">Stage {stage}</span>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            Drop in {7 - shotsLeft} shots
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono font-bold text-emerald-400 tabular-nums">Score: {score}</span>
          <button
            type="button"
            onClick={() => initGame(1, 0)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restart
          </button>
        </div>
      </div>

      <div className="relative w-full max-w-[540px] aspect-[540/620] rounded-xl overflow-hidden border border-white/15 bg-slate-950">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerMove={(e) => updateAim(e.clientX, e.clientY)}
          onPointerDown={(e) => {
            updateAim(e.clientX, e.clientY);
            shoot();
          }}
          className="w-full h-full block cursor-crosshair touch-none"
        />

        {phase !== 'playing' && (
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">
              {phase === 'won' ? `Stage ${stage} Cleared!` : 'Ceiling Reached!'}
            </h3>
            <p className="mt-2 font-mono text-base text-emerald-400 tabular-nums">Score: {score}</p>
            <div className="mt-5 flex gap-3">
              {phase === 'won' ? (
                <button
                  type="button"
                  onClick={() => initGame(stage + 1, score)}
                  className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-5 py-2.5 text-sm"
                >
                  Next Stage
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => initGame(1, 0)}
                  className="rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold px-5 py-2.5 text-sm"
                >
                  Play Again
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
