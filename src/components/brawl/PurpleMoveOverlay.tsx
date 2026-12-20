import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

/**
 * Pure geometry helper: computes the exact inner 8x8 square grid rectangle
 * (excluding CSS border & padding) and its visible intersection clipped by
 * all overflow ancestors and the viewport. Returns `null` if hidden or offscreen.
 */
export interface ComputedBoardOverlayBox {
  left: number;
  top: number;
  width: number;
  height: number;
  clipTop: number;
  clipRight: number;
  clipBottom: number;
  clipLeft: number;
}

function isElementStrictlyVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (typeof el.checkVisibility === 'function') {
    try {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        return false;
      }
    } catch {
      // Fallback to manual ancestor walk below
    }
  }

  let cur: HTMLElement | null = el;
  while (cur) {
    const style = window.getComputedStyle(cur);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      Number.parseFloat(style.opacity || '1') <= 0.01
    ) {
      return false;
    }
    cur = cur.parentElement;
  }
  return true;
}

export function measureBoardInnerGridBox(el: HTMLElement): ComputedBoardOverlayBox | null {
  if (!isElementStrictlyVisible(el)) return null;

  const rect = el.getBoundingClientRect();
  if (rect.width < 40 || rect.height < 40) return null;

  const style = window.getComputedStyle(el);
  const bl = Number.parseFloat(style.borderLeftWidth) || 0;
  const br = Number.parseFloat(style.borderRightWidth) || 0;
  const bt = Number.parseFloat(style.borderTopWidth) || 0;
  const bb = Number.parseFloat(style.borderBottomWidth) || 0;
  const pl = Number.parseFloat(style.paddingLeft) || 0;
  const pr = Number.parseFloat(style.paddingRight) || 0;
  const pt = Number.parseFloat(style.paddingTop) || 0;
  const pb = Number.parseFloat(style.paddingBottom) || 0;

  // Account for CSS transforms scaling the element vs its layout box
  const scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
  const scaleY = el.offsetHeight > 0 ? rect.height / el.offsetHeight : 1;

  const left = rect.left + (bl + pl) * scaleX;
  const top = rect.top + (bt + pt) * scaleY;
  const right = rect.right - (br + pr) * scaleX;
  const bottom = rect.bottom - (bb + pb) * scaleY;
  const width = right - left;
  const height = bottom - top;

  if (width < 40 || height < 40) return null;

  // Start clip bounds at the active visual viewport
  const vv = window.visualViewport;
  let visLeft = vv ? vv.offsetLeft : 0;
  let visTop = vv ? vv.offsetTop : 0;
  let visRight = vv ? vv.offsetLeft + vv.width : window.innerWidth;
  let visBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;

  // Intersect with every clipping ancestor so indicators never bleed out of scroll panes
  let parent = el.parentElement;
  while (parent && parent !== document.documentElement) {
    const ps = window.getComputedStyle(parent);
    const clipsX = ps.overflowX === 'hidden' || ps.overflowX === 'auto' || ps.overflowX === 'scroll' || ps.overflowX === 'clip';
    const clipsY = ps.overflowY === 'hidden' || ps.overflowY === 'auto' || ps.overflowY === 'scroll' || ps.overflowY === 'clip';
    if (clipsX || clipsY) {
      const prct = parent.getBoundingClientRect();
      if (clipsX) {
        visLeft = Math.max(visLeft, prct.left);
        visRight = Math.min(visRight, prct.right);
      }
      if (clipsY) {
        visTop = Math.max(visTop, prct.top);
        visBottom = Math.min(visBottom, prct.bottom);
      }
    }
    parent = parent.parentElement;
  }

  const interLeft = Math.max(left, visLeft);
  const interTop = Math.max(top, visTop);
  const interRight = Math.min(right, visRight);
  const interBottom = Math.min(bottom, visBottom);

  // Completely scrolled out of view or hidden behind clipping container
  if (interRight - interLeft < 4 || interBottom - interTop < 4) {
    return null;
  }

  return {
    left,
    top,
    width,
    height,
    clipTop: Math.max(0, interTop - top),
    clipRight: Math.max(0, right - interRight),
    clipBottom: Math.max(0, bottom - interBottom),
    clipLeft: Math.max(0, interLeft - left),
  };
}

function canPortalDirectlyIntoBoard(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false;
  // Portal directly into NEXUS boards so browser compositor locks overlay at 0.000px drift
  if (el.dataset.nexusBoard !== 'true') return false;
  const pos = window.getComputedStyle(el).position;
  return pos === 'relative' || pos === 'absolute' || pos === 'fixed' || pos === 'sticky';
}

