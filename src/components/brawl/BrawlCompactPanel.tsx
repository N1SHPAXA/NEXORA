import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Minus,
  Power,
  Radar,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { CHESS_BOTS, INFINIT_ENTITY, formatBotRating, getBotById } from '../../data/chessBots';
import {
  BRAWL_RESPONSE_TIME_OPTIONS,
  MAX_RESPONSE_TIME_MS,
  MIN_RESPONSE_TIME_MS,
  RESPONSE_TIME_STEP_MS,
  clampResponseTimeMs,
  formatResponseTimeLabel,
} from '../../services/brawlLogic';
import { clampFloatingCoord, updateBrawlSettings } from '../../services/brawlPreferences';
import type {
  BrawlLifecycleState,
  BrawlScanPhase,
  BrawlSettings,
  BrawlSuggestion,
  BrawlWhichPlay,
  DetectedBoardInfo,
} from '../../types/brawl';
import type { ChessBotProfile } from '../../types/chess';
import { BotAvatarSvg } from '../chess/BotAvatarSvg';
import { BrawlMark } from './BrawlLogo';

interface BrawlCompactPanelProps {
  settings: BrawlSettings;
  phase: BrawlScanPhase;
  lifecycleState: BrawlLifecycleState;
  detectedBoard: DetectedBoardInfo | null;
  statusMessage: string | null;
  suggestion: BrawlSuggestion | null;
  analyzing: boolean;
  onScan: () => void;
  onStop: () => void;
  onChangeWhichPlay: (side: BrawlWhichPlay) => void;
  onSwitchEngine: (bot: ChessBotProfile) => void;
  onChangeResponseDelay: (ms: number) => void;
  onToggleMasterActive?: (active: boolean) => void;
  embeddedOverlayMode?: boolean;
  onMinimize?: () => void;
  onNativeHeaderDrag?: (phase: 'start' | 'move' | 'end', deltaX: number, deltaY: number) => void;
}

const PANEL_WIDTH = 340;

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

function formatStateLabel(state: BrawlLifecycleState): string {
  switch (state) {
    case 'SCANNING':
      return 'Scanning';
    case 'ANALYZING':
      return 'Analyzing';
    case 'MINIMIZED':
      return 'Minimized';
    case 'PAUSED':
      return 'Standby';
    case 'DISABLED':
      return 'Inactive';
    case 'ACTIVE':
    default:
      return 'Active';
  }
}

