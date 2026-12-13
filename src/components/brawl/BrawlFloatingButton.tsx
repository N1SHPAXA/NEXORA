import { useEffect, useRef, useState } from 'react';
import { GripVertical, ShieldAlert, Target, X } from 'lucide-react';
import { NexusMark } from '../NexusLogo';
import { clampFloatingCoord, updateBrawlSettings } from '../../services/brawlPreferences';
import type {
  BrawlScanPhase,
  BrawlSettings,
  BrawlSuggestion,
  DetectedBoardInfo,
} from '../../types/brawl';

interface BrawlFloatingButtonProps {
  settings: BrawlSettings;
  phase: BrawlScanPhase;
  detectedBoard: DetectedBoardInfo | null;
  suggestion: BrawlSuggestion | null;
  analyzing: boolean;
  pickMode: boolean;
  onConfirmScan: () => void;
  onDismissDiscovery: () => void;
  onTogglePickMode: () => void;
  onDismissNotification: () => void;
  onLongPressDeactivate: () => void;
}

const BUTTON_SIZE = 52;
const LONG_PRESS_DURATION_MS = 5000;
const RING_SHOW_DELAY_MS = 240;
const RING_RADIUS = 23;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function BrawlFloatingButton({
  settings,
  phase,
  detectedBoard,
  suggestion,
  analyzing,
  pickMode,
  onConfirmScan,
  onDismissDiscovery,
  onTogglePickMode,
  onDismissNotification,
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
  const [holdProgress, setHoldProgress] = useState(0); // 0..1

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
        // Short click toggles compact controls cleanly without deactivating
        updateBrawlSettings((prev) => ({
          ...prev,
          panelOpen: !prev.panelOpen,
        }));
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
  const showCardAbove = pos.y > viewport.h - 150;

  // Discovery prompt always shows when a candidate board is spotted; compact status notice shows only when panel closed
  const showDiscoveryPrompt = phase === 'discovered' && Boolean(detectedBoard);
  const showCompactNotice =
    !showDiscoveryPrompt &&
    settings.showNotification &&
    !settings.panelOpen &&
    (phase === 'scanning' ||
      phase === 'uncertain' ||
      phase === 'locked_pvp' ||
      (phase === 'ready' && (Boolean(suggestion) || analyzing)));

  const ringVisible = holdProgress > 0;
  const ringOffset = RING_CIRCUMFERENCE * (1 - holdProgress);

  return (
    <div
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        zIndex: 55,
      }}
      className="fixed select-none"
    >
      {/* Discovery Notification ("Is this the board we're going to crush?") */}
      {showDiscoveryPrompt && (
        <div
          role="dialog"
          aria-label="Chessboard detected"
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 12}px`,
            [showCardAbove ? 'bottom' : 'top']: '0px',
          }}
          className="animate-panel-enter absolute w-[268px] rounded-xl border border-violet-400/45 bg-[#0A0D18]/96 p-3.5 shadow-[0_18px_40px_-12px_rgba(124,58,237,0.65)] backdrop-blur-md"
        >
          <p className="text-xs font-semibold text-white leading-snug">
            Is this the board we&apos;re going to crush?
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {detectedBoard?.label} · Ready to scan 64 squares
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onConfirmScan}
              className="flex-1 rounded-lg bg-violet-600 hover:bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors"
            >
              Yes, scan it.
            </button>
            <button
              type="button"
              onClick={onDismissDiscovery}
              className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 whitespace-nowrap transition-colors"
            >
              Not now.
            </button>
          </div>
        </div>
      )}

      {/* Compact Floating Status / Suggestion Card */}
      {showCompactNotice && (
        <div
          role="status"
          aria-live="polite"
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 12}px`,
            [showCardAbove ? 'bottom' : 'top']: '0px',
          }}
          className="animate-panel-enter absolute w-[256px] rounded-xl border border-violet-400/40 bg-[#0A0D18]/96 p-3 shadow-[0_16px_38px_-12px_rgba(124,58,237,0.58)] backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-violet-300">NEXUS Chess Intelligence</span>
            <button
              type="button"
              onClick={onDismissNotification}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {phase === 'locked_pvp' ? (
            <div className="mt-1.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>Fair-Play Protection</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-snug">
                Live competitive match detected. Board overlays are paused.
              </p>
            </div>
          ) : phase === 'scanning' ? (
            <p className="mt-1.5 text-xs text-slate-200">
              Scanning 64 squares and validating position...
            </p>
          ) : phase === 'uncertain' ? (
            <div className="mt-1.5 space-y-2">
              <p className="text-[11px] text-amber-200 leading-snug">
                Board view uncertain. Ensure the board is clear and unobstructed.
              </p>
              <button
                type="button"
                onClick={onTogglePickMode}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:border-violet-400/50 px-2.5 py-1 text-[11px] font-semibold text-white"
              >
                <Target className="h-3 w-3" />
                <span>{pickMode ? 'Click Board...' : 'Select Board'}</span>
              </button>
            </div>
          ) : analyzing && !suggestion ? (
            <p className="mt-1.5 text-xs text-slate-300">Calculating move...</p>
          ) : suggestion ? (
            <div className="mt-1.5 space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-slate-200">
                  {settings.highlightMode === 'which_piece'
                    ? suggestion.pieceSquareLabel
                    : `Suggested move: ${suggestion.san}`}
                </span>
                <span className="font-mono font-bold text-cyan-300 tabular-nums">
                  {suggestion.evalLabel}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                <span>
                  {suggestion.botName} · {suggestion.isProvisional ? 'Provisional' : 'Complete'}
                </span>
                <span className="font-mono">{suggestion.computeMs}ms</span>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Hold Progress Tooltip */}
      {ringVisible && (
        <div
          style={{
            [showCardOnLeft ? 'right' : 'left']: `${BUTTON_SIZE + 10}px`,
            top: '12px',
          }}
          className="pointer-events-none absolute whitespace-nowrap rounded-lg border border-rose-400/40 bg-[#0A0D18]/95 px-2.5 py-1 text-[11px] font-medium text-rose-200 shadow-lg"
        >
          Hold 5s to deactivate ({Math.max(1, Math.ceil((1 - holdProgress) * 5))}s)
        </div>
      )}

      {/* Draggable Floating NEXUS Activation Button (Short click opens controls; 5s hold deactivates) */}
      <button
        type="button"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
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
        title="Click to open controls · Drag to move · Hold 5s to deactivate"
        aria-label="NEXUS Chess Intelligence floating button"
        className="relative flex h-[52px] w-[52px] cursor-grab active:cursor-grabbing items-center justify-center rounded-2xl border border-violet-400/50 bg-[#0A0D18]/95 shadow-[0_0_24px_-2px_rgba(139,92,246,0.7)] hover:scale-105 hover:border-violet-300 transition-transform duration-150"
      >
        <NexusMark size="md" animated />

        {ringVisible && (
          <svg
            viewBox="0 0 52 52"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
          >
            <circle
              cx="26"
              cy="26"
              r={RING_RADIUS}
              fill="none"
              stroke="rgba(244, 63, 94, 0.25)"
              strokeWidth="3"
            />
            <circle
              cx="26"
              cy="26"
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

        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-violet-300/60 bg-violet-600 text-[9px] text-white shadow-sm"
        >
          <GripVertical className="h-2.5 w-2.5" />
        </span>
      </button>
    </div>
  );
}
