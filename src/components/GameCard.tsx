import type { CSSProperties } from 'react';
import { Heart, Play } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { GameThumbnail } from './GameThumbnail';
import type { GameRecord } from '../types';

interface Props {
  game: GameRecord;
  variant?: 'default' | 'featured';
  index?: number;
  animateOnScroll?: boolean;
  onPlay: (game: GameRecord) => void;
  onToggleFavorite: (game: GameRecord) => void;
}

export function GameCard({
  game,
  variant = 'default',
  index = 0,
  animateOnScroll = false,
  onPlay,
  onToggleFavorite,
}: Props) {
  const isFeatured = variant === 'featured';
  const staggerStyle = {
    '--stagger-delay': `${Math.min(index, 10) * 45}ms`,
  } as CSSProperties;

  return (
    <div
      style={staggerStyle}
      className={`flex flex-col h-full ${animateOnScroll ? 'nexus-card-stagger' : ''}`}
    >
      <article
        onMouseEnter={() => arcadeAudio.playHover()}
        className={`group relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101320] hover:border-violet-400/50 hover:-translate-y-1.5 hover:shadow-[0_16px_36px_-12px_rgba(124,58,237,0.38)] transition-all duration-200 ${
          isFeatured ? 'shadow-xl shadow-black/40' : ''
        }`}
      >
        <button
          type="button"
          onClick={() => {
            arcadeAudio.playClick();
            onPlay(game);
          }}
          className={`relative w-full overflow-hidden text-left focus-visible:outline-none ${
            isFeatured ? 'aspect-[16/10]' : 'aspect-[4/3]'
          }`}
        >
          <GameThumbnail
            thumbnailUrl={game.thumbnail_url}
            title={game.title}
            blueprint={game.blueprint}
            className="h-full w-full transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.06]"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#101320] via-black/15 to-transparent opacity-85" />

          {/* Hover Info Overlay */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-200 bg-gradient-to-t from-[#090B14]/95 via-[#090B14]/75 to-transparent">
            <p className="text-[11px] font-medium text-indigo-200 line-clamp-1">
              {game.controls_hint || 'Instant play in NEXORA workspace'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            arcadeAudio.playClick();
            onToggleFavorite(game);
          }}
          aria-label={game.favorited ? `Remove ${game.title} from favorites` : `Favorite ${game.title}`}
          className={`absolute top-2.5 right-2.5 z-10 h-9 w-9 rounded-full border flex items-center justify-center backdrop-blur-sm transition-all duration-150 ${
            game.favorited
              ? 'border-rose-400/60 bg-rose-500/25 text-rose-300 scale-105'
              : 'border-white/15 bg-[#090B14]/75 text-slate-300 hover:text-white hover:border-violet-400/50 hover:scale-105'
          }`}
        >
          <Heart className={`h-4 w-4 transition-transform duration-150 ${game.favorited ? 'fill-rose-400 text-rose-400' : ''}`} />
        </button>

        <div className="flex flex-1 flex-col justify-between p-3.5 sm:p-4 gap-3">
          <div>
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-400">
              <span className="truncate">
                {game.category} · {game.is_official ? 'NEXORA Official' : game.creator_name}
              </span>
              <span className="font-mono tabular-nums shrink-0 text-slate-300">
                {game.plays_count.toLocaleString()} plays
              </span>
            </div>
            <h3 className="mt-1 font-display text-base sm:text-lg font-bold text-white leading-snug line-clamp-1 group-hover:text-indigo-200 transition-colors">
              {game.title}
            </h3>
            <p className="mt-1 text-xs text-slate-400 line-clamp-2 leading-relaxed">
              {game.description}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              onPlay(game);
            }}
            className="nexus-cta-primary group/play w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 hover:from-violet-500 hover:via-indigo-500 hover:to-blue-500 px-3 py-2.5 text-xs sm:text-sm font-bold text-white shadow-[0_6px_18px_-6px_rgba(99,102,241,0.6)] hover:shadow-[0_10px_24px_-6px_rgba(139,92,246,0.7)] whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 fill-white transition-transform duration-150 group-hover/play:translate-x-0.5" />
            <span>Play Now</span>
          </button>
        </div>
      </article>
    </div>
  );
}

export function GameCardSkeleton({ variant = 'default' }: { variant?: 'default' | 'featured' }) {
  const isFeatured = variant === 'featured';
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101320]">
      <div
        className={`nexus-skeleton-shimmer w-full bg-[#15192B] ${
          isFeatured ? 'aspect-[16/10]' : 'aspect-[4/3]'
        }`}
      />
      <div className="p-3.5 sm:p-4 space-y-3">
        <div className="space-y-2">
          <div className="nexus-skeleton-shimmer h-3 w-2/3 rounded bg-[#181D31]" />
          <div className="nexus-skeleton-shimmer h-5 w-4/5 rounded bg-[#1D233B]" />
          <div className="nexus-skeleton-shimmer h-3 w-full rounded bg-[#161B2E]" />
        </div>
        <div className="nexus-skeleton-shimmer h-9 w-full rounded-xl bg-[#1A2036]" />
      </div>
    </div>
  );
}