export function BrawlCompactPanel({
  settings,
  phase,
  lifecycleState,
  detectedBoard,
  statusMessage,
  suggestion,
  analyzing,
  onScan,
  onStop,
  onChangeWhichPlay,
  onSwitchEngine,
  onChangeResponseDelay,
  onToggleMasterActive,
  embeddedOverlayMode = false,
  onMinimize,
  onNativeHeaderDrag,
}: BrawlCompactPanelProps) {
  const [botPickerOpen, setBotPickerOpen] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState(460);
  const [viewport, setViewport] = useState(readViewport);

  const panelRef = useRef<HTMLElement | null>(null);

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

  useEffect(() => {
    if (!panelRef.current) return;
    const h = panelRef.current.offsetHeight;
    if (h > 0 && Math.abs(h - measuredHeight) > 4) {
      setMeasuredHeight(h);
    }
  }, [botPickerOpen, phase, suggestion, viewport.h, measuredHeight]);

  const isCompactMobile = viewport.w < 540;
  const panelWidth = Math.min(PANEL_WIDTH, Math.max(276, viewport.w - 20));
  const defaultPanelPos = isCompactMobile
    ? {
        x: Math.round(viewport.ox + (viewport.w - panelWidth) / 2),
        y: Math.max(viewport.oy + 64, Math.round(viewport.oy + viewport.h - measuredHeight - 16)),
      }
    : {
        x: Math.max(12, viewport.ox + viewport.w - panelWidth - 22),
        y: Math.max(72, viewport.oy + viewport.h - 520),
      };

  const resolvedPos = clampFloatingCoord(
    settings.panelPos?.x ?? defaultPanelPos.x,
    settings.panelPos?.y ?? defaultPanelPos.y,
    panelWidth,
    measuredHeight,
    12
  );

  const [dragOverride, setDragOverride] = useState<{ x: number; y: number } | null>(null);
  const dragOverrideRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; ox: number; oy: number } | null>(null);
  const nativeDragRef = useRef<{ pointerId: number; startScreenX: number; startScreenY: number; dpr: number } | null>(null);

  useEffect(() => {
    if (!embeddedOverlayMode) return;
    const onMove = (e: PointerEvent) => {
      const nd = nativeDragRef.current;
      if (!nd || nd.pointerId !== e.pointerId) return;
      const dx = Math.round((e.screenX - nd.startScreenX) * nd.dpr);
      const dy = Math.round((e.screenY - nd.startScreenY) * nd.dpr);
      onNativeHeaderDrag?.('move', dx, dy);
    };
    const onUp = (e: PointerEvent) => {
      const nd = nativeDragRef.current;
      if (!nd || nd.pointerId !== e.pointerId) return;
      nativeDragRef.current = null;
      const dx = Math.round((e.screenX - nd.startScreenX) * nd.dpr);
      const dy = Math.round((e.screenY - nd.startScreenY) * nd.dpr);
      onNativeHeaderDrag?.('end', dx, dy);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [embeddedOverlayMode, onNativeHeaderDrag]);

  useEffect(() => {
    if (embeddedOverlayMode) return;
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
      const d = dragRef.current;
      const liveHeight = panelRef.current?.offsetHeight || 460;
      const clamped = clampFloatingCoord(
        d.ox + (e.clientX - d.startX),
        d.oy + (e.clientY - d.startY),
        Math.min(PANEL_WIDTH, Math.max(276, viewport.w - 20)),
        liveHeight,
        12
      );
      dragOverrideRef.current = clamped;
      setDragOverride(clamped);
    };
    const onUp = (e: PointerEvent) => {
      if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
      const d = dragRef.current;
      dragRef.current = null;
      const latestPos = dragOverrideRef.current ?? { x: d.ox, y: d.oy };
      dragOverrideRef.current = null;
      setDragOverride(null);
      updateBrawlSettings({ panelPos: latestPos });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [embeddedOverlayMode, viewport.w]);

  const activeBot = useMemo(
    () => getBotById(settings.selectedBotId) || getBotById('bot_strategist_1800')!,
    [settings.selectedBotId]
  );
  const officialBots = useMemo(() => [...CHESS_BOTS, INFINIT_ENTITY], []);

  const responseDelayMs = clampResponseTimeMs(settings.responseDelayMs);
  const sliderPct =
    ((responseDelayMs - MIN_RESPONSE_TIME_MS) / (MAX_RESPONSE_TIME_MS - MIN_RESPONSE_TIME_MS)) * 100;

  const finalX = dragOverride?.x ?? resolvedPos.x;
  const finalY = dragOverride?.y ?? resolvedPos.y;
  const isAssistantOn = embeddedOverlayMode ? true : settings.active;
  const waitingForTurn =
    phase === 'ready' &&
    Boolean(detectedBoard) &&
    detectedBoard?.source === 'nexus_dom' &&
    detectedBoard.turn !== settings.whichPlay &&
    detectedBoard.legalMovesCount > 0;

  return (
    <aside
      ref={panelRef}
      data-brawl-panel="true"
      data-brawl-internal="true"
      aria-label="NEXUS BRAWL"
      style={
        embeddedOverlayMode
          ? { width: '100%' }
          : {
              transform: `translate3d(${finalX}px, ${finalY}px, 0)`,
              left: 0,
              top: 0,
              width: `${panelWidth}px`,
              zIndex: 54,
            }
      }
      className={
        embeddedOverlayMode
          ? 'w-full overflow-hidden rounded-2xl border border-purple-400/35 bg-[#06050E]/96 text-slate-100 shadow-[inset_0_1px_0_0_rgba(233,213,255,0.18),0_20px_48px_-14px_rgba(88,28,135,0.82)] backdrop-blur-2xl'
          : 'animate-panel-enter fixed overflow-hidden rounded-2xl border border-purple-400/35 bg-[#06050E]/96 text-slate-100 shadow-[inset_0_1px_0_0_rgba(233,213,255,0.18),0_28px_76px_-16px_rgba(88,28,135,0.82)] backdrop-blur-2xl'
      }
    >
      {/* Header — Draggable Obsidian Glass Bar with Futuristic BrawlMark */}
      <header
        onPointerDown={(e) => {
          if ((e.target as HTMLElement | null)?.closest('button, input, select, label, a')) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault();
          if (embeddedOverlayMode && onNativeHeaderDrag) {
            nativeDragRef.current = {
              pointerId: e.pointerId,
              startScreenX: e.screenX,
              startScreenY: e.screenY,
              dpr: window.devicePixelRatio || 1,
            };
            onNativeHeaderDrag('start', 0, 0);
            return;
          }
          dragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            ox: finalX,
            oy: finalY,
          };
        }}
        style={{ touchAction: 'none' }}
        className="flex cursor-move select-none items-center justify-between gap-2 border-b border-purple-400/20 bg-[linear-gradient(105deg,rgba(12,8,28,0.98)_0%,rgba(16,11,34,0.96)_55%,rgba(10,19,40,0.96)_100%)] px-3.5 py-2.5"
      >
        <div className="group/brawl flex min-w-0 items-center gap-2.5">
          <BrawlMark
            size="sm"
            active={isAssistantOn}
            animated={isAssistantOn}
            scanning={phase === 'scanning' || analyzing}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-display text-[13px] font-black tracking-[0.14em] brawl-wordmark-sweep">
                BRAWL
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span
                className={`font-mono text-[10px] font-bold uppercase tracking-wider ${
                  isAssistantOn && settings.scanningEnabled
                    ? 'text-purple-200'
                    : isAssistantOn
                      ? 'text-sky-300'
                      : 'text-slate-500'
                }`}
              >
                {formatStateLabel(lifecycleState)}
              </span>
            </div>
            <div className="truncate text-[10px] text-slate-400">
              {detectedBoard
                ? `${detectedBoard.label} · ${detectedBoard.orientation === 'b' ? 'Black' : 'White'} view`
                : 'Unified engine · Ready'}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onToggleMasterActive && (
            <button
              type="button"
              onClick={() => onToggleMasterActive(!isAssistantOn)}
              aria-label={isAssistantOn ? 'Deactivate BRAWL' : 'Activate BRAWL'}
              title={isAssistantOn ? 'Turn BRAWL Inactive' : 'Turn BRAWL Active'}
              className={`brawl-glass-btn flex h-8 w-8 touch-manipulation items-center justify-center rounded-lg border transition-all ${
                isAssistantOn
                  ? 'border-purple-400/55 bg-purple-500/20 text-purple-100 hover:border-rose-400/60 hover:bg-rose-500/20 hover:text-rose-100'
                  : 'border-white/15 bg-white/5 text-slate-400 hover:border-purple-400/50 hover:text-white'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
            </button>
          )}

          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize BRAWL"
              title="Minimize to floating logo"
              className="brawl-glass-btn flex h-8 w-8 touch-manipulation items-center justify-center rounded-lg border border-white/12 bg-white/[0.04] text-slate-300 hover:border-purple-400/55 hover:bg-purple-500/15 hover:text-white"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      <div className="max-h-[76vh] space-y-2.5 overflow-y-auto px-3 py-3">
        {/* PURPLE BOX 1: BOARD SCANNING & LIVE MOVE ANALYSIS */}
        <section className="rounded-xl border border-purple-400/35 bg-[linear-gradient(160deg,rgba(28,16,54,0.68)_0%,rgba(10,8,20,0.94)_100%)] p-3 shadow-[inset_0_1px_0_rgba(233,213,255,0.12)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-bold tracking-wide text-purple-100">
                Board Scanner
              </div>
              <div className="truncate font-mono text-[10px] text-slate-400 tabular-nums">
                {detectedBoard
                  ? `Locked · ${detectedBoard.confidence}% · ${detectedBoard.turn === 'w' ? 'White' : 'Black'} to move`
                  : settings.scanningEnabled
                    ? 'Searching for 8×8 board'
                    : 'Paused · Overlay cleared'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => (settings.scanningEnabled ? onStop() : onScan())}
              aria-label={settings.scanningEnabled ? 'Stop Scanning' : 'Start Scanning'}
              className={`brawl-glass-btn inline-flex min-h-[38px] shrink-0 touch-manipulation items-center gap-1.5 rounded-xl border px-3 text-[11px] font-extrabold uppercase tracking-wider whitespace-nowrap ${
                settings.scanningEnabled
                  ? 'border-rose-400/55 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                  : 'border-purple-300/65 bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600 text-white hover:from-violet-500 hover:via-purple-500 hover:to-indigo-500'
              }`}
            >
              {settings.scanningEnabled ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Radar className="h-3.5 w-3.5" />
                  <span>Scan</span>
                </>
              )}
            </button>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#06050D]/80 px-2.5 py-2">
            {phase === 'scanning' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-purple-200">
                  <span className="flex items-center gap-2">
                    <Radar className="h-3.5 w-3.5 animate-spin text-purple-300" />
                    <span>Scanning 64 squares...</span>
                  </span>
                  <span className="font-mono text-[10px] text-sky-300 tabular-nums">Live</span>
                </div>
                <div className="relative h-1 w-full overflow-hidden rounded-full bg-purple-950/90">
                  <div className="nexus-skeleton-shimmer h-full w-full rounded-full bg-gradient-to-r from-violet-600 via-purple-400 to-sky-400" />
                </div>
              </div>
            ) : phase === 'locked_pvp' ? (
              <div className="flex items-start gap-2 text-xs text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div>
                  <div className="font-semibold">Live PvP Fair-Play Lock</div>
                  <p className="mt-0.5 text-[11px] text-amber-200/80">
                    Move overlays pause automatically during live competitive matches.
                  </p>
                </div>
              </div>
            ) : phase === 'not_found' ? (
              <div className="space-y-1 text-center py-0.5">
                <div className="font-display text-xs font-bold tracking-[0.12em] text-purple-200">
                  NO BOARD DETECTED
                </div>
                <p className="text-[11px] leading-snug text-slate-400">
                  {statusMessage || 'Open a visible chessboard and tap Scan to begin.'}
                </p>
              </div>
            ) : phase === 'uncertain' ? (
              <div className="flex items-start gap-2 text-xs text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div>
                  <div className="font-semibold">Fresh Scan Required</div>
                  <p className="mt-0.5 text-[11px] text-amber-200/80">
                    {statusMessage || 'Keep the full 8×8 board clearly visible and unobstructed.'}
                  </p>
                </div>
              </div>
            ) : !settings.scanningEnabled ? (
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Tap Scan to detect and lock onto a board.</span>
                <span className="font-mono text-[10px] text-slate-500">Idle</span>
              </div>
            ) : waitingForTurn ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-purple-200">
                  Waiting for {settings.whichPlay === 'w' ? 'White' : 'Black'}
                </span>
                <button
                  type="button"
                  onClick={() => onChangeWhichPlay(detectedBoard!.turn)}
                  className="shrink-0 rounded-md border border-sky-400/45 bg-sky-500/15 px-2 py-1 font-mono text-[10px] font-bold text-sky-200 hover:bg-sky-500/25 whitespace-nowrap"
                >
                  Analyze {detectedBoard!.turn === 'w' ? 'White' : 'Black'}
                </button>
              </div>
            ) : detectedBoard && detectedBoard.legalMovesCount === 0 ? (
              <div className="text-xs font-medium text-slate-300">
                Game over · No legal moves remain.
              </div>
            ) : analyzing && !suggestion ? (
              <div className="flex items-center justify-between text-xs text-purple-200">
                <span className="truncate">Analyzing with {activeBot.name}...</span>
                <span className="shrink-0 font-mono text-[10px] text-sky-300 tabular-nums">
                  {formatResponseTimeLabel(responseDelayMs)}
                </span>
              </div>
            ) : suggestion ? (
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-lg font-extrabold tracking-tight text-white">
                      {suggestion.san}
                    </span>
                    <span className="font-mono text-xs font-bold text-purple-300">
                      {suggestion.fromSquare} → {suggestion.toSquare}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-bold text-sky-300 tabular-nums">
                    {suggestion.evalLabel}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400 tabular-nums">
                  <span className="truncate">
                    {suggestion.pieceSquareLabel}
                  </span>
                  <span className="shrink-0 font-mono">
                    {analyzing ? 'Refining · ' : suggestion.isProvisional ? 'Quick · ' : ''}
                    d{suggestion.depth} · {suggestion.computeMs}ms
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] pt-1.5 text-[10px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[3px] border border-purple-100 bg-[#C084FC] shadow-[0_0_8px_rgba(192,132,252,0.95)]" />
                    <span>Start</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[3px] border border-purple-300/60 bg-[#A855F7]/35" />
                    <span>Path</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[3px] border border-purple-300/80 bg-[#3B0764]" />
                    <span>Target</span>
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-400">
                Board ready · Calculating legal suggestion...
              </div>
            )}
          </div>
        </section>

        {/* PURPLE BOX 2: WHICH PIECE? (WHITE / BLACK SELECTION) */}
        <section className="rounded-xl border border-purple-400/28 bg-[linear-gradient(160deg,rgba(22,14,44,0.62)_0%,rgba(9,8,18,0.94)_100%)] p-2.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.1)]">
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <span className="text-[11px] font-bold tracking-wide text-purple-100">
              Which Piece?
            </span>
            <span className="font-mono text-[10px] font-semibold uppercase text-sky-300">
              {settings.whichPlay === 'w' ? 'White Side' : 'Black Side'}
            </span>
          </div>
          <div
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/[0.08] bg-[#06050D]/80 p-1"
            role="radiogroup"
            aria-label="Which Piece"
          >
            <button
              type="button"
              role="radio"
              aria-checked={settings.whichPlay === 'w'}
              onClick={() => onChangeWhichPlay('w')}
              className={`brawl-glass-btn inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-2 rounded-lg border px-3 text-xs font-extrabold tracking-wide whitespace-nowrap ${
                settings.whichPlay === 'w'
                  ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/55 via-purple-600/45 to-indigo-600/45 text-white shadow-[0_0_18px_-6px_rgba(168,85,247,0.9)]'
                  : 'border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-slate-100 ring-1 ring-white/50" />
              <span>WHITE</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={settings.whichPlay === 'b'}
              onClick={() => onChangeWhichPlay('b')}
              className={`brawl-glass-btn inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-2 rounded-lg border px-3 text-xs font-extrabold tracking-wide whitespace-nowrap ${
                settings.whichPlay === 'b'
                  ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/55 via-purple-600/45 to-indigo-600/45 text-white shadow-[0_0_18px_-6px_rgba(168,85,247,0.9)]'
                  : 'border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-slate-950 ring-1 ring-white/60" />
              <span>BLACK</span>
            </button>
          </div>
        </section>

        {/* PURPLE BOX 3: BOT SWITCHING (ALL 25 OFFICIAL NEXUS BOTS + ∞ INFINIT) */}
        <section className="rounded-xl border border-purple-400/28 bg-[linear-gradient(160deg,rgba(22,14,44,0.62)_0%,rgba(9,8,18,0.94)_100%)] p-2.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.1)]">
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <span className="text-[11px] font-bold tracking-wide text-purple-100">Bot Engine</span>
            <span className="font-mono text-[10px] font-bold text-sky-300 tabular-nums">
              {formatBotRating(activeBot)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBotPickerOpen((open) => !open)}
            aria-expanded={botPickerOpen}
            className={`brawl-glass-btn flex min-h-[46px] w-full touch-manipulation items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left ${
              botPickerOpen
                ? 'border-purple-300/80 bg-[#140E28]'
                : 'border-white/[0.1] bg-[#06050D]/80 hover:border-purple-400/55'
            }`}
          >
            <BotAvatarSvg bot={activeBot} className="h-7 w-7 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-bold text-white">{activeBot.name}</div>
              <div className="truncate text-[10px] text-slate-400">
                {activeBot.tier} · {activeBot.style}
              </div>
            </div>
            {botPickerOpen ? (
              <ChevronUp className="h-4 w-4 shrink-0 text-purple-300" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            )}
          </button>

          {botPickerOpen && (
            <div className="mt-1.5 max-h-[196px] space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-purple-400/25 bg-[#070511] p-1.5">
              {officialBots.map((bot) => {
                const selected = settings.selectedBotId === bot.id;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => {
                      onSwitchEngine(bot);
                      setBotPickerOpen(false);
                    }}
                    className={`flex min-h-[40px] w-full touch-manipulation items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                      selected
                        ? 'border-purple-400/80 bg-gradient-to-r from-violet-600/35 to-indigo-600/20'
                        : 'border-transparent hover:border-purple-400/35 hover:bg-white/[0.04]'
                    }`}
                  >
                    <BotAvatarSvg bot={bot} className="h-6 w-6 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-bold text-white">{bot.name}</span>
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-purple-200 tabular-nums">
                          {formatBotRating(bot)}
                        </span>
                      </div>
                      <div className="truncate text-[10px] text-slate-400">
                        {bot.tier} · {bot.style}
                      </div>
                    </div>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* PURPLE BOX 4: RESPONSE TIME (0.25s – 3s SLIDER + 6 CRISP PRESETS) */}
        <section className="rounded-xl border border-purple-400/28 bg-[linear-gradient(160deg,rgba(22,14,44,0.62)_0%,rgba(9,8,18,0.94)_100%)] p-2.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.1)]">
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <label
              htmlFor="brawl-response-time-slider"
              className="text-[11px] font-bold tracking-wide text-purple-100"
            >
              Response Time
            </label>
            <span className="font-mono text-xs font-extrabold text-sky-300 tabular-nums">
              {formatResponseTimeLabel(responseDelayMs)}
            </span>
          </div>

          <div className="rounded-lg border border-white/[0.08] bg-[#06050D]/80 px-2.5 py-2">
            <div className="py-1.5">
              <input
                id="brawl-response-time-slider"
                type="range"
                min={MIN_RESPONSE_TIME_MS}
                max={MAX_RESPONSE_TIME_MS}
                step={RESPONSE_TIME_STEP_MS}
                value={responseDelayMs}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onChange={(e) => onChangeResponseDelay(clampResponseTimeMs(Number(e.target.value)))}
                aria-label="Response Time"
                style={{
                  touchAction: 'none',
                  background: `linear-gradient(to right, #3B82F6 0%, #8B5CF6 ${Math.max(0, sliderPct * 0.65)}%, #C084FC ${sliderPct}%, rgba(255,255,255,0.14) ${sliderPct}%, rgba(255,255,255,0.14) 100%)`,
                }}
                className="h-2 w-full cursor-pointer appearance-none rounded-full accent-purple-300"
              />
            </div>

            <div className="mt-2 grid grid-cols-6 gap-1">
              {BRAWL_RESPONSE_TIME_OPTIONS.map((opt) => {
                const isActive = Math.abs(responseDelayMs - opt.ms) < RESPONSE_TIME_STEP_MS;
                return (
                  <button
                    key={opt.ms}
                    type="button"
                    onClick={() => onChangeResponseDelay(opt.ms)}
                    className={`min-h-[30px] touch-manipulation rounded-md border font-mono text-[10px] font-bold tabular-nums whitespace-nowrap transition-colors ${
                      isActive
                        ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/50 to-indigo-600/40 text-white'
                        : 'border-white/[0.06] bg-white/[0.02] text-slate-400 hover:border-purple-400/40 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
}
