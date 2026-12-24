import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Power,
  Radar,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { CHESS_BOTS, INFINIT_ENTITY, formatBotRating, getBotById } from '../../data/chessBots';
import { mapBotStyleToPersonality } from '../../../shared/chessBotCatalog';
import {
  BRAWL_RESPONSE_TIME_OPTIONS,
  MAX_RESPONSE_TIME_MS,
  MIN_RESPONSE_TIME_MS,
  RESPONSE_TIME_STEP_MS,
  clampResponseTimeMs,
  formatResponseTimeLabel,
} from '../../services/brawlLogic';
import {
  isNativeFloatingOrbActive,
  setBrawlMasterActive,
  updateBrawlSettings,
  useBrawlSettings,
} from '../../services/brawlPreferences';
import {
  triggerBrawlScan,
  triggerBrawlStop,
  useBrawlLiveState,
} from '../../services/brawlLiveStore';
import { BotAvatarSvg } from '../chess/BotAvatarSvg';
import { BrawlLogo } from './BrawlLogo';
import { formatBrawlPieceName } from './BrawlPurpleBox';

/**
 * Central Master Control Hub inside the main BRAWL section of NEXORA.
 * Connects directly to the EXACT SAME `brawlPreferences` + `brawlLiveStore` +
 * `BrawlAssistantHost` engine as the Floating BRAWL assistant (zero duplicate engines).
 */
