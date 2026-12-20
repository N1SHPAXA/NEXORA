import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Minus,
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
import { NexusMark } from '../NexusLogo';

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
  embeddedOverlayMode?: boolean;
  onMinimize?: () => void;
  onNativeHeaderDrag?: (phase: 'start' | 'move' | 'end', deltaX: number, deltaY: number) => void;
}

const PANEL_WIDTH = 328;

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
      return 'Paused';
    case 'DISABLED':
      return 'Disabled';
    case 'ACTIVE':
    default:
      return 'Live';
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
  embeddedOverlayMode = false,
  onMinimize,
  onNativeHeaderDrag,
}: BrawlCompactPanelProps) {
  const [botPickerOpen, setBotPickerOpen] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState(410);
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
  const panelWidth = Math.min(PANEL_WIDTH, Math.max(272, viewport.w - 24));
  const defaultPanelPos = isCompactMobile
    ? {
        x: Math.round(viewport.ox + (viewport.w - panelWidth) / 2),
        y: Math.max(viewport.oy + 64, Math.round(viewport.oy + viewport.h - measuredHeight - 16)),
      }
    : {
        x: Math.max(12, viewport.ox + viewport.w - panelWidth - 22),
        y: Math.max(72, viewport.oy + viewport.h - 468),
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
      const liveHeight = panelRef.current?.offsetHeight || 410;
      const clamped = clampFloatingCoord(
        d.ox + (e.clientX - d.startX),
        d.oy + (e.clientY - d.startY),
        Math.min(PANEL_WIDTH, Math.max(272, viewport.w - 24)),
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
          ? 'w-full overflow-hidden rounded-2xl border border-purple-400/25 bg-[#05050B]/96 text-slate-100 shadow-[inset_0_1px_0_0_rgba(233,213,255,0.12),0_18px_42px_-12px_rgba(88,28,135,0.72)] backdrop-blur-2xl'
          : 'animate-panel-enter fixed overflow-hidden rounded-2xl border border-purple-400/25 bg-[#05050B]/96 text-slate-100 shadow-[inset_0_1px_0_0_rgba(233,213,255,0.12),0_28px_72px_-16px_rgba(88,28,135,0.72)] backdrop-blur-2xl'
      }
    >
      {/* Header — Draggable Obsidian Bar */}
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
        className="flex cursor-move select-none items-center justify-between gap-2 border-b border-purple-400/15 bg-gradient-to-r from-[#07050E] via-[#0B0914] to-[#080B18] px-3.5 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <NexusMark size="sm" animated={phase === 'scanning' || analyzing} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-display font-bold tracking-[0.14em] text-white">BRAWL</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span
                className={`font-mono text-[10px] font-semibold uppercase tracking-wider ${
                  settings.scanningEnabled ? 'text-purple-300' : 'text-slate-500'
                }`}
              >
                {formatStateLabel(lifecycleState)}
              </span>
            </div>
            <div className="truncate text-[10px] text-slate-400">
              {detectedBoard
                ? `${detectedBoard.label} · ${detectedBoard.orientation === 'b' ? 'Black' : 'White'} view`
                : 'Single engine · Synced'}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => (settings.scanningEnabled ? onStop() : onScan())}
            aria-label={settings.scanningEnabled ? 'Stop Scanning' : 'Start Scanning'}
            className={`inline-flex h-7 touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
              settings.scanningEnabled
                ? 'border-rose-400/45 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25'
                : 'border-purple-400/60 bg-gradient-to-r from-violet-600 to-purple-600 text-white hover:from-violet-500 hover:to-purple-500'
            }`}
          >
            {settings.scanningEnabled ? (
              <>
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </>
            ) : (
              <>
                <Radar className="h-3 w-3" />
                <span>Scan</span>
              </>
            )}
          </button>

          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize BRAWL"
              title="Minimize to floating logo"
              className="flex h-7 w-7 touch-manipulation items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:border-purple-400/50 hover:text-white"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      <div className="max-h-[76vh] space-y-3 overflow-y-auto px-3.5 py-3">
        {/* LIVE MOVE READOUT */}
        <section className="rounded-xl border border-purple-400/20 bg-gradient-to-b from-[#0D0A1A]/95 to-[#07060F]/95 p-3">
          {phase === 'scanning' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-purple-200">
                <span className="flex items-center gap-2">
                  <Radar className="h-3.5 w-3.5 animate-spin text-purple-300" />
                  <span>Scanning chessboard...</span>
                </span>
                <span className="font-mono text-[10px] text-sky-300/90 tabular-nums">64 sq</span>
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
                  Move guidance pauses automatically during live competitive matches.
                </p>
              </div>
            </div>
          ) : phase === 'not_found' ? (
            <div className="space-y-1 text-center">
              <div className="font-display text-xs font-bold tracking-[0.14em] text-purple-200">
                BOARD NOT FOUND
              </div>
              <p className="text-[11px] leading-snug text-slate-400">
                {statusMessage || 'Open a chessboard and tap Scan to begin.'}
              </p>
            </div>
          ) : phase === 'uncertain' ? (
            <div className="flex items-start gap-2 text-xs text-amber-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <div className="font-semibold">Fresh Scan Required</div>
                <p className="mt-0.5 text-[11px] text-amber-200/80">
                  {statusMessage || 'Confidence too low — keep the full 8×8 board clearly visible.'}
                </p>
              </div>
            </div>
          ) : !settings.scanningEnabled ? (
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Scanner paused · Overlay cleared</span>
              <span className="font-mono text-[10px] text-slate-500">Idle</span>
            </div>
          ) : waitingForTurn ? (
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-purple-200">
                Waiting for {settings.whichPlay === 'w' ? 'White' : 'Black'}
              </span>
              <span className="font-mono text-[10px] text-sky-300">
                {detectedBoard?.turn === 'w' ? 'White' : 'Black'} to move
              </span>
            </div>
          ) : detectedBoard && detectedBoard.legalMovesCount === 0 ? (
            <div className="text-xs font-medium text-slate-300">
              Game over · No legal moves.
            </div>
          ) : analyzing && !suggestion ? (
            <div className="flex items-center justify-between text-xs text-purple-200">
              <span>Analyzing with {activeBot.name}...</span>
              <span className="font-mono text-[10px] text-sky-300 tabular-nums">
                {formatResponseTimeLabel(responseDelayMs)}
              </span>
            </div>
          ) : suggestion ? (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-lg font-bold tracking-tight text-white">
                    {suggestion.san}
                  </span>
                  <span className="font-mono text-xs font-semibold text-purple-300">
                    {suggestion.fromSquare} → {suggestion.toSquare}
                  </span>
                </div>
                <span className="font-mono text-xs font-bold text-sky-300 tabular-nums">
                  {suggestion.evalLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                <span className="truncate">
                  {activeBot.name} · {formatBotRating(activeBot)}
                </span>
                <span className="shrink-0 font-mono">
                  {analyzing ? 'Updating · ' : ''}d{suggestion.depth} · {suggestion.computeMs}ms
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2 text-[10px] text-slate-400">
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
              Tap Scan to detect the chessboard and analyze moves.
            </div>
          )}
        </section>

        {/* CONTROL 1: WHICH PIECE? (WHITE / BLACK ONLY) */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wide text-slate-300">
              Which Piece?
            </span>
            <span className="font-mono text-[10px] font-medium text-purple-300 uppercase">
              {settings.whichPlay === 'w' ? 'White' : 'Black'}
            </span>
          </div>
          <div
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0914] p-1"
            role="radiogroup"
            aria-label="Which Piece"
          >
            <button
              type="button"
              role="radio"
              aria-checked={settings.whichPlay === 'w'}
              onClick={() => onChangeWhichPlay('w')}
              className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold tracking-wide transition-colors ${
                settings.whichPlay === 'w'
                  ? 'border border-purple-400/70 bg-gradient-to-r from-violet-600/40 to-purple-600/30 text-white shadow-[0_0_16px_-6px_rgba(168,85,247,0.85)]'
                  : 'border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-slate-100 ring-1 ring-white/40" />
              <span>WHITE</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={settings.whichPlay === 'b'}
              onClick={() => onChangeWhichPlay('b')}
              className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-2 rounded-lg px-3 text-xs font-semibold tracking-wide transition-colors ${
                settings.whichPlay === 'b'
                  ? 'border border-purple-400/70 bg-gradient-to-r from-violet-600/40 to-purple-600/30 text-white shadow-[0_0_16px_-6px_rgba(168,85,247,0.85)]'
                  : 'border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-slate-950 ring-1 ring-white/50" />
              <span>BLACK</span>
            </button>
          </div>
        </section>

        {/* CONTROL 2: BOT (EXACT EXISTING NEXUS BOTS) */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wide text-slate-300">Bot</span>
            <span className="font-mono text-[10px] text-purple-300 tabular-nums">
              {formatBotRating(activeBot)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBotPickerOpen((open) => !open)}
            aria-expanded={botPickerOpen}
            className={`flex min-h-[46px] w-full touch-manipulation items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${
              botPickerOpen
                ? 'border-purple-400/70 bg-[#120D22]'
                : 'border-white/[0.08] bg-[#0B0914] hover:border-purple-400/45'
            }`}
          >
            <BotAvatarSvg bot={activeBot} className="h-7 w-7 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-white">{activeBot.name}</div>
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
            <div className="mt-1.5 max-h-[196px] space-y-1 overflow-y-auto overscroll-contain rounded-xl border border-purple-400/20 bg-[#080611] p-1.5">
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
                    className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                      selected
                        ? 'border-purple-400/75 bg-gradient-to-r from-violet-600/30 to-purple-600/15'
                        : 'border-transparent hover:border-purple-400/30 hover:bg-white/[0.03]'
                    }`}
                  >
                    <BotAvatarSvg bot={bot} className="h-6 w-6 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">{bot.name}</span>
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-purple-300 tabular-nums">
                          {formatBotRating(bot)}
                        </span>
                      </div>
                      <div className="truncate text-[10px] text-slate-400">
                        {bot.tier} · {bot.style}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* CONTROL 3: RESPONSE TIME (ONE CONTINUOUS SLIDER: 0.25s – 15s) */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor="brawl-response-time-slider"
              className="text-[11px] font-semibold tracking-wide text-slate-300"
            >
              Response Time
            </label>
            <span className="font-mono text-xs font-bold text-purple-200 tabular-nums">
              {formatResponseTimeLabel(responseDelayMs)}
            </span>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0B0914] px-3 py-2.5">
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
                  background: `linear-gradient(to right, #7C3AED 0%, #A855F7 ${sliderPct}%, rgba(255,255,255,0.12) ${sliderPct}%, rgba(255,255,255,0.12) 100%)`,
                }}
                className="h-2 w-full cursor-pointer appearance-none rounded-full accent-purple-400"
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-0.5">
              {BRAWL_RESPONSE_TIME_OPTIONS.map((opt) => {
                const isActive = Math.abs(responseDelayMs - opt.ms) < RESPONSE_TIME_STEP_MS;
                return (
                  <button
                    key={opt.ms}
                    type="button"
                    onClick={() => onChangeResponseDelay(opt.ms)}
                    className={`rounded px-1 py-0.5 font-mono text-[9.5px] tabular-nums transition-colors ${
                      isActive
                        ? 'bg-purple-500/30 font-bold text-purple-100'
                        : 'text-slate-500 hover:bg-white/[0.06] hover:text-slate-200'
                    }`}
                  >
                    {opt.ms < 1000 ? `${opt.ms / 1000}s` : `${opt.ms / 1000}s`}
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
