import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Users, Cpu } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import type { PlayableGameProps } from './GameProps';

type Difficulty = 'easy' | 'medium' | 'hard';
type Mode = 'ai' | 'local2p' | 'online';
type Phase = 'menu' | 'playing' | 'over';

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

const W = 800;
const H = 480;
const PADDLE_W = 14;
const PADDLE_H = 88;
const BALL_R = 9;
const WIN_SCORE = 7;

export function NexusPingPong({ onScoreSubmit, multiplayer, paused = false }: PlayableGameProps) {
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
  const pausedRef = useRef(paused);
  pausedRef.current = !isUniversalMp && paused;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;

  const stateRef = useRef({
    p1Y: H / 2 - PADDLE_H / 2,
    p2Y: H / 2 - PADDLE_H / 2,
    p1Vel: 0,
    p2Vel: 0,
    p1Flash: 0,
    p2Flash: 0,
    ballX: W / 2,
    ballY: H / 2,
    vx: 360,
    vy: 140,
    spin: 0,
    left: 0,
    right: 0,
    rally: 0,
    bestRally: 0,
    trail: [] as Array<{ x: number; y: number }>,
    sparks: [] as Spark[],
    keys: new Set<string>(),
    pointerY: null as number | null,
    startedAt: Date.now(),
  });

  function spawnSparks(x: number, y: number, dirX: number, color: string, count = 12) {
    const s = stateRef.current;
    for (let i = 0; i < count; i++) {
      const ang = (Math.random() - 0.5) * 1.9 + (dirX > 0 ? 0 : Math.PI);
      const spd = 90 + Math.random() * 210;
      s.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.32 + Math.random() * 0.18,
        maxLife: 0.5,
        color,
      });
    }
  }

  function resetBall(dir: 1 | -1) {
    const s = stateRef.current;
    s.ballX = W / 2;
    s.ballY = H / 2;
    const speed = 370;
    const angle = (Math.random() - 0.5) * 0.68;
    s.vx = Math.cos(angle) * speed * dir;
    s.vy = Math.sin(angle) * speed;
    s.spin = 0;
    s.rally = 0;
    s.trail = [];
  }

  function startMatch(selectedMode: Mode = mode) {
    const s = stateRef.current;
    s.p1Y = H / 2 - PADDLE_H / 2;
    s.p2Y = H / 2 - PADDLE_H / 2;
    s.p1Flash = 0;
    s.p2Flash = 0;
    s.left = 0;
    s.right = 0;
    s.rally = 0;
    s.bestRally = 0;
    s.sparks = [];
    s.startedAt = Date.now();
    resetBall(Math.random() < 0.5 ? 1 : -1);
    setScores({ left: 0, right: 0 });
    setRallyBest(0);
    setWinner('');
    setMode(selectedMode);
    setPhase('playing');
    arcadeAudio.playClick();
  }

  const [rematchRequested, setRematchRequested] = useState(false);

  useEffect(() => {
    if (isUniversalMp && multiplayer) {
      startMatch('online');
      setRematchRequested(false);
      const snap = multiplayer.latestState as Record<string, unknown> | null | undefined;
      if (snap && snap.kind === 'pong_snapshot' && snap.seed === multiplayer.matchSeed) {
        const s = stateRef.current;
        s.left = Number(snap.left ?? 0);
        s.right = Number(snap.right ?? 0);
        s.bestRally = Number(snap.bestRally ?? 0);
        setScores({ left: s.left, right: s.right });
        setRallyBest(s.bestRally);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUniversalMp, multiplayer?.roomCode, multiplayer?.matchSeed]);

  // Subscribe to Universal Multiplayer Ping Pong frames
  useEffect(() => {
    const mp = multiplayerRef.current;
    if (!isUniversalMp || !mp) return;
    const unsub = mp.subscribeGameEvents((_from, _slot, raw) => {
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
            if (typeof ev.vx === 'number') s.vx = ev.vx;
            if (typeof ev.vy === 'number') s.vy = ev.vy;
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
        const s = stateRef.current;
        if (typeof ev.left === 'number' && typeof ev.right === 'number') {
          s.left = ev.left;
          s.right = ev.right;
          setScores({ left: s.left, right: s.right });
        }
        const bestR = typeof ev.bestRally === 'number' ? ev.bestRally : s.bestRally;
        const winSlot = Number(ev.winnerSlot);
        const iWon = winSlot === slotRef.current;
        setWinner(iWon ? 'You' : multiplayerRef.current?.opponent?.username || String(ev.winner || 'Opponent'));
        setPhase('over');
        if (iWon) {
          arcadeAudio.playWin();
          onScoreSubmitRef.current?.((slotRef.current === 2 ? s.right : s.left) * 120 + bestR * 20 + 250, Date.now() - s.startedAt);
        } else {
          arcadeAudio.playGameOver();
          onScoreSubmitRef.current?.((slotRef.current === 2 ? s.right : s.left) * 100 + bestR * 15, Date.now() - s.startedAt);
        }
      }
    });
    return () => unsub();
  }, [isUniversalMp, multiplayer?.roomCode, multiplayer?.matchSeed]);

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
    const onBlur = () => {
      stateRef.current.keys.clear();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();
    let netSyncAccum = 0;

    const aiSpeed = difficulty === 'easy' ? 245 : difficulty === 'medium' ? 375 : 510;
    const aiJitter = difficulty === 'easy' ? 28 : difficulty === 'medium' ? 10 : 0;

    const drawFrame = () => {
      const s = stateRef.current;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;

      // Outer cabinet backdrop
      ctx.fillStyle = '#071322';
      ctx.fillRect(0, 0, W, H);

      // Polished table surface gradient
      const tableGrad = ctx.createLinearGradient(0, 12, 0, H - 12);
      tableGrad.addColorStop(0, '#0F3051');
      tableGrad.addColorStop(0.5, '#15426B');
      tableGrad.addColorStop(1, '#0F2B47');
      ctx.fillStyle = tableGrad;
      ctx.beginPath();
      ctx.roundRect(14, 12, W - 28, H - 24, 10);
      ctx.fill();

      // Specular light sheen across center
      const sheen = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, 340);
      sheen.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
      sheen.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(14, 12, W - 28, H - 24);

      // White table borders & center service line
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(14, 12, W - 28, H - 24, 10);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(147, 197, 253, 0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(14, H / 2);
      ctx.lineTo(W - 14, H / 2);
      ctx.stroke();

      // Net line & posts
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(W / 2, 12);
      ctx.lineTo(W / 2, H - 12);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(W / 2 - 5, 6, 10, 10);
      ctx.fillRect(W / 2 - 5, H - 16, 10, 10);

      // Ball trail
      for (let i = 0; i < s.trail.length; i++) {
        const t = s.trail[i];
        const frac = (i + 1) / s.trail.length;
        ctx.fillStyle = `rgba(56, 189, 248, ${frac * 0.28})`;
        ctx.beginPath();
        ctx.arc(t.x, t.y, BALL_R * frac * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sparks
      for (const sp of s.sparks) {
        const a = Math.max(0, sp.life / sp.maxLife);
        ctx.fillStyle = sp.color;
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Left paddle (with shadow + flash highlight)
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.roundRect(30, s.p1Y + 4, PADDLE_W, PADDLE_H, 6);
      ctx.fill();

      const p1Grad = ctx.createLinearGradient(28, s.p1Y, 28 + PADDLE_W, s.p1Y);
      p1Grad.addColorStop(0, s.p1Flash > 0 ? '#E0F2FE' : '#0284C7');
      p1Grad.addColorStop(1, s.p1Flash > 0 ? '#FFFFFF' : '#38BDF8');
      ctx.fillStyle = p1Grad;
      ctx.beginPath();
      ctx.roundRect(28, s.p1Y, PADDLE_W, PADDLE_H, 6);
      ctx.fill();

      // Right paddle
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.roundRect(W - 28 - PADDLE_W + 2, s.p2Y + 4, PADDLE_W, PADDLE_H, 6);
      ctx.fill();

      const p2Grad = ctx.createLinearGradient(W - 28 - PADDLE_W, s.p2Y, W - 28, s.p2Y);
      p2Grad.addColorStop(0, s.p2Flash > 0 ? '#FFFFFF' : '#F59E0B');
      p2Grad.addColorStop(1, s.p2Flash > 0 ? '#FEF3C7' : '#D97706');
      ctx.fillStyle = p2Grad;
      ctx.beginPath();
      ctx.roundRect(W - 28 - PADDLE_W, s.p2Y, PADDLE_W, PADDLE_H, 6);
      ctx.fill();

      // Ball shadow & radial glow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.beginPath();
      ctx.ellipse(s.ballX + 4, s.ballY + 6, BALL_R, BALL_R * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();

      const glow = ctx.createRadialGradient(s.ballX, s.ballY, 2, s.ballX, s.ballY, BALL_R + 10);
      glow.addColorStop(0, 'rgba(255,255,255,0.55)');
      glow.addColorStop(1, 'rgba(56,189,248,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(s.ballX, s.ballY, BALL_R + 10, 0, Math.PI * 2);
      ctx.fill();

      // Crisp ball sphere
      const ballGrad = ctx.createRadialGradient(
        s.ballX - 3,
        s.ballY - 3,
        1,
        s.ballX,
        s.ballY,
        BALL_R
      );
      ballGrad.addColorStop(0, '#FFFFFF');
      ballGrad.addColorStop(1, '#E2E8F0');
      ctx.fillStyle = ballGrad;
      ctx.beginPath();
      ctx.arc(s.ballX, s.ballY, BALL_R, 0, Math.PI * 2);
      ctx.fill();
    };

    const loop = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;

      if (pausedRef.current) {
        drawFrame();
        raf = requestAnimationFrame(loop);
        return;
      }

      const s = stateRef.current;
      const paddleSpeed = 480;

      s.p1Flash = Math.max(0, s.p1Flash - dt * 5);
      s.p2Flash = Math.max(0, s.p2Flash - dt * 5);

      const prevP1 = s.p1Y;
      const prevP2 = s.p2Y;

      const moveUp1 = s.keys.has('w') || (mode !== 'local2p' && s.keys.has('arrowup'));
      const moveDown1 = s.keys.has('s') || (mode !== 'local2p' && s.keys.has('arrowdown'));

      if (mode === 'online' && slotRef.current === 2) {
        if (s.pointerY !== null) {
          s.p2Y += (s.pointerY - PADDLE_H / 2 - s.p2Y) * Math.min(1, dt * 18);
        } else {
          if (moveUp1) s.p2Y -= paddleSpeed * dt;
          if (moveDown1) s.p2Y += paddleSpeed * dt;
        }
      } else {
        if (s.pointerY !== null && mode !== 'local2p') {
          s.p1Y += (s.pointerY - PADDLE_H / 2 - s.p1Y) * Math.min(1, dt * 18);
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
        if (Math.abs(diff) > 5) {
          s.p2Y += Math.sign(diff) * Math.min(Math.abs(diff), aiSpeed * dt);
        }
      }

      s.p1Y = Math.max(16, Math.min(H - PADDLE_H - 16, s.p1Y));
      s.p2Y = Math.max(16, Math.min(H - PADDLE_H - 16, s.p2Y));
      s.p1Vel = (s.p1Y - prevP1) / Math.max(0.001, dt);
      s.p2Vel = (s.p2Y - prevP2) / Math.max(0.001, dt);

      // Update sparks
      for (const sp of s.sparks) {
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.life -= dt;
      }
      s.sparks = s.sparks.filter((sp) => sp.life > 0);

      const isAuthority = mode !== 'online' || slotRef.current === 1;
      if (isAuthority) {
        s.vy += s.spin * dt * 180;
        s.ballX += s.vx * dt;
        s.ballY += s.vy * dt;

        if (s.ballY - BALL_R < 12) {
          s.ballY = 12 + BALL_R;
          s.vy = Math.abs(s.vy);
          spawnSparks(s.ballX, 12, 0, '#93C5FD', 6);
          arcadeAudio.playPongWall();
        } else if (s.ballY + BALL_R > H - 12) {
          s.ballY = H - 12 - BALL_R;
          s.vy = -Math.abs(s.vy);
          spawnSparks(s.ballX, H - 12, 0, '#93C5FD', 6);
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
          const speed = Math.min(800, Math.hypot(s.vx, s.vy) * 1.05 + 14);
          const angle = rel * 0.85;
          s.vx = Math.cos(angle) * speed;
          s.vy = Math.sin(angle) * speed + s.p1Vel * 0.22;
          s.spin = Math.max(-1.4, Math.min(1.4, s.p1Vel * 0.003));
          s.p1Flash = 1;
          s.rally += 1;
          if (s.rally > s.bestRally) {
            s.bestRally = s.rally;
            setRallyBest(s.bestRally);
          }
          spawnSparks(s.ballX, s.ballY, 1, '#38BDF8', 12);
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
          const speed = Math.min(800, Math.hypot(s.vx, s.vy) * 1.05 + 14);
          const angle = rel * 0.85;
          s.vx = -Math.cos(angle) * speed;
          s.vy = Math.sin(angle) * speed + s.p2Vel * 0.22;
          s.spin = Math.max(-1.4, Math.min(1.4, s.p2Vel * 0.003));
          s.p2Flash = 1;
          s.rally += 1;
          if (s.rally > s.bestRally) {
            s.bestRally = s.rally;
            setRallyBest(s.bestRally);
          }
          spawnSparks(s.ballX, s.ballY, -1, '#F59E0B', 12);
          arcadeAudio.playPongPaddle(s.spin);
        }

        if (s.ballX < -20) {
          s.right += 1;
          setScores({ left: s.left, right: s.right });
          arcadeAudio.playPongPoint(false);
          const mp = multiplayerRef.current;
          if (mode === 'online' && mp) {
            mp.sendStateSnapshot({
              kind: 'pong_snapshot',
              seed: mp.matchSeed,
              left: s.left,
              right: s.right,
              bestRally: s.bestRally,
            });
          }
          if (s.right >= WIN_SCORE) {
            const winName =
              mode === 'online'
                ? mp?.opponent?.username || 'Player 2'
                : mode === 'ai'
                  ? `NEXUS ${difficulty.toUpperCase()} AI`
                  : 'Player 2';
            setWinner(winName);
            setPhase('over');
            arcadeAudio.playGameOver();
            onScoreSubmitRef.current?.(s.left * 100 + s.bestRally * 15, Date.now() - s.startedAt);
            if (mode === 'online' && mp) {
              mp.sendGameEvent({
                kind: 'pong_over',
                winner: winName,
                winnerSlot: 2,
                left: s.left,
                right: s.right,
                bestRally: s.bestRally,
              });
              mp.reportMatchResult('loss');
            }
            return;
          }
          resetBall(1);
        } else if (s.ballX > W + 20) {
          s.left += 1;
          setScores({ left: s.left, right: s.right });
          arcadeAudio.playPongPoint(true);
          const mp = multiplayerRef.current;
          if (mode === 'online' && mp) {
            mp.sendStateSnapshot({
              kind: 'pong_snapshot',
              seed: mp.matchSeed,
              left: s.left,
              right: s.right,
              bestRally: s.bestRally,
            });
          }
          if (s.left >= WIN_SCORE) {
            const winName = mode === 'online' ? 'You' : 'Player 1';
            setWinner(winName);
            setPhase('over');
            arcadeAudio.playWin();
            const bonus = difficulty === 'hard' ? 400 : difficulty === 'medium' ? 250 : 150;
            onScoreSubmitRef.current?.(s.left * 120 + s.bestRally * 20 + bonus, Date.now() - s.startedAt);
            if (mode === 'online' && mp) {
              mp.sendGameEvent({
                kind: 'pong_over',
                winner: 'Player 1',
                winnerSlot: 1,
                left: s.left,
                right: s.right,
                bestRally: s.bestRally,
              });
              mp.reportMatchResult('win');
            }
            return;
          }
          resetBall(-1);
        }
      } else {
        // Subtle velocity prediction between P1 sync frames in online slot 2
        s.ballX += s.vx * dt;
        s.ballY += s.vy * dt;
      }

      s.trail.push({ x: s.ballX, y: s.ballY });
      if (s.trail.length > 10) s.trail.shift();

      const mp = multiplayerRef.current;
      if (mode === 'online' && mp) {
        netSyncAccum += dt;
        if (netSyncAccum >= 0.025) {
          netSyncAccum = 0;
          mp.sendGameEvent(
            slotRef.current === 1
              ? {
                  kind: 'pong_state',
                  pY: s.p1Y,
                  ballX: s.ballX,
                  ballY: s.ballY,
                  vx: s.vx,
                  vy: s.vy,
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

      drawFrame();
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, difficulty, mode]);

  function handlePointerMove(clientY: number) {
    if (pausedRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.height) return;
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

      <div className="relative w-full max-w-[800px] aspect-[5/3] rounded-xl overflow-hidden border border-white/10 bg-[#071322] shadow-xl">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={(e) => handlePointerMove(e.clientY)}
          onPointerMove={(e) => handlePointerMove(e.clientY)}
          onPointerLeave={() => {
            stateRef.current.pointerY = null;
          }}
          className="h-full w-full block touch-none cursor-none"
        />

        {phase === 'menu' && !isUniversalMp && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D18]/90 p-6 text-center">
            <h3 className="font-display text-2xl font-bold text-white">NEXUS Ping Pong</h3>
            <p className="mt-1 text-xs text-slate-400 max-w-md">
              Move your mouse or use W/S & Arrow keys. Slice across the ball for curved spin shots! First to 7 points wins.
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
                disabled={mode === 'online' && rematchRequested}
                onClick={() => {
                  if (mode === 'online' && multiplayer) {
                    setRematchRequested(true);
                    multiplayer.requestRematch();
                  } else {
                    startMatch(mode);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                <Play className="h-4 w-4" />
                <span>
                  {mode === 'online' ? (rematchRequested ? 'Waiting for Opponent...' : 'Rematch') : 'Play Again'}
                </span>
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
