import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Clock,
  Crown,
  Infinity as InfinityIcon,
  Info,
  Microscope,
  Play,
  Search,
  Shield,
  Sparkles,
  Swords,
} from 'lucide-react';
import {
  BOT_TIER_DEFINITIONS,
  CHESS_BOTS,
  INFINIT_ENTITY,
  getFinalBossBot,
} from '../../data/chessBots';
import { apiRequest } from '../../services/api';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  getTimeControlPreset,
  type BotDifficultyTier,
  type BotVictoryRecord,
  type ChessBotProfile,
} from '../../types/chess';
import { BotAvatarSvg } from './BotAvatarSvg';
import { InfinitEmblemSvg } from './InfinitEmblemSvg';

interface Props {
  activeBotId?: string | null;
  isAuthed?: boolean;
  onChallengeBot: (bot: ChessBotProfile, color: 'w' | 'b', timeControlId: string) => void;
  onPlayOnline?: () => void;
  onOpenChessModal?: (section?: 'overview' | 'infinit') => void;
  onOpenInfinitAnalysis?: () => void;
}

const TIERS: Array<'All' | BotDifficultyTier> = [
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

const TIER_ACCENT: Record<BotDifficultyTier, string> = {
  Beginner: 'text-sky-300',
  Casual: 'text-teal-300',
  Intermediate: 'text-emerald-300',
  Advanced: 'text-indigo-300',
  Expert: 'text-violet-300',
  Master: 'text-amber-300',
  Grandmaster: 'text-rose-300',
  Elite: 'text-cyan-300',
  'FINAL BOSS': 'text-fuchsia-300',
  ULTIMATE: 'text-violet-300',
};

export function BotSelectorView({
  activeBotId,
  isAuthed = false,
  onChallengeBot,
  onPlayOnline,
  onOpenChessModal,
  onOpenInfinitAnalysis,
}: Props) {
  const [tier, setTier] = useState<'All' | BotDifficultyTier>('All');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(activeBotId || CHESS_BOTS[0].id);
  const [timeControlId, setTimeControlId] = useState<string>('10+0');
  const [botRecords, setBotRecords] = useState<Record<string, BotVictoryRecord>>({});

  useEffect(() => {
    if (!isAuthed) {
      setBotRecords({});
      return;
    }
    let cancelled = false;
    apiRequest<{ botRecords: BotVictoryRecord[] }>('/api/chess/progression')
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, BotVictoryRecord> = {};
        for (const rec of res.botRecords || []) {
          map[rec.bot_id] = rec;
        }
        setBotRecords(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAuthed]);

  const filteredBots = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CHESS_BOTS.filter((b) => {
      if (tier !== 'All' && b.tier !== tier) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.style.toLowerCase().includes(q) ||
        b.tier.toLowerCase().includes(q) ||
        b.personality.toLowerCase().includes(q) ||
        String(b.rating).includes(q)
      );
    });
  }, [tier, query]);

  const selectedBot = useMemo(
    () => CHESS_BOTS.find((b) => b.id === selectedId) || filteredBots[0] || CHESS_BOTS[0],
    [selectedId, filteredBots]
  );

  const finalBoss = useMemo(() => getFinalBossBot(), []);
  const defeatedCount = useMemo(
    () => Object.values(botRecords).filter((r) => r.wins > 0).length,
    [botRecords]
  );

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Bot className="h-4 w-4 text-violet-400" />
            <span>Stockfish 17.1 WASM · {CHESS_BOTS.length} AI Challengers</span>
            {defeatedCount > 0 && (
              <>
                <span className="text-white/20">·</span>
                <span className="text-emerald-300 font-mono tabular-nums">
                  {defeatedCount}/{CHESS_BOTS.length} Defeated
                </span>
              </>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            AI Opponents Roster (400 – 3500 ELO)
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
            Every opponent uses genuine Stockfish engine controls calibrated by skill level, search depth, movetime, and UCI strength limits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenChessModal && (
            <button
              type="button"
              onClick={() => onOpenChessModal('overview')}
              className="inline-flex items-center gap-2 rounded-xl border border-violet-400/45 bg-violet-500/15 hover:bg-violet-500/25 px-4 py-2.5 text-xs font-bold text-violet-100 whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 text-violet-300" />
              <span>Open Chess Modal</span>
            </button>
          )}
          {onPlayOnline && (
            <button
              type="button"
              onClick={onPlayOnline}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#101320] hover:border-violet-400/50 px-4 py-2.5 text-xs font-bold text-white whitespace-nowrap"
            >
              <Swords className="h-4 w-4 text-violet-400" />
              <span>Play Online PvP Instead</span>
            </button>
          )}
        </div>
      </div>

      {/* SECTION B: THE ULTIMATE ENTITY — ∞ INFINIT */}
      <div className="relative overflow-hidden rounded-3xl border border-violet-400/60 bg-[#040409] p-5 sm:p-7 shadow-[0_28px_80px_-24px_rgba(139,92,246,0.7)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_65%_at_12%_50%,rgba(124,58,237,0.28),transparent_65%),radial-gradient(ellipse_50%_60%_at_92%_20%,rgba(168,85,247,0.2),transparent_60%)]"
        />
        <div className="relative z-10 grid grid-cols-1 md:grid-cols-[120px_minmax(0,1fr)_auto] gap-5 items-center">
          <InfinitEmblemSvg className="w-24 h-24 sm:w-28 sm:h-28" />
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-bold uppercase tracking-[0.2em] text-violet-300">
              <InfinityIcon className="h-4 w-4 text-violet-300" />
              <span>THE ULTIMATE ENTITY</span>
              <span className="text-white/25">·</span>
              <span className="text-emerald-300">Status: ACTIVE</span>
              <span className="text-white/25">·</span>
              <span className="text-white">∞ ELO</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              ∞ INFINIT
            </h2>
            <p className="text-xs font-bold uppercase tracking-widest text-violet-200">
              {INFINIT_ENTITY.subtitle} — UNRATED — MAXIMUM ENGINE STRENGTH
            </p>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
              {INFINIT_ENTITY.personality}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row md:flex-col gap-2">
            <button
              type="button"
              onClick={() =>
                onOpenChessModal
                  ? onOpenChessModal('infinit')
                  : onChallengeBot(INFINIT_ENTITY, 'w', timeControlId)
              }
              className="nexus-cta-primary inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 px-5 py-3 text-xs font-extrabold uppercase tracking-wider text-white shadow-[0_12px_32px_-8px_rgba(139,92,246,0.85)] whitespace-nowrap"
            >
              <InfinityIcon className="h-4 w-4" />
              <span>Enter ∞ INFINIT</span>
            </button>
            {onOpenInfinitAnalysis && (
              <button
                type="button"
                onClick={onOpenInfinitAnalysis}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-violet-400/40 bg-black/55 hover:border-violet-300 px-4 py-2 text-xs font-semibold text-violet-200 whitespace-nowrap"
              >
                <Microscope className="h-3.5 w-3.5" />
                <span>INFINIT Analysis Mode</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Final Boss Prestigious Showcase */}
      <div className="relative overflow-hidden rounded-3xl border border-violet-400/40 bg-gradient-to-br from-[#120D24] via-[#0B0E1A] to-[#081523] p-5 sm:p-6 shadow-[0_24px_70px_-24px_rgba(168,85,247,0.55)]">
        <div className="grid grid-cols-1 md:grid-cols-[120px_minmax(0,1fr)_auto] gap-5 items-center">
          <BotAvatarSvg bot={finalBoss} className="w-24 h-24 sm:w-28 sm:h-28" />
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold uppercase tracking-[0.18em] text-fuchsia-300">
              <Crown className="h-4 w-4 text-amber-300" />
              <span>THE FINAL BOSS</span>
              <span className="text-white/25">·</span>
              <span className="font-mono text-cyan-300 tabular-nums">3500 ELO</span>
              {botRecords[finalBoss.id]?.wins ? (
                <>
                  <span className="text-white/25">·</span>
                  <span className="text-emerald-300">DEFEATED ({botRecords[finalBoss.id].wins}x)</span>
                </>
              ) : null}
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              ♛ {finalBoss.name}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
              {finalBoss.personality}
            </p>
            <p className="text-[11px] font-mono text-violet-200/80">
              Strongest Practical Stockfish 17.1 WASM Configuration · Skill 20 · Unrestricted NNUE · Depth 22 / 1,650ms search
            </p>
          </div>
          <div className="flex flex-col sm:flex-row md:flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedId(finalBoss.id);
                onChallengeBot(finalBoss, 'w', timeControlId);
              }}
              className="nexus-cta-primary inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 via-violet-600 to-cyan-600 hover:from-fuchsia-500 hover:to-cyan-500 px-5 py-3 text-xs font-extrabold uppercase tracking-wider text-white shadow-[0_10px_28px_-6px_rgba(168,85,247,0.75)] whitespace-nowrap"
            >
              <Swords className="h-4 w-4" />
              <span>Challenge Final Boss</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedId(finalBoss.id)}
              className="rounded-xl border border-white/15 bg-black/40 hover:border-violet-400/50 px-4 py-2 text-xs font-semibold text-slate-200 whitespace-nowrap"
            >
              Inspect Profile
            </button>
          </div>
        </div>
      </div>

      {/* Selected Bot Featured Challenge Profile Card */}
      <div className="rounded-2xl border border-violet-400/30 bg-[#101320] p-5 sm:p-6 shadow-[0_20px_50px_-24px_rgba(124,58,237,0.45)] grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-center">
        <div className="flex items-start gap-4">
          <BotAvatarSvg bot={selectedBot} className="w-16 h-16 sm:w-20 sm:h-20" />
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {selectedBot.title && (
                <span className="rounded bg-amber-400/20 border border-amber-400/40 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-300">
                  {selectedBot.title}
                </span>
              )}
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white">
                {selectedBot.name}
              </h2>
              <span className="font-mono text-sm font-bold text-violet-300 tabular-nums">
                {selectedBot.rating} ELO
              </span>
              <span className="text-white/20">·</span>
              <span className={`font-semibold ${TIER_ACCENT[selectedBot.tier]}`}>
                {selectedBot.tier}
              </span>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">{selectedBot.personality}</p>
            {selectedBot.difficultySummary && (
              <p className="text-xs text-slate-400">{selectedBot.difficultySummary}</p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                <span>
                  Style: <strong className="text-slate-200">{selectedBot.style}</strong>
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  Engine:{' '}
                  <strong className="text-slate-200 font-mono">
                    {selectedBot.rating >= 3050
                      ? `Unrestricted NNUE (Depth ${selectedBot.maxDepth})`
                      : selectedBot.rating >= 1320
                        ? `UCI_Elo ${selectedBot.limitStrengthElo} · Depth ${selectedBot.maxDepth}`
                        : `Skill ${selectedBot.skillLevel} · Depth ${selectedBot.maxDepth}`}
                  </strong>
                </span>
              </span>
              {botRecords[selectedBot.id] && (
                <span className="inline-flex items-center gap-1 font-mono text-emerald-300 tabular-nums">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Record: {botRecords[selectedBot.id].wins}W-{botRecords[selectedBot.id].losses}L-{botRecords[selectedBot.id].draws}D
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#070910] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-300">
              <Clock className="h-3.5 w-3.5 text-violet-400" />
              <span>Clock Preset</span>
            </span>
            <span className="font-mono text-violet-300 font-bold">
              {getTimeControlPreset(timeControlId).label}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {TIMED_CHESS_CONTROLS.map((tc) => (
              <button
                key={tc.id}
                type="button"
                onClick={() => setTimeControlId(tc.id)}
                className={`rounded-lg py-1.5 font-mono text-[11px] font-bold border transition-colors ${
                  timeControlId === tc.id
                    ? 'border-violet-400 bg-violet-500/25 text-white'
                    : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
                }`}
              >
                {tc.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setTimeControlId(NO_TIME_CONTROL.id)}
            className={`w-full rounded-lg py-1.5 px-3 text-xs font-semibold border transition-colors flex items-center justify-between ${
              timeControlId === NO_TIME_CONTROL.id
                ? 'border-cyan-400 bg-cyan-500/20 text-white'
                : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
            }`}
          >
            <span>No Time (Unlimited)</span>
            <span className="font-mono text-cyan-300">∞</span>
          </button>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={() => onChallengeBot(selectedBot, 'w', timeControlId)}
              className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 py-2.5 text-xs font-bold text-white inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>White</span>
            </button>
            <button
              type="button"
              onClick={() => onChallengeBot(selectedBot, 'b', timeControlId)}
              className="rounded-xl border border-white/15 bg-[#101320] hover:border-white/35 py-2.5 text-xs font-bold text-white whitespace-nowrap"
            >
              Black
            </button>
            <button
              type="button"
              onClick={() =>
                onChallengeBot(selectedBot, Math.random() < 0.5 ? 'w' : 'b', timeControlId)
              }
              className="rounded-xl border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 py-2.5 text-xs font-bold text-violet-200 whitespace-nowrap"
            >
              Random
            </button>
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {TIERS.map((t) => {
            const meta = BOT_TIER_DEFINITIONS.find((d) => d.tier === t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTier(t)}
                title={meta ? `${meta.tier} (${meta.eloRange}): ${meta.description}` : 'All Opponents'}
                className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-colors whitespace-nowrap ${
                  tier === t
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
                }`}
              >
                {t === 'All'
                  ? `All (${CHESS_BOTS.length})`
                  : `${t} (${meta?.eloRange})`}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, rating, style..."
            className="w-full rounded-xl border border-white/10 bg-[#101320] pl-9 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-400"
          />
        </div>
      </div>

      {/* Bot Grid */}
      {filteredBots.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#101320] p-8 text-center text-sm text-slate-400">
          No chess bots match that filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {filteredBots.map((bot) => {
            const isSelected = bot.id === selectedBot.id;
            const rec = botRecords[bot.id];
            return (
              <div
                key={bot.id}
                onClick={() => setSelectedId(bot.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(bot.id);
                  }
                }}
                className={`rounded-2xl border p-4 text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  bot.isFinalBoss
                    ? 'border-fuchsia-400/50 bg-gradient-to-br from-[#170F2B] to-[#0B0F1E]'
                    : isSelected
                      ? 'border-violet-400 bg-violet-500/12 shadow-[0_12px_32px_-16px_rgba(124,58,237,0.75)]'
                      : 'border-white/10 bg-[#101320] hover:border-white/25'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-center gap-3">
                    <BotAvatarSvg bot={bot} className="w-12 h-12" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {bot.title && (
                          <span className="rounded bg-amber-400/20 px-1 py-0.5 font-mono text-[10px] font-bold text-amber-300 shrink-0">
                            {bot.title}
                          </span>
                        )}
                        <h3 className="font-display text-sm font-bold text-white truncate">
                          {bot.name}
                        </h3>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-xs">
                        <span className="font-mono font-bold text-violet-300 tabular-nums">
                          {bot.rating}
                        </span>
                        <span className="text-white/20">·</span>
                        <span className="text-[11px] text-slate-400 truncate">{bot.style}</span>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                    {bot.personality}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className={`font-semibold ${TIER_ACCENT[bot.tier]}`}>{bot.tier}</span>
                    {rec?.wins ? (
                      <span className="font-mono text-emerald-400 font-bold" title="Defeated">
                        ✓ {rec.wins}W
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(bot.id);
                      onChallengeBot(bot, 'w', timeControlId);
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
      )}

      {/* Approximate ELO Disclosure */}
      <div className="rounded-xl border border-white/10 bg-[#0C101C] px-4 py-3 flex items-start gap-2.5 text-xs text-slate-400">
        <Info className="h-4 w-4 text-violet-400 shrink-0 mt-0.5" />
        <p>
          <strong className="text-slate-200">Rating Calibration Notice:</strong> Displayed ELO ratings (400–3500) are approximate playing-strength estimates tuned using Stockfish Skill Level, UCI_LimitStrength, search depth, and movetime — not certified FIDE or USCF tournament ratings.
        </p>
      </div>
    </div>
  );
}