interface PurpleMoveOverlayProps {
  move: Move | null;
  orientation: Color;
  config: BrawlOverlayConfig;
  highlightMode?: BrawlHighlightMode;
}

/**
 * Signature 3-Layer Board-Locked Purple Move Visualization:
 * 1. STARTING PIECE (origin): Bright electric purple animated glow
 * 2. MOVEMENT PATH (intermediates): Aligned purple light boxes (+ subtle animated dashed trail)
 * 3. DESTINATION SQUARE (destination): Darker, deeper, more intense royal purple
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
  const trailEndX = destCenter.x - (dx / len) * 20;
  const trailEndY = destCenter.y - (dy / len) * 20;

  let trailPathD = `M ${originCenter.x} ${originCenter.y} L ${trailEndX} ${trailEndY}`;
  if (trajectory.isKnightJump && trajectory.intermediates.length === 2) {
    const corner = mapSq(trajectory.intermediates[1].r, trajectory.intermediates[1].c);
    const cornerCenter = { x: corner.x + 50, y: corner.y + 50 };
    trailPathD = `M ${originCenter.x} ${originCenter.y} L ${cornerCenter.x} ${cornerCenter.y} L ${trailEndX} ${trailEndY}`;
  }

  const intensity = config.purpleIntensity;
  const originGlowAlpha = Math.min(0.84, 0.62 * intensity);
  const pathBoxAlpha = Math.min(0.46, 0.28 * intensity);
  const destDeepAlpha = Math.min(0.9, 0.72 * intensity);

  const originGlowId = `brawl-origin-glow-${uid}`;
  const pathTrailId = `brawl-path-trail-${uid}`;
  const destDeepId = `brawl-dest-deep-${uid}`;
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
        {/* 1. Bright Purple Animated Glow on Starting Piece */}
        <radialGradient id={originGlowId} cx="50%" cy="50%" r="60%">
          <stop offset="0%" stopColor="#F5F3FF" stopOpacity={Math.min(0.82, originGlowAlpha + 0.14)} />
          <stop offset="46%" stopColor="#C084FC" stopOpacity={originGlowAlpha} />
          <stop offset="100%" stopColor="#A855F7" stopOpacity={originGlowAlpha * 0.42} />
        </radialGradient>

        {/* 2. Light Purple Path Trail */}
        <linearGradient id={pathTrailId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F3E8FF" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#C084FC" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#A855F7" stopOpacity="0.9" />
        </linearGradient>

        {/* 3. Darker, More Intense Royal Purple Destination */}
        <linearGradient id={destDeepId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#3B0764" stopOpacity={destDeepAlpha} />
          <stop offset="55%" stopColor="#581C87" stopOpacity={destDeepAlpha * 0.96} />
          <stop offset="100%" stopColor="#6B21A8" stopOpacity={destDeepAlpha * 0.92} />
        </linearGradient>

        <filter id={bloomId} x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="7" result="blur" />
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
          <path d="M0,0.4 L3.8,2.1 L0,3.8 Z" fill="#E9D5FF" />
        </marker>
      </defs>

      {/* LAYER 1: MOVEMENT PATH — Purple light boxes aligned to real board squares */}
      {trajectory.intermediates.map((sq, idx) => {
        const pos = mapSq(sq.r, sq.c);
        const progress = (idx + 1) / (trajectory.intermediates.length + 1);
        const boxFillAlpha = Math.max(0.16, pathBoxAlpha * (0.72 + 0.35 * progress));
        return (
          <g key={`path-box-${sq.r}-${sq.c}`}>
            <rect
              x={pos.x + 6}
              y={pos.y + 6}
              width="88"
              height="88"
              rx="10"
              fill={`rgba(168, 85, 247, ${boxFillAlpha})`}
              stroke={`rgba(216, 180, 254, ${Math.min(0.82, boxFillAlpha * 1.9)})`}
              strokeWidth="2.4"
            />
            <rect
              x={pos.x + 14}
              y={pos.y + 14}
              width="72"
              height="72"
              rx="7"
              fill="none"
              stroke={`rgba(243, 232, 255, ${Math.min(0.45, boxFillAlpha * 1.1)})`}
              strokeWidth="1.2"
            />
          </g>
        );
      })}

      {/* Animated dashed connector line along trajectory */}
      <path
        d={trailPathD}
        fill="none"
        stroke="rgba(168, 85, 247, 0.35)"
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={trailPathD}
        fill="none"
        stroke={`url(#${pathTrailId})`}
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="12 10"
        markerEnd={`url(#${arrowId})`}
        className="brawl-trail-flow"
      />

      {/* LAYER 2: DESTINATION SQUARE — Darker, deeper, more intense royal purple */}
      <g className="brawl-dest-pulse">
        <rect
          x={destPos.x + 2}
          y={destPos.y + 2}
          width="96"
          height="96"
          rx="10"
          fill={`url(#${destDeepId})`}
          stroke="#9333EA"
          strokeWidth="4.5"
        />
        <rect
          x={destPos.x + 9}
          y={destPos.y + 9}
          width="82"
          height="82"
          rx="7"
          fill="none"
          stroke="#D8B4FE"
          strokeWidth="2.2"
          strokeOpacity="0.88"
        />
      </g>

      {/* LAYER 3: STARTING PIECE — Bright purple animated glow */}
      <g filter={`url(#${bloomId})`} className="brawl-origin-glow">
        <rect
          x={originPos.x + 2}
          y={originPos.y + 2}
          width="96"
          height="96"
          rx="12"
          fill={`url(#${originGlowId})`}
          stroke="#F3E8FF"
          strokeWidth="4"
        />
        <path
          d={`M ${originPos.x + 11} ${originPos.y + 26} V ${originPos.y + 11} H ${originPos.x + 26}
              M ${originPos.x + 74} ${originPos.y + 11} H ${originPos.x + 89} V ${originPos.y + 26}
              M ${originPos.x + 11} ${originPos.y + 74} V ${originPos.y + 89} H ${originPos.x + 26}
              M ${originPos.x + 74} ${originPos.y + 89} H ${originPos.x + 89} V ${originPos.y + 74}`}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="3.2"
          strokeLinecap="round"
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

/**
 * ABSOLUTE BOARD-LOCKED OVERLAY HOST
 *
 * 1. For NEXUS boards (`data-nexus-board="true"` with positioned container):
 *    Portals the SVG DIRECTLY inside the chessboard DOM element (`position: absolute; inset: 0`).
 *    Result: Physically attached to the chessboard at 0.000px drift across scrolling,
 *    momentum swiping, CSS transforms, resize, orientation change, and clipping.
 *    If the board hides or unmounts, the overlay vanishes automatically.
 *
 * 2. For external DOM boards (Chess.com, Lichess, embeds) or screen-capture boards:
 *    Continuously tracks the board's exact inner 8x8 square grid box via `requestAnimationFrame`,
 *    applies `clip-path: inset(...)` against all clipping/scrolling ancestors and the viewport,
 *    and hides immediately when the board disconnects, hides, or leaves view — never freezing
 *    at previous screen coordinates.
 */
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
  const screenRectRef = useRef(rect);
  screenRectRef.current = rect;

  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [liveOrientation, setLiveOrientation] = useState<Color>(orientation);

  useEffect(() => {
    setLiveOrientation(orientation);
  }, [orientation]);

  useLayoutEffect(() => {
    if (!authorized || !config.enabled || !boardElement || !boardElement.isConnected) {
      setPortalTarget(null);
      return;
    }
    if (canPortalDirectlyIntoBoard(boardElement)) {
      setPortalTarget(boardElement);
    } else {
      setPortalTarget(null);
    }
  }, [authorized, config.enabled, boardElement]);

  // Keep orientation synchronized live when attached to a DOM board (zero lag on flip)
  useEffect(() => {
    if (!boardElement || !boardElement.isConnected) return;
    const syncOrientation = () => {
      if (!boardElement.isConnected) return;
      const isBlack =
        boardElement.dataset.orientation === 'b' ||
        boardElement.classList.contains('flipped') ||
        boardElement.hasAttribute('flipped') ||
        Boolean(boardElement.closest('.orientation-black'));
      if (boardElement.dataset.orientation === 'w' || boardElement.dataset.orientation === 'b') {
        setLiveOrientation(boardElement.dataset.orientation);
      } else if (isBlack) {
        setLiveOrientation('b');
      }
    };
    syncOrientation();
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(syncOrientation);
    mo.observe(boardElement, {
      attributes: true,
      attributeFilter: ['data-orientation', 'class', 'flipped'],
    });
    return () => mo.disconnect();
  }, [boardElement]);

  const usePortal = Boolean(
    authorized &&
      config.enabled &&
      portalTarget &&
      portalTarget.isConnected &&
      portalTarget === boardElement
  );

  const shouldRenderFloating = Boolean(
    !usePortal &&
      authorized &&
      config.enabled &&
      ((boardElement && boardElement.isConnected) ||
        (!boardElement && rect && rect.width >= 120 && rect.height >= 120))
  );

  // Continuous zero-drift rAF tracker for non-portaled boards (external DOM + screen capture)
  useEffect(() => {
    if (!shouldRenderFloating) return;

    let rafId: number | null = null;
    let active = true;

    const applyBox = () => {
      const el = containerRef.current;
      if (!el) return;

      if (document.visibilityState === 'hidden') {
        el.style.visibility = 'hidden';
        el.style.opacity = '0';
        return;
      }

      // NEVER fall back to stale screen coordinates when a DOM board reference exists
      if (boardElement) {
        const box = measureBoardInnerGridBox(boardElement);
        if (!box) {
          el.style.visibility = 'hidden';
          el.style.opacity = '0';
          return;
        }
        el.style.transform = `translate3d(${box.left}px, ${box.top}px, 0)`;
        el.style.width = `${box.width}px`;
        el.style.height = `${box.height}px`;
        el.style.clipPath =
          box.clipTop > 0 || box.clipRight > 0 || box.clipBottom > 0 || box.clipLeft > 0
            ? `inset(${box.clipTop}px ${box.clipRight}px ${box.clipBottom}px ${box.clipLeft}px)`
            : 'none';
        el.style.visibility = 'visible';
        el.style.opacity = '1';
        return;
      }

      // Screen-capture board (already live-detected from latest frame; cleared immediately when absent)
      const sRect = screenRectRef.current;
      if (!sRect || sRect.width < 120 || sRect.height < 120) {
        el.style.visibility = 'hidden';
        el.style.opacity = '0';
        return;
      }
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (
        sRect.left + sRect.width <= 0 ||
        sRect.top + sRect.height <= 0 ||
        sRect.left >= vw ||
        sRect.top >= vh
      ) {
        el.style.visibility = 'hidden';
        el.style.opacity = '0';
        return;
      }
      el.style.transform = `translate3d(${sRect.left}px, ${sRect.top}px, 0)`;
      el.style.width = `${sRect.width}px`;
      el.style.height = `${sRect.height}px`;
      el.style.clipPath = 'none';
      el.style.visibility = 'visible';
      el.style.opacity = '1';
    };

    const tick = () => {
      if (!active) return;
      applyBox();
      rafId = window.requestAnimationFrame(tick);
    };

    applyBox();
    rafId = window.requestAnimationFrame(tick);

    const onImmediate = () => applyBox();
    window.addEventListener('scroll', onImmediate, { capture: true, passive: true });
    window.addEventListener('resize', onImmediate, { passive: true });
    window.addEventListener('orientationchange', onImmediate, { passive: true });
    window.visualViewport?.addEventListener('resize', onImmediate, { passive: true });
    window.visualViewport?.addEventListener('scroll', onImmediate, { passive: true });
    document.addEventListener('visibilitychange', onImmediate);

    return () => {
      active = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onImmediate, { capture: true });
      window.removeEventListener('resize', onImmediate);
      window.removeEventListener('orientationchange', onImmediate);
      window.visualViewport?.removeEventListener('resize', onImmediate);
      window.visualViewport?.removeEventListener('scroll', onImmediate);
      document.removeEventListener('visibilitychange', onImmediate);
    };
  }, [shouldRenderFloating, boardElement]);

  const overlayContent = (
    <>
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
        <svg
          viewBox="0 0 800 800"
          preserveAspectRatio="none"
          className="brawl-confirm-flash absolute inset-0 h-full w-full"
        >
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

      {/* Signature Board-Locked Purple Move Visualization */}
      {phase === 'ready' && move && (
        <PurpleMoveOverlay
          move={move}
          orientation={liveOrientation}
          config={config}
          highlightMode={highlightMode}
        />
      )}
    </>
  );

  // MODE A: Physical DOM attachment inside the chessboard element (0.000px drift)
  if (usePortal && portalTarget) {
    return createPortal(
      <div
        data-brawl-internal="true"
        data-brawl-board-lock="portal"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 select-none overflow-hidden"
      >
        {overlayContent}
      </div>,
      portalTarget
    );
  }

  // MODE B: Continuous zero-drift board-tracked floating layer (external DOM & screen capture)
  if (!shouldRenderFloating) return null;

  return (
    <div
      ref={containerRef}
      data-brawl-internal="true"
      data-brawl-board-lock="tracked"
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        transform: 'translate3d(0, 0, 0)',
        width: '0px',
        height: '0px',
        opacity: 0,
        visibility: 'hidden',
        zIndex: 42,
        willChange: 'transform, clip-path',
      }}
      className="pointer-events-none select-none"
    >
      {overlayContent}
    </div>
  );
}