export function BrawlControlHub() {
  const settings = useBrawlSettings();
  const live = useBrawlLiveState();
  const [nativeOrbActive, setNativeOrbActive] = useState(() => isNativeFloatingOrbActive());
  const [botDropdownOpen, setBotDropdownOpen] = useState(false);

  useEffect(() => {
    const syncNative = () => setNativeOrbActive(isNativeFloatingOrbActive());
    syncNative();
    window.addEventListener('nexus-native-status-changed', syncNative);
    window.addEventListener('focus', syncNative);
    return () => {
      window.removeEventListener('nexus-native-status-changed', syncNative);
      window.removeEventListener('focus', syncNative);
    };
  }, []);

  const isMasterActive = settings.active || nativeOrbActive;
  const activeBot = useMemo(
    () => getBotById(settings.selectedBotId) || getBotById('bot_strategist_1800')!,
    [settings.selectedBotId]
  );
  const officialBots = useMemo(() => [...CHESS_BOTS, INFINIT_ENTITY], []);

  const responseDelayMs = clampResponseTimeMs(settings.responseDelayMs);
  const sliderPct =
    ((responseDelayMs - MIN_RESPONSE_TIME_MS) / (MAX_RESPONSE_TIME_MS - MIN_RESPONSE_TIME_MS)) * 100;

  const waitingForTurn =
    live.phase === 'ready' &&
    Boolean(live.detectedBoard) &&
    live.detectedBoard?.source === 'nexus_dom' &&
    live.detectedBoard.turn !== settings.whichPlay &&
    live.detectedBoard.legalMovesCount > 0;

  function handleSetActive(next: boolean) {
    setBrawlMasterActive(next, { openPanel: next, autoScan: next });
  }

  function handleScanOrStop() {
    if (settings.scanningEnabled) {
      if (!triggerBrawlStop()) {
        updateBrawlSettings({ scanningEnabled: false });
      }
      return;
    }
    if (!isMasterActive) {
      setBrawlMasterActive(true, { openPanel: true, autoScan: true });
      return;
    }
    if (!triggerBrawlScan()) {
      updateBrawlSettings({ active: true, scanningEnabled: true });
    }
  }

  return (
    <section
      aria-label="NEXORA BRAWL Master Control"
      className="relative rounded-3xl border border-purple-400/35 bg-[linear-gradient(145deg,rgba(14,10,30,0.96)_0%,rgba(7,6,15,0.98)_58%,rgba(8,15,32,0.96)_100%)] p-4 sm:p-5 shadow-[inset_0_1px_0_rgba(233,213,255,0.16),0_26px_64px_-24px_rgba(109,40,217,0.7)] space-y-4"
    >
      {/* Subtle Ambient Electric Blue + Violet Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl bg-[radial-gradient(ellipse_55%_70%_at_8%_0%,rgba(139,92,246,0.22),transparent_60%),radial-gradient(ellipse_48%_60%_at_94%_100%,rgba(59,130,246,0.16),transparent_60%)]"
      />

      {/* Top Row: Redesigned Futuristic BRAWL Logo + Master ACTIVE / INACTIVE Toggle */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 border-b border-purple-400/20 pb-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <BrawlLogo
            size="lg"
            active={isMasterActive}
            animated={isMasterActive}
            scanning={isMasterActive && (live.phase === 'scanning' || live.analyzing)}
            subtitle="Unified Floating Assistant · Single Engine · Live Sync"
          />
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest whitespace-nowrap ${
              isMasterActive
                ? 'border-purple-300/60 bg-purple-500/20 text-purple-100'
                : 'border-white/15 bg-white/[0.04] text-slate-400'
            }`}
          >
            <Power className="h-3 w-3" />
            <span>{isMasterActive ? 'Active' : 'Inactive'}</span>
          </span>
        </div>

        {/* Master ACTIVE / INACTIVE Segmented Control */}
        <div
          className="inline-flex rounded-xl border border-purple-400/30 bg-[#05040B]/90 p-1 shadow-inner"
          role="radiogroup"
          aria-label="BRAWL Assistant Activation"
        >
          <button
            type="button"
            role="radio"
            aria-checked={isMasterActive}
            onClick={() => handleSetActive(true)}
            className={`brawl-glass-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-4 text-xs font-extrabold uppercase tracking-wider whitespace-nowrap ${
              isMasterActive
                ? 'border-purple-300/80 bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600 text-white shadow-[0_0_20px_-6px_rgba(168,85,247,0.9)]'
                : 'border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-white'
            }`}
          >
            <span>Active</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!isMasterActive}
            onClick={() => handleSetActive(false)}
            className={`brawl-glass-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-4 text-xs font-extrabold uppercase tracking-wider whitespace-nowrap ${
              !isMasterActive
                ? 'border-rose-400/60 bg-rose-500/20 text-rose-100'
                : 'border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-white'
            }`}
          >
            <span>Inactive</span>
          </button>
        </div>
      </div>

      {/* Exact Four Purple-Box Controls — Shared With Floating BRAWL */}
      <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* BOX 1: BOARD SCANNING / DETECTION */}
        <div className="flex flex-col justify-between rounded-2xl border border-purple-400/35 bg-[linear-gradient(165deg,rgba(29,17,58,0.68)_0%,rgba(9,7,18,0.92)_100%)] p-3.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.14)] space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold tracking-wide text-purple-100">Board Scanner</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400 tabular-nums">
                {!isMasterActive
                  ? 'Assistant is Inactive'
                  : live.detectedBoard
                    ? `${live.detectedBoard.label} · ${live.detectedBoard.confidence}%`
                    : settings.scanningEnabled
                      ? 'Searching visible board'
                      : 'Ready to scan'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleScanOrStop}
              className={`brawl-glass-btn inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[11px] font-extrabold uppercase tracking-wider whitespace-nowrap ${
                isMasterActive && settings.scanningEnabled
                  ? 'border-rose-400/55 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30'
                  : 'border-purple-300/65 bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600 text-white hover:from-violet-500 hover:to-indigo-500'
              }`}
            >
              {isMasterActive && settings.scanningEnabled ? (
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

          <div className="rounded-xl border border-white/[0.08] bg-[#06050D]/80 px-2.5 py-2 text-xs">
            {!isMasterActive ? (
              <span className="text-slate-400">Turn Active to enable scanning &amp; live suggestions.</span>
            ) : live.phase === 'scanning' ? (
              <span className="inline-flex items-center gap-2 font-semibold text-purple-200">
                <Radar className="h-3.5 w-3.5 animate-spin text-purple-300" />
                <span>Scanning 64 squares...</span>
              </span>
            ) : live.phase === 'locked_pvp' ? (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>Paused for live PvP Fair Play</span>
              </span>
            ) : waitingForTurn ? (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-purple-200">
                  {live.detectedBoard?.turn === 'w' ? 'White' : 'Black'} to move
                </span>
                <button
                  type="button"
                  onClick={() => updateBrawlSettings({ whichPlay: live.detectedBoard!.turn })}
                  className="shrink-0 rounded-md border border-sky-400/45 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-200 hover:bg-sky-500/25"
                >
                  Switch
                </button>
              </div>
            ) : live.engineUnavailable && !live.suggestion ? (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{live.unavailableReason || 'Engine unavailable'}</span>
              </span>
            ) : live.suggestion ? (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-display font-bold text-white">
                  {formatBrawlPieceName(live.suggestion.movedPiece)} · {live.suggestion.san}{' '}
                  <span className="font-mono text-[11px] font-semibold uppercase text-purple-300">
                    {live.suggestion.fromSquare}→{live.suggestion.toSquare}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[11px] font-bold text-sky-300 tabular-nums">
                  {live.suggestion.evalLabel}
                </span>
              </div>
            ) : (
              <span className="text-slate-400">
                {live.statusMessage || 'Open a chessboard and tap Scan.'}
              </span>
            )}
          </div>
        </div>

        {/* BOX 2: WHICH PIECE? (SIDE SELECTION) */}
        <div className="flex flex-col justify-between rounded-2xl border border-purple-400/35 bg-[linear-gradient(165deg,rgba(24,15,48,0.64)_0%,rgba(9,7,18,0.92)_100%)] p-3.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.12)] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide text-purple-100">Which Piece?</span>
            <span className="font-mono text-[10px] font-bold uppercase text-sky-300">
              {settings.whichPlay === 'w' ? 'White' : 'Black'}
            </span>
          </div>
          <div
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.08] bg-[#06050D]/80 p-1"
            role="radiogroup"
            aria-label="Which Piece"
          >
            <button
              type="button"
              role="radio"
              aria-checked={settings.whichPlay === 'w'}
              onClick={() => updateBrawlSettings({ whichPlay: 'w' })}
              className={`brawl-glass-btn inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border px-2 text-xs font-extrabold tracking-wide whitespace-nowrap ${
                settings.whichPlay === 'w'
                  ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/55 via-purple-600/45 to-indigo-600/45 text-white shadow-[0_0_16px_-6px_rgba(168,85,247,0.9)]'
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
              onClick={() => updateBrawlSettings({ whichPlay: 'b' })}
              className={`brawl-glass-btn inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border px-2 text-xs font-extrabold tracking-wide whitespace-nowrap ${
                settings.whichPlay === 'b'
                  ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/55 via-purple-600/45 to-indigo-600/45 text-white shadow-[0_0_16px_-6px_rgba(168,85,247,0.9)]'
                  : 'border-transparent text-slate-400 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-slate-950 ring-1 ring-white/60" />
              <span>BLACK</span>
            </button>
          </div>
        </div>

        {/* BOX 3: BOT SWITCHING */}
        <div className="relative flex flex-col justify-between rounded-2xl border border-purple-400/35 bg-[linear-gradient(165deg,rgba(24,15,48,0.64)_0%,rgba(9,7,18,0.92)_100%)] p-3.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.12)] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wide text-purple-100">Bot Engine</span>
            <span className="font-mono text-[10px] font-bold text-sky-300 tabular-nums">
              {formatBotRating(activeBot)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setBotDropdownOpen((v) => !v)}
            aria-expanded={botDropdownOpen}
            className={`brawl-glass-btn flex min-h-[48px] w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left ${
              botDropdownOpen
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
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-purple-300 transition-transform duration-150 ${
                botDropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {botDropdownOpen && (
            <div className="absolute left-3.5 right-3.5 top-full z-30 mt-1.5 max-h-[220px] space-y-1 overflow-y-auto overscroll-contain rounded-xl border border-purple-400/35 bg-[#070511]/98 p-1.5 shadow-[0_20px_50px_-10px_rgba(88,28,135,0.9)] backdrop-blur-2xl">
              {officialBots.map((bot) => {
                const selected = bot.id === settings.selectedBotId;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => {
                      updateBrawlSettings({
                        selectedBotId: bot.id,
                        personality: mapBotStyleToPersonality(bot.style),
                      });
                      setBotDropdownOpen(false);
                    }}
                    className={`flex min-h-[38px] w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                      selected
                        ? 'border-purple-400/80 bg-gradient-to-r from-violet-600/35 to-indigo-600/20'
                        : 'border-transparent hover:border-purple-400/35 hover:bg-white/[0.04]'
                    }`}
                  >
                    <BotAvatarSvg bot={bot} className="h-5 w-5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">
                      {bot.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-purple-200 tabular-nums">
                      {formatBotRating(bot)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* BOX 4: RESPONSE TIME (0.25s – 3s) */}
        <div className="flex flex-col justify-between rounded-2xl border border-purple-400/35 bg-[linear-gradient(165deg,rgba(24,15,48,0.64)_0%,rgba(9,7,18,0.92)_100%)] p-3.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.12)] space-y-2.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="brawl-hub-response-slider"
              className="text-xs font-bold tracking-wide text-purple-100"
            >
              Response Time
            </label>
            <span className="font-mono text-xs font-extrabold text-sky-300 tabular-nums">
              {formatResponseTimeLabel(responseDelayMs)}
            </span>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#06050D]/80 px-2.5 py-2 space-y-2">
            <input
              id="brawl-hub-response-slider"
              type="range"
              min={MIN_RESPONSE_TIME_MS}
              max={MAX_RESPONSE_TIME_MS}
              step={RESPONSE_TIME_STEP_MS}
              value={responseDelayMs}
              onChange={(e) =>
                updateBrawlSettings({ responseDelayMs: clampResponseTimeMs(Number(e.target.value)) })
              }
              aria-label="Response Time"
              style={{
                background: `linear-gradient(to right, #3B82F6 0%, #8B5CF6 ${Math.max(0, sliderPct * 0.65)}%, #C084FC ${sliderPct}%, rgba(255,255,255,0.14) ${sliderPct}%, rgba(255,255,255,0.14) 100%)`,
              }}
              className="h-2 w-full cursor-pointer appearance-none rounded-full accent-purple-300"
            />
            <div className="grid grid-cols-6 gap-1">
              {BRAWL_RESPONSE_TIME_OPTIONS.map((opt) => {
                const isActive = Math.abs(responseDelayMs - opt.ms) < RESPONSE_TIME_STEP_MS;
                return (
                  <button
                    key={opt.ms}
                    type="button"
                    onClick={() => updateBrawlSettings({ responseDelayMs: opt.ms })}
                    className={`min-h-[28px] rounded-md border font-mono text-[9.5px] font-bold tabular-nums whitespace-nowrap transition-colors ${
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
        </div>
      </div>
    </section>
  );
}
