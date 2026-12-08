import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Users, Cpu } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

type Difficulty = 'easy' | 'medium' | 'hard';
type Mode = 'ai' | 'local2p' | 'online';
type Phase = 'menu' | 'playing' | 'over';

const W = 800;
const H = 480;
const PADDLE_W = 14;
const PADDLE_H = 88;
const BALL_R = 9;
const WIN_SCORE = 7;

export function NexusPingPong({ onScoreSubmit, multiplayer }: PlayableGameProps) {
  const isUniversalMp = Boolean(multiplayer);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>(isUniversalMp ? 'playing' : 'menu');
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [mode, setMode] = useState<Mode>(isUniversalMp ? 'online' : 'ai');
  const [scores, setScores] = useState({ left: 0, right: 0 });
  const [rallyBest, setRallyBest] = useState(0);
  const [winner, setWinner] = useState('');

  const slotRef = useRef<1 | 2>(multiplayer?.mySlot ?? 1);
  slotRef.current = multiplayer?.mySlot ?? 1;

  const stateRef = useRef({
    p1Y: H / 2 - PADDLE_H / 2,
    p2Y: H / 2 - PADDLE_H / 2,
    p1Vel: 0,
    p2Vel: 0,
    ballX: W / 2,
    ballY: H / 2,
    vx: 360,
    vy: 140,
    spin: 0,
    left: 0,
    right: 0,
    rally: 0,
    bestRally: 0,
    keys: new Set<string>(),
    pointerY: null as number | null,
    startedAt: Date.now(),
  });

  function resetBall(dir: 1 | -1) {
    const s = stateRef.current;
    s.ballX = W / 2;
    s.ballY = H / 2;
    const speed = 360;
    const angle = (Math.random() - 0.5) * 0.7;
    s.vx = Math.cos(angle) * speed * dir;
    s.vy = Math.sin(angle) * speed;
    s.spin = 0;
    s.rally = 0;
  }

  function startMatch(selectedMode: Mode = mode) {
    const s = stateRef.current;
    s.p1Y = H / 2 - PADDLE_H / 2;
    s.p2Y = H / 2 - PADDLE_H / 2;
    s.left = 0;
    s.right = 0;
    s.rally = 0;
    s.bestRally = 0;
    s.startedAt = Date.now();
    resetBall(Math.random() < 0.5 ? 1 : -1);
    setScores({ left: 0, right: 0 });
    setRallyBest(0);
    setWinner('');
    setMode(selectedMode);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  useEffect(() => {
    if (isUniversalMp && multiplayer) {
      startMatch('online');
    }
  }, [isUniversalMp, multiplayer?.roomCode, multiplayer?.matchSeed]);

  // Subscribe to Universal Multiplayer Ping Pong frames
  useEffect(() => {
    if (!isUniversalMp || !multiplayer) return;
    const unsub = multiplayer.subscribeGameEvents((_from, _slot, raw) => {
      const ev = raw as Record<string, unknown>;
      if (!ev || typeof ev !== 'object') return;
      if (ev.kind === 'pong_state') {
        const s = stateRef.current;
        if (slotRef.current === 1) {
          s.p2Y = Number(ev.pY ?? s.p2Y);
        } else {
          s.p1Y = Number(ev.pY ?? s.p1Y);
          if (typeof ev.ballX === 'number') {
            s.ballX = ev.ballX;
            s.ballY = Number(ev.ballY ?? s.ballY);
            const prevL = s.left;
            const prevR = s.right;
            s.left = Number(ev.left ?? s.left);
            s.right = Number(ev.right ?? s.right);
            if (s.left !== prevL || s.right !== prevR) {
              setScores({ left: s.left, right: s.right });
              arcadeAudio.playPongPoint(s.right > prevR);
            }
          }
        }
      } else if (ev.kind === 'pong_over') {
        setWinner(String(ev.winner || 'Opponent'));
        setPhase('over');
        if (Number(ev.winnerSlot) === slotRef.current) arcadeAudio.playWin();
        else arcadeAudio.playGameOver();
      } else if (ev.kind === 'pong_rematch') {
        startMatch('online');
      }
    });
    return () => unsub();
  }, [isUniversalMp, multiplayer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'w', 'W', 's', 'S'].includes(e.key)) {
        if (phase === 'playing') e.preventDefault();
        stateRef.current.keys.add(e.key.toLowerCase());
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      stateRef.current.keys.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();
    let netSyncAccum = 0;

    const aiSpeed = difficulty === 'easy' ? 235 : difficulty === 'medium' ? 355 : 490;
    const aiJitter = difficulty === 'easy' ? 28 : difficulty === 'medium' ? 10 : 0;

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = stateRef.current;
      const paddleSpeed = 460;

      const prevP1 = s.p1Y;
      const prevP2 = s.p2Y;

      const moveUp1 = s.keys.has('w') || (mode !== 'local2p' && s.keys.has('arrowup'));
      const moveDown1 = s.keys.has('s') || (mode !== 'local2p' && s.keys.has('arrowdown'));

      if (mode === 'online' && slotRef.current === 2) {
        if (s.pointerY !== null) {
          s.p2Y += (s.pointerY - PADDLE_H / 2 - s.p2Y) * Math.min(1, dt * 16);
        } else {
          if (moveUp1) s.p2Y -= paddleSpeed * dt;
          if (moveDown1) s.p2Y += paddleSpeed * dt;
        }
      } else {
        if (s.pointerY !== null && mode !== 'local2p') {
          s.p1Y += (s.pointerY - PADDLE_H / 2 - s.p1Y) * Math.min(1, dt * 16);
        } else {
          if (moveUp1) s.p1Y -= paddleSpeed * dt;
          if (moveDown1) s.p1Y += paddleSpeed * dt;
        }
      }

      if (mode === 'local2p') {
        if (s.keys.has('arrowup')) s.p2Y -= paddleSpeed * dt;
        if (s.keys.has('arrowdown')) s.p2Y += paddleSpeed * dt;
      } else if (mode === 'ai') {
        const targetCenter = s.vx > 0 ? s.ballY + Math.sin(now * 0.004) * aiJitter : H / 2;
        const p2Center = s.p2Y + PADDLE_H / 2;
        const diff = targetCenter - p2Center;
        if (Math.abs(diff) > 6) {
          s.p2Y += Math.sign(diff) * Math.min(Math.abs(diff), aiSpeed * dt);
        }
      }

      s.p1Y = Math.max(12, Math.min(H - PADDLE_H - 12, s.p1Y));
      s.p2Y = Math.max(12, Math.min(H - PADDLE_H - 12, s.p2Y));
      s.p1Vel = (s.p1Y - prevP1) / Math.max(0.001, dt);
      s.p2Vel = (s.p2Y - prevP2) / Math.max(0.001, dt);

      const isAuthority = mode !== 'online' || slotRef.current === 1;
      if (isAuthority) {
        s.vy += s.spin * dt * 180;
        s.ballX += s.vx * dt;
        s.ballY += s.vy * dt;

        if (s.ballY - BALL_R < 10) {
          s.ballY = 10 + BALL_R;
          s.vy = Math.abs(s.vy);
          arcadeAudio.playPongWall();
        } else if (s.ballY + BALL_R > H - 10) {
          s.ballY = H - 10 - BALL_R;
          s.vy = -Math.abs(s.vy);
          arcadeAudio.playPongWall();
        }

        const p1X = 28;
        if (
          s.vx < 0 &&
          s.ballX - BALL_R <= p1X + PADDLE_W &&
          s.ballX + BALL_R >= p1X &&
          s.ballY + BALL_R >= s.p1Y &&
          s.ballY - BALL_R <= s.p1Y + PADDLE_H
        ) {
          s.ballX = p1X + PADDLE_W + BALL_R;
          const rel = (s.ballY - (s.p1Y + PADDLE_H / 2)) / (PADDLE_H / 2);
          const speed = Math.min(780, Math.hypot(s.vx, s.vy) * 1.05 + 12);
          const angle = rel * 0.85;
          s.vx = Math.cos(angle) * speed;
          s.vy = Math.sin(angle) * speed + s.p1Vel * 0.22;
          s.spin = Math.max(-1.4, Math.min(1.4, s.p1Vel * 0.003));
          s.rally += 1;
          if (s.rally > s.bestRally) {
            s.bestRally = s.rally;
            setRallyBest(s.bestRally);
          }
          arcadeAudio.playPongPaddle(s.spin);
        }

        const p2X = W - 28 - PADDLE_W;
        if (
          s.vx > 0 &&
          s.ballX + BALL_R >= p2X &&
          s.ballX - BALL_R <= p2X + PADDLE_W &&
          s.ballY + BALL_R >= s.p2Y &&
          s.ballY - BALL_R <= s.p2Y + PADDLE_H
        ) {
          s.ballX = p2X - BALL_R;
          const rel = (s.ballY - (s.p2Y + PADDLE_H / 2)) / (PADDLE_H / 2);
          const speed = Math.min(780, Math.hypot(s.vx, s.vy) * 1.05 + 12);
          const angle = rel * 0.85;
          s.vx = -Math.cos(angle) * speed;
          s.vy = Math.sin(angle) * speed + s.p2Vel * 0.22;
          s.spin = Math.max(-1.4, Math.min(1.4, s.p2Vel * 0.003));
          s.rally += 1;
          if (s.rally > s.bestRally) {
            s.bestRally = s.rally;
            setRallyBest(s.bestRally);
          }
          arcadeAudio.playPongPaddle(s.spin);
        }

        if (s.ballX < -20) {
          s.right += 1;
          setScores({ left: s.left, right: s.right });
          arcadeAudio.playPongPoint(false);
          if (s.right >= WIN_SCORE) {
            const winName =
              mode === 'online'
                ? multiplayer?.opponent?.username || 'Player 2'
                : mode === 'ai'
                  ? `NEXUS ${difficulty.toUpperCase()} AI`
                  : 'Player 2';
            setWinner(winName);
            setPhase('over');
            arcadeAudio.playGameOver();
            onScoreSubmit?.(s.left * 100 + s.bestRally * 15, Date.now() - s.startedAt);
            if (mode === 'online' && multiplayer) {
              multiplayer.sendGameEvent({ kind: 'pong_over', winner: winName, winnerSlot: 2 });
              multiplayer.reportMatchResult('loss');
            }
            return;
          }
          resetBall(1);
        } else if (s.ballX > W + 20) {
          s.left += 1;
          setScores({ left: s.left, right: s.right });
          arcadeAudio.playPongPoint(true);
          if (s.left >= WIN_SCORE) {
            const winName = mode === 'online' ? 'You' : 'Player 1';
            setWinner(winName);
            setPhase('over');
            arcadeAudio.playWin();
            const bonus = difficulty === 'hard' ? 400 : difficulty === 'medium' ? 250 : 150;
            onScoreSubmit?.(s.left * 120 + s.bestRally * 20 + bonus, Date.now() - s.startedAt);
            if (mode === 'online' && multiplayer) {
              multiplayer.sendGameEvent({ kind: 'pong_over', winner: 'Player 1', winnerSlot: 1 });
              multiplayer.reportMatchResult('win');
            }
            return;
          }
          resetBall(-1);
        }
      }

      if (mode === 'online' && multiplayer) {
        netSyncAccum += dt;
        if (netSyncAccum >= 0.028) {
          netSyncAccum = 0;
          multiplayer.sendGameEvent(
            slotRef.current === 1
              ? {
                  kind: 'pong_state',
                  pY: s.p1Y,
                  ballX: s.ballX,
                  ballY: s.ballY,
                  left: s.left,
                  right: s.right,
                }
              : {
                  kind: 'pong_state',
                  pY: s.p2Y,
                }
          );
        }
      }

      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0E2439';
        ctx.fillRect(0, 0, W, H);

        ctx.fillStyle = '#133654';
        ctx.fillRect(14, 10, W - 28, H - 20);
        ctx.strokeStyle = '#93C5FD';
        ctx.lineWidth = 3;
        ctx.strokeRect(14, 10, W - 28, H - 20);

        ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.moveTo(W / 2, 10);
        ctx.lineTo(W / 2, H - 10);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = 'rgba(147, 197, 253, 0.18)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(14, H / 2);
        ctx.lineTo(W - 14, H / 2);
        ctx.stroke();

        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.roundRect(28, s.p1Y, PADDLE_W, PADDLE_H, 6);
        ctx.fill();

        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.roundRect(W - 28 - PADDLE_W, s.p2Y, PADDLE_W, PADDLE_H, 6);
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.beginPath();
        ctx.arc(s.ballX, s.ballY, BALL_R + 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(s.ballX, s.ballY, BALL_R, 0, Math.PI * 2);
        ctx.fill();
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, difficulty, mode, multiplayer, onScoreSubmit]);

  function handlePointerMove(clientY: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaledY = ((clientY - rect.top) / rect.height) * H;
    stateRef.current.pointerY = scaledY;
  }

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      <div className="flex flex-wrap items-center justify-between gap-4 w-full max-w-[800px] rounded-xl border border-white/10 bg-[#111827] px-4 py-2.5 text-sm">
        <div className="flex items-center gap-4">
          <span className="font-semibold text-sky-400 tabular-nums">
            {mode === 'online' && slotRef.current === 1 ? 'You' : 'P1'}: {scores.left}
          </span>
          <span className="text-slate-500">/</span>
          <span className="font-semibold text-amber-400 tabular-nums">
            {mode === 'ai'
              ? 'AI'
              : mode === 'online' && slotRef.current === 2
                ? 'You'
                : multiplayer?.opponent?.username || 'P2'}
            : {scores.right}
          </span>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-300 tabular-nums">
          <span>Target: {WIN_SCORE} pts</span>
          <span>Best Rally: {rallyBest}</span>
        </div>
        {phase === 'playing' && !isUniversalMp && (
          <button
            type="button"
            onClick={() => startMatch(mode)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/10 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restart</span>
          </button>
        )}
      </div>

      <div className="relative w-full max-w-[800px] aspect-[5/3] rounded-xl overflow-hidden border border-white/10 bg-[#0E2439] shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onMouseMove={(e) => handlePointerMove(e.clientY)}
          onMouseLeave={() => {
            stateRef.current.pointerY = null;
          }}
          onTouchMove={(e) => {
            if (e.touches[0]) handlePointerMove(e.touches[0].clientY);
          }}
          onTouchStart={(e) => {
            if (e.touches[0]) handlePointerMove(e.touches[0].clientY);
          }}
          className="h-full w-full block touch-none cursor-none"
        />

        {phase === 'menu' && !isUniversalMp && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">NEXUS Ping Pong</h3>
            <p className="mt-1 text-xs text-slate-400 max-w-md">
              Slice across the ball for spin. First to 7 points wins. Use the Multiplayer panel above to play online with friends or public matchmaking.
            </p>

            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {(['easy', 'medium', 'hard'] as Difficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize border transition-colors ${
                    difficulty === d
                      ? 'border-sky-400 bg-sky-500/20 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:text-white'
                  }`}
                >
                  {d} AI
                </button>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => startMatch('ai')}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
              >
                <Cpu className="h-4 w-4" />
                <span>Play vs AI</span>
              </button>
              <button
                type="button"
                onClick={() => startMatch('local2p')}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
              >
                <Users className="h-4 w-4" />
                <span>2P Local (W/S vs Arrows)</span>
              </button>
            </div>
          </div>
        )}

        {phase === 'over' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">Match Complete</p>
            <h3 className="mt-1 font-display text-2xl font-bold text-white">{winner} Wins!</h3>
            <p className="mt-2 text-sm text-slate-300 tabular-nums">
              Final Score: {scores.left} — {scores.right} · Longest Rally: {rallyBest} hits
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => {
                  if (mode === 'online' && multiplayer) {
                    multiplayer.sendGameEvent({ kind: 'pong_rematch' });
                    startMatch('online');
                  } else {
                    startMatch(mode);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
              >
                <Play className="h-4 w-4" />
                <span>{mode === 'online' ? 'Rematch' : 'Play Again'}</span>
              </button>
              {!isUniversalMp && (
                <button
                  type="button"
                  onClick={() => setPhase('menu')}
                  className="rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
                >
                  Menu
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
