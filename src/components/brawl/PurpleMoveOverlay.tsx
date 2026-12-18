import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { Color, Move } from '../../../shared/chessRules';
import type {
  BrawlHighlightMode,
  BrawlOverlayConfig,
  BrawlScanPhase,
} from '../../types/brawl';

export interface SquareCoord {
  r: number;
  c: number;
}

export interface MoveTrajectory {
  origin: SquareCoord;
  intermediates: SquareCoord[];
  destination: SquareCoord;
  isKnightJump: boolean;
}

export function computeMoveTrajectory(move: Pick<Move, 'fr' | 'fc' | 'tr' | 'tc'>): MoveTrajectory {
  const dr = move.tr - move.fr;
  const dc = move.tc - move.fc;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);
  const intermediates: SquareCoord[] = [];
  const isKnightJump = (absR === 2 && absC === 1) || (absR === 1 && absC === 2);

  if (isKnightJump) {
    if (absR === 2) {
      const stepR = Math.sign(dr);
      intermediates.push({ r: move.fr + stepR, c: move.fc });
      intermediates.push({ r: move.tr, c: move.fc });
    } else {
      const stepC = Math.sign(dc);
      intermediates.push({ r: move.fr, c: move.fc + stepC });
      intermediates.push({ r: move.fr, c: move.tc });
    }
  } else if (dr === 0 || dc === 0 || absR === absC) {
    const steps = Math.max(absR, absC);
    const stepR = Math.sign(dr);
    const stepC = Math.sign(dc);
    for (let i = 1; i < steps; i++) {
      intermediates.push({ r: move.fr + stepR * i, c: move.fc + stepC * i });
    }
  }

  return {
    origin: { r: move.fr, c: move.fc },
    intermediates,
    destination: { r: move.tr, c: move.tc },
    isKnightJump,
  };
}

interface PurpleMoveOverlayProps {
  move: Move | null;
  orientation: Color;
  config: BrawlOverlayConfig;
  highlightMode?: BrawlHighlightMode;
}

/**
 * 3-Layer Purple Move Visualization:
 * 1. DARK PURPLE — EXACT POSITION (starting square occupied by the piece)
 * 2. LIGHT PURPLE — TRAVELLED PATH (subtle animated light-purple trail connecting start & destination)
 * 3. PURPLE GLOW — SUGGESTED MOVE (luminous animated purple glow on destination square)
 */
