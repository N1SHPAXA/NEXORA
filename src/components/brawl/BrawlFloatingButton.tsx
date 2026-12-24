import { useEffect, useId, useRef, useState } from 'react';
import { clampFloatingCoord, updateBrawlSettings } from '../../services/brawlPreferences';
import type { BrawlLifecycleState, BrawlScanPhase, BrawlSettings } from '../../types/brawl';

export interface BrawlMiniNotice {
  san: string;
  fromSquare: string;
  toSquare: string;
  evalLabel: string;
}

interface BrawlFloatingButtonProps {
  settings: BrawlSettings;
  phase: BrawlScanPhase;
  lifecycleState: BrawlLifecycleState;
  analyzing: boolean;
  deactivating?: boolean;
  miniNotice?: BrawlMiniNotice | null;
  onActivateAndScan: () => void;
  onLongPressDeactivate: () => void;
}

const BUTTON_SIZE = 56;
const LONG_PRESS_DURATION_MS = 3000;
const RING_SHOW_DELAY_MS = 220;
const RING_RADIUS = 25;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const DRAG_THRESHOLD_PX = 7;

function readViewport() {
  if (typeof window === 'undefined') return { w: 1280, h: 800, ox: 0, oy: 0 };
  const vv = window.visualViewport;
  return {
    w: vv?.width ?? window.innerWidth,
    h: vv?.height ?? window.innerHeight,
    ox: vv?.offsetLeft ?? 0,
    oy: vv?.offsetTop ?? 0,
  };
}

