import { useMemo, useState } from 'react';
import { Bot, Clock, Play, Search, Shield, Sparkles, Swords } from 'lucide-react';
import { CHESS_BOTS } from '../../data/chessBots';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  getTimeControlPreset,
  type BotDifficultyTier,
  type ChessBotProfile,
} from '../../types/chess';
import { BotAvatarSvg } from './BotAvatarSvg';

interface Props {
  activeBotId?: string | null;
  onChallengeBot: (bot: ChessBotProfile, color: 'w' | 'b', timeControlId: string) => void;
  onPlayOnline?: () => void;
}

const TIERS: Array<'All' | BotDifficultyTier> = [
  'All',
  'Beginner',
  'Intermediate',
  'Advanced',
  'Master',
  'Grandmaster',
];

const TIER_BADGE: Record<BotDifficultyTier, string> = {
  Beginner: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
  Intermediate: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
  Advanced: 'border-violet-400/35 bg-violet-500/15 text-violet-200',
  Master: 'border-amber-400/35 bg-amber-500/15 text-amber-200',
  Grandmaster: 'border-rose-400/40 bg-rose-500/15 text-rose-200',
};

export function BotSelectorView({ activeBotId, onChallengeBot, onPlayOnline }: Props) {
  const [tier, setTier] = useState<'All' | BotDifficultyTier>('All');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(activeBotId || CHESS_BOTS[7].id);
  const [timeControlId, setTimeControlId] = useState<string>('10+0');

  const filteredBots = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CHESS_BOTS.filter((b) => {
      if (tier !== 'All' && b.tier !== tier) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.style.toLowerCase().includes(q) ||
        b.personality.toLowerCase().includes(q) ||
        String(b.rating).includes(q)
      );
    });
  }, [tier, query]);

  const selectedBot = useMemo(
    () => CHESS_BOTS.find((b) => b.id === selectedId) || filteredBots[0] || CHESS_BOTS[0],
    [selectedId, filteredBots]
  );

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Bot className="h-4 w-4 text-violet-400" />
            <span>Stockfish 17.1 WASM · 26 Calibrated Bots</span>
          </div>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-extrabold text-white">
            AI Opponents Roster (400 – 3200 Elo)
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-400">
            Every bot runs real Stockfish WASM search calibrated to its rating, opening preferences, and tactical style.
          </p>
        </div>

        {onPlayOnline && (
          <button
            type="button"
            onClick={onPlayOnline}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#101320] hover:border-violet-400/50 px-4 py-2.5 text-xs font-bold text-white"
          >
            <Swords className="h-4 w-4 text-violet-400" />
            <span>Play Online PvP Instead</span>
          </button>
        )}
      </div>

      {/* Selected Bot Featured Challenge Card */}
      <div className="rounded-2xl border border-violet-400/30 bg-[#101320] p-5 sm:p-6 shadow-[0_20px_50px_-24px_rgba(124,58,237,0.45)] grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-center">
        <div className="flex items-start gap-4">
          <BotAvatarSvg bot={selectedBot} className="w-16 h-16 sm:w-20 sm:h-20" />
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {selectedBot.title && (
                <span className="rounded-md bg-amber-400/20 border border-amber-400/40 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-300">
                  {selectedBot.title}
                </span>
              )}
              <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white">
                {selectedBot.name}
              </h2>
              <span className="font-mono text-sm font-bold text-violet-300 tabular-nums">
                {selectedBot.rating} Elo
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${TIER_BADGE[selectedBot.tier]}`}
              >
                {selectedBot.tier}
              </span>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">{selectedBot.personality}</p>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                <span>
                  Style: <strong className="text-slate-200">{selectedBot.style}</strong>
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  Engine Calibration:{' '}
                  <strong className="text-slate-200 font-mono">
                    {selectedBot.rating >= 3050
                      ? 'Unrestricted NNUE'
                      : selectedBot.rating >= 1320
                        ? `UCI_Elo ${selectedBot.limitStrengthElo}`
                        : `Skill ${selectedBot.skillLevel} · Novice Pool`}
                  </strong>
                </span>
              </span>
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
              className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 py-2.5 text-xs font-bold text-white inline-flex items-center justify-center gap-1"
            >
              <Play className="h-3.5 w-3.5 fill-white" />
              <span>White</span>
            </button>
            <button
              type="button"
              onClick={() => onChallengeBot(selectedBot, 'b', timeControlId)}
              className="rounded-xl border border-white/15 bg-[#101320] hover:border-white/35 py-2.5 text-xs font-bold text-white"
            >
              Black
            </button>
            <button
              type="button"
              onClick={() =>
                onChallengeBot(selectedBot, Math.random() < 0.5 ? 'w' : 'b', timeControlId)
              }
              className="rounded-xl border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 py-2.5 text-xs font-bold text-violet-200"
            >
              Random
            </button>
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {TIERS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTier(t)}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold border transition-colors ${
                tier === t
                  ? 'border-violet-400 bg-violet-500/20 text-white'
                  : 'border-white/10 bg-[#101320] text-slate-300 hover:border-white/25'
              }`}
            >
              {t === 'All' ? `All (${CHESS_BOTS.length})` : t}
            </button>
          ))}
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
                  isSelected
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
                          <span className="rounded bg-amber-400/20 px-1 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                            {bot.title}
                          </span>
                        )}
                        <h3 className="font-display text-sm font-bold text-white truncate">
                          {bot.name}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="font-mono text-xs font-bold text-violet-300 tabular-nums">
                          {bot.rating}
                        </span>
                        <span className="text-[11px] text-slate-400 truncate">{bot.style}</span>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                    {bot.personality}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-white/10">
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${TIER_BADGE[bot.tier]}`}
                  >
                    {bot.tier}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(bot.id);
                      onChallengeBot(bot, 'w', timeControlId);
                    }}
                    className="rounded-lg bg-white/10 hover:bg-violet-600 px-2.5 py-1 text-[11px] font-bold text-white transition-colors"
                  >
                    Challenge
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