export function PurpleMoveOverlay({
  move,
  orientation,
  config,
  highlightMode = 'best_move',
}: PurpleMoveOverlayProps) {
  const uid = useId().replace(/:/g, '');
  if (!move || !config.enabled || highlightMode === 'none') return null;

  const trajectory = computeMoveTrajectory(move);
  const mapSq = (r: number, c: number) => ({
    x: (orientation === 'w' ? c : 7 - c) * 100,
    y: (orientation === 'w' ? r : 7 - r) * 100,
  });

  const originPos = mapSq(trajectory.origin.r, trajectory.origin.c);
  const destPos = mapSq(trajectory.destination.r, trajectory.destination.c);
  const originCenter = { x: originPos.x + 50, y: originPos.y + 50 };
  const destCenter = { x: destPos.x + 50, y: destPos.y + 50 };

  const dx = destCenter.x - originCenter.x;
  const dy = destCenter.y - originCenter.y;
  const len = Math.hypot(dx, dy) || 1;
  const trailEndX = destCenter.x - (dx / len) * 18;
  const trailEndY = destCenter.y - (dy / len) * 18;

  // For knights, trace a smooth curved path through the L-elbow so the trail reads cleanly
  let trailPathD = `M ${originCenter.x} ${originCenter.y} L ${trailEndX} ${trailEndY}`;
  if (trajectory.isKnightJump && trajectory.intermediates.length === 2) {
    const corner = mapSq(trajectory.intermediates[1].r, trajectory.intermediates[1].c);
    const cornerCenter = { x: corner.x + 50, y: corner.y + 50 };
    trailPathD = `M ${originCenter.x} ${originCenter.y} Q ${cornerCenter.x} ${cornerCenter.y} ${trailEndX} ${trailEndY}`;
  }

  const intensity = config.purpleIntensity;
  const darkFillAlpha = Math.min(0.76, 0.56 * intensity);
  const pathAlpha = Math.min(0.42, 0.24 * intensity);
  const glowAlpha = Math.min(0.72, 0.5 * intensity);

  const darkOriginId = `brawl-dark-${uid}`;
  const lightTrailId = `brawl-trail-${uid}`;
  const destGlowId = `brawl-glow-${uid}`;
  const bloomId = `brawl-bloom-${uid}`;
  const arrowId = `brawl-head-${uid}`;

  return (
    <svg
      viewBox="0 0 800 800"
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{
        opacity: config.opacity,
        filter: `brightness(${config.brightness})`,
      }}
      className="pointer-events-none absolute inset-0 z-20 h-full w-full select-none"
    >
      <defs>
        {/* 1. Dark Purple Exact Position Fill */}
        <linearGradient id={darkOriginId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#3B0764" stopOpacity={darkFillAlpha} />
          <stop offset="100%" stopColor="#581C87" stopOpacity={darkFillAlpha * 0.92} />
        </linearGradient>

        {/* 2. Light Purple Travelled Path Gradient */}
        <linearGradient id={lightTrailId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#D8B4FE" stopOpacity="0.65" />
          <stop offset="50%" stopColor="#E9D5FF" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#F3E8FF" stopOpacity="0.98" />
        </linearGradient>

        {/* 3. Purple Glow Suggested Move Destination */}
        <radialGradient id={destGlowId} cx="50%" cy="50%" r="62%">
          <stop offset="0%" stopColor="#F3E8FF" stopOpacity={Math.min(0.86, glowAlpha + 0.24)} />
          <stop offset="48%" stopColor="#C084FC" stopOpacity={glowAlpha} />
          <stop offset="100%" stopColor="#7E22CE" stopOpacity={glowAlpha * 0.42} />
        </radialGradient>

        <filter id={bloomId} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="6.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>

        <marker
          id={arrowId}
          markerWidth="4.2"
          markerHeight="4.2"
          refX="2.3"
          refY="2.1"
          orient="auto"
        >
          <path d="M0,0.4 L3.8,2.1 L0,3.8 Z" fill="#F3E8FF" />
        </marker>
      </defs>

      {/* LAYER 1: LIGHT PURPLE — TRAVELLED PATH (intermediate steps + animated trail) */}
      {trajectory.intermediates.map((sq, idx) => {
        const pos = mapSq(sq.r, sq.c);
        const progress = (idx + 1) / (trajectory.intermediates.length + 1);
        const stepAlpha = Math.max(0.1, pathAlpha * (0.55 + 0.45 * progress));
        const fillAlpha = trajectory.isKnightJump ? stepAlpha * 0.52 : stepAlpha;
        return (
          <g key={`trail-sq-${sq.r}-${sq.c}`}>
            <rect
              x={pos.x + 8}
              y={pos.y + 8}
              width="84"
              height="84"
              rx="14"
              fill={`rgba(233, 213, 255, ${fillAlpha})`}
              stroke={`rgba(233, 213, 255, ${Math.min(0.62, fillAlpha * 1.35)})`}
              strokeWidth="1.8"
            />
            <circle
              cx={pos.x + 50}
              cy={pos.y + 50}
              r={trajectory.isKnightJump ? '5.5' : '7.5'}
              fill={`rgba(243, 232, 255, ${Math.min(0.85, fillAlpha + 0.35)})`}
            />
          </g>
        );
      })}

      {/* Soft light-purple underglow along path */}
      <path
        d={trailPathD}
        fill="none"
        stroke="rgba(216, 180, 254, 0.3)"
        strokeWidth="15"
        strokeLinecap="round"
      />

      {/* Animated light-purple dashed trail */}
      <path
        d={trailPathD}
        fill="none"
        stroke={`url(#${lightTrailId})`}
        strokeWidth="7.5"
        strokeLinecap="round"
        strokeDasharray="12 10"
        markerEnd={`url(#${arrowId})`}
        className="brawl-trail-flow"
      />

      {/* LAYER 2: DARK PURPLE — EXACT POSITION (starting square occupied by the piece) */}
      <g>
        <rect
          x={originPos.x + 2}
          y={originPos.y + 2}
          width="96"
          height="96"
          rx="10"
          fill={`url(#${darkOriginId})`}
          stroke="#9333EA"
          strokeWidth="4"
        />
        {/* Crisp dark-purple corner reticles for exact piece lock */}
        <path
          d={`M ${originPos.x + 9} ${originPos.y + 24} V ${originPos.y + 9} H ${originPos.x + 24}
              M ${originPos.x + 76} ${originPos.y + 9} H ${originPos.x + 91} V ${originPos.y + 24}
              M ${originPos.x + 9} ${originPos.y + 76} V ${originPos.y + 91} H ${originPos.x + 24}
              M ${originPos.x + 76} ${originPos.y + 91} H ${originPos.x + 91} V ${originPos.y + 76}`}
          fill="none"
          stroke="#C084FC"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>

      {/* LAYER 3: PURPLE GLOW — SUGGESTED MOVE (luminous destination halo) */}
      <g filter={`url(#${bloomId})`} className="brawl-dest-pulse">
        <rect
          x={destPos.x + 1}
          y={destPos.y + 1}
          width="98"
          height="98"
          rx="12"
          fill={`url(#${destGlowId})`}
          stroke="#E9D5FF"
          strokeWidth="4"
        />
        <rect
          x={destPos.x + 10}
          y={destPos.y + 10}
          width="80"
          height="80"
          rx="9"
          fill="none"
          stroke="rgba(243, 232, 255, 0.72)"
          strokeWidth="1.8"
        />
      </g>
    </svg>
  );
}

interface FloatingDetectedBoardOverlayProps {
  boardElement?: HTMLElement | null;
  rect: { left: number; top: number; width: number; height: number } | null;
  phase: BrawlScanPhase;
  justConfirmed?: boolean;
  move: Move | null;
  orientation: Color;
  config: BrawlOverlayConfig;
  highlightMode?: BrawlHighlightMode;
  authorized: boolean;
}

export function FloatingDetectedBoardOverlay({
  boardElement = null,
  rect,
  phase,
  justConfirmed = false,
  move,
  orientation,
  config,
  highlightMode = 'best_move',
  authorized,
}: FloatingDetectedBoardOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scanBeamId = useId().replace(/:/g, '');
  const fallbackRectRef = useRef(rect);
  fallbackRectRef.current = rect;

  const shouldRender = Boolean(authorized && config.enabled && (boardElement || (rect && rect.width >= 120 && rect.height >= 120)));

  const applyLiveGeometry = () => {
    const el = containerRef.current;
    if (!el) return;
    const liveRect =
      boardElement && boardElement.isConnected
        ? boardElement.getBoundingClientRect()
        : fallbackRectRef.current;

    if (!liveRect || liveRect.width < 120 || liveRect.height < 120) {
      el.style.opacity = '0';
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = liveRect.left;
    const top = liveRect.top;
    const width = liveRect.width;
    const height = liveRect.height;

    if (left + width <= 0 || top + height <= 0 || left >= vw || top >= vh) {
      el.style.opacity = '0';
      return;
    }

    el.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.opacity = '1';
  };

  useLayoutEffect(() => {
    if (!shouldRender) return;
    applyLiveGeometry();
  });

  useEffect(() => {
    if (!shouldRender) return;

    let rafId: number | null = null;
    let burstUntil = 0;

    const tick = (now: number) => {
      rafId = null;
      applyLiveGeometry();
      if (now < burstUntil) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const scheduleSync = (burstMs = 160) => {
      burstUntil = Math.max(burstUntil, performance.now() + burstMs);
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    applyLiveGeometry();

    let resizeObs: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => scheduleSync(120));
      if (boardElement && boardElement.isConnected) {
        resizeObs.observe(boardElement);
      }
      resizeObs.observe(document.documentElement);
    }

    let attrObs: MutationObserver | null = null;
    if (boardElement && boardElement.isConnected && typeof MutationObserver !== 'undefined') {
      attrObs = new MutationObserver(() => scheduleSync(100));
      attrObs.observe(boardElement, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      });
    }

    const onScrollOrResize = () => scheduleSync(180);
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onScrollOrResize, { passive: true });
    window.visualViewport?.addEventListener('scroll', onScrollOrResize, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      attrObs?.disconnect();
      window.removeEventListener('scroll', onScrollOrResize, { capture: true });
      window.removeEventListener('resize', onScrollOrResize);
      window.visualViewport?.removeEventListener('resize', onScrollOrResize);
      window.visualViewport?.removeEventListener('scroll', onScrollOrResize);
    };
  }, [shouldRender, boardElement]);

  if (!shouldRender) return null;

  const initialRect =
    boardElement && boardElement.isConnected
      ? boardElement.getBoundingClientRect()
      : rect;

  return (
    <div
      ref={containerRef}
      data-brawl-internal="true"
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        transform: initialRect ? `translate3d(${initialRect.left}px, ${initialRect.top}px, 0)` : 'translate3d(0, 0, 0)',
        width: initialRect ? `${initialRect.width}px` : '0px',
        height: initialRect ? `${initialRect.height}px` : '0px',
        zIndex: 42,
        willChange: 'transform',
      }}
      className="pointer-events-none select-none"
    >
      {/* Visual Scanning Animation directly over the real board */}
      {phase === 'scanning' && (
        <svg viewBox="0 0 800 800" preserveAspectRatio="none" className="h-full w-full">
          <defs>
            <linearGradient id={`brawl-scan-${scanBeamId}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#7C3AED" stopOpacity="0" />
              <stop offset="45%" stopColor="#C084FC" stopOpacity="0.4" />
              <stop offset="50%" stopColor="#F3E8FF" stopOpacity="0.88" />
              <stop offset="55%" stopColor="#A855F7" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect
            x="2"
            y="2"
            width="796"
            height="796"
            fill="rgba(124, 58, 237, 0.1)"
            stroke="#A855F7"
            strokeWidth="4.5"
          />
          {[1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <g key={`grid-${idx}`}>
              <line
                x1={idx * 100}
                y1="0"
                x2={idx * 100}
                y2="800"
                stroke="rgba(192, 132, 252, 0.3)"
                strokeWidth="1.5"
              />
              <line
                x1="0"
                y1={idx * 100}
                x2="800"
                y2={idx * 100}
                stroke="rgba(192, 132, 252, 0.3)"
                strokeWidth="1.5"
              />
            </g>
          ))}
          <path
            d="M10 74 V10 H74 M726 10 H790 V74 M10 726 V790 H74 M726 790 H790 V726"
            fill="none"
            stroke="#E9D5FF"
            strokeWidth="6.5"
            strokeLinecap="round"
          />
          <rect x="0" y="0" width="800" height="92" fill={`url(#brawl-scan-${scanBeamId})`}>
            <animate attributeName="y" values="-92;784;-92" dur="1.15s" repeatCount="indefinite" />
          </rect>
        </svg>
      )}

      {/* Subtle confirmation lock-on pulse when board is detected */}
      {justConfirmed && phase === 'ready' && (
        <svg viewBox="0 0 800 800" preserveAspectRatio="none" className="brawl-confirm-flash absolute inset-0 h-full w-full">
          <rect
            x="4"
            y="4"
            width="792"
            height="792"
            rx="10"
            fill="rgba(168, 85, 247, 0.14)"
            stroke="#E9D5FF"
            strokeWidth="6"
          />
        </svg>
      )}

      {/* 3-Layer Purple Move Visualization locked to real board squares */}
      {phase === 'ready' && move && (
        <PurpleMoveOverlay
          move={move}
          orientation={orientation}
          config={config}
          highlightMode={highlightMode}
        />
      )}
    </div>
  );
}
