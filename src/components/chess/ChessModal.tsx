import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  FlaskConical,
  HardDrive,
  Infinity as InfinityIcon,
  Microscope,
  Palette,
  Play,
  Search,
  Shield,
  Shuffle,
  Sparkles,
  Swords,
  Undo2,
  X,
} from 'lucide-react';
import { fenToState, stateToFen } from '../../../shared/chessRules';
import {
  BOT_TIER_DEFINITIONS,
  CHESS_BOTS,
  INFINIT_ENTITY,
} from '../../data/chessBots';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { stockfishService } from '../../engine/stockfishService';
import { apiRequest } from '../../services/api';
import { saveChessPreferences, useChessPreferences } from '../../services/chessPreferences';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  type BoardThemeId,
  type BotDifficultyTier,
  type BotVictoryRecord,
  type ChessBotProfile,
  type InfinitCapabilities,
  type InfinitMatchConfig,
  type PieceSetId,
} from '../../types/chess';
import { BOARD_THEME_LIST } from './BoardThemes';
import { BotAvatarSvg } from './BotAvatarSvg';
import { InfinitEmblemSvg } from './InfinitEmblemSvg';

export interface ChessModalChallengePayload {
  bot: ChessBotProfile;
  playerColor: 'w' | 'b';
  timeControlId: string;
  customFen?: string | null;
  infinitConfig?: InfinitMatchConfig | null;
}

interface Props {
  open: boolean;
  initialSection?: 'overview' | 'infinit';
  activeBotId?: string | null;
  isAuthed: boolean;
  onClose: () => void;
  onChallenge: (payload: ChessModalChallengePayload) => void;
  onOpenInfinitAnalysis: (fen?: string | null) => void;
  onOpenCustomBoard: () => void;
}

const STANDARD_TIERS: Array<'All' | Exclude<BotDifficultyTier, 'ULTIMATE'>> = [
  'All',
  'Beginner',
  'Casual',
  'Intermediate',
  'Advanced',
  'Expert',
  'Master',
  'Grandmaster',
  'Elite',
  'FINAL BOSS',
];

const PIECE_SET_OPTIONS: Array<{ id: PieceSetId; label: string }> = [
  { id: 'classic_staunton', label: 'Classic Staunton' },
  { id: 'modern', label: 'Modern Geometric' },
  { id: 'minimal', label: 'Minimal Flat' },
  { id: 'wooden', label: 'Carved Walnut' },
  { id: 'glass', label: 'Frosted Crystal' },
  { id: 'metallic', label: 'Brushed Steel' },
  { id: 'three_d', label: '3D Relief' },
  { id: 'artistic', label: 'Void Artistic' },
];

const THINK_BUDGET_OPTIONS = [
  { label: '1.5s Fast', ms: 1500 },
  { label: '3s Standard', ms: 3000 },
  { label: '5s Deep', ms: 5000 },
  { label: '10s Master', ms: 10000 },
  { label: '15s Max', ms: 15000 },
];

