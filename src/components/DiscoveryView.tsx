import { useState } from 'react';
import {
  Play,
  ThumbsUp,
  Users,
  Server,
  Trophy,
  Sparkles,
  X,
  Wrench,
} from 'lucide-react';
import { WorldThumbnail } from './ProceduralThumbnail';
import { apiRequest } from '../services/api';
import type {
  GameCategory,
  GameRecord,
  LeaderboardEntry,
  MarketplaceItem,
  ServerInstanceInfo,
  UserProfile,
} from '../types';

interface Props {
  games: GameRecord[];
  recentIds: string[];
  searchQuery: string;
  user: UserProfile | null;
  onPlayGame: (game: GameRecord, serverId?: string) => void;
  onOpenStudio: () => void;
  onRequireAuth: () => void;
  onRefreshGames: () => void;
  onSelectCreator: (userId: string) => void;
}

const CATEGORIES: Array<'All' | GameCategory> = [
  'All',
  'Open World',
  'Obby',
  'Racing',
  'Survival',
  'Simulator',
  'Battle Arena',
  'Roleplay',
  'Tycoon',
];

export function DiscoveryView({
  games,
  recentIds,
  searchQuery,
  user,
  onPlayGame,
  onOpenStudio,
  onRequireAuth,
  onRefreshGames,
  onSelectCreator,
}: Props) {
  const [selectedCategory, setSelectedCategory] = useState<'All' | GameCategory>('All');
  const [sortBy, setSortBy] = useState<'trending' | 'popular' | 'newest'>('trending');
  const [detailData, setDetailData] = useState<{
    game: GameRecord;
    servers: ServerInstanceInfo[];
    passes: MarketplaceItem[];
    leaderboard: LeaderboardEntry[];
    liked: boolean;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const filteredGames = games
    .filter((g) => {
      const matchesCat = selectedCategory === 'All' || g.category === selectedCategory;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        g.title.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.creator_name.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    })
    .sort((a, b) => {
      if (sortBy === 'popular') return b.plays_count - a.plays_count;
      if (sortBy === 'newest') return b.created_at.localeCompare(a.created_at);
      return b.active_players * 100 + b.plays_count - (a.active_players * 100 + a.plays_count);
    });

  const featuredGame = games.find((g) => g.id === 'game_aether_isles') || games[0];
  const recentGames = recentIds
    .map((id) => games.find((g) => g.id === id))
    .filter((g): g is GameRecord => Boolean(g));
  const trendingGames = [...games]
    .sort((a, b) => b.active_players * 100 + b.plays_count - (a.active_players * 100 + a.plays_count))
    .slice(0, 4);

  async function openGameDetail(gameId: string) {
    setLoadingDetail(true);
    try {
      const res = await apiRequest<{
        game: GameRecord;
        servers: ServerInstanceInfo[];
        passes: MarketplaceItem[];
        leaderboard: LeaderboardEntry[];
        liked: boolean;
      }>(`/api/games/${gameId}`);
      setDetailData(res);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function toggleLike(gameId: string) {
    if (!user) {
      onRequireAuth();
      return;
    }
    const res = await apiRequest<{ liked: boolean }>(`/api/games/${gameId}/like`, {
      method: 'POST',
    });
    if (detailData && detailData.game.id === gameId) {
      setDetailData({
        ...detailData,
        liked: res.liked,
        game: {
          ...detailData.game,
          likes_count: detailData.game.likes_count + (res.liked ? 1 : -1),
        },
      });
    }
    onRefreshGames();
  }

  return (
    <div className="animate-panel-enter space-y-10">
      {/* Featured Hero Banner */}
      {featuredGame && !searchQuery && selectedCategory === 'All' && (
        <section className="relative overflow-hidden rounded-xl border border-white/10 bg-[#11151E]">
          <div className="aspect-[21/9] min-h-[260px] w-full">
            <img
              src="/src/assets/images/hero_nexus_universe_1796698582489.jpg"
              alt="NEXUS Featured Universe"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="absolute inset-0 bg-gradient-to-t from-[#090B10] via-[#090B10]/55 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-6 md:p-8 flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-cyan-400 mb-1.5">
                Featured World · {featuredGame.category} · {featuredGame.plays_count.toLocaleString()} plays
              </p>
              <h1 className="font-display text-3xl md:text-4xl font-extrabold text-white tracking-tight text-balance">
                {featuredGame.title}
              </h1>
              <p className="mt-2 text-sm text-slate-300 line-clamp-2">
                {featuredGame.description}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onPlayGame(featuredGame)}
                className="flex items-center gap-2 rounded-lg bg-cyan-500 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Play World</span>
              </button>
              <button
                type="button"
                onClick={onOpenStudio}
                className="flex items-center gap-2 rounded-lg border border-white/15 bg-[#11151E] px-4 py-3 text-sm font-semibold text-white hover:bg-white/10 whitespace-nowrap"
              >
                <Wrench className="h-4 w-4 text-cyan-400" />
                <span>Build in Studio</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Recently Played */}
      {recentGames.length > 0 && !searchQuery && selectedCategory === 'All' && (
        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-xl font-bold text-white">Continue Playing</h2>
            <span className="text-xs text-slate-400">Synced to your account</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {recentGames.slice(0, 4).map((g) => (
              <GameCard
                key={g.id}
                game={g}
                onOpen={() => openGameDetail(g.id)}
                onPlay={() => onPlayGame(g)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Category Filter & Sort Bar */}
      <section className="space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-xl font-bold text-white">
              {searchQuery
                ? `Search Results for "${searchQuery}"`
                : selectedCategory === 'All'
                  ? 'Explore Worlds'
                  : `${selectedCategory} Worlds`}
            </h2>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort worlds"
              className="rounded-lg border border-white/10 bg-[#11151E] px-3 py-1.5 text-xs font-semibold text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="trending">Sort: Trending</option>
              <option value="popular">Sort: Most Played</option>
              <option value="newest">Sort: Newest</option>
            </select>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? 'bg-cyan-500 text-slate-950'
                    : 'bg-[#11151E] text-slate-300 hover:bg-[#171C28] hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {filteredGames.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#11151E] p-10 text-center">
            <p className="text-sm text-slate-300">No published worlds match your filter.</p>
            <button
              type="button"
              onClick={() => setSelectedCategory('All')}
              className="mt-3 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              Show All Worlds
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {filteredGames.map((g) => (
              <GameCard
                key={g.id}
                game={g}
                onOpen={() => openGameDetail(g.id)}
                onPlay={() => onPlayGame(g)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Trending Row */}
      {!searchQuery && selectedCategory === 'All' && (
        <section className="pt-2 border-t border-white/10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-xl font-bold text-white">Trending Now</h2>
            <span className="text-xs text-slate-400">Ranked by live server activity</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {trendingGames.map((g) => (
              <GameCard
                key={g.id}
                game={g}
                onOpen={() => openGameDetail(g.id)}
                onPlay={() => onPlayGame(g)}
              />
            ))}
          </div>
        </section>
      )}

      {/* World Detail & Server Browser Modal */}
      {(detailData || loadingDetail) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailData(null);
          }}
        >
          <div className="animate-modal-enter w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-white/10 bg-[#11151E] shadow-2xl">
            {loadingDetail && !detailData ? (
              <div className="p-12 text-center text-sm text-slate-300">Loading world details...</div>
            ) : detailData ? (
              <div>
                <div className="relative aspect-[16/7] w-full overflow-hidden border-b border-white/10">
                  <WorldThumbnail
                    thumbnailUrl={detailData.game.thumbnail_url}
                    title={detailData.game.title}
                    category={detailData.game.category}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#11151E] via-transparent to-black/30" />
                  <button
                    type="button"
                    onClick={() => setDetailData(null)}
                    aria-label="Close world details"
                    className="absolute top-4 right-4 rounded-lg bg-black/75 p-2 text-slate-200 hover:bg-black hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="p-6 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <div className="text-xs text-slate-400 mb-1">
                        <span>{detailData.game.category}</span>
                        <span> · </span>
                        <button
                          type="button"
                          onClick={() => {
                            const cid = detailData.game.creator_id;
                            setDetailData(null);
                            onSelectCreator(cid);
                          }}
                          className="text-cyan-400 hover:underline"
                        >
                          By {detailData.game.creator_name}
                        </button>
                      </div>
                      <h2 className="font-display text-2xl font-bold text-white">
                        {detailData.game.title}
                      </h2>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleLike(detailData.game.id)}
                        className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold ${
                          detailData.liked
                            ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                            : 'border-white/10 bg-[#090B10] text-slate-300 hover:text-white'
                        }`}
                      >
                        <ThumbsUp className="h-4 w-4" />
                        <span className="tabular-nums">{detailData.game.likes_count}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const g = detailData.game;
                          setDetailData(null);
                          onPlayGame(g);
                        }}
                        className="flex items-center gap-2 rounded-lg bg-cyan-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Play Now</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-sm text-slate-300 leading-relaxed">
                    {detailData.game.description}
                  </p>

                  <div className="grid grid-cols-3 gap-4 border-y border-white/10 py-4 text-center">
                    <div>
                      <p className="text-xs text-slate-400">Active Players</p>
                      <p className="font-mono text-lg font-bold text-cyan-400 tabular-nums">
                        {detailData.game.active_players}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">Total Plays</p>
                      <p className="font-mono text-lg font-bold text-white tabular-nums">
                        {detailData.game.plays_count.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">Max Room Size</p>
                      <p className="font-mono text-lg font-bold text-white tabular-nums">
                        {detailData.game.scene_config.rules.maxPlayers}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white mb-3">
                      <Server className="h-4 w-4 text-cyan-400" />
                      <span>Active Multiplayer Servers</span>
                    </h3>
                    {detailData.servers.length === 0 ? (
                      <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090B10] px-4 py-3 text-xs">
                        <span className="text-slate-400">
                          No active instances yet — pressing Play spins up a dedicated multiplayer server automatically.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {detailData.servers.map((srv) => (
                          <div
                            key={srv.serverId}
                            className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090B10] px-4 py-2.5 text-xs"
                          >
                            <div>
                              <span className="font-mono font-semibold text-white">{srv.serverId}</span>
                              <span className="text-slate-400"> · {srv.region} · {srv.pingMs}ms</span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="font-mono text-cyan-300 tabular-nums">
                                {srv.playerCount}/{srv.maxPlayers} players
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const g = detailData.game;
                                  setDetailData(null);
                                  onPlayGame(g, srv.serverId);
                                }}
                                className="rounded bg-cyan-500 px-3 py-1 font-semibold text-slate-950 hover:bg-cyan-400"
                              >
                                Join
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white mb-3">
                        <Sparkles className="h-4 w-4 text-amber-400" />
                        <span>World Game Passes</span>
                      </h3>
                      {detailData.passes.length === 0 ? (
                        <p className="text-xs text-slate-400">No passes attached to this world.</p>
                      ) : (
                        <div className="space-y-2">
                          {detailData.passes.map((p) => (
                            <div
                              key={p.id}
                              className="rounded-lg border border-white/10 bg-[#090B10] p-3 text-xs"
                            >
                              <div className="flex justify-between font-semibold text-white">
                                <span>{p.title}</span>
                                <span className="font-mono text-amber-400">{p.price} NX</span>
                              </div>
                              <p className="mt-1 text-slate-400">{p.description}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white mb-3">
                        <Trophy className="h-4 w-4 text-amber-400" />
                        <span>Top Leaderboard</span>
                      </h3>
                      {detailData.leaderboard.length === 0 ? (
                        <p className="text-xs text-slate-400">
                          Be the first player to record a verified score in this world.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {detailData.leaderboard.map((entry, idx) => (
                            <div
                              key={entry.user_id}
                              className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs"
                            >
                              <span className="text-slate-200">
                                <span className="font-mono text-slate-500 mr-2">0{idx + 1}.</span>
                                {entry.username}
                              </span>
                              <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                                {entry.score} pts
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function GameCard({
  game,
  onOpen,
  onPlay,
}: {
  game: GameRecord;
  onOpen: () => void;
  onPlay: () => void;
}) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#11151E] hover:border-cyan-500/45 hover:-translate-y-0.5 transition-all duration-200">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Inspect ${game.title}`}
        className="relative aspect-[4/3] w-full overflow-hidden bg-[#090B10] text-left"
      >
        <WorldThumbnail
          thumbnailUrl={game.thumbnail_url}
          title={game.title}
          category={game.category}
          className="group-hover:scale-105 transition-transform duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#11151E]/90 via-transparent to-transparent" />
      </button>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <p className="text-[11px] font-medium text-slate-400 truncate">
            {game.category} · {game.creator_name}
          </p>
          <button
            type="button"
            onClick={onOpen}
            className="mt-1 block w-full text-left font-display text-base font-bold text-white hover:text-cyan-300 truncate"
          >
            {game.title}
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between pt-3 border-t border-white/5 text-xs">
          <div className="flex items-center gap-3 text-slate-400 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1 text-cyan-400">
              <Users className="h-3.5 w-3.5" />
              {game.active_players}
            </span>
            <span>{game.plays_count.toLocaleString()} plays</span>
          </div>
          <button
            type="button"
            onClick={onPlay}
            className="flex items-center gap-1 rounded-md bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Play</span>
          </button>
        </div>
      </div>
    </article>
  );
}
