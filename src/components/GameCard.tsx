import { Heart, Play } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { GameThumbnail } from './GameThumbnail';
import type { GameRecord } from '../types';

interface Props {
  game: GameRecord;
  variant?: 'default' | 'featured';
  onPlay: (game: GameRecord) => void;
  onToggleFavorite: (game: GameRecord) => void;
}

export function GameCard({ game, variant = 'default', onPlay, onToggleFavorite }: Props) {
  const isFeatured = variant === 'featured';

  return (
    <article
      onMouseEnter={() => arcadeAudio.playHover()}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#121827] hover:border-cyan-400/50 hover:-translate-y-0.5 transition-all duration-150 ${
        isFeatured ? 'shadow-xl shadow-black/30' : ''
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
          className="h-full w-full transition-transform duration-300 group-hover:scale-105"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#121827] via-transparent to-transparent opacity-80" />
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          arcadeAudio.playClick();
          onToggleFavorite(game);
        }}
        aria-label={game.favorited ? `Remove ${game.title} from favorites` : `Favorite ${game.title}`}
        className={`absolute top-2.5 right-2.5 z-10 h-9 w-9 rounded-full border flex items-center justify-center transition-colors ${
          game.favorited
            ? 'border-rose-400/60 bg-rose-500/25 text-rose-300'
            : 'border-white/15 bg-slate-950/75 text-slate-300 hover:text-white hover:border-white/40'
        }`}
      >
        <Heart className={`h-4 w-4 ${game.favorited ? 'fill-rose-400 text-rose-400' : ''}`} />
      </button>

      <div className="flex flex-1 flex-col justify-between p-3.5 sm:p-4 gap-3">
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-400">
            <span className="truncate">
              {game.category} · {game.is_official ? 'NEXUS Official' : game.creator_name}
            </span>
            <span className="font-mono tabular-nums shrink-0 text-slate-300">
              {game.plays_count.toLocaleString()} plays
            </span>
          </div>
          <h3 className="mt-1 font-display text-base sm:text-lg font-bold text-white leading-snug line-clamp-1">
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
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-3 py-2.5 text-xs sm:text-sm font-bold text-slate-950 whitespace-nowrap"
        >
          <Play className="h-4 w-4 fill-slate-950" />
          <span>Play Now</span>
        </button>
      </div>
    </article>
  );
}
