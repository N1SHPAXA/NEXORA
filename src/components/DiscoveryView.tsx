import { useMemo, useState } from 'react';
import {
  Play,
  ThumbsUp,
  Users,
  Server,
  Trophy,
  Sparkles,
  X,
  Wrench,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Flame,
  Crown,
  Star,
  ArrowRight,
  Film,
  Compass,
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
  viewMode: 'home' | 'discover';
  games: GameRecord[];
  recentIds: string[];
  searchQuery: string;
  user: UserProfile | null;
  onPlayGame: (game: GameRecord, serverId?: string) => void;
  onOpenStudio: () => void;
  onOpenAllWorlds: () => void;
  onRequireAuth: () => void;
  onRefreshGames: () => void;
  onSelectCreator: (userId: string) => void;
}

const PRIMARY_HOME_CATS: Array<'All' | GameCategory> = [
  'All',
  'Open World',
  'Obby',
  'Racing',
  'Survival',
  'Tycoon',
  'Simulator',
];

const EXTRA_CATS: GameCategory[] = ['Battle Arena', 'Roleplay'];

const ALL_CATEGORIES: Array<'All' | GameCategory> = [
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

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function getWorldRating(g: GameRecord): string {
  const ratio = g.plays_count > 0 ? g.likes_count / g.plays_count : 0.22;
  const rating = Math.min(5.0, Math.max(4.4, 4.4 + ratio * 2.1));
  return rating.toFixed(1);
}

export function DiscoveryView({
  viewMode,
  games,
  recentIds,
  searchQuery,
  user,
  onPlayGame,
  onOpenStudio,
  onOpenAllWorlds,
  onRequireAuth,
  onRefreshGames,
  onSelectCreator,
}: Props) {
  const [selectedCategory, setSelectedCategory] = useState<'All' | GameCategory>('All');
  const [moreCatOpen, setMoreCatOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'trending' | 'popular' | 'newest'>('trending');
  const [heroIndex, setHeroIndex] = useState(0);
  const [trailerOpen, setTrailerOpen] = useState(false);

  const [detailData, setDetailData] = useState<{
    game: GameRecord;
    servers: ServerInstanceInfo[];
    passes: MarketplaceItem[];
    leaderboard: LeaderboardEntry[];
    liked: boolean;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const heroSlides = useMemo(() => {
    const ordered = [
      games.find((g) => g.id === 'game_aether_isles'),
      games.find((g) => g.id === 'game_skyline_obby'),
      games.find((g) => g.id === 'game_horizon_circuit'),
      games.find((g) => g.id === 'game_vanguard_arena'),
    ].filter((g): g is GameRecord => Boolean(g));
    return ordered.length > 0 ? ordered : games.slice(0, 4);
  }, [games]);

  const activeSlide = heroSlides[heroIndex % Math.max(1, heroSlides.length)] || games[0];

  const trendingTop6 = useMemo(
    () =>
      [...games]
        .sort(
          (a, b) =>
            b.active_players * 100 + b.plays_count - (a.active_players * 100 + a.plays_count)
        )
        .slice(0, 6),
    [games]
  );

  const filteredGames = useMemo(
    () =>
      games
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
          return (
            b.active_players * 100 + b.plays_count - (a.active_players * 100 + a.plays_count)
          );
        }),
    [games, selectedCategory, searchQuery, sortBy]
  );

  const recentGames = recentIds
    .map((id) => games.find((g) => g.id === id))
    .filter((g): g is GameRecord => Boolean(g));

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

  const isHomeShowcase = viewMode === 'home' && !searchQuery.trim();

  return (
    <div className="animate-panel-enter space-y-8">
      {/* HOME HERO CAROUSEL */}
      {isHomeShowcase && activeSlide && (
        <section className="relative overflow-hidden rounded-2xl border border-violet-400/20 bg-[#100B22] shadow-2xl">
          <div className="aspect-[21/9] min-h-[290px] max-h-[380px] w-full relative">
            <WorldThumbnail
              thumbnailUrl={activeSlide.thumbnail_url}
              title={activeSlide.title}
              category={activeSlide.category}
              className="h-full w-full object-cover object-center"
            />
            {/* Cosmic violet-indigo grading scrim matching the NEXUS showcase */}
            <div className="absolute inset-0 bg-gradient-to-r from-[#070414] via-[#150A33]/85 to-[#2D1065]/30" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#070414]/90 via-transparent to-transparent" />
          </div>

          <div className="absolute inset-0 p-6 md:p-10 flex flex-col justify-between">
            <div className="max-w-xl my-auto space-y-3">
              <p className="inline-flex items-center gap-2 rounded-full border border-violet-300/20 bg-[#191038]/80 px-3 py-1 text-xs font-medium text-violet-200">
                <Star className="h-3.5 w-3.5 text-amber-400 fill-amber-400" />
                <span>
                  {heroIndex === 0
                    ? 'The Ultimate 3D Gaming Universe'
                    : `Featured ${activeSlide.category} · ${activeSlide.plays_count.toLocaleString()} plays`}
                </span>
              </p>

              {heroIndex === 0 ? (
                <div>
                  <p className="text-lg md:text-xl font-semibold text-slate-200 leading-tight">
                    Welcome to
                  </p>
                  <h1 className="font-display text-4xl md:text-5xl font-extrabold tracking-wider bg-gradient-to-r from-white via-violet-100 to-violet-300 bg-clip-text text-transparent">
                    NEXUS
                  </h1>
                </div>
              ) : (
                <h1 className="font-display text-3xl md:text-4xl font-extrabold text-white tracking-tight text-balance">
                  {activeSlide.title}
                </h1>
              )}

              <div className="space-y-1">
                <p className="text-sm font-semibold text-violet-100">
                  Play. Create. Explore.
                </p>
                <p className="text-xs md:text-sm text-slate-300 max-w-md line-clamp-2">
                  {heroIndex === 0
                    ? 'Discover living 3D worlds, customize your avatar, build in the Studio, and join a connected multiplayer universe.'
                    : activeSlide.description}
                </p>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onPlayGame(activeSlide)}
                  className="nexus-btn-primary flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold whitespace-nowrap"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Start Playing</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrailerOpen(true)}
                  className="flex items-center gap-2 rounded-full border border-white/20 bg-[#130E29]/85 px-5 py-2.5 text-sm font-semibold text-white hover:border-violet-300/45 hover:bg-[#1D1540] whitespace-nowrap"
                >
                  <Film className="h-4 w-4 text-violet-300" />
                  <span>Watch Trailer</span>
                </button>
              </div>
            </div>

            {/* Bottom-right Slide Dots & Arrows */}
            {heroSlides.length > 1 && (
              <div className="absolute bottom-5 right-6 flex items-center gap-3">
                <div className="flex items-center gap-1.5">
                  {heroSlides.map((s, idx) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setHeroIndex(idx)}
                      aria-label={`Show featured slide ${idx + 1}`}
                      className={`h-2 rounded-full transition-all ${
                        idx === heroIndex % heroSlides.length
                          ? 'w-5 bg-violet-400'
                          : 'w-2 bg-white/25 hover:bg-white/50'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setHeroIndex((i) => (i - 1 + heroSlides.length) % heroSlides.length)
                    }
                    aria-label="Previous slide"
                    className="h-8 w-8 rounded-full border border-white/15 bg-[#120D28]/90 flex items-center justify-center text-slate-200 hover:border-violet-400/50 hover:text-white"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeroIndex((i) => (i + 1) % heroSlides.length)}
                    aria-label="Next slide"
                    className="h-8 w-8 rounded-full border border-white/15 bg-[#120D28]/90 flex items-center justify-center text-slate-200 hover:border-violet-400/50 hover:text-white"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* HOME: TRENDING NOW (6-column compact horizontal strip matching screenshot) */}
      {isHomeShowcase && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg md:text-xl font-bold text-white flex items-center gap-2">
              <span className="inline-block h-4 w-1 rounded-full bg-violet-500" />
              <span>Trending Now</span>
              <Sparkles className="h-4 w-4 text-amber-400" />
            </h2>
            <button
              type="button"
              onClick={onOpenAllWorlds}
              className="flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-violet-300"
            >
              <span>See All</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
            {trendingTop6.map((g, idx) => (
              <CompactShowcaseCard
                key={g.id}
                game={g}
                badgeKind={idx < 2 ? 'hot' : idx === 2 || idx === 5 ? 'crown' : undefined}
                onOpen={() => openGameDetail(g.id)}
                onPlay={() => onPlayGame(g)}
              />
            ))}
          </div>
        </section>
      )}

      {/* HOME: FEATURED FOR YOU WITH INLINE FILTER TABS */}
      {isHomeShowcase && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-lg md:text-xl font-bold text-white flex items-center gap-2 shrink-0">
                <span className="inline-block h-4 w-1 rounded-full bg-violet-500" />
                <span>Featured For You</span>
                <Sparkles className="h-4 w-4 text-amber-400" />
              </h2>

              <div className="flex flex-wrap items-center gap-1.5">
                {PRIMARY_HOME_CATS.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat);
                      setMoreCatOpen(false);
                    }}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-all ${
                      selectedCategory === cat
                        ? 'bg-gradient-to-r from-[#7C3AED] to-[#4F46E5] text-white shadow-md shadow-violet-600/25'
                        : 'border border-white/10 bg-[#120E24] text-slate-300 hover:border-violet-400/35 hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setMoreCatOpen((v) => !v)}
                    className={`flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                      EXTRA_CATS.includes(selectedCategory as GameCategory)
                        ? 'bg-gradient-to-r from-[#7C3AED] to-[#4F46E5] text-white'
                        : 'border border-white/10 bg-[#120E24] text-slate-300 hover:border-violet-400/35 hover:text-white'
                    }`}
                  >
                    <span>
                      {EXTRA_CATS.includes(selectedCategory as GameCategory)
                        ? selectedCategory
                        : 'More'}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  {moreCatOpen && (
                    <div className="animate-panel-enter absolute left-0 top-full mt-1.5 w-40 rounded-xl border border-violet-400/20 bg-[#120E24] p-1 shadow-2xl z-30">
                      {EXTRA_CATS.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => {
                            setSelectedCategory(cat);
                            setMoreCatOpen(false);
                          }}
                          className={`w-full text-left rounded-lg px-3 py-2 text-xs font-medium ${
                            selectedCategory === cat
                              ? 'bg-violet-500/25 text-white'
                              : 'text-slate-300 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenAllWorlds}
              className="flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-violet-300 shrink-0"
            >
              <span>See All</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {filteredGames.length === 0 ? (
            <div className="nexus-cosmic-card rounded-2xl p-8 text-center">
              <p className="text-sm text-slate-300">No worlds in this category yet.</p>
              <button
                type="button"
                onClick={() => setSelectedCategory('All')}
                className="nexus-btn-primary mt-3 rounded-lg px-4 py-2 text-xs font-semibold"
              >
                Show All Worlds
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
              {filteredGames.slice(0, 6).map((g) => (
                <CompactShowcaseCard
                  key={g.id}
                  game={g}
                  onOpen={() => openGameDetail(g.id)}
                  onPlay={() => onPlayGame(g)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* HOME: CONTINUE PLAYING */}
      {isHomeShowcase && recentGames.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <span className="inline-block h-4 w-1 rounded-full bg-sky-400" />
              <span>Continue Playing</span>
            </h2>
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

      {/* DISCOVER / FULL CATALOG OR SEARCH MODE */}
      {!isHomeShowcase && (
        <section className="space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div className="flex items-center justify-between gap-4">
              <h1 className="font-display text-2xl font-bold text-white flex items-center gap-2.5">
                <Compass className="h-5 w-5 text-violet-400" />
                <span>
                  {searchQuery
                    ? `Search Results for "${searchQuery}"`
                    : selectedCategory === 'All'
                      ? 'Explore All 3D Worlds'
                      : `${selectedCategory} Worlds`}
                </span>
              </h1>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                aria-label="Sort worlds"
                className="rounded-lg border border-violet-400/20 bg-[#120E24] px-3 py-1.5 text-xs font-semibold text-slate-200 focus:border-violet-400 focus:outline-none"
              >
                <option value="trending">Sort: Trending</option>
                <option value="popular">Sort: Most Played</option>
                <option value="newest">Sort: Newest</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {ALL_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-gradient-to-r from-[#7C3AED] to-[#4F46E5] text-white'
                      : 'border border-white/10 bg-[#120E24] text-slate-300 hover:border-violet-400/35 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredGames.length === 0 ? (
            <div className="nexus-cosmic-card rounded-2xl p-10 text-center">
              <p className="text-sm text-slate-300">No published worlds match your filter.</p>
              <button
                type="button"
                onClick={() => setSelectedCategory('All')}
                className="nexus-btn-primary mt-3 rounded-lg px-4 py-2 text-xs font-semibold"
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
      )}

      {/* Watch Trailer / World Showcase Modal */}
      {trailerOpen && activeSlide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTrailerOpen(false);
          }}
        >
          <div className="animate-modal-enter w-full max-w-2xl rounded-2xl border border-violet-400/25 bg-[#120E24] overflow-hidden shadow-2xl">
            <div className="relative aspect-[16/9] w-full overflow-hidden">
              <WorldThumbnail
                thumbnailUrl={activeSlide.thumbnail_url}
                title={activeSlide.title}
                category={activeSlide.category}
                className="scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#120E24] via-[#120E24]/30 to-transparent" />
              <button
                type="button"
                onClick={() => setTrailerOpen(false)}
                aria-label="Close world preview"
                className="absolute top-4 right-4 rounded-full bg-black/75 p-2 text-slate-200 hover:bg-black hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="absolute bottom-5 left-6 right-6">
                <p className="text-xs font-semibold text-violet-300">
                  NEXUS Universe Tour · {activeSlide.category}
                </p>
                <h2 className="font-display text-2xl font-extrabold text-white mt-0.5">
                  {activeSlide.title}
                </h2>
              </div>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-300 leading-relaxed">
                {activeSlide.description}
              </p>
              <div className="grid grid-cols-3 gap-3 text-center rounded-xl border border-white/10 bg-[#0B0818] py-3 text-xs">
                <div>
                  <p className="text-slate-400">Live Weather</p>
                  <p className="font-semibold text-white mt-0.5">Synced Rain &amp; Fog</p>
                </div>
                <div>
                  <p className="text-slate-400">Perspective</p>
                  <p className="font-semibold text-white mt-0.5">1st &amp; 3rd Person</p>
                </div>
                <div>
                  <p className="text-slate-400">World Memory</p>
                  <p className="font-semibold text-violet-300 mt-0.5">Persistent Saves</p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setTrailerOpen(false);
                    onOpenStudio();
                  }}
                  className="flex items-center gap-2 rounded-full border border-white/15 bg-[#0B0818] px-4 py-2 text-xs font-semibold text-slate-200 hover:text-white"
                >
                  <Wrench className="h-3.5 w-3.5 text-violet-300" />
                  <span>Open Studio</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = activeSlide;
                    setTrailerOpen(false);
                    onPlayGame(target);
                  }}
                  className="nexus-btn-primary flex items-center gap-2 rounded-full px-5 py-2 text-xs font-bold"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Enter 3D World</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* World Detail & Server Browser Modal */}
      {(detailData || loadingDetail) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailData(null);
          }}
        >
          <div className="animate-modal-enter w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-violet-400/20 bg-[#120E24] shadow-2xl">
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
                  <div className="absolute inset-0 bg-gradient-to-t from-[#120E24] via-transparent to-black/30" />
                  <button
                    type="button"
                    onClick={() => setDetailData(null)}
                    aria-label="Close world details"
                    className="absolute top-4 right-4 rounded-full bg-black/75 p-2 text-slate-200 hover:bg-black hover:text-white"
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
                          className="text-violet-300 hover:underline"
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
                        className={`flex items-center gap-1.5 rounded-full border px-4 py-2.5 text-xs font-semibold ${
                          detailData.liked
                            ? 'border-violet-400 bg-violet-500/20 text-violet-200'
                            : 'border-white/10 bg-[#0B0818] text-slate-300 hover:text-white'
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
                        className="nexus-btn-primary flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold"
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
                      <p className="font-mono text-lg font-bold text-violet-300 tabular-nums">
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
                      <Server className="h-4 w-4 text-violet-400" />
                      <span>Active Multiplayer Servers</span>
                    </h3>
                    {detailData.servers.length === 0 ? (
                      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0B0818] px-4 py-3 text-xs">
                        <span className="text-slate-400">
                          No active instances yet — pressing Play spins up a dedicated multiplayer server automatically.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {detailData.servers.map((srv) => (
                          <div
                            key={srv.serverId}
                            className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0B0818] px-4 py-2.5 text-xs"
                          >
                            <div>
                              <span className="font-mono font-semibold text-white">{srv.serverId}</span>
                              <span className="text-slate-400"> · {srv.region} · {srv.pingMs}ms</span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="font-mono text-violet-300 tabular-nums">
                                {srv.playerCount}/{srv.maxPlayers} players
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const g = detailData.game;
                                  setDetailData(null);
                                  onPlayGame(g, srv.serverId);
                                }}
                                className="nexus-btn-primary rounded-lg px-3 py-1 font-semibold"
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
                              className="rounded-xl border border-white/10 bg-[#0B0818] p-3 text-xs"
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
                              className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0B0818] px-3 py-2 text-xs"
                            >
                              <span className="text-slate-200">
                                <span className="font-mono text-slate-500 mr-2">0{idx + 1}.</span>
                                {entry.username}
                              </span>
                              <span className="font-mono font-semibold text-violet-300 tabular-nums">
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

function CompactShowcaseCard({
  game,
  badgeKind,
  onOpen,
  onPlay,
}: {
  game: GameRecord;
  badgeKind?: 'hot' | 'crown';
  onOpen: () => void;
  onPlay: () => void;
}) {
  return (
    <article className="group nexus-cosmic-card relative flex flex-col overflow-hidden rounded-2xl hover:-translate-y-0.5 transition-all duration-200">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Inspect ${game.title}`}
        className="relative aspect-[16/10] w-full overflow-hidden bg-[#090717] text-left"
      >
        <WorldThumbnail
          thumbnailUrl={game.thumbnail_url}
          title={game.title}
          category={game.category}
          className="group-hover:scale-105 transition-transform duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D0A1C] via-transparent to-black/15" />
        {badgeKind && (
          <div
            className={`absolute top-2 right-2 h-6 w-6 rounded-full flex items-center justify-center shadow ${
              badgeKind === 'hot'
                ? 'bg-orange-500/90 text-white'
                : 'bg-amber-400/90 text-slate-950'
            }`}
          >
            {badgeKind === 'hot' ? (
              <Flame className="h-3.5 w-3.5" />
            ) : (
              <Crown className="h-3.5 w-3.5" />
            )}
          </div>
        )}
      </button>

      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 text-left flex-1"
        >
          <p className="font-display text-xs font-bold text-white group-hover:text-violet-200 truncate">
            {game.title}
          </p>
          <p className="mt-0.5 flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums truncate">
            <span className="inline-flex items-center gap-1">
              <Users className="h-3 w-3 text-slate-400" />
              {formatCompactCount(game.plays_count)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-amber-300">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              {getWorldRating(game)}
            </span>
          </p>
        </button>

        <button
          type="button"
          onClick={onPlay}
          aria-label={`Play ${game.title}`}
          className="h-8 w-8 rounded-full border border-white/15 bg-[#1B1536] flex items-center justify-center text-white hover:border-violet-400 hover:bg-violet-600 shrink-0"
        >
          <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
        </button>
      </div>
    </article>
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
    <article className="group nexus-cosmic-card flex flex-col overflow-hidden rounded-2xl hover:-translate-y-0.5 transition-all duration-200">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Inspect ${game.title}`}
        className="relative aspect-[4/3] w-full overflow-hidden bg-[#090717] text-left"
      >
        <WorldThumbnail
          thumbnailUrl={game.thumbnail_url}
          title={game.title}
          category={game.category}
          className="group-hover:scale-105 transition-transform duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0F0B1F]/90 via-transparent to-transparent" />
      </button>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <p className="text-[11px] font-medium text-slate-400 truncate">
            {game.category} · {game.creator_name}
          </p>
          <button
            type="button"
            onClick={onOpen}
            className="mt-1 block w-full text-left font-display text-base font-bold text-white hover:text-violet-300 truncate"
          >
            {game.title}
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between pt-3 border-t border-white/5 text-xs">
          <div className="flex items-center gap-3 text-slate-400 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1 text-violet-300">
              <Users className="h-3.5 w-3.5" />
              {game.active_players}
            </span>
            <span>{game.plays_count.toLocaleString()} plays</span>
          </div>
          <button
            type="button"
            onClick={onPlay}
            className="nexus-btn-primary flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-bold"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Play</span>
          </button>
        </div>
      </div>
    </article>
  );
}
