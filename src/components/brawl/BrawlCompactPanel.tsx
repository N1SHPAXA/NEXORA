import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Clock,
  Radar,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { CHESS_BOTS, INFINIT_ENTITY, formatBotRating, getBotById } from '../../data/chessBots';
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

type ActiveDrawer = 'none' | 'switch' | 'timeloop';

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
  onChangeTimeLoop: (ms: number) => void;
  onChangeResponseDelay: (ms: number) => void;
  onWhichPiece: () => void;
}

const TIME_LOOP_OPTIONS = [
  { ms: 250, label: '0.25s', desc: 'Instant' },
  { ms: 500, label: '0.5s', desc: 'Rapid' },
  { ms: 1000, label: '1.0s', desc: 'Balanced' },
  { ms: 2000, label: '2.0s', desc: 'Steady' },
  { ms: 3500, label: '3.5s', desc: 'Deep' },
  { ms: 5000, label: '5.0s', desc: 'Relaxed' },
];

const PANEL_WIDTH = 344;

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

function formatTimeLoopLabel(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  return Number.isInteger(sec) ? `${sec}.0s` : `${sec.toFixed(1)}s`;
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
      return 'Auto-Scan';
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
  onChangeTimeLoop,
  onChangeResponseDelay,
  onWhichPiece,
}: BrawlCompactPanelProps) {
  const [drawer, setDrawer] = useState<ActiveDrawer>('none');
  const [measuredHeight, setMeasuredHeight] = useState(372);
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
  }, [drawer, phase, suggestion, viewport.h, measuredHeight]);

  const isCompactMobile = viewport.w < 540;
  const panelWidth = Math.min(PANEL_WIDTH, Math.max(272, viewport.w - 24));
  const defaultPanelPos = isCompactMobile
    ? {
        x: Math.round(viewport.ox + (viewport.w - panelWidth) / 2),
        y: Math.max(viewport.oy + 64, Math.round(viewport.oy + viewport.h - measuredHeight - 16)),
      }
    : {
        x: Math.max(12, viewport.ox + viewport.w - panelWidth - 22),
        y: Math.max(72, viewport.oy + viewport.h - 432),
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

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
      const d = dragRef.current;
      const liveHeight = panelRef.current?.offsetHeight || 372;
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
  }, [viewport.w]);

  const activeBot = useMemo(
    () => getBotById(settings.selectedBotId) || getBotById('bot_strategist_1800')!,
    [settings.selectedBotId]
  );
  const officialBots = useMemo(() => [...CHESS_BOTS, INFINIT_ENTITY], []);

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
      aria-label="BRAWL Chess Intelligence"
      style={{
        transform: `translate3d(${finalX}px, ${finalY}px, 0)`,
        left: 0,
        top: 0,
        width: `${panelWidth}px`,
        zIndex: 54,
      }}
      className="animate-panel-enter fixed overflow-hidden rounded-2xl border border-violet-400/25 bg-[#05050B]/96 text-slate-100 shadow-[inset_0_1px_0_0_rgba(233,213,255,0.12),0_28px_72px_-16px_rgba(59,7,100,0.72)] backdrop-blur-2xl"
    >
      {/* Obsidian Header — Touch & Mouse Draggable Surface */}
      <header
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault();
          dragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            ox: finalX,
            oy: finalY,
          };
        }}
        style={{ touchAction: 'none' }}
        className="flex cursor-move select-none items-center justify-between gap-3 border-b border-violet-400/15 bg-gradient-to-r from-[#090612] via-[#0C081B] to-[#080B19] px-4 py-3"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <NexusMark size="sm" animated={phase === 'scanning' || analyzing} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-display font-bold tracking-[0.14em] text-white">
                BRAWL
              </span>
              <span className="text-slate-500" aria-hidden="true">
                ·
              </span>
              <span className="truncate text-[11px] font-medium text-violet-300/90">
                {detectedBoard
                  ? `${detectedBoard.orientation === 'b' ? 'Black' : 'White'} POV`
                  : 'Chess Intelligence'}
              </span>
            </div>
            <div className="truncate text-[11px] text-slate-400">
              {phase === 'not_found'
                ? 'Waiting for board'
                : detectedBoard
                  ? detectedBoard.label
                  : settings.scanningEnabled
                    ? 'Continuous monitoring'
                    : 'Auto-scan paused'}
            </div>
          </div>
        </div>

        <span
          className={`shrink-0 font-mono text-[10px] font-semibold tracking-wider uppercase tabular-nums ${
            settings.scanningEnabled ? 'text-purple-300' : 'text-slate-500'
          }`}
        >
          {formatStateLabel(lifecycleState)}
        </span>
      </header>

      <div className="max-h-[72vh] divide-y divide-white/[0.06] overflow-y-auto px-4 py-3.5">
        {/* LIVE ANALYSIS & DETECTION SURFACE */}
        <section className="pb-3.5">
          <div className="rounded-xl border border-violet-400/20 bg-gradient-to-b from-[#0C0919]/95 to-[#070610]/95 p-3">
            {phase === 'scanning' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-violet-200">
                  <span className="flex items-center gap-2">
                    <Radar className="h-3.5 w-3.5 animate-spin text-purple-300" />
                    <span>Scanning board geometry</span>
                  </span>
                  <span className="font-mono text-[11px] text-indigo-300 tabular-nums">64 sq</span>
                </div>
                <div className="relative h-1 w-full overflow-hidden rounded-full bg-violet-950/90">
                  <div className="nexus-skeleton-shimmer h-full w-full rounded-full bg-gradient-to-r from-indigo-500 via-purple-400 to-violet-500" />
                </div>
                <p className="text-[11px] text-slate-400">
                  Locking square boundaries, pieces, and perspective.
                </p>
              </div>
            ) : phase === 'locked_pvp' ? (
              <div className="flex items-start gap-2.5 text-xs text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div>
                  <div className="font-semibold">Live PvP Fair-Play Lock</div>
                  <p className="mt-0.5 text-[11px] text-amber-200/80">
                    Move overlays pause automatically during live competitive matches.
                  </p>
                </div>
              </div>
            ) : phase === 'not_found' ? (
              <div className="space-y-1.5 py-0.5 text-center">
                <div className="font-display text-sm font-bold tracking-[0.14em] text-purple-200">
                  BOARD NOT FOUND
                </div>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  {statusMessage ||
                    'Open a NEXUS board here, use the BRAWL browser extension on Chess.com, or launch the Android/Windows companion for cross-app overlays.'}
                </p>
              </div>
            ) : !settings.scanningEnabled ? (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                <span>Auto-scan paused. Overlays cleared.</span>
                <span className="font-mono text-[11px] text-slate-500">Paused</span>
              </div>
            ) : waitingForTurn ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-violet-200">
                    Monitoring {settings.whichPlay === 'w' ? 'White' : 'Black'}&apos;s turn
                  </span>
                  <span className="font-mono text-[11px] text-indigo-300">
                    {detectedBoard?.turn === 'w' ? 'White to move' : 'Black to move'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  {activeBot.name} · refreshes automatically every {formatTimeLoopLabel(settings.timeLoopMs)}
                </p>
              </div>
            ) : detectedBoard && detectedBoard.legalMovesCount === 0 ? (
              <div className="text-xs font-medium text-slate-300">
                Game finished · No legal moves remaining.
              </div>
            ) : analyzing && !suggestion ? (
              <div className="flex items-center justify-between text-xs text-violet-200">
                <span>Evaluating with {activeBot.name}...</span>
                <span className="font-mono text-[11px] text-indigo-300">
                  {settings.whichPlay === 'w' ? 'White' : 'Black'}
                </span>
              </div>
            ) : suggestion ? (
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-display text-lg font-bold tracking-tight text-white">
                      {suggestion.san}
                    </span>
                    <span className="font-mono text-xs font-semibold text-purple-300">
                      {suggestion.fromSquare} → {suggestion.toSquare}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-bold text-indigo-300 tabular-nums">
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

                <div className="flex items-start justify-between gap-2 rounded-lg border border-cyan-400/20 bg-cyan-500/[0.06] px-2.5 py-1.5 text-[11px]">
                  <div className="min-w-0">
                    <div className="font-semibold text-cyan-200 truncate">
                      {suggestion.pieceSquareLabel || `${suggestion.movedPiece.toUpperCase()} ${suggestion.fromSquare} → ${suggestion.toSquare}`}
                    </div>
                    <p className="text-[10px] leading-snug text-slate-300 line-clamp-2">
                      {suggestion.explanation || suggestion.hintText}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onWhichPiece}
                    className="shrink-0 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-cyan-200 hover:bg-cyan-500/25"
                  >
                    Which?
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2 text-[10px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs border border-purple-500 bg-[#581C87]" />
                    <span>Position</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs border border-purple-200/70 bg-[#E9D5FF]/60" />
                    <span>Path</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-xs border border-purple-100 bg-[#A855F7] shadow-[0_0_6px_#A855F7]" />
                    <span>Move</span>
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-400">
                Press Scan to start continuous board monitoring.
              </div>
            )}
          </div>
        </section>

        {/* PRIMARY CONTROL 1: WHICH PLAY? */}
        <section className="py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wide text-slate-300">
              Which Play?
            </span>
            <span className="font-mono text-[11px] font-medium text-purple-300">
              {settings.whichPlay === 'w' ? 'White' : 'Black'}
            </span>
          </div>
          <div
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.07] bg-[#090713] p-1"
            role="radiogroup"
            aria-label="Which Play"
          >
            <button
              type="button"
              role="radio"
              aria-checked={settings.whichPlay === 'w'}
              onClick={() => onChangeWhichPlay('w')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold tracking-wide whitespace-nowrap transition-colors ${
                settings.whichPlay === 'w'
                  ? 'border border-purple-400/60 bg-gradient-to-r from-violet-600/35 to-indigo-600/25 text-white shadow-[0_0_16px_-6px_rgba(168,85,247,0.8)]'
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
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold tracking-wide whitespace-nowrap transition-colors ${
                settings.whichPlay === 'b'
                  ? 'border border-purple-400/60 bg-gradient-to-r from-violet-600/35 to-indigo-600/25 text-white shadow-[0_0_16px_-6px_rgba(168,85,247,0.8)]'
                  : 'border border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-slate-900 ring-1 ring-white/45" />
              <span>BLACK</span>
            </button>
          </div>
        </section>

        {/* PRIMARY CONTROLS 2, 3, 4: SWITCH · TIME LOOP · SCAN / STOP */}
        <section className="pt-3">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === 'switch' ? 'none' : 'switch'))}
              className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-center transition-colors ${
                drawer === 'switch'
                  ? 'border-purple-400/70 bg-gradient-to-b from-violet-600/28 to-indigo-600/18 text-white'
                  : 'border-white/[0.08] bg-[#0A0815] text-slate-200 hover:border-purple-400/40 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="h-4 w-4 text-purple-300" />
              <span className="text-[11px] font-semibold tracking-wide whitespace-nowrap">SWITCH</span>
              <span className="w-full truncate text-[10px] text-slate-400">{activeBot.name}</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawer((d) => (d === 'timeloop' ? 'none' : 'timeloop'))}
              className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-center transition-colors ${
                drawer === 'timeloop'
                  ? 'border-purple-400/70 bg-gradient-to-b from-violet-600/28 to-indigo-600/18 text-white'
                  : 'border-white/[0.08] bg-[#0A0815] text-slate-200 hover:border-purple-400/40 hover:text-white'
              }`}
            >
              <Clock className="h-4 w-4 text-indigo-300" />
              <span className="text-[11px] font-semibold tracking-wide whitespace-nowrap">DELAY</span>
              <span className="font-mono text-[10px] text-indigo-300 tabular-nums">
                {(settings.responseDelayMs / 1000).toFixed(2)}s
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (settings.scanningEnabled) {
                  onStop();
                } else {
                  onScan();
                }
              }}
              className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-center transition-colors ${
                settings.scanningEnabled
                  ? 'border-rose-400/45 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25'
                  : 'border-purple-400/55 bg-gradient-to-br from-violet-600/85 to-indigo-600/85 text-white hover:from-violet-500 hover:to-indigo-500'
              }`}
            >
              {settings.scanningEnabled ? (
                <>
                  <Square className="h-4 w-4 fill-current text-rose-300" />
                  <span className="text-[11px] font-semibold tracking-wide whitespace-nowrap">STOP</span>
                  <span className="text-[10px] text-rose-200/80">Auto-Scan</span>
                </>
              ) : (
                <>
                  <Radar className="h-4 w-4 text-purple-100" />
                  <span className="text-[11px] font-semibold tracking-wide whitespace-nowrap">SCAN</span>
                  <span className="text-[10px] text-purple-100/85">Auto-Scan</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* SWITCH ENGINE DRAWER — OFFICIAL NEXUS CHESS BOTS */}
        {drawer === 'switch' && (
          <section className="mt-3 pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-white">
                Chess Engine
              </span>
              <span className="font-mono text-[10px] text-purple-300 tabular-nums">
                {activeBot.name} · {formatBotRating(activeBot)}
              </span>
            </div>
            <div className="max-h-[210px] space-y-1.5 overflow-y-auto pr-0.5">
              {officialBots.map((bot) => {
                const selected = settings.selectedBotId === bot.id;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => {
                      onSwitchEngine(bot);
                      setDrawer('none');
                    }}
                    className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-lg border p-2 text-left transition-colors ${
                      selected
                        ? 'border-purple-400/70 bg-gradient-to-r from-violet-600/25 to-indigo-600/15'
                        : 'border-white/[0.06] bg-[#0B0916] hover:border-purple-400/35'
                    }`}
                  >
                    <BotAvatarSvg bot={bot} className="h-7 w-7 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">{bot.name}</span>
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-purple-300 tabular-nums">
                          {formatBotRating(bot)}
                        </span>
                      </div>
                      <div className="truncate text-[10px] text-indigo-300/85">
                        {bot.tier} · {bot.style}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* TIME DRAWER — RESPONSE DELAY SLIDER (SYNCED) & LOOP INTERVAL */}
        {drawer === 'timeloop' && (
          <section className="mt-3 space-y-3 pt-3">
            <div className="rounded-xl border border-indigo-400/25 bg-[#090817] p-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-white">
                  Response Time (Move Delay)
                </span>
                <span className="font-mono text-xs font-bold text-cyan-300 tabular-nums">
                  {(settings.responseDelayMs / 1000).toFixed(2)}s
                </span>
              </div>
              <input
                type="range"
                min={250}
                max={3000}
                step={250}
                value={settings.responseDelayMs}
                onChange={(e) => onChangeResponseDelay(Number(e.target.value))}
                aria-label="Response Time Delay"
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-indigo-950 accent-violet-400"
              />
              <div className="mt-1 flex justify-between font-mono text-[9.5px] text-slate-400 tabular-nums">
                <span>0.25s</span>
                <span>1.00s</span>
                <span>2.00s</span>
                <span>3.00s</span>
              </div>
              <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
                Waits only until this delay completes — never reduces chess accuracy. Synced with Floating BRAWL.
              </p>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-white">
                  Auto-Scan Loop Interval
                </span>
                <span className="font-mono text-[11px] font-semibold text-indigo-300 tabular-nums">
                  {formatTimeLoopLabel(settings.timeLoopMs)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {TIME_LOOP_OPTIONS.map((opt) => {
                  const selected = settings.timeLoopMs === opt.ms;
                  return (
                    <button
                      key={opt.ms}
                      type="button"
                      onClick={() => {
                        onChangeTimeLoop(opt.ms);
                        setDrawer('none');
                      }}
                      className={`min-h-[44px] rounded-lg border px-2 py-1.5 text-center transition-colors ${
                        selected
                          ? 'border-indigo-400/70 bg-indigo-500/20 text-white'
                          : 'border-white/[0.07] bg-[#0B0916] text-slate-300 hover:border-indigo-400/40'
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold tabular-nums">{opt.label}</div>
                      <div className="text-[10px] text-slate-400">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}
