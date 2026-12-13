import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bot,
  Clock,
  Crosshair,
  Download,
  Eye,
  Globe,
  Lightbulb,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Target,
  X,
} from 'lucide-react';
import { CHESS_BOTS, INFINIT_ENTITY, formatBotRating, getBotById } from '../../data/chessBots';
import {
  formatBrawlSideSummary,
  useLiveNexusBoard,
} from '../../services/brawlBoardAutomation';
import { useExtensionBridgeStatus } from '../../services/brawlExtensionBridge';
import { clampFloatingCoord, updateBrawlSettings } from '../../services/brawlPreferences';
import {
  SCREEN_PERMISSION_DISCLOSURE,
  grantReadingAndOverlayPermission,
  revokeAllScreenPermissions,
} from '../../services/permissionManager';
import { screenCaptureModule } from '../../services/screenCaptureModule';
import type {
  BrawlHighlightMode,
  BrawlPersonality,
  BrawlScanPhase,
  BrawlSettings,
  BrawlSideSelection,
  BrawlSuggestion,
  BrawlTimeControlClass,
  DetectedBoardInfo,
} from '../../types/brawl';
import type { ChessBotProfile } from '../../types/chess';
import { BotAvatarSvg } from '../chess/BotAvatarSvg';
import { NexusMark } from '../NexusLogo';

type SubDrawer = 'none' | 'bot' | 'time' | 'settings';
type BotTierBucket = 'All' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert' | 'Master+';

interface BrawlCompactPanelProps {
  settings: BrawlSettings;
  phase: BrawlScanPhase;
  detectedBoard: DetectedBoardInfo | null;
  statusMessage: string | null;
  suggestion: BrawlSuggestion | null;
  analyzing: boolean;
  pickMode: boolean;
  onConfirmScan: () => void;
  onRescanBoard: () => void;
  onRequestScreenCapture: () => Promise<void>;
  onTogglePickMode: () => void;
  onSelectFeature: (mode: BrawlHighlightMode) => void;
  onSwitchBotQuick: () => void;
  onChallengeBot?: (bot: ChessBotProfile, color: 'w' | 'b') => void;
  onLaunchSideMatch?: (side: BrawlSideSelection, bot: ChessBotProfile) => void;
  onRevokeAll: () => void;
}

const BOT_TIER_BUCKETS: BotTierBucket[] = [
  'All',
  'Beginner',
  'Intermediate',
  'Advanced',
  'Expert',
  'Master+',
];

function matchesTierBucket(bot: ChessBotProfile, bucket: BotTierBucket): boolean {
  if (bucket === 'All') return true;
  if (bucket === 'Beginner') return bot.tier === 'Beginner' || bot.tier === 'Casual';
  if (bucket === 'Master+') {
    return (
      bot.tier === 'Master' ||
      bot.tier === 'Grandmaster' ||
      bot.tier === 'Elite' ||
      bot.tier === 'FINAL BOSS' ||
      bot.tier === 'ULTIMATE'
    );
  }
  return bot.tier === bucket;
}

function mapBotStyleToEngineMode(style: ChessBotProfile['style']): BrawlPersonality {
  switch (style) {
    case 'Aggressive':
    case 'Gambiteer':
      return 'aggressive';
    case 'Tactical':
      return 'tactical';
    case 'Positional':
    case 'Hypermodern':
      return 'positional';
    case 'Solid':
      return 'defensive';
    case 'Endgame Mastery':
      return 'endgame_specialist';
    default:
      return 'balanced';
  }
}

const TIME_CLASSES: Array<{ id: BrawlTimeControlClass; label: string; desc: string }> = [
  { id: 'ultrabullet', label: '<30s', desc: 'Ultra-Fast' },
  { id: 'bullet', label: 'Bullet', desc: '1-2 min' },
  { id: 'blitz', label: 'Blitz', desc: '3-5 min' },
  { id: 'rapid', label: 'Rapid', desc: '10+ min' },
  { id: 'classical', label: 'Classical', desc: 'Deep' },
];