export function ChessModal({
  open,
  initialSection = 'overview',
  activeBotId = null,
  isAuthed,
  onClose,
  onChallenge,
  onOpenInfinitAnalysis,
  onOpenCustomBoard,
}: Props) {
  const prefs = useChessPreferences();

  const [section, setSection] = useState<'overview' | 'infinit'>(initialSection);
  const [tier, setTier] = useState<'All' | Exclude<BotDifficultyTier, 'ULTIMATE'>>('All');
  const [query, setQuery] = useState('');
  const [selectedStandardId, setSelectedStandardId] = useState<string>(
    activeBotId && activeBotId !== INFINIT_ENTITY.id ? activeBotId : CHESS_BOTS[0].id
  );
  const [standardColor, setStandardColor] = useState<'w' | 'b' | 'random'>('w');
  const [standardTc, setStandardTc] = useState<string>('10+0');
  const [botRecords, setBotRecords] = useState<Record<string, BotVictoryRecord>>({});

  // INFINIT Hardware & Challenge Configurator State
  const [caps, setCaps] = useState<InfinitCapabilities | null>(null);
  const [infinitColor, setInfinitColor] = useState<'w' | 'b' | 'random'>('w');
  const [infinitTc, setInfinitTc] = useState<string>('10+0');
  const [thinkTimeMs, setThinkTimeMs] = useState<number>(3000);
  const [maxDepth, setMaxDepth] = useState<number>(0);
  const [threads, setThreads] = useState<number>(4);
  const [hashMb, setHashMb] = useState<number>(256);
  const [takebacksEnabled, setTakebacksEnabled] = useState<boolean>(true);
  const [positionMode, setPositionMode] = useState<'standard' | 'custom'>('standard');
  const [customFenInput, setCustomFenInput] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setSection(initialSection);
    if (activeBotId && activeBotId !== INFINIT_ENTITY.id) {
      setSelectedStandardId(activeBotId);
    }
  }, [open, initialSection, activeBotId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    stockfishService.getInfinitCapabilities().then((c) => {
      if (cancelled) return;
      setCaps(c);
      setThreads(c.recommendedThreads);
      setHashMb(c.recommendedHashMb);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !isAuthed) {
      setBotRecords({});
      return;
    }
    let cancelled = false;
    apiRequest<{ botRecords: BotVictoryRecord[] }>('/api/chess/progression')
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, BotVictoryRecord> = {};
        for (const r of res.botRecords || []) map[r.bot_id] = r;
        setBotRecords(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, isAuthed]);

  const filteredStandardBots = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CHESS_BOTS.filter((b) => {
      if (tier !== 'All' && b.tier !== tier) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.style.toLowerCase().includes(q) ||
        b.tier.toLowerCase().includes(q) ||
        String(b.rating).includes(q)
      );
    });
  }, [tier, query]);

  const selectedStandardBot = useMemo(
    () =>
      CHESS_BOTS.find((b) => b.id === selectedStandardId) ||
      filteredStandardBots[0] ||
      CHESS_BOTS[0],
    [selectedStandardId, filteredStandardBots]
  );

  const parsedCustomFen = useMemo(() => {
    if (positionMode !== 'custom') return { valid: true, fen: null as string | null };
    const trimmed = customFenInput.trim();
    if (!trimmed) return { valid: false, fen: null };
    const st = fenToState(trimmed);
    return st ? { valid: true, fen: stateToFen(st) } : { valid: false, fen: null };
  }, [positionMode, customFenInput]);

  if (!open) return null;

  function resolveColor(choice: 'w' | 'b' | 'random'): 'w' | 'b' {
    if (choice === 'random') return Math.random() < 0.5 ? 'w' : 'b';
    return choice;
  }

  function launchStandard(bot: ChessBotProfile) {
    arcadeAudio.playClick();
    onChallenge({
      bot,
      playerColor: resolveColor(standardColor),
      timeControlId: standardTc,
      customFen: null,
      infinitConfig: null,
    });
  }

  function launchInfinit() {
    if (positionMode === 'custom' && !parsedCustomFen.valid) return;
    arcadeAudio.playClick();
    onChallenge({
      bot: {
        ...INFINIT_ENTITY,
        moveTimeMs: thinkTimeMs,
        maxDepth,
      },
      playerColor: resolveColor(infinitColor),
      timeControlId: infinitTc,
      customFen: positionMode === 'custom' ? parsedCustomFen.fen : null,
      infinitConfig: {
        thinkTimeMs,
        maxDepth,
        threads,
        hashMb,
        multiPv: 1,
        takebacksEnabled,
      },
    });
  }

  const hashOptions = useMemo(() => {
    const maxHash = caps?.safeMaxHashMb || 512;
    return [64, 128, 256, 512, 768, 1024].filter((v) => v <= maxHash);
  }, [caps?.safeMaxHashMb]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5 overflow-y-auto overscroll-contain"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="NEXORA Chess AI Challenge Modal"
    >
      <div className="animate-modal-enter relative w-full max-w-6xl max-h-[92vh] overflow-y-auto overscroll-contain rounded-3xl border border-violet-400/25 bg-[#070910] shadow-[0_32px_100px_-20px_rgba(124,58,237,0.65)]">
        {/* Top Ambient Rim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(ellipse_70%_80%_at_50%_0%,rgba(124,58,237,0.22),transparent_70%)]"
        />

        {/* Modal Header */}
        <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#070910]/95 backdrop-blur-md px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3 min-w-0">
            {section === 'infinit' ? (
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  setSection('overview');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#101320] hover:border-violet-400/50 px-3 py-1.5 text-xs font-bold text-slate-200 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>All AI Opponents</span>
              </button>
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-400/35 bg-violet-500/15 text-violet-300 shrink-0">
                <Swords className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-violet-300">
                NEXORA CHESS VOID · AI CHALLENGE INTERFACE
              </div>
              <h2 className="font-display text-lg sm:text-xl font-extrabold text-white truncate">
                {section === 'infinit'
                  ? '∞ INFINIT — Ultimate Chess Intelligence'
                  : 'Select Your Opponent'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                onOpenInfinitAnalysis(positionMode === 'custom' ? parsedCustomFen.fen : null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 px-3.5 py-2 text-xs font-bold text-violet-200 whitespace-nowrap"
            >
              <Microscope className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">INFINIT Analysis Mode</span>
              <span className="sm:hidden">Analyze</span>
            </button>

            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                onClose();
              }}
              aria-label="Close Chess Modal"
              className="rounded-xl border border-white/15 bg-[#101320] hover:border-white/35 p-2 text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* BODY: OVERVIEW (Section A: Standard AI + Section B: THE ULTIMATE ENTITY) */}
        {section === 'overview' && (
          <div className="relative z-10 p-5 sm:p-7 space-y-7">
            {/* B. THE ULTIMATE ENTITY — Dominant Obsidian & Deep Violet Showcase */}
            <section
              aria-label="The Ultimate Entity: INFINIT"
              className="relative overflow-hidden rounded-3xl border border-violet-500/50 bg-[#05050A] p-6 sm:p-7 shadow-[0_24px_80px_-24px_rgba(139,92,246,0.75)]"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_85%_at_85%_50%,rgba(124,58,237,0.28),transparent_70%),radial-gradient(ellipse_40%_60%_at_12%_20%,rgba(88,28,135,0.22),transparent_70%)]"
              />
              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[auto_minmax(0,1fr)_auto] gap-6 items-center">
                <InfinitEmblemSvg className="w-20 h-20 sm:w-24 sm:h-24" animated />

                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono uppercase tracking-[0.2em]">
                    <span className="text-violet-300 font-bold">THE ULTIMATE ENTITY</span>
                    <span className="text-white/25">·</span>
                    <span className="text-slate-300">UNRATED — MAXIMUM ENGINE STRENGTH</span>
                    <span className="text-white/25">·</span>
                    <span className="text-violet-200 font-bold">∞ ELO</span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-3">
                    <h3 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                      ∞ INFINIT
                    </h3>
                    <span className="font-mono text-xs font-bold tracking-widest uppercase text-violet-300">
                      THE LIMIT DOES NOT EXIST.
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-3xl">
                    {INFINIT_ENTITY.personality}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] font-mono text-slate-400">
                    <span>
                      Engine:{' '}
                      <strong className="text-slate-200">
                        {caps?.engineName || 'Stockfish 17.1 WASM Multithreaded'}
                      </strong>
                    </span>
                    <span className="text-white/20">·</span>
                    <span>
                      Hardware:{' '}
                      <strong className="text-violet-200 tabular-nums">
                        {caps ? `${caps.recommendedThreads} Threads · ${caps.recommendedHashMb} MB Hash` : 'Auto-detecting...'}
                      </strong>
                    </span>
                    <span className="text-white/20">·</span>
                    <span>
                      Status: <strong className="text-emerald-300">ACTIVE</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      setSection('infinit');
                    }}
                    className="nexus-cta-primary inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600 hover:from-violet-500 hover:via-purple-500 hover:to-indigo-500 px-5 py-3 text-xs font-extrabold uppercase tracking-wider text-white shadow-[0_12px_32px_-8px_rgba(139,92,246,0.85)] whitespace-nowrap"
                  >
                    <InfinityIcon className="h-4 w-4" />
                    <span>Enter ∞ INFINIT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      onOpenInfinitAnalysis(null);
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-violet-400/35 bg-[#0D0B18] hover:border-violet-400/70 hover:bg-violet-500/15 px-4 py-2.5 text-xs font-bold text-violet-200 whitespace-nowrap"
                  >
                    <Microscope className="h-3.5 w-3.5" />
                    <span>INFINIT Analysis</span>
                  </button>
                </div>
              </div>
            </section>

            {/* A. STANDARD AI OPPONENTS (400 - 3500 ELO) */}
            <section aria-label="Standard AI Opponents" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-slate-400">
                    <Bot className="h-3.5 w-3.5 text-cyan-300" />
                    <span>Standard AI Challengers · 400 – 3500 ELO</span>
                  </div>
                  <h3 className="font-display text-xl font-extrabold text-white mt-0.5">
                    Calibrated Stockfish Opponents ({CHESS_BOTS.length})
                  </h3>
                </div>

                {/* Quick Match Controls for Selected Standard Bot */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-52">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter bots or ELO..."
                      className="w-full rounded-xl border border-white/10 bg-[#101320] pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      onOpenCustomBoard();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-2 text-xs font-semibold text-cyan-200 whitespace-nowrap"
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    <span>Custom Position</span>
                  </button>
                </div>
              </div>

              {/* Tier Filter Strip */}
              <div className="flex flex-wrap gap-1.5">
                {STANDARD_TIERS.map((t) => {
                  const meta = BOT_TIER_DEFINITIONS.find((d) => d.tier === t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTier(t)}
                      className={`rounded-xl px-2.5 py-1.5 text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                        tier === t
                          ? 'border-violet-400 bg-violet-500/20 text-white'
                          : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {t === 'All' ? `All (${CHESS_BOTS.length})` : `${t} (${meta?.eloRange})`}
                    </button>
                  );
                })}
              </div>

              {/* Active Standard Bot Inspector + Quick Challenge Strip */}
              <div className="rounded-2xl border border-white/15 bg-[#0D101B] p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-4 items-center">
                <div className="flex items-center gap-4 min-w-0">
                  <BotAvatarSvg bot={selectedStandardBot} className="w-14 h-14 shrink-0" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-display text-lg font-extrabold text-white">
                        {selectedStandardBot.name}
                      </span>
                      <span className="font-mono font-bold text-violet-300 tabular-nums">
                        {selectedStandardBot.rating} ELO
                      </span>
                      <span className="text-white/20">·</span>
                      <span className="text-slate-300">{selectedStandardBot.tier}</span>
                      <span className="text-white/20">·</span>
                      <span className="text-cyan-300">{selectedStandardBot.style}</span>
                    </div>
                    <p className="text-xs text-slate-300 line-clamp-2">
                      {selectedStandardBot.difficultySummary || selectedStandardBot.personality}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={standardTc}
                    onChange={(e) => setStandardTc(e.target.value)}
                    aria-label="Standard match time control"
                    className="rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs font-mono font-bold text-white focus:border-violet-400 focus:outline-none"
                  >
                    {TIMED_CHESS_CONTROLS.map((tc) => (
                      <option key={tc.id} value={tc.id} className="bg-[#0B0E1A]">
                        {tc.label} ({tc.category})
                      </option>
                    ))}
                    <option value={NO_TIME_CONTROL.id} className="bg-[#0B0E1A]">
                      No Time (Untimed)
                    </option>
                  </select>

                  <select
                    value={standardColor}
                    onChange={(e) => setStandardColor(e.target.value as 'w' | 'b' | 'random')}
                    aria-label="Side preference"
                    className="rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs font-semibold text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value="w" className="bg-[#0B0E1A]">Play White</option>
                    <option value="b" className="bg-[#0B0E1A]">Play Black</option>
                    <option value="random" className="bg-[#0B0E1A]">Random Side</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => launchStandard(selectedStandardBot)}
                    className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-2 text-xs font-bold text-white whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5 fill-white" />
                    <span>Challenge {selectedStandardBot.name}</span>
                  </button>
                </div>
              </div>

              {/* Opponents Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {filteredStandardBots.map((bot) => {
                  const isPicked = bot.id === selectedStandardBot.id;
                  const rec = botRecords[bot.id];
                  return (
                    <div
                      key={bot.id}
                      onClick={() => setSelectedStandardId(bot.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedStandardId(bot.id);
                        }
                      }}
                      className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                        bot.isFinalBoss
                          ? isPicked
                            ? 'border-fuchsia-400 bg-gradient-to-br from-[#1C1132] to-[#0B0E1A]'
                            : 'border-fuchsia-400/40 bg-gradient-to-br from-[#140D26] to-[#0B0E1A] hover:border-fuchsia-400/70'
                          : isPicked
                            ? 'border-violet-400 bg-violet-500/15'
                            : 'border-white/10 bg-[#101320] hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <BotAvatarSvg bot={bot} className="w-11 h-11 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="font-display text-sm font-bold text-white truncate">
                            {bot.name}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] font-mono">
                            <span className="font-bold text-violet-300 tabular-nums">
                              {bot.rating}
                            </span>
                            <span className="text-white/20">·</span>
                            <span className="text-slate-400 font-sans truncate">{bot.tier}</span>
                          </div>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                        {bot.difficultySummary || bot.personality}
                      </p>

                      <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px]">
                        <span className="text-slate-300 truncate">
                          {rec?.wins ? (
                            <span className="inline-flex items-center gap-1 font-mono text-emerald-300 font-bold">
                              <CheckCircle2 className="h-3 w-3" />
                              {rec.wins}W
                            </span>
                          ) : (
                            bot.style
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStandardId(bot.id);
                            launchStandard(bot);
                          }}
                          className="rounded-lg bg-white/10 hover:bg-violet-600 px-2.5 py-1 text-[11px] font-bold text-white transition-colors whitespace-nowrap"
                        >
                          Challenge
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* BODY: INFINIT DEDICATED PROFILE & CHALLENGE CONFIGURATOR */}
        {section === 'infinit' && (
          <div className="relative z-10 p-5 sm:p-7 space-y-6">
            {/* INFINIT Profile Card */}
            <div className="relative overflow-hidden rounded-3xl border border-violet-500/45 bg-[#05050A] p-6 sm:p-7 shadow-[0_24px_80px_-24px_rgba(139,92,246,0.7)]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_85%_at_88%_35%,rgba(124,58,237,0.28),transparent_68%)]"
              />
              <div className="relative z-10 flex flex-col md:flex-row md:items-center gap-6">
                <InfinitEmblemSvg className="w-24 h-24 sm:w-28 sm:h-28" animated />

                <div className="flex-1 min-w-0 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono uppercase tracking-[0.18em]">
                    <span className="text-violet-300 font-bold">ULTIMATE INTELLIGENCE</span>
                    <span className="text-white/25">·</span>
                    <span className="text-slate-200">THE LIMIT DOES NOT EXIST.</span>
                  </div>

                  <h3 className="font-display text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                    ∞ INFINIT
                  </h3>

                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-3xl">
                    {INFINIT_ENTITY.personality}
                  </p>

                  {/* Explicit Profile Metadata */}
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10 text-xs">
                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Rating
                      </dt>
                      <dd className="mt-0.5 font-mono font-bold text-violet-200">
                        UNRATED — MAX ENGINE (∞)
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Difficulty
                      </dt>
                      <dd className="mt-0.5 font-mono font-bold text-white">MAXIMUM</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Classification
                      </dt>
                      <dd className="mt-0.5 font-mono font-bold text-slate-200">
                        ULTIMATE INTELLIGENCE
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Status
                      </dt>
                      <dd className="mt-0.5 font-mono font-bold text-emerald-300">ACTIVE</dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>

            {/* Hardware & Engine Configuration Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Left Column: Computation & Engine Budgets */}
              <div className="rounded-2xl border border-white/10 bg-[#0D101B] p-5 space-y-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-violet-300">
                    <Cpu className="h-4 w-4" />
                    <span>Computation &amp; Resource Allocation</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {caps ? `${caps.cpuCores} CPU · ${caps.totalMemoryMb} MB RAM` : 'Probing host...'}
                  </span>
                </div>

                {/* Thinking Time Budget */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">Thinking Time per Move</span>
                    <span className="font-mono font-bold text-violet-300 tabular-nums">
                      {(thinkTimeMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                    {THINK_BUDGET_OPTIONS.map((opt) => (
                      <button
                        key={opt.ms}
                        type="button"
                        onClick={() => setThinkTimeMs(opt.ms)}
                        className={`rounded-xl py-2 px-2 border text-[11px] font-mono font-bold transition-colors ${
                          thinkTimeMs === opt.ms
                            ? 'border-violet-400 bg-violet-500/25 text-white'
                            : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Threads & Hash */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-xs font-semibold text-slate-200">
                      <span>CPU Threads</span>
                      <span className="font-mono text-violet-300 tabular-nums">
                        {threads} / {caps?.safeMaxThreads || 4}
                      </span>
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={caps?.safeMaxThreads || 4}
                      value={threads}
                      onChange={(e) => setThreads(Number(e.target.value))}
                      className="w-full accent-violet-500"
                    />
                    <p className="text-[11px] text-slate-400">
                      Multithreaded WASM search across detected CPU cores.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-xs font-semibold text-slate-200">
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="h-3.5 w-3.5 text-violet-300" />
                        Transposition Hash
                      </span>
                      <span className="font-mono text-violet-300 tabular-nums">{hashMb} MB</span>
                    </label>
                    <select
                      value={hashMb}
                      onChange={(e) => setHashMb(Number(e.target.value))}
                      className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs font-mono font-bold text-white focus:border-violet-400 focus:outline-none"
                    >
                      {hashOptions.map((mb) => (
                        <option key={mb} value={mb} className="bg-[#0B0E1A]">
                          {mb} MB {mb === caps?.recommendedHashMb ? '(Recommended)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Max Depth Cap */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">Search Depth Ceiling</span>
                    <span className="font-mono text-slate-300">
                      {maxDepth === 0 ? 'Unrestricted (Time-Guided)' : `Max Depth ${maxDepth}`}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: 'Unrestricted', d: 0 },
                      { label: 'Depth 18', d: 18 },
                      { label: 'Depth 22', d: 22 },
                      { label: 'Depth 26', d: 26 },
                    ].map((opt) => (
                      <button
                        key={opt.d}
                        type="button"
                        onClick={() => setMaxDepth(opt.d)}
                        className={`rounded-xl py-2 px-2 border text-[11px] font-semibold transition-colors ${
                          maxDepth === opt.d
                            ? 'border-violet-400 bg-violet-500/25 text-white'
                            : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-[#070910] px-3.5 py-2.5 text-[11px] text-slate-400 flex items-start gap-2">
                  <Shield className="h-3.5 w-3.5 text-violet-300 shrink-0 mt-0.5" />
                  <span>
                    NNUE Enabled ({caps?.nnueFiles.join(' + ') || 'nn-1c0000000000.nnue + nn-37f18f62d772.nnue'}). Skill Level 20 · UCI_LimitStrength Disabled · 100% Legal Move Validation.
                  </span>
                </div>
              </div>

              {/* Right Column: Match Rules, Side, Board & Position */}
              <div className="rounded-2xl border border-white/10 bg-[#0D101B] p-5 space-y-5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-cyan-300">
                  <Sparkles className="h-4 w-4" />
                  <span>Match &amp; Board Preferences</span>
                </div>

                {/* Play As */}
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-slate-200">Play As</span>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setInfinitColor('w')}
                      className={`rounded-xl border py-2 px-3 text-xs font-bold flex items-center justify-center gap-2 ${
                        infinitColor === 'w'
                          ? 'border-violet-400 bg-violet-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full bg-slate-100 ring-1 ring-white/40" />
                      <span>White</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInfinitColor('random')}
                      className={`rounded-xl border py-2 px-3 text-xs font-bold flex items-center justify-center gap-2 ${
                        infinitColor === 'random'
                          ? 'border-violet-400 bg-violet-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <Shuffle className="h-3.5 w-3.5 text-violet-300" />
                      <span>Random</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInfinitColor('b')}
                      className={`rounded-xl border py-2 px-3 text-xs font-bold flex items-center justify-center gap-2 ${
                        infinitColor === 'b'
                          ? 'border-violet-400 bg-violet-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full bg-slate-800 ring-1 ring-white/40" />
                      <span>Black</span>
                    </button>
                  </div>
                </div>

                {/* Game Time Control */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                      <Clock className="h-3.5 w-3.5 text-violet-300" />
                      <span>Game Time Control</span>
                    </span>
                    <span className="font-mono text-violet-300 font-bold">
                      {infinitTc === NO_TIME_CONTROL.id ? 'No Time' : infinitTc}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                    {TIMED_CHESS_CONTROLS.slice(0, 5).map((tc) => (
                      <button
                        key={tc.id}
                        type="button"
                        onClick={() => setInfinitTc(tc.id)}
                        className={`rounded-lg py-1.5 font-mono text-[11px] font-bold border ${
                          infinitTc === tc.id
                            ? 'border-violet-400 bg-violet-500/25 text-white'
                            : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {tc.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setInfinitTc(NO_TIME_CONTROL.id)}
                      className={`rounded-lg py-1.5 text-[11px] font-bold border ${
                        infinitTc === NO_TIME_CONTROL.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      No Time
                    </button>
                  </div>
                </div>

                {/* Board Theme & Piece Set */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                      <Palette className="h-3.5 w-3.5 text-violet-300" />
                      Board Surface
                    </span>
                    <select
                      value={prefs.boardTheme}
                      onChange={(e) => {
                        void saveChessPreferences(
                          { ...prefs, boardTheme: e.target.value as BoardThemeId },
                          isAuthed
                        );
                      }}
                      className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                    >
                      {BOARD_THEME_LIST.map((t) => (
                        <option key={t.id} value={t.id} className="bg-[#0B0E1A]">
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-200 block">Piece Theme</span>
                    <select
                      value={prefs.pieceSet}
                      onChange={(e) => {
                        void saveChessPreferences(
                          { ...prefs, pieceSet: e.target.value as PieceSetId },
                          isAuthed
                        );
                      }}
                      className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                    >
                      {PIECE_SET_OPTIONS.map((p) => (
                        <option key={p.id} value={p.id} className="bg-[#0B0E1A]">
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Starting Position & Takeback Toggle */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-200">Starting Position</span>
                    <button
                      type="button"
                      onClick={() => {
                        arcadeAudio.playClick();
                        onOpenCustomBoard();
                      }}
                      className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
                    >
                      Design in Custom Board Lab →
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPositionMode('standard')}
                      className={`rounded-xl border py-2 px-3 text-xs font-semibold ${
                        positionMode === 'standard'
                          ? 'border-violet-400 bg-violet-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300'
                      }`}
                    >
                      Standard Chess
                    </button>
                    <button
                      type="button"
                      onClick={() => setPositionMode('custom')}
                      className={`rounded-xl border py-2 px-3 text-xs font-semibold ${
                        positionMode === 'custom'
                          ? 'border-cyan-400 bg-cyan-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300'
                      }`}
                    >
                      Custom FEN Position
                    </button>
                  </div>

                  {positionMode === 'custom' && (
                    <div className="space-y-1">
                      <input
                        type="text"
                        value={customFenInput}
                        onChange={(e) => setCustomFenInput(e.target.value)}
                        placeholder="Paste legal chess FEN (e.g. r1bqkbnr/pppp1ppp/...)"
                        className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 font-mono text-[11px] text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                      />
                      {customFenInput.trim() && !parsedCustomFen.valid && (
                        <p className="text-[11px] text-rose-300">
                          Enter a valid standard FEN string to launch from a custom position.
                        </p>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setTakebacksEnabled((v) => !v)}
                    className={`w-full rounded-xl border px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold transition-colors ${
                      takebacksEnabled
                        ? 'border-violet-400/40 bg-violet-500/12 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-400'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Undo2 className="h-3.5 w-3.5 text-amber-300" />
                      <span>Takeback Availability</span>
                    </span>
                    <span className="font-mono text-xs font-bold text-violet-200">
                      {takebacksEnabled ? 'Unlimited Enabled' : 'Disabled'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom Challenge Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  onOpenInfinitAnalysis(positionMode === 'custom' ? parsedCustomFen.fen : null);
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#101320] hover:border-violet-400/50 px-5 py-3 text-xs font-bold text-slate-200 whitespace-nowrap"
              >
                <Microscope className="h-4 w-4 text-violet-300" />
                <span>Analyze Position in INFINIT Mode</span>
              </button>

              <button
                type="button"
                disabled={positionMode === 'custom' && !parsedCustomFen.valid}
                onClick={launchInfinit}
                className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600 hover:from-violet-500 hover:via-purple-500 hover:to-indigo-500 px-7 py-3.5 text-sm font-extrabold text-white shadow-[0_14px_36px_-8px_rgba(139,92,246,0.85)] disabled:opacity-45 whitespace-nowrap"
              >
                <InfinityIcon className="h-4 w-4" />
                <span>
                  Challenge ∞ INFINIT ({(thinkTimeMs / 1000).toFixed(1)}s · {threads}T · {hashMb}MB)
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
