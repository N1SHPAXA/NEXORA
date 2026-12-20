import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Crown,
  Infinity as InfinityIcon,
  Search,
  Sparkles,
  Swords,
  X,
} from 'lucide-react';
import { ALL_BRAWL_OPPONENTS, getBrawlCharacterIdentity } from '../../data/brawlPersonalities';
import { formatBotRating, isInfinitBot } from '../../data/chessBots';
import { arcadeAudio } from '../../engine/arcadeAudio';
import type { BotDifficultyTier, ChessBotProfile } from '../../types/chess';
import { BotAvatarSvg } from './BotAvatarSvg';

interface Props {
  open: boolean;
  onClose: () => void;
  currentBotId: string;
  onSelectBot: (bot: ChessBotProfile) => void;
  modeLabel?: string;
  subtitle?: string;
  // Optional BOT BRAWLS dual-fighter support
  targetSide?: 'w' | 'b';
  onChangeTargetSide?: (side: 'w' | 'b') => void;
  whiteBot?: ChessBotProfile;
  blackBot?: ChessBotProfile;
}

type TierFilter = 'ALL' | BotDifficultyTier;

const TIER_FILTERS: Array<{ id: TierFilter; label: string }> = [
  { id: 'ALL', label: `All (${ALL_BRAWL_OPPONENTS.length})` },
  { id: 'ULTIMATE', label: '∞ INFINIT' },
  { id: 'FINAL BOSS', label: 'Final Boss' },
  { id: 'Elite', label: 'Elite' },
  { id: 'Grandmaster', label: 'Grandmaster' },
  { id: 'Master', label: 'Master' },
  { id: 'Expert', label: 'Expert' },
  { id: 'Advanced', label: 'Advanced' },
  { id: 'Intermediate', label: 'Intermediate' },
  { id: 'Casual', label: 'Casual' },
  { id: 'Beginner', label: 'Beginner' },
];