const BUDGET_PRESETS = [
  { ms: 250, label: '250 ms' },
  { ms: 500, label: '500 ms' },
  { ms: 750, label: '750 ms' },
  { ms: 1000, label: '1 sec' },
  { ms: 2000, label: '2 sec' },
];

const PANEL_WIDTH = 368;

export function BrawlCompactPanel({
  settings,
  phase,
  detectedBoard,
  statusMessage,
  suggestion,
  analyzing,
  pickMode,
  onConfirmScan,
  onRescanBoard,
  onRequestScreenCapture,
  onTogglePickMode,
  onSelectFeature,
  onSwitchBotQuick,
  onChallengeBot,
  onLaunchSideMatch,
  onRevokeAll,
}: BrawlCompactPanelProps) {
  const liveBoard = useLiveNexusBoard();
  const extBridge = useExtensionBridgeStatus();
  const [drawer, setDrawer] = useState<SubDrawer>('none');
  const [botTierFilter, setBotTierFilter] = useState<BotTierBucket>('All');
  const [consentRead, setConsentRead] = useState(true);
  const [consentOverlay, setConsentOverlay] = useState(true);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const resolvedPos = clampFloatingCoord(
    settings.panelPos?.x ?? Math.max(12, viewport.w - PANEL_WIDTH - 24),
    settings.panelPos?.y ?? Math.max(72, viewport.h - 420),
    Math.min(PANEL_WIDTH, viewport.w - 24),
    380,
    12
  );

  const [dragOverride, setDragOverride] = useState<{ x: number; y: number } | null>(null);
  const dragOverrideRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const d = dragRef.current;
      const clamped = clampFloatingCoord(
        d.ox + (e.clientX - d.startX),
        d.oy + (e.clientY - d.startY),
        Math.min(PANEL_WIDTH, viewport.w - 24),
        340,
        12
      );
      dragOverrideRef.current = clamped;
      setDragOverride(clamped);
    };
    const onUp = () => {
      if (!dragRef.current) return;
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
  const allBots = useMemo(() => [...CHESS_BOTS, INFINIT_ENTITY], []);
  const filteredBots = useMemo(
    () => allBots.filter((b) => matchesTierBucket(b, botTierFilter)),
    [allBots, botTierFilter]
  );

  const finalX = dragOverride?.x ?? resolvedPos.x;
  const finalY = dragOverride?.y ?? resolvedPos.y;
  const authorized = settings.permissions.screenReadingGranted;

  const handleGrantAndStart = async (alsoCaptureScreen: boolean) => {
    setCaptureError(null);
    grantReadingAndOverlayPermission({
      screenReading: consentRead,
      overlayDisplay: consentOverlay,
    });
    if (alsoCaptureScreen) {
      try {
        await onRequestScreenCapture();
      } catch (err) {
        setCaptureError(
          err instanceof Error ? err.message : 'Screen capture permission was declined.'
        );
      }
    }
  };

  const handleSelectBrawlSide = (side: BrawlSideSelection) => {
    updateBrawlSettings({
      sideSelection: side,
      autoPlayStatus: 'running',
    });
    if (liveBoard && !liveBoard.isOnline && !liveBoard.result) {
      liveBoard.applySideSelection(side);
    }
  };

  const handlePauseResumeBrawl = () => {
    if (!settings.sideSelection) return;
    if (settings.autoPlayStatus === 'running') {
      updateBrawlSettings({ autoPlayStatus: 'paused' });
      liveBoard?.pauseAutoPlay();
    } else if (settings.autoPlayStatus === 'paused') {
      updateBrawlSettings({ autoPlayStatus: 'running' });
      if (liveBoard && !liveBoard.isOnline && !liveBoard.result) {
        liveBoard.resumeAutoPlay();
      }
    } else {
      updateBrawlSettings({ autoPlayStatus: 'running' });
      if (liveBoard && !liveBoard.isOnline && !liveBoard.result) {
        liveBoard.applySideSelection(settings.sideSelection);
      }
    }
  };

  const handleStopBrawlAutoPlay = () => {
    updateBrawlSettings({
      sideSelection: null,
      autoPlayStatus: 'stopped',
    });
    liveBoard?.stopAutoPlay();
  };

  const turnDisplayLabel = liveBoard
    ? liveBoard.result
      ? `Game Over · ${liveBoard.result}`
      : `${liveBoard.turn === 'w' ? 'White' : 'Black'} to move`
    : detectedBoard
      ? detectedBoard.legalMovesCount === 0
        ? 'Game Over · No legal moves'
        : `${detectedBoard.turn === 'w' ? 'White' : 'Black'} to move`
      : 'No active board on screen';

  return (
    <aside
      aria-label="NEXUS Chess Assistant Controls"
      style={{
        left: `${finalX}px`,
        top: `${finalY}px`,
        width: `${Math.min(PANEL_WIDTH, viewport.w - 24)}px`,
        zIndex: 54,
      }}
      className="animate-panel-enter fixed rounded-2xl border border-violet-400/40 bg-[#0A0D18]/96 text-slate-100 shadow-[0_20px_56px_-14px_rgba(124,58,237,0.65)] backdrop-blur-xl overflow-hidden"
    >
      {/* Compact Draggable Header */}
      <header
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            ox: finalX,
            oy: finalY,
          };
        }}
        className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#070A12] px-3.5 py-2.5 cursor-move select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <NexusMark size="sm" animated />
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-wide text-white truncate">
              NEXUS Brawl
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {liveBoard
                ? `${liveBoard.boardLabel} · ${turnDisplayLabel}`
                : authorized
                  ? detectedBoard
                    ? `${detectedBoard.label} · ${detectedBoard.confidence}% sync`
                    : 'Waiting for chessboard'
                  : 'Choose side or grant board access'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => updateBrawlSettings({ panelOpen: false })}
          aria-label="Collapse assistant controls"
          className="rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 p-1.5 text-slate-300"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </header>

      <div className="p-3.5 space-y-3 max-h-[75vh] overflow-y-auto">
        {/* 0. CHOOSE YOUR SIDE & AUTOMATIC SYSTEM PLAY */}
        <div className="rounded-xl border border-violet-400/30 bg-[#070A12] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">Choose Your Side</span>
            <span
              className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                settings.autoPlayStatus === 'running' && settings.sideSelection
                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                  : settings.autoPlayStatus === 'paused' && settings.sideSelection
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                    : 'border-white/15 bg-white/5 text-slate-300'
              }`}
            >
              {settings.autoPlayStatus === 'running' && settings.sideSelection
                ? 'AUTO-PLAY'
                : settings.autoPlayStatus === 'paused' && settings.sideSelection
                  ? 'PAUSED'
                  : settings.sideSelection
                    ? 'READY'
                    : 'MANUAL'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Choose Your Side">
            {(
              [
                { id: 'white', label: 'White', dot: 'bg-slate-100', tip: 'You play White · System plays Black' },
                { id: 'black', label: 'Black', dot: 'bg-slate-800', tip: 'You play Black · System plays White' },
                { id: 'both', label: 'Both', dot: 'bg-gradient-to-r from-slate-100 to-slate-800', tip: 'System controls Both Sides' },
              ] as const
            ).map((opt) => {
              const selected = settings.sideSelection === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={opt.tip}
                  data-brawl-panel-side={opt.id}
                  onClick={() => handleSelectBrawlSide(opt.id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold whitespace-nowrap transition-colors ${
                    selected
                      ? 'border-violet-400 bg-violet-600/30 text-white shadow-[0_0_16px_-4px_rgba(139,92,246,0.7)]'
                      : 'border-white/10 bg-[#101320] text-slate-300 hover:border-violet-400/45 hover:text-white'
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-full ring-1 ring-white/40 ${opt.dot}`} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-cyan-200 font-semibold truncate">
              {formatBrawlSideSummary(settings.sideSelection)}
            </span>
            <span className="font-mono text-[10px] text-slate-300 shrink-0">
              {turnDisplayLabel}
            </span>
          </div>

          {settings.sideSelection && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={handlePauseResumeBrawl}
                className={`flex-1 inline-flex items-center justify-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap transition-colors ${
                  settings.autoPlayStatus === 'running'
                    ? 'border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100'
                    : 'border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100'
                }`}
              >
                {settings.autoPlayStatus === 'running' ? (
                  <>
                    <Pause className="h-3 w-3" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 fill-current" />
                    <span>Resume</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleStopBrawlAutoPlay}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-rose-400/45 bg-rose-500/15 hover:bg-rose-500/25 px-2.5 py-1.5 text-[11px] font-bold text-rose-100 whitespace-nowrap transition-colors"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </button>
              {!liveBoard && onLaunchSideMatch && (
                <button
                  type="button"
                  onClick={() => onLaunchSideMatch(settings.sideSelection!, activeBot)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 px-3 py-1.5 text-xs font-bold text-white whitespace-nowrap transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Play Match in Chess Void</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* 1. PERMISSION-FIRST CONSENT GATE */}
        {!authorized ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-violet-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-xs font-semibold text-white">
                  {SCREEN_PERMISSION_DISCLOSURE.title}
                </h2>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {SCREEN_PERMISSION_DISCLOSURE.sees}
                </p>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {SCREEN_PERMISSION_DISCLOSURE.doesNotDo}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-white/10 pt-2.5">
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Allow screen/page chessboard reading</span>
                <input
                  type="checkbox"
                  checked={consentRead}
                  onChange={(e) => setConsentRead(e.target.checked)}
                  className="accent-violet-500 h-4 w-4"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Allow transparent purple square overlays</span>
                <input
                  type="checkbox"
                  checked={consentOverlay}
                  onChange={(e) => setConsentOverlay(e.target.checked)}
                  className="accent-violet-500 h-4 w-4"
                />
              </label>
            </div>

            {captureError && (
              <p className="text-[11px] text-amber-300">{captureError}</p>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!consentRead}
                onClick={() => handleGrantAndStart(false)}
                className="w-full rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-45 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors"
              >
                Grant Permission &amp; Detect Board
              </button>
              {screenCaptureModule.isSupported() && (
                <button
                  type="button"
                  disabled={!consentRead}
                  onClick={() => handleGrantAndStart(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 hover:border-violet-400/50 disabled:opacity-45 px-3 py-2 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors"
                >
                  <Monitor className="h-3.5 w-3.5 text-violet-300" />
                  <span>Capture Tab / Window / App</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500 text-center">
              Permissions can be revoked anytime in Settings or by holding the button 5 seconds.
            </p>
          </div>
        ) : (
          <>
            {/* 2. BOARD STATUS / DISCOVERY / FAIR-PLAY LINE (NEVER RENDERS A SECOND BOARD) */}
            {phase === 'locked_pvp' ? (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-2.5 flex items-start gap-2 text-[11px] text-amber-100">
                <ShieldAlert className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  Live competitive match detected. Overlays and live recommendations are paused under Fair-Play policy.
                </div>
              </div>
            ) : phase === 'discovered' && detectedBoard ? (
              <div className="rounded-xl border border-violet-400/40 bg-violet-500/10 p-2.5 space-y-2">
                <p className="text-xs font-semibold text-white">
                  Is this the board we&apos;re going to crush?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onConfirmScan}
                    className="flex-1 rounded-lg bg-violet-600 hover:bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
                  >
                    Yes, scan it.
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePickMode}
                    className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 whitespace-nowrap"
                  >
                    Pick another
                  </button>
                </div>
              </div>
            ) : !detectedBoard || phase === 'uncertain' ? (
              <div className="rounded-xl border border-white/12 bg-[#070A12] p-2.5 space-y-2">
                <p className="text-[11px] text-slate-300 leading-snug">
                  {statusMessage ||
                    'No chessboard detected on this screen. Open a chessboard or capture a browser tab / app window.'}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onRescanBoard}
                    className="inline-flex items-center gap-1 rounded-lg bg-violet-600 hover:bg-violet-500 px-2.5 py-1.5 text-[11px] font-semibold text-white whitespace-nowrap"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Re-scan</span>
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePickMode}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:border-violet-400/50 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 whitespace-nowrap"
                  >
                    <Target className="h-3 w-3" />
                    <span>{pickMode ? 'Click Board...' : 'Select Board'}</span>
                  </button>
                  {screenCaptureModule.isSupported() && (
                    <button
                      type="button"
                      onClick={() => onRequestScreenCapture()}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 hover:border-violet-400/50 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 whitespace-nowrap"
                    >
                      <Monitor className="h-3 w-3 text-violet-300" />
                      <span>Capture Screen</span>
                    </button>
                  )}
                </div>
              </div>
            ) : null}

            {/* 3. COMPACT FEATURE BUTTONS (NO SEPARATE CHESSBOARD) */}
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => onSelectFeature('which_piece')}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  settings.highlightMode === 'which_piece'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Crosshair className="h-3.5 w-3.5 text-violet-300" />
                <span>Which Piece?</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectFeature('best_move')}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  settings.highlightMode === 'best_move'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                <span>Best Move</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectFeature('hint')}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  settings.highlightMode === 'hint'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Lightbulb className="h-3.5 w-3.5 text-violet-300" />
                <span>Hint</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectFeature('analysis')}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  settings.highlightMode === 'analysis'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Activity className="h-3.5 w-3.5 text-violet-300" />
                <span>Analysis</span>
              </button>

              <button
                type="button"
                onClick={() => setDrawer((d) => (d === 'bot' ? 'none' : 'bot'))}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  drawer === 'bot'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Bot className="h-3.5 w-3.5 text-violet-300" />
                <span>Bot</span>
              </button>

              <button
                type="button"
                onClick={onSwitchBotQuick}
                title="Cycle playable Stockfish AI opponent"
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#070A12] px-2 py-2 text-[11px] font-medium text-slate-300 hover:border-violet-400/45 hover:text-white whitespace-nowrap transition-colors"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-violet-300" />
                <span>Switch Bot</span>
              </button>

              <button
                type="button"
                onClick={() => setDrawer((d) => (d === 'time' ? 'none' : 'time'))}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  drawer === 'time'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Clock className="h-3.5 w-3.5 text-violet-300" />
                <span>Time</span>
              </button>

              <button
                type="button"
                onClick={() => setDrawer((d) => (d === 'settings' ? 'none' : 'settings'))}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  drawer === 'settings'
                    ? 'border-violet-400 bg-violet-600/30 text-white'
                    : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-violet-400/45 hover:text-white'
                }`}
              >
                <Sliders className="h-3.5 w-3.5 text-violet-300" />
                <span>Settings</span>
              </button>
            </div>

            {/* 4. COMPACT RECOMMENDATION & ANALYSIS OUTPUT */}
            {phase === 'ready' && detectedBoard && (
              <div className="border-t border-white/10 pt-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate">
                    {activeBot.name} · {activeBot.tier} · {formatBotRating(activeBot)}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {settings.timeControlClass} · {settings.responseBudgetMs}ms cap
                  </span>
                </div>

                {analyzing && !suggestion ? (
                  <p className="text-xs text-slate-300">Calculating optimal line...</p>
                ) : suggestion ? (
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-bold text-white">
                        {settings.highlightMode === 'which_piece'
                          ? suggestion.pieceSquareLabel
                          : settings.highlightMode === 'hint'
                            ? `Piece on ${suggestion.fromSquare}`
                            : `${suggestion.san} (${suggestion.fromSquare} → ${suggestion.toSquare})`}
                      </span>
                      <span className="font-mono text-xs font-bold text-cyan-300 tabular-nums">
                        {suggestion.evalLabel}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-300 leading-snug">
                      {settings.highlightMode === 'hint'
                        ? suggestion.hintText
                        : settings.highlightMode === 'which_piece'
                          ? `Focus on moving your ${suggestion.pieceSquareLabel.toLowerCase()}.`
                          : suggestion.explanation}
                    </p>

                    {settings.highlightMode === 'analysis' && suggestion.pvSan.length > 0 && (
                      <p className="font-mono text-[11px] text-violet-200/90 tabular-nums">
                        Line: {suggestion.pvSan.join(' ')}
                      </p>
                    )}

                    <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                      <span>
                        {suggestion.isProvisional ? 'Provisional (time cap)' : 'Complete'} · depth {suggestion.depth}
                      </span>
                      <span className="font-mono">{suggestion.computeMs}ms</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    {detectedBoard.turn === 'w' ? 'White' : 'Black'} to move · Select an action above.
                  </p>
                )}
              </div>
            )}

            {/* 5. COMPACT INLINE DRAWERS (BOT / TIME / SETTINGS) */}
            {drawer === 'bot' && (
              <div className="border-t border-white/10 pt-2.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white">
                    Chess AI Opponents (Stockfish)
                  </div>
                  <span className="font-mono text-[10px] text-violet-300">
                    {activeBot.name} · {formatBotRating(activeBot)}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {BOT_TIER_BUCKETS.map((bucket) => (
                    <button
                      key={bucket}
                      type="button"
                      onClick={() => setBotTierFilter(bucket)}
                      className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
                        botTierFilter === bucket
                          ? 'border-violet-400 bg-violet-600/30 text-white'
                          : 'border-white/10 bg-[#070A12] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {bucket}
                    </button>
                  ))}
                </div>

                <div className="max-h-[220px] overflow-y-auto space-y-1.5 pr-0.5">
                  {filteredBots.map((bot) => {
                    const selected = settings.selectedBotId === bot.id;
                    return (
                      <div
                        key={bot.id}
                        className={`rounded-xl border p-2 transition-colors ${
                          selected
                            ? 'border-violet-400 bg-violet-600/20'
                            : 'border-white/10 bg-[#070A12] hover:border-white/25'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            updateBrawlSettings({
                              selectedBotId: bot.id,
                              personality: mapBotStyleToEngineMode(bot.style),
                            })
                          }
                          className="w-full flex items-center gap-2.5 text-left"
                        >
                          <BotAvatarSvg bot={bot} className="w-8 h-8 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-bold text-white truncate">
                                {bot.name}
                              </span>
                              <span className="font-mono text-[10px] font-bold text-violet-300 shrink-0">
                                {formatBotRating(bot)}
                              </span>
                            </div>
                            <div className="text-[10px] text-cyan-300 truncate">
                              {bot.tier} · {bot.style}
                            </div>
                            <p className="text-[10px] text-slate-400 line-clamp-1">
                              {bot.difficultySummary || bot.personality}
                            </p>
                          </div>
                        </button>
                        {onChallengeBot && (
                          <div className="mt-1.5 flex items-center gap-1.5 pl-10">
                            <button
                              type="button"
                              onClick={() => {
                                updateBrawlSettings({
                                  selectedBotId: bot.id,
                                  personality: mapBotStyleToEngineMode(bot.style),
                                  panelOpen: false,
                                });
                                onChallengeBot(bot, 'w');
                              }}
                              className="flex-1 rounded-md border border-white/15 bg-white/10 hover:bg-violet-600 hover:border-violet-400 px-2 py-1 text-[10px] font-bold text-white transition-colors"
                            >
                              Play White
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updateBrawlSettings({
                                  selectedBotId: bot.id,
                                  personality: mapBotStyleToEngineMode(bot.style),
                                  panelOpen: false,
                                });
                                onChallengeBot(bot, 'b');
                              }}
                              className="flex-1 rounded-md border border-white/15 bg-[#121626] hover:bg-violet-600 hover:border-violet-400 px-2 py-1 text-[10px] font-bold text-slate-200 hover:text-white transition-colors"
                            >
                              Play Black
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {drawer === 'time' && (
              <div className="border-t border-white/10 pt-2.5 space-y-2.5">
                <div>
                  <div className="text-xs font-semibold text-white mb-1.5">Game Time Control</div>
                  <div className="grid grid-cols-5 gap-1">
                    {TIME_CLASSES.map((tc) => (
                      <button
                        key={tc.id}
                        type="button"
                        onClick={() => updateBrawlSettings({ timeControlClass: tc.id })}
                        className={`rounded-lg border px-1.5 py-1.5 text-center text-[11px] font-medium whitespace-nowrap ${
                          settings.timeControlClass === tc.id
                            ? 'border-violet-400 bg-violet-600/30 text-white'
                            : 'border-white/10 bg-[#070A12] text-slate-300'
                        }`}
                      >
                        {tc.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-white">Response Time Target</span>
                    <span className="font-mono text-[11px] text-violet-300 tabular-nums">
                      {settings.responseBudgetMs}ms
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {BUDGET_PRESETS.map((b) => (
                      <button
                        key={b.ms}
                        type="button"
                        onClick={() => updateBrawlSettings({ responseBudgetMs: b.ms })}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-mono font-medium whitespace-nowrap ${
                          settings.responseBudgetMs === b.ms
                            ? 'border-violet-400 bg-violet-600/30 text-white'
                            : 'border-white/10 bg-[#070A12] text-slate-300'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        updateBrawlSettings({ responseBudgetMs: settings.customBudgetMs })
                      }
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                        !BUDGET_PRESETS.some((p) => p.ms === settings.responseBudgetMs)
                          ? 'border-violet-400 bg-violet-600/30 text-white'
                          : 'border-white/10 bg-[#070A12] text-slate-300'
                      }`}
                    >
                      Custom
                    </button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="range"
                      min={250}
                      max={4000}
                      step={50}
                      value={settings.responseBudgetMs}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        updateBrawlSettings({ responseBudgetMs: v, customBudgetMs: v });
                      }}
                      className="flex-1 accent-violet-500 cursor-pointer"
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-slate-400">
                    250ms is the fastest target. Best available move returns if the deadline is reached.
                  </p>
                </div>
              </div>
            )}

            {drawer === 'settings' && (
              <div className="border-t border-white/10 pt-2.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-white">
                  <span className="flex items-center gap-1.5">
                    <Eye className="h-3.5 w-3.5 text-violet-300" />
                    <span>Purple Square Overlays</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateBrawlSettings({
                        overlay: { enabled: !settings.overlay.enabled },
                      })
                    }
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      settings.overlay.enabled
                        ? 'bg-violet-600 text-white'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {settings.overlay.enabled ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between text-slate-300">
                    <span>Overlay Opacity</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(settings.overlay.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={settings.overlay.opacity}
                    onChange={(e) =>
                      updateBrawlSettings({ overlay: { opacity: Number(e.target.value) } })
                    }
                    className="w-full accent-violet-500 cursor-pointer"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateBrawlSettings({ overlay: { showArrow: !settings.overlay.showArrow } })
                    }
                    className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 whitespace-nowrap"
                  >
                    Arrow: {settings.overlay.showArrow ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateBrawlSettings({ autoSync: !settings.autoSync })}
                    className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 whitespace-nowrap"
                  >
                    Auto-Sync: {settings.autoSync ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={onRescanBoard}
                    className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 whitespace-nowrap"
                  >
                    Re-scan Board
                  </button>
                </div>

                <div className="border-t border-white/10 pt-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {screenCaptureModule.isActive()
                      ? 'Screen capture active'
                      : 'Page detection active'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      revokeAllScreenPermissions();
                      onRevokeAll();
                    }}
                    className="rounded-lg border border-rose-400/35 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] font-medium text-rose-200 whitespace-nowrap"
                  >
                    Revoke Permissions
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Global Cross-Tab Browser Extension Bar */}
        <div className="border-t border-white/10 pt-2.5 flex items-center justify-between gap-2 text-[11px]">
          {extBridge.connected ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
              <Globe className="h-3.5 w-3.5 shrink-0" />
              <span>Global Overlay Connected (All Tabs)</span>
            </span>
          ) : (
            <>
              <span className="text-slate-400 truncate" title="Load unpacked in chrome://extensions for Facebook, YouTube, Google & all sites">
                Global Overlay (All Websites)
              </span>
              <a
                href="/api/brawl/extension-bundle.zip"
                download="nexus-brawl-extension.zip"
                className="inline-flex items-center gap-1 rounded-xl border border-violet-400/45 bg-violet-600/20 hover:bg-violet-600/35 px-2.5 py-1 text-[11px] font-bold text-violet-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="h-3 w-3" />
                <span>Install Extension</span>
              </a>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
