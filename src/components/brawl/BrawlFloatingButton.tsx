import { useEffect, useRef, useState } from 'react';
import { clampFloatingCoord, updateBrawlSettings } from '../../services/brawlPreferences';
import type { BrawlLifecycleState, BrawlScanPhase, BrawlSettings } from '../../types/brawl';
import { NexusMark } from '../NexusLogo';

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

const BUTTON_SIZE = 54;
const LONG_PRESS_DURATION_MS = 5000;
const RING_SHOW_DELAY_MS = 260;
const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const defaultPos = {
    x: Math.max(16, viewport.w - BUTTON_SIZE - 22),
    y: Math.max(84, viewport.h - BUTTON_SIZE - 24),
  };
  const resolvedPos = clampFloatingCoord(
    settings.buttonPos?.x ?? defaultPos.x,
    settings.buttonPos?.y ?? defaultPos.y,
    BUTTON_SIZE,
    BUTTON_SIZE,
    12
  );

  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [holdProgress, setHoldProgress] = useState(0);

  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
    startedAt: number;
    deactivated: boolean;
  } | null>(null);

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
    const onPointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds || ds.deactivated) return;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      if (Math.hypot(dx, dy) > 6) {
        ds.moved = true;
        cancelLongPress();
      }
      if (ds.moved) {
        const clamped = clampFloatingCoord(
          ds.originX + dx,
          ds.originY + dy,
          BUTTON_SIZE,
          BUTTON_SIZE,
          12
        );
        setDragPos(clamped);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      dragStateRef.current = null;
      cancelLongPress();

      if (ds.deactivated) {
        setDragPos(null);
        return;
      }

      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      const finalPos = clampFloatingCoord(
        ds.originX + dx,
        ds.originY + dy,
        BUTTON_SIZE,
        BUTTON_SIZE,
        12
      );
      setDragPos(null);

      if (ds.moved) {
        updateBrawlSettings({ buttonPos: finalPos });
      } else {
        onActivateScanRef.current();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      cancelLongPress();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const pos = dragPos ?? resolvedPos;
  const showCardOnLeft = pos.x > viewport.w * 0.45;
  const ringVisible = !deactivating && holdProgress > 0;
  const ringOffset = RING_CIRCUMFERENCE * (1 - holdProgress);
  const isScanningVisual =
    !deactivating && (phase === 'scanning' || (settings.scanningEnabled && analyzing));
  const isMinimizedAuto = !deactivating && lifecycleState === 'MINIMIZED';

  return (
    <div
      data-brawl-internal="true"
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        zIndex: 55,
      }}
      className="fixed select-none"
    >
      {/* Collapsed BOARD NOT FOUND notice when panel is minimized */}
      {!deactivating && !settings.panelOpen && settings.scanningEnabled && phase === 'not_found' && !ringVisible && (
        <div
          role="status"
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
            top: '10px',
          }}
          className="animate-panel-enter pointer-events-none absolute whitespace-nowrap rounded-xl border border-violet-400/35 bg-[#06060E]/95 px-3 py-1.5 text-[11px] font-semibold tracking-wider text-violet-200 shadow-[0_14px_32px_-8px_rgba(88,28,135,0.65)] backdrop-blur-xl"
        >
          BOARD NOT FOUND
        </div>
      )}

      {/* Subtle Minimized Auto-Scan Analysis Update Notice */}
      {!deactivating && !settings.panelOpen && miniNotice && phase === 'ready' && !ringVisible && (
        <div
          role="status"
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
            top: '8px',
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
          Hold to close BRAWL ({Math.max(1, Math.ceil((1 - holdProgress) * 5))}s)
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

      {/* Elite Obsidian AI Floating Logo */}
      <button
        type="button"
        data-brawl-floating-btn="true"
        disabled={deactivating}
        onPointerDown={(e) => {
          if (e.button !== 0 || deactivating) return;
          e.preventDefault();
          const startedAt = performance.now();
          dragStateRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            originX: pos.x,
            originY: pos.y,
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
        title="Click to open BRAWL · Drag to move · Hold 5s to disable"
        aria-label={`BRAWL chess intelligence (${lifecycleState})`}
        className={`relative flex h-[54px] w-[54px] cursor-grab active:cursor-grabbing items-center justify-center overflow-hidden rounded-[16px] border backdrop-blur-2xl transition-transform duration-150 hover:scale-[1.04] ${
          deactivating
            ? 'brawl-deactivate-confirm pointer-events-none border-rose-400/75 bg-[#12091E]/95'
            : isScanningVisual
              ? 'border-purple-300/75 bg-gradient-to-br from-[#0F0921] via-[#090714] to-[#0B1026] shadow-[inset_0_1px_0_0_rgba(233,213,255,0.24),0_16px_38px_-6px_rgba(147,51,234,0.75)]'
              : isMinimizedAuto || settings.scanningEnabled
                ? 'border-violet-400/50 bg-gradient-to-br from-[#0B0819] via-[#06060D] to-[#090D20] shadow-[inset_0_1px_0_0_rgba(233,213,255,0.16),0_12px_30px_-8px_rgba(124,58,237,0.58)]'
                : 'border-white/15 bg-[#06060D]/95 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_10px_24px_-8px_rgba(0,0,0,0.85)]'
        }`}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,rgba(168,85,247,0.22),transparent_62%)]"
        />
        <NexusMark size="md" animated={isScanningVisual} />

        {/* Subtle Illuminated Scanning Arc */}
        {isScanningVisual && !ringVisible && (
          <svg
            viewBox="0 0 54 54"
            aria-hidden="true"
            className="brawl-radar-orbit pointer-events-none absolute inset-0 h-full w-full"
          >
            <circle
              cx="27"
              cy="27"
              r="24"
              fill="none"
              stroke="url(#brawl-orbit-grad)"
              strokeWidth="2"
              strokeDasharray="34 116"
              strokeLinecap="round"
            />
            <defs>
              <linearGradient id="brawl-orbit-grad" x1="0%" y1="0%" x2="100%" y2="100%">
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
            viewBox="0 0 54 54"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
          >
            <circle
              cx="27"
              cy="27"
              r={RING_RADIUS}
              fill="none"
              stroke="rgba(244, 63, 94, 0.22)"
              strokeWidth="2.8"
            />
            <circle
              cx="27"
              cy="27"
              r={RING_RADIUS}
              fill="none"
              stroke="#FB7185"
              strokeWidth="2.8"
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