export function InMatchBotSwitcherModal({
  open,
  onClose,
  currentBotId,
  onSelectBot,
  modeLabel = 'IN-MATCH OPPONENT SWITCH',
  subtitle = 'Select any bot below to take over immediately. Your board, moves, score, and clock stay intact.',
  targetSide,
  onChangeTargetSide,
  whiteBot,
  blackBot,
}: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<TierFilter>('ALL');

  useEffect(() => {
    if (!open) return;
    setSearchQuery('');
    setTierFilter('ALL');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const orderedBots = useMemo(() => {
    // Place ∞ INFINIT and THE VOID KING prominently at the top, followed by highest -> lowest ELO
    const infinit = ALL_BRAWL_OPPONENTS.filter((b) => isInfinitBot(b));
    const voidKing = ALL_BRAWL_OPPONENTS.filter((b) => !isInfinitBot(b) && b.isFinalBoss);
    const others = ALL_BRAWL_OPPONENTS.filter((b) => !isInfinitBot(b) && !b.isFinalBoss).sort(
      (a, b) => b.rating - a.rating
    );
    return [...infinit, ...voidKing, ...others];
  }, []);

  const filteredBots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orderedBots.filter((bot) => {
      if (tierFilter !== 'ALL' && bot.tier !== tierFilter) return false;
      if (!q) return true;
      const identity = getBrawlCharacterIdentity(bot);
      return (
        bot.name.toLowerCase().includes(q) ||
        bot.tier.toLowerCase().includes(q) ||
        bot.style.toLowerCase().includes(q) ||
        bot.personality.toLowerCase().includes(q) ||
        (bot.subtitle || '').toLowerCase().includes(q) ||
        identity.archetype.toLowerCase().includes(q) ||
        String(bot.rating).includes(q)
      );
    });
  }, [orderedBots, searchQuery, tierFilter]);

  const activeBot = useMemo(
    () => ALL_BRAWL_OPPONENTS.find((b) => b.id === currentBotId) || null,
    [currentBotId]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Switch Opponent Bot"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-modal-enter w-full sm:max-w-5xl max-h-[92vh] sm:max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-violet-400/35 bg-[#090C16] shadow-[0_32px_90px_-20px_rgba(124,58,237,0.6)] overflow-hidden">
        {/* Sticky Header */}
        <div className="border-b border-white/10 bg-[#0D101D] px-4 sm:px-6 py-4 space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-violet-300">
                <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                <span>{modeLabel}</span>
                {activeBot && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="text-emerald-300 font-bold truncate">
                      Active: {activeBot.name} ({formatBotRating(activeBot)})
                    </span>
                  </>
                )}
              </div>
              <h2 className="font-display text-lg sm:text-xl font-extrabold text-white tracking-tight">
                Switch Opponent Bot
              </h2>
              <p className="text-xs text-slate-400">{subtitle}</p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close bot switcher"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 text-slate-300 hover:text-white shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Optional Brawl Side Selector (White vs Black) */}
          {targetSide && onChangeTargetSide && whiteBot && blackBot && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  onChangeTargetSide('w');
                }}
                className={`min-h-[44px] rounded-xl border px-3 py-2 text-left flex items-center gap-2.5 transition-colors ${
                  targetSide === 'w'
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                }`}
              >
                <span className="h-3 w-3 rounded-xs bg-white border border-slate-300 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Switching White Side
                  </div>
                  <div className="text-xs font-bold truncate">{whiteBot.name}</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  onChangeTargetSide('b');
                }}
                className={`min-h-[44px] rounded-xl border px-3 py-2 text-left flex items-center gap-2.5 transition-colors ${
                  targetSide === 'b'
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                }`}
              >
                <span className="h-3 w-3 rounded-xs bg-slate-900 border border-slate-500 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Switching Black Side
                  </div>
                  <div className="text-xs font-bold truncate">{blackBot.name}</div>
                </div>
              </button>
            </div>
          )}

          {/* Search & Tier Filters */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <label className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any bot by name, rating, tier, or style..."
                className="w-full min-h-[42px] rounded-xl border border-white/15 bg-[#070910] pl-9 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {TIER_FILTERS.map((f) => {
              const active = tierFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    setTierFilter(f.id);
                  }}
                  className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? f.id === 'ULTIMATE'
                        ? 'border-violet-400 bg-violet-600/30 text-white'
                        : 'border-cyan-400 bg-cyan-500/20 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Roster Grid */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {filteredBots.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-300">
                No bots matched &ldquo;{searchQuery}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setTierFilter('ALL');
                }}
                className="text-xs font-bold text-violet-300 hover:text-violet-200 underline-offset-2 hover:underline"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredBots.map((bot) => {
                const isActive = bot.id === currentBotId;
                const isInf = isInfinitBot(bot);
                const isBoss = Boolean(bot.isFinalBoss);
                const identity = getBrawlCharacterIdentity(bot);
                const otherSideTag =
                  targetSide && whiteBot && blackBot
                    ? targetSide === 'w' && blackBot.id === bot.id
                      ? 'On Black'
                      : targetSide === 'b' && whiteBot.id === bot.id
                        ? 'On White'
                        : null
                    : null;

                return (
                  <button
                    key={bot.id}
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      onSelectBot(bot);
                      onClose();
                    }}
                    className={`group relative rounded-2xl border p-3.5 text-left transition-all flex flex-col justify-between gap-2.5 min-h-[112px] ${
                      isActive
                        ? 'border-emerald-400/80 bg-emerald-500/12 shadow-[0_0_24px_-10px_rgba(16,185,129,0.7)]'
                        : isInf
                          ? 'border-violet-400/50 bg-[#05050B] hover:border-violet-300 hover:shadow-[0_0_26px_-10px_rgba(168,85,247,0.75)]'
                          : isBoss
                            ? 'border-amber-400/40 bg-[#120F1E] hover:border-amber-300/80'
                            : 'border-white/10 bg-[#0D101B] hover:border-violet-400/55 hover:bg-[#121628]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <BotAvatarSvg bot={bot} className="w-11 h-11 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-display text-sm font-extrabold text-white truncate">
                            {bot.name}
                          </span>
                          {isActive ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-200 shrink-0">
                              <Check className="h-3 w-3" />
                              <span>ACTIVE</span>
                            </span>
                          ) : isInf ? (
                            <InfinityIcon className="h-4 w-4 text-violet-300 shrink-0" />
                          ) : isBoss ? (
                            <Crown className="h-4 w-4 text-amber-300 shrink-0" />
                          ) : null}
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums">
                          <span
                            className={`font-bold ${
                              isInf
                                ? 'text-violet-300'
                                : isBoss
                                  ? 'text-amber-300'
                                  : 'text-cyan-300'
                            }`}
                          >
                            {isInf ? 'UNRATED · ∞' : `${bot.rating} ELO`}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-300">{bot.tier}</span>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-400">{bot.style}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-[11px]">
                      <span className="text-slate-400 truncate">
                        {identity.archetype}
                      </span>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          isActive
                            ? 'text-emerald-300'
                            : otherSideTag
                              ? 'text-cyan-300'
                              : 'text-violet-300 group-hover:text-white'
                        }`}
                      >
                        {isActive ? (
                          'Current'
                        ) : otherSideTag ? (
                          <span className="inline-flex items-center gap-1">
                            <Swords className="h-3 w-3" />
                            {otherSideTag} · Switch
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Sparkles className="h-3 w-3" />
                            Switch
                          </span>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
