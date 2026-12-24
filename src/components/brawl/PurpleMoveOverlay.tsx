import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Color } from '../../../shared/chessRules';
import { doesSuggestionMatchBoardFen } from '../../../shared/purpleMoveVisualizer';
import type { BrawlOverlayConfig, BrawlScanPhase, BrawlSuggestion } from '../../types/brawl';
import { BoardPurpleHighlight } from './BoardPurpleHighlight';

function isOverflowScrollable(el: HTMLElement): boolean {
  const s = window.getComputedStyle(el);
  const ov = `${s.overflow} ${s.overflowX} ${s.overflowY}`;
  return /(auto|scroll|hidden|clip)/.test(ov);
}

function measureBoardInnerGridBox(el: HTMLElement | null): {
  left: number;
  top: number;
  width: number;
  height: number;
  clipTop: number;
  clipRight: number;
  clipBottom: number;
  clipLeft: number;
} | null {
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 120 || r.height < 120) return null;

  let clipTop = 0;
  let clipRight = 0;
  let clipBottom = 0;
  let clipLeft = 0;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let visLeft = Math.max(0, r.left);
  let visTop = Math.max(0, r.top);
  let visRight = Math.min(vw, r.right);
  let visBottom = Math.min(vh, r.bottom);

  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    if (isOverflowScrollable(parent)) {
      const pr = parent.getBoundingClientRect();
      visLeft = Math.max(visLeft, pr.left);
      visTop = Math.max(visTop, pr.top);
      visRight = Math.min(visRight, pr.right);
      visBottom = Math.min(visBottom, pr.bottom);
    }
    parent = parent.parentElement;
  }

  if (visRight <= visLeft || visBottom <= visTop) return null;
  clipTop = Math.max(0, visTop - r.top);
  clipLeft = Math.max(0, visLeft - r.left);
  clipRight = Math.max(0, r.right - visRight);
  clipBottom = Math.max(0, r.bottom - visBottom);

  return {
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
    clipTop,
    clipRight,
    clipBottom,
    clipLeft,
  };
}

function canPortalDirectlyIntoBoard(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false;
  if (el.dataset.nexusBoard !== 'true') return false;
  const pos = window.getComputedStyle(el).position;
  return pos === 'relative' || pos === 'absolute' || pos === 'fixed' || pos === 'sticky';
}

interface FloatingDetectedBoardOverlayProps {
  boardElement?: HTMLElement | null;
  rect: { left: number; top: number; width: number; height: number } | null;
  phase: BrawlScanPhase;
  justConfirmed?: boolean;
  config: BrawlOverlayConfig;
  authorized: boolean;
  boardFen?: string | null;
  orientation?: Color;
  suggestion?: BrawlSuggestion | null;
  /** True only for non-NEXORA / external boards (NEXORA boards render directly inside ChessBoardView beneath pieces). */
  showMoveHighlight?: boolean;
}

/**
 * Universal board-lock scanner border + external board 3-state purple move highlight.
 * NEXORA boards render BoardPurpleHighlight directly inside ChessBoardView beneath z-10 pieces.
 * External boards (Chess.com, Lichess, embedded DOM, screen capture) render it here seamlessly.
 */
export function FloatingDetectedBoardOverlay({
  boardElement = null,
  rect,
  phase,
  justConfirmed = false,
  config,
  authorized,
  boardFen = null,
  orientation = 'w',
  suggestion = null,
  showMoveHighlight = false,
}: FloatingDetectedBoardOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scanBeamId = useId().replace(/:/g, '');
  const screenRectRef = useRef(rect);
  screenRectRef.current = rect;
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const validMoveHighlight = Boolean(
    showMoveHighlight &&
      phase === 'ready' &&
      suggestion &&
      boardFen &&
      doesSuggestionMatchBoardFen(suggestion.fen, boardFen)
  );
  const hasVisual =
    phase === 'scanning' || (justConfirmed && phase === 'ready') || validMoveHighlight;

  useLayoutEffect(() => {
    if (!authorized || !hasVisual || !config.enabled || !boardElement || !boardElement.isConnected) {
      setPortalTarget(null);
      return;
    }
    if (canPortalDirectlyIntoBoard(boardElement)) {
      setPortalTarget(boardElement);
    } else {
      setPortalTarget(null);
    }
  }, [authorized, hasVisual, config.enabled, boardElement]);

  const usePortal = Boolean(
    authorized &&
      hasVisual &&
      config.enabled &&
      portalTarget &&
      portalTarget.isConnected &&
      portalTarget === boardElement
  );

  const shouldRenderFloating = Boolean(
    !usePortal &&
      authorized &&
      hasVisual &&
      config.enabled &&
      ((boardElement && boardElement.isConnected) ||
        (!boardElement && rect && rect.width >= 120 && rect.height >= 120))
  );

  useEffect(() => {
    if (!shouldRenderFloating) return;
    let rafId: number | null = null;
    let active = true;

    const applyBox = () => {
      const el = containerRef.current;
      if (!el) return;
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
      const sRect = screenRectRef.current;
      if (!sRect || sRect.width < 120 || sRect.height < 120) {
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

    return () => {
      active = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [shouldRenderFloating, boardElement]);

  if (!hasVisual || !authorized || !config.enabled) return null;

  const content = (
    <>
      {phase === 'scanning' && (
        <svg viewBox="0 0 800 800" preserveAspectRatio="none" className="h-full w-full">
          <defs>
            <linearGradient id={`brawl-scan-${scanBeamId}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#7C3AED" stopOpacity="0" />
              <stop offset="50%" stopColor="#C084FC" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect
            x="2"
            y="2"
            width="796"
            height="796"
            fill="rgba(124, 58, 237, 0.08)"
            stroke="#A855F7"
            strokeWidth="4"
          />
          <rect x="0" y="0" width="800" height="84" fill={`url(#brawl-scan-${scanBeamId})`}>
            <animate attributeName="y" values="-84;790;-84" dur="1.15s" repeatCount="indefinite" />
          </rect>
        </svg>
      )}
      {validMoveHighlight && suggestion && boardFen && (
        <BoardPurpleHighlight
          fen={boardFen}
          uci={suggestion.uci}
          orientation={orientation}
          piece={suggestion.movedPiece}
          capturedPiece={suggestion.capturedPiece}
          opacity={config.opacity}
          layer="combined"
        />
      )}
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
            fill="rgba(168, 85, 247, 0.1)"
            stroke="#E9D5FF"
            strokeWidth="5"
          />
        </svg>
      )}
    </>
  );

  if (usePortal && portalTarget) {
    return createPortal(
      <div
        data-brawl-internal="true"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 select-none overflow-hidden"
      >
        {content}
      </div>,
      portalTarget
    );
  }

  if (!shouldRenderFloating) return null;

  return (
    <div
      ref={containerRef}
      data-brawl-internal="true"
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        width: '0px',
        height: '0px',
        opacity: 0,
        visibility: 'hidden',
        zIndex: 42,
      }}
      className="pointer-events-none select-none"
    >
      {content}
    </div>
  );
}