export function BrawlFloatingButton({
  settings,
  phase,
  lifecycleState,
  analyzing,
  deactivating = false,
  miniNotice = null,
  onActivateAndScan,
  onLongPressDeactivate,
}: BrawlFloatingButtonProps) {
  const uid = useId().replace(/:/g, '');
  const [viewport, setViewport] = useState(readViewport);

  useEffect(() => {
    const onResize = () => setViewport(readViewport());
    window.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('scroll', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('scroll', onResize);
    };
  }, []);

  const defaultPos = {
    x: Math.max(16, viewport.ox + viewport.w - BUTTON_SIZE - 18),
    y: Math.max(84, viewport.oy + viewport.h - BUTTON_SIZE - 24),
  };
  const resolvedPos = clampFloatingCoord(
    settings.buttonPos?.x ?? defaultPos.x,
    settings.buttonPos?.y ?? defaultPos.y,
    BUTTON_SIZE,
    BUTTON_SIZE,
    12
  );

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    latestX: number;
    latestY: number;
    moved: boolean;
    startedAt: number;
    deactivated: boolean;
  } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);
  const onLongPressRef = useRef(onLongPressDeactivate);
  onLongPressRef.current = onLongPressDeactivate;
  const onActivateScanRef = useRef(onActivateAndScan);
  onActivateScanRef.current = onActivateAndScan;

  const cancelLongPress = () => {
    if (holdRafRef.current !== null) {
      window.cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setHoldProgress(0);
  };

  useEffect(() => {
    const flushTransform = () => {
      dragRafRef.current = null;
      const ds = dragStateRef.current;
      if (!ds || !wrapperRef.current) return;
      wrapperRef.current.style.transform = `translate3d(${ds.latestX}px, ${ds.latestY}px, 0)`;
    };

    const onPointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds || ds.pointerId !== e.pointerId || ds.deactivated) return;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      if (!ds.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        ds.moved = true;
        setIsDragging(true);
        cancelLongPress();
      }
      if (ds.moved) {
        const clamped = clampFloatingCoord(
          ds.originX + dx,
          ds.originY + dy,
          BUTTON_SIZE,
          BUTTON_SIZE,
          10
        );
        ds.latestX = clamped.x;
        ds.latestY = clamped.y;
        if (dragRafRef.current === null) {
          dragRafRef.current = window.requestAnimationFrame(flushTransform);
        }
      }
    };

    const finishPointer = (e: PointerEvent, cancelled: boolean) => {
      const ds = dragStateRef.current;
      if (!ds || ds.pointerId !== e.pointerId) return;
      dragStateRef.current = null;
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      cancelLongPress();
      setIsDragging(false);

      if (ds.deactivated) {
        return;
      }

      const finalPos = clampFloatingCoord(
        ds.originX + (e.clientX - ds.startX),
        ds.originY + (e.clientY - ds.startY),
        BUTTON_SIZE,
        BUTTON_SIZE,
        10
      );

      if (wrapperRef.current && ds.moved) {
        wrapperRef.current.style.transform = `translate3d(${finalPos.x}px, ${finalPos.y}px, 0)`;
      }

      if (ds.moved) {
        updateBrawlSettings({ buttonPos: finalPos });
      } else if (!cancelled) {
        onActivateScanRef.current();
      }
    };

    const onPointerUp = (e: PointerEvent) => finishPointer(e, false);
    const onPointerCancel = (e: PointerEvent) => finishPointer(e, true);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      cancelLongPress();
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, []);

  const pos = resolvedPos;
  const showCardOnLeft = pos.x > viewport.ox + viewport.w * 0.45;
  const ringVisible = !deactivating && holdProgress > 0;
  const ringOffset = RING_CIRCUMFERENCE * (1 - holdProgress);
  const isScanningVisual =
    !deactivating && (phase === 'scanning' || (settings.scanningEnabled && analyzing));
  const isMinimizedAuto = !deactivating && lifecycleState === 'MINIMIZED';

  return (
    <div
      ref={wrapperRef}
      data-brawl-internal="true"
      style={{
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        left: 0,
        top: 0,
        zIndex: 55,
        touchAction: 'none',
      }}
      className="fixed select-none will-change-transform"
    >
      {/* Collapsed BOARD NOT FOUND notice when panel is minimized */}
      {!deactivating &&
        !settings.panelOpen &&
        settings.scanningEnabled &&
        phase === 'not_found' &&
        !ringVisible &&
        !isDragging && (
          <div
            role="status"
            style={{
              [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
              top: '12px',
            }}
            className="animate-panel-enter pointer-events-none absolute whitespace-nowrap rounded-xl border border-violet-400/35 bg-[#06060E]/95 px-3 py-1.5 text-[11px] font-semibold tracking-wider text-violet-200 shadow-[0_14px_32px_-8px_rgba(88,28,135,0.65)] backdrop-blur-xl"
          >
            BOARD NOT FOUND
          </div>
        )}

      {/* Subtle Minimized Auto-Scan Analysis Update Notice */}
      {!deactivating &&
        !settings.panelOpen &&
        miniNotice &&
        phase === 'ready' &&
        !ringVisible &&
        !isDragging && (
          <div
            role="status"
            style={{
              [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
              top: '10px',
            }}
            className="brawl-mini-toast pointer-events-none absolute flex items-center gap-2 whitespace-nowrap rounded-xl border border-purple-400/35 bg-[#06060E]/95 px-3 py-1.5 text-xs shadow-[0_16px_34px_-10px_rgba(124,58,237,0.7)] backdrop-blur-xl"
          >
            <span className="font-display font-bold text-white">{miniNotice.san}</span>
            <span className="font-mono text-[11px] text-purple-300">
              {miniNotice.fromSquare}→{miniNotice.toSquare}
            </span>
            <span className="font-mono text-[11px] font-semibold text-indigo-300 tabular-nums">
              {miniNotice.evalLabel}
            </span>
          </div>
        )}

      {/* Long-press Deactivation Tooltip */}
      {ringVisible && (
        <div
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
            top: '12px',
          }}
          className="pointer-events-none absolute whitespace-nowrap rounded-xl border border-rose-400/40 bg-[#08060F]/95 px-3 py-1.5 text-[11px] font-medium text-rose-200 shadow-lg backdrop-blur-xl"
        >
          Hold to disable ({Math.max(1, Math.ceil((1 - holdProgress) * 3))}s)
        </div>
      )}

      {/* Deactivation Confirmation Tag */}
      {deactivating && (
        <div
          role="status"
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
            top: '12px',
          }}
          className="pointer-events-none absolute whitespace-nowrap rounded-xl border border-purple-400/40 bg-[#07060F]/95 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-purple-200 shadow-lg backdrop-blur-xl"
        >
          BRAWL Disabled
        </div>
      )}

      {/* Compact Circular 3D Obsidian & Violet Floating BRAWL Emblem */}
      <button
        type="button"
        data-brawl-floating-btn="true"
        disabled={deactivating}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if ((e.pointerType === 'mouse' && e.button !== 0) || deactivating) return;
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore pointer capture unavailability
          }
          const startedAt = performance.now();
          dragStateRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            originX: pos.x,
            originY: pos.y,
            latestX: pos.x,
            latestY: pos.y,
            moved: false,
            startedAt,
            deactivated: false,
          };

          const tickHold = (now: number) => {
            const ds = dragStateRef.current;
            if (!ds || ds.moved || ds.deactivated) {
              cancelLongPress();
              return;
            }
            const elapsed = now - ds.startedAt;
            if (elapsed >= LONG_PRESS_DURATION_MS) {
              ds.deactivated = true;
              cancelLongPress();
              onLongPressRef.current();
              return;
            }
            if (elapsed >= RING_SHOW_DELAY_MS) {
              setHoldProgress(Math.min(1, elapsed / LONG_PRESS_DURATION_MS));
            }
            holdRafRef.current = window.requestAnimationFrame(tickHold);
          };
          holdRafRef.current = window.requestAnimationFrame(tickHold);
        }}
        style={{ touchAction: 'none' }}
        title="Tap to open BRAWL · Drag anywhere · Hold 3s to disable"
        aria-label={`BRAWL chess intelligence (${lifecycleState})`}
        className={`relative flex h-[56px] w-[56px] cursor-grab active:cursor-grabbing items-center justify-center overflow-hidden rounded-full border-2 backdrop-blur-2xl transition-transform duration-150 ${
          isDragging ? 'scale-105' : 'hover:scale-[1.04]'
        } ${
          deactivating
            ? 'brawl-deactivate-confirm pointer-events-none border-rose-400/80 bg-[#12091E]/95'
            : isScanningVisual
              ? 'border-purple-300/90 bg-[radial-gradient(circle_at_30%_22%,#3B1B78_0%,#120A26_48%,#05040B_100%)] shadow-[inset_0_2px_4px_rgba(243,232,255,0.34),inset_0_-6px_12px_rgba(4,2,10,0.92),0_14px_34px_-6px_rgba(168,85,247,0.82)]'
              : isMinimizedAuto || settings.scanningEnabled
                ? 'border-purple-400/75 bg-[radial-gradient(circle_at_30%_22%,#2A1459_0%,#0E091E_50%,#04040A_100%)] shadow-[inset_0_2px_4px_rgba(233,213,255,0.24),inset_0_-6px_12px_rgba(3,2,8,0.92),0_12px_28px_-6px_rgba(124,58,237,0.68)]'
                : 'border-violet-400/40 bg-[radial-gradient(circle_at_30%_22%,#1B1235_0%,#090713_54%,#040409_100%)] shadow-[inset_0_1.5px_3px_rgba(233,213,255,0.16),inset_0_-6px_12px_rgba(0,0,0,0.92),0_10px_24px_-6px_rgba(0,0,0,0.88)]'
        }`}
      >
        {/* 3D Spherical Top Specular Rim (Subtle Blue + Violet Accent) */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-[2px] rounded-full bg-[radial-gradient(circle_at_30%_16%,rgba(243,232,255,0.28),transparent_44%),radial-gradient(circle_at_76%_84%,rgba(56,189,248,0.22),transparent_42%)]"
        />

        {/* Subtle Animated Purple Energy Core */}
        <span
          aria-hidden="true"
          className={`brawl-core-pulse pointer-events-none absolute h-7 w-7 rounded-full blur-[5px] ${
            isScanningVisual ? 'bg-purple-400/55' : 'bg-violet-500/35'
          }`}
        />

        {/* Unified Futuristic NEXORA × BRAWL Emblem */}
        <svg viewBox="0 0 64 64" className="relative z-10 h-9 w-9" aria-hidden="true">
          <defs>
            <linearGradient id={`brawl_orb_n_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#60A5FA" />
              <stop offset="48%" stopColor="#A5B4FC" />
              <stop offset="100%" stopColor="#C084FC" />
            </linearGradient>
            <linearGradient id={`brawl_orb_slash_${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="55%" stopColor="#F5F3FF" />
              <stop offset="100%" stopColor="#C084FC" />
            </linearGradient>
          </defs>
          <polygon
            points="32,5 55,18 55,46 32,59 9,46 9,18"
            fill="none"
            stroke={`url(#brawl_orb_n_${uid})`}
            strokeWidth="1.4"
            opacity="0.6"
          />
          <path d="M19 48 V16 L24 12.5 V48 Z" fill={`url(#brawl_orb_n_${uid})`} />
          <path
            d="M24 15 H36.5 C43.2 15 47 18.8 47 23.6 C47 27.6 44.3 30.6 39.8 31.6 L24 31.6"
            fill="none"
            stroke={`url(#brawl_orb_n_${uid})`}
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 32.4 H38.2 C45.2 32.4 49 36.2 49 41.2 C49 46.1 45 49 37.8 49 H20.5"
            fill="none"
            stroke={`url(#brawl_orb_n_${uid})`}
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12.5 39.5 L51.5 23.5"
            fill="none"
            stroke={`url(#brawl_orb_slash_${uid})`}
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.95"
          />
          <circle cx="32" cy="8.5" r="1.9" fill="#E9D5FF" />
        </svg>

        {/* Orbital Scanning Arc */}
        {isScanningVisual && !ringVisible && (
          <svg
            viewBox="0 0 56 56"
            aria-hidden="true"
            className="brawl-radar-orbit pointer-events-none absolute inset-0 h-full w-full"
          >
            <circle
              cx="28"
              cy="28"
              r="25"
              fill="none"
              stroke={`url(#brawl_orbit_${uid})`}
              strokeWidth="2.2"
              strokeDasharray="38 119"
              strokeLinecap="round"
            />
            <defs>
              <linearGradient id={`brawl_orbit_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#F3E8FF" />
                <stop offset="55%" stopColor="#A855F7" />
                <stop offset="100%" stopColor="#6366F1" />
              </linearGradient>
            </defs>
          </svg>
        )}

        {/* Long-press Deactivation Progress Ring */}
        {ringVisible && (
          <svg
            viewBox="0 0 56 56"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
          >
            <circle
              cx="28"
              cy="28"
              r={RING_RADIUS}
              fill="none"
              stroke="rgba(244, 63, 94, 0.24)"
              strokeWidth="3"
            />
            <circle
              cx="28"
              cy="28"
              r={RING_RADIUS}
              fill="none"
              stroke="#FB7185"
              strokeWidth="3"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={ringOffset}
              strokeLinecap="round"
            />
          </svg>
        )}
      </button>
    </div>
  );
}
