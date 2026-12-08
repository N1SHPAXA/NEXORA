import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Compass,
  Coins,
  Grid2x2,
  Hammer,
  Heart,
  Home,
  Menu,
  Play,
  Rocket,
  Search,
  Sparkles,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import { apiRequest, setAuthToken } from './services/api';
import { arcadeAudio } from './engine/arcadeAudio';
import { multiplayerClient, type NexusHubSnapshot } from './services/multiplayerClient';
import { signOutFirebase, syncBalanceSnapshotToFirestore } from './services/firebaseBridge';
import { ARCADE_HERO_IMAGE } from './components/GameThumbnail';
import { GameCard } from './components/GameCard';
import { GameDetailView } from './components/GameDetailView';
import { GameCreatorView } from './components/GameCreatorView';
import { FriendsView } from './components/FriendsView';
import { SoundMixerPopover } from './components/SoundMixerPopover';
import { WalletView } from './components/WalletView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { AuthModal } from './components/AuthModal';
import { ToastProvider, useToast } from './components/ToastContext';
import type { AppView, GameCategory, GameRecord, UserProfile } from './types';

const CATEGORY_LIST: ('All' | GameCategory)[] = [
  'All',
  'Arcade',
  'Puzzle',
  'Racing & Driving',
  'Sports',
  'Action',
  'Strategy',
];

function NexusArcadeApp() {
  const { pushToast } = useToast();

  const [view, setView] = useState<AppView>('home');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [games, setGames] = useState<GameRecord[]>([]);
  const [myGames, setMyGames] = useState<GameRecord[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [loadingGames, setLoadingGames] = useState(true);

  const [activeGame, setActiveGame] = useState<GameRecord | null>(null);
  const [previousView, setPreviousView] = useState<AppView>('home');
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(null);
  const [pendingInitialMode, setPendingInitialMode] = useState<'solo' | 'multiplayer'>('solo');
  const [incomingFriendCount, setIncomingFriendCount] = useState(0);
  const [hub, setHub] = useState<NexusHubSnapshot>(() => multiplayerClient.getSnapshot());

  const [searchQuery, setSearchQuery] = useState('');
  const [discoverSort, setDiscoverSort] = useState<'popular' | 'newest' | 'favorites'>('popular');
  const [selectedCategory, setSelectedCategory] = useState<'All' | GameCategory>('All');

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  async function refreshIncomingFriendCount(hasUser: boolean) {
    if (!hasUser) {
      setIncomingFriendCount(0);
      return;
    }
    try {
      const res = await apiRequest<{ incomingRequests: unknown[] }>('/api/friends');
      setIncomingFriendCount((res.incomingRequests || []).length);
    } catch {
      // ignore
    }
  }

  async function loadCatalog() {
    try {
      const res = await apiRequest<{ games: GameRecord[]; recentIds: string[] }>('/api/games');
      setGames(res.games);
      setRecentIds(res.recentIds || []);
    } catch {
      // keep existing state on transient error
    } finally {
      setLoadingGames(false);
    }
  }

  async function loadMyGames(hasUser: boolean) {
    if (!hasUser) {
      setMyGames([]);
      return;
    }
    try {
      const res = await apiRequest<{ games: GameRecord[] }>('/api/games?mine=true');
      setMyGames(res.games);
    } catch {
      setMyGames([]);
    }
  }

  useEffect(() => {
    apiRequest<{ user: UserProfile | null }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        loadCatalog();
        loadMyGames(Boolean(res.user));
        refreshIncomingFriendCount(Boolean(res.user));
      })
      .catch(() => {
        loadCatalog();
      });
  }, []);

  useEffect(() => {
    multiplayerClient.connect(true);
    refreshIncomingFriendCount(Boolean(user));
  }, [user?.id]);

  useEffect(() => {
    const unsubState = multiplayerClient.subscribe(setHub);
    const unsubNotices = multiplayerClient.subscribeNotices((notice) => {
      if (notice.kind === 'friend_request') {
        setIncomingFriendCount((n) => n + 1);
        pushToast(notice.message, 'info');
      } else if (notice.kind === 'friend_accepted' || notice.kind === 'achievement') {
        pushToast(notice.message, 'success');
      } else if (notice.kind === 'room_kicked' || notice.kind === 'error') {
        pushToast(notice.message, 'error');
      } else if (notice.kind === 'player_left') {
        pushToast(notice.message, 'info');
      }
    });
    return () => {
      unsubState();
      unsubNotices();
    };
  }, [pushToast]);

  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser && user) {
        syncBalanceSnapshotToFirestore(user, 0).catch(() => {});
      }
    });
    return () => unsub();
  }, [user?.id, user?.credits]);

  function openAuth(mode: 'login' | 'signup' = 'login') {
    arcadeAudio.playClick();
    setAuthMode(mode);
    setAuthModalOpen(true);
  }

  function handleAuthSuccess(loggedInUser: UserProfile) {
    setUser(loggedInUser);
    setAuthModalOpen(false);
    loadCatalog();
    loadMyGames(true);
    refreshIncomingFriendCount(true);
    pushToast(`Welcome, ${loggedInUser.username}!`, 'success');
  }

  async function handleLogout() {
    arcadeAudio.playClick();
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    await signOutFirebase().catch(() => {});
    setUser(null);
    setMyGames([]);
    setRecentIds([]);
    setIncomingFriendCount(0);
    loadCatalog();
    setView('home');
    pushToast('Signed out.', 'info');
  }

  function handleBalanceUpdate(nextCredits: number) {
    setUser((prev) => (prev ? { ...prev, credits: nextCredits } : null));
  }

  function handlePlayGame(
    game: GameRecord,
    options?: { mode?: 'solo' | 'multiplayer'; roomCode?: string }
  ) {
    setPreviousView(view === 'play' ? previousView : view);
    setPendingInitialMode(options?.mode || 'solo');
    setPendingRoomCode(options?.roomCode || null);
    setActiveGame(game);
    setView('play');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handlePlayRecorded(gameId: string, playsCount: number) {
    setGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, plays_count: playsCount } : g))
    );
    setMyGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, plays_count: playsCount } : g))
    );
    setRecentIds((prev) => [gameId, ...prev.filter((id) => id !== gameId)].slice(0, 12));
  }

  async function handleToggleFavorite(game: GameRecord) {
    if (!user) {
      openAuth('login');
      pushToast('Sign in to save favorite games.', 'info');
      return;
    }
    try {
      const res = await apiRequest<{ favorited: boolean; likes_count: number }>(
        `/api/games/${game.id}/favorite`,
        { method: 'POST' }
      );
      const patch = (list: GameRecord[]) =>
        list.map((g) =>
          g.id === game.id ? { ...g, favorited: res.favorited, likes_count: res.likes_count } : g
        );
      setGames(patch);
      setMyGames(patch);
      setActiveGame((prev) =>
        prev && prev.id === game.id
          ? { ...prev, favorited: res.favorited, likes_count: res.likes_count }
          : prev
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update favorite', 'error');
    }
  }

  // Derived homepage collections
  const featuredGames = useMemo(
    () =>
      games
        .filter((g) => g.is_featured)
        .sort((a, b) => a.featured_rank - b.featured_rank)
        .slice(0, 6),
    [games]
  );

  const officialGames = useMemo(
    () => games.filter((g) => g.is_official).sort((a, b) => a.featured_rank - b.featured_rank),
    [games]
  );

  const popularGames = useMemo(
    () =>
      [...games]
        .sort((a, b) => b.plays_count - a.plays_count || a.featured_rank - b.featured_rank)
        .slice(0, 8),
    [games]
  );

  const recentlyAddedGames = useMemo(
    () =>
      [...games]
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, 8),
    [games]
  );

  const puzzleGames = useMemo(() => games.filter((g) => g.category === 'Puzzle'), [games]);
  const racingGames = useMemo(() => games.filter((g) => g.category === 'Racing & Driving'), [games]);
  const arcadeGames = useMemo(() => games.filter((g) => g.category === 'Arcade'), [games]);
  const sportsGames = useMemo(() => games.filter((g) => g.category === 'Sports'), [games]);

  const discoverGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = games.filter(
      (g) =>
        !q ||
        g.title.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        g.creator_name.toLowerCase().includes(q)
    );
    if (discoverSort === 'popular') {
      list = [...list].sort((a, b) => b.plays_count - a.plays_count || a.featured_rank - b.featured_rank);
    } else if (discoverSort === 'newest') {
      list = [...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    } else if (discoverSort === 'favorites') {
      list = [...list].sort((a, b) => b.likes_count - a.likes_count || b.plays_count - a.plays_count);
    }
    return list;
  }, [games, searchQuery, discoverSort]);

  const categoryGames = useMemo(() => {
    if (selectedCategory === 'All') return games;
    return games.filter((g) => g.category === selectedCategory);
  }, [games, selectedCategory]);

  const favoriteGames = useMemo(() => games.filter((g) => g.favorited), [games]);
  const recentGames = useMemo(
    () =>
      recentIds
        .map((id) => games.find((g) => g.id === id))
        .filter((g): g is GameRecord => Boolean(g)),
    [games, recentIds]
  );

  const navItems: { id: AppView; label: string; icon: typeof Home; count?: number }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'categories', label: 'Categories', icon: Grid2x2 },
    { id: 'friends', label: 'Friends', icon: Users, count: incomingFriendCount },
    { id: 'my-games', label: 'My Games', icon: Heart },
    { id: 'creator', label: 'Game Creator', icon: Hammer },
  ];

  function navigate(target: AppView) {
    arcadeAudio.playClick();
    setView(target);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0B0F19]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Logo (Previous NEXUS emblem) */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2.5 shrink-0 text-left"
          >
            <img
              src="/assets/aistudio/NEXUS_466b088c.jpeg"
              alt="NEXUS"
              referrerPolicy="no-referrer"
              className="h-9 w-9 rounded-xl object-cover border border-white/15 shadow-lg shadow-cyan-500/10"
            />
            <span className="font-display text-xl font-extrabold tracking-tight text-white">
              NEXUS
            </span>
          </button>

          {/* Primary Links (Desktop) */}
          <nav className="hidden lg:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {Boolean(item.count && item.count > 0) && (
                    <span className="font-mono text-[11px] font-bold text-amber-300 tabular-nums">
                      ({item.count})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Quick Search + Sound Mixer + NEX Wallet + Profile & Settings */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('discover')}
              aria-label="Search games"
              className="hidden sm:inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#121827] hover:border-white/25 px-3 py-2 text-xs text-slate-400 whitespace-nowrap"
            >
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden md:inline">Search...</span>
            </button>

            <SoundMixerPopover />

            <button
              type="button"
              onClick={() => navigate('wallet')}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold whitespace-nowrap shrink-0 ${
                view === 'wallet'
                  ? 'border-amber-400 bg-amber-400 text-slate-950'
                  : 'border-amber-400/35 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20'
              }`}
            >
              <Coins className="h-4 w-4" />
              <span className="font-mono tabular-nums">
                {user ? `${user.credits.toLocaleString()} NEX` : 'NEX Wallet'}
              </span>
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => navigate('profile')}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  view === 'profile'
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-white/10 bg-[#121827] text-slate-200 hover:bg-white/10'
                }`}
              >
                <UserIcon className="h-4 w-4 text-cyan-400" />
                <span className="hidden sm:inline max-w-[110px] truncate">{user.username}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuth('login')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/15 px-3.5 py-2 text-xs font-bold text-white whitespace-nowrap shrink-0"
              >
                <UserIcon className="h-4 w-4" />
                <span>Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              className="lg:hidden rounded-xl border border-white/10 bg-[#121827] p-2 text-slate-200"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-white/10 bg-[#0B0F19] px-4 py-3 flex flex-wrap gap-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                    active ? 'bg-cyan-500 text-slate-950' : 'bg-[#121827] text-slate-200'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => navigate('profile')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#121827] px-3.5 py-2 text-xs font-semibold text-slate-200"
            >
              <UserIcon className="h-4 w-4" />
              <span>Profile &amp; Settings</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 sm:px-6 py-6 sm:py-8">
        {view === 'play' && activeGame && (
          <GameDetailView
            game={activeGame}
            allGames={games}
            user={user}
            initialMode={pendingInitialMode}
            pendingRoomCode={pendingRoomCode}
            onClearPendingRoomCode={() => setPendingRoomCode(null)}
            onOpenAuth={() => openAuth('login')}
            onBack={() => setView(previousView)}
            onSelectGame={(g) => handlePlayGame(g)}
            onToggleFavorite={handleToggleFavorite}
            onPlayRecorded={handlePlayRecorded}
            onBalanceUpdate={handleBalanceUpdate}
          />
        )}

        {view === 'home' && (
          <div className="animate-panel-enter space-y-10">
            {/* Hero Banner */}
            <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#121827]">
              <img
                src={ARCADE_HERO_IMAGE}
                alt="NEXUS Browser Arcade"
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover opacity-40"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#0B0F19] via-[#0B0F19]/85 to-transparent" />
              <div className="relative z-10 flex flex-col justify-center px-6 py-10 sm:px-10 sm:py-14 max-w-2xl">
                <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
                  <Sparkles className="h-4 w-4" />
                  <span>Instant Browser Arcade · Zero Downloads</span>
                </div>
                <h1 className="mt-2 font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.08]">
                  Play 15 Official Arcade Games Instantly
                </h1>
                <p className="mt-3 text-sm sm:text-base text-slate-300 leading-relaxed">
                  Jump straight into chess, table tennis, racing circuits, truck hauling, puzzle classics, and sports shootouts — or create and publish your own game for 500 NEX.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (featuredGames[0]) handlePlayGame(featuredGames[0]);
                      else navigate('discover');
                    }}
                    className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-5 py-3 text-sm font-bold text-slate-950"
                  >
                    <Play className="h-4 w-4 fill-slate-950" />
                    <span>Play Featured Game</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('creator')}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-slate-900/80 hover:bg-slate-800 px-5 py-3 text-sm font-bold text-white"
                  >
                    <Rocket className="h-4 w-4 text-amber-400" />
                    <span>Create a Game (500 NEX)</span>
                  </button>
                </div>
              </div>
            </section>

            {loadingGames ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {Array.from({ length: 8 }, (_, idx) => (
                  <div
                    key={idx}
                    className="h-64 rounded-2xl border border-white/10 bg-[#121827] opacity-60"
                  />
                ))}
              </div>
            ) : (
              <>
                {/* Featured Games */}
                <section className="space-y-4">
                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                        Featured Games
                      </h2>
                      <p className="text-xs text-slate-400">
                        Handpicked arcade highlights ready for instant play
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('discover')}
                      className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 whitespace-nowrap"
                    >
                      View all
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {featuredGames.map((game) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        variant="featured"
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </section>

                {/* Official NEXUS Games (All 15) */}
                <section className="space-y-4">
                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                        Official NEXUS Games
                      </h2>
                      <p className="text-xs text-slate-400">
                        All 15 original titles built by the NEXUS development team
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {officialGames.length} games
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                    {officialGames.map((game) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </section>

                {/* Popular Games */}
                <section className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                      Popular Games
                    </h2>
                    <p className="text-xs text-slate-400">Ranked by real player sessions</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {popularGames.map((game) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </section>

                {/* Recently Added */}
                <section className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                      Recently Added
                    </h2>
                    <p className="text-xs text-slate-400">
                      Freshly published official and community creations
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {recentlyAddedGames.map((game) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </section>

                {/* Category Sections */}
                <CategorySection
                  title="Puzzle Games"
                  subtitle="Chess, 2048, Memory Match, Maze Escape and logic challenges"
                  games={puzzleGames}
                  onPlay={handlePlayGame}
                  onToggleFavorite={handleToggleFavorite}
                />

                <CategorySection
                  title="Racing & Driving"
                  subtitle="Truck Simulator, Car Racing, and precision Car Parking Master"
                  games={racingGames}
                  onPlay={handlePlayGame}
                  onToggleFavorite={handleToggleFavorite}
                />

                <CategorySection
                  title="Arcade Games"
                  subtitle="Ping Pong, Stack Tower, Snake Arena, Flappy Challenge, Space Shooter, Bubble Shooter"
                  games={arcadeGames}
                  onPlay={handlePlayGame}
                  onToggleFavorite={handleToggleFavorite}
                />

                <CategorySection
                  title="Sports Games"
                  subtitle="Basketball Hoops and Football Penalty shootouts"
                  games={sportsGames}
                  onPlay={handlePlayGame}
                  onToggleFavorite={handleToggleFavorite}
                />
              </>
            )}
          </div>
        )}

        {view === 'discover' && (
          <div className="animate-panel-enter space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#121827] p-5">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Discover Games</h1>
                <p className="text-xs text-slate-400">
                  Browse all {games.length} playable browser titles across NEXUS
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, genre, creator..."
                    className="w-full rounded-xl border border-white/10 bg-slate-950 pl-9 pr-3 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <select
                  value={discoverSort}
                  onChange={(e) =>
                    setDiscoverSort(e.target.value as 'popular' | 'newest' | 'favorites')
                  }
                  className="rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="popular">Most Played</option>
                  <option value="favorites">Most Favorited</option>
                  <option value="newest">Recently Added</option>
                </select>
              </div>
            </div>

            {discoverGames.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#121827] p-10 text-center text-sm text-slate-400">
                No games matched &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {discoverGames.map((game) => (
                  <GameCard
                    key={game.id}
                    game={game}
                    onPlay={handlePlayGame}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {view === 'categories' && (
          <div className="animate-panel-enter space-y-6">
            <div className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Game Categories</h1>
                <p className="text-xs text-slate-400">
                  Filter instant-play browser games by genre
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {CATEGORY_LIST.map((cat) => {
                  const count =
                    cat === 'All'
                      ? games.length
                      : games.filter((g) => g.category === cat).length;
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-cyan-400 bg-cyan-500 text-slate-950'
                          : 'border-white/10 bg-slate-950 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {categoryGames.map((game) => (
                <GameCard
                  key={game.id}
                  game={game}
                  onPlay={handlePlayGame}
                  onToggleFavorite={handleToggleFavorite}
                />
              ))}
            </div>
          </div>
        )}

        {view === 'my-games' && (
          <div className="animate-panel-enter space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#121827] p-5">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">My Games</h1>
                <p className="text-xs text-slate-400">
                  Your favorite titles, recently played games, and custom Game Creator projects
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('creator')}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2.5 text-xs font-bold text-slate-950"
              >
                <Hammer className="h-4 w-4" />
                Create New Game
              </button>
            </div>

            {!user ? (
              <div className="rounded-2xl border border-white/10 bg-[#121827] p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">
                  Sign in to access your saved favorites, play history, and custom game drafts.
                </p>
                <button
                  type="button"
                  onClick={() => openAuth('login')}
                  className="rounded-xl bg-cyan-500 hover:bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950"
                >
                  Sign In
                </button>
              </div>
            ) : (
              <>
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-bold text-white">
                    Your Created Games &amp; Drafts ({myGames.length})
                  </h2>
                  {myGames.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      You have not saved or published any custom games yet. Visit Game Creator to build one.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {myGames.map((game) => (
                        <GameCard
                          key={game.id}
                          game={game}
                          onPlay={handlePlayGame}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-3">
                  <h2 className="font-display text-lg font-bold text-white">
                    Favorites ({favoriteGames.length})
                  </h2>
                  {favoriteGames.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Tap the heart button on any game card to save it here.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {favoriteGames.map((game) => (
                        <GameCard
                          key={game.id}
                          game={game}
                          onPlay={handlePlayGame}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {recentGames.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="font-display text-lg font-bold text-white">Recently Played</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {recentGames.map((game) => (
                        <GameCard
                          key={game.id}
                          game={game}
                          onPlay={handlePlayGame}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {view === 'creator' && (
          <GameCreatorView
            user={user}
            myGames={myGames}
            onOpenAuth={() => openAuth('signup')}
            onGamesChanged={() => {
              loadCatalog();
              loadMyGames(true);
            }}
            onBalanceUpdate={handleBalanceUpdate}
            onPlayGame={handlePlayGame}
          />
        )}

        {view === 'wallet' && (
          <WalletView
            user={user}
            onOpenAuth={() => openAuth('signup')}
            onBalanceUpdate={handleBalanceUpdate}
            onGoCreator={() => navigate('creator')}
          />
        )}

        {view === 'friends' && (
          <FriendsView
            user={user}
            games={games}
            onOpenAuth={() => openAuth('login')}
            onJoinRoomCode={(game, code) =>
              handlePlayGame(game, { mode: 'multiplayer', roomCode: code })
            }
            onFriendsCountChange={setIncomingFriendCount}
          />
        )}

        {view === 'profile' && (
          <ProfileSettingsView
            user={user}
            myGames={myGames}
            onOpenAuth={() => openAuth('login')}
            onUserUpdated={setUser}
            onLogout={handleLogout}
            onPlayGame={handlePlayGame}
          />
        )}
      </main>

      {/* Live Incoming Game Invites */}
      {hub.invites.length > 0 && (
        <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)]">
          {hub.invites.slice(0, 2).map((inv) => {
            const targetGame =
              games.find((g) => g.id === inv.gameId || g.slug === inv.gameSlug) || games[0];
            return (
              <div
                key={inv.inviteId}
                className="rounded-2xl border border-cyan-400/40 bg-[#121827] p-4 shadow-2xl space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-cyan-300">
                    <Bell className="h-4 w-4" />
                    <span>Game Invite from {inv.fromUsername}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => multiplayerClient.dismissInvite(inv.inviteId)}
                    aria-label="Dismiss invite"
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-xs text-slate-300">
                  Play <strong>{inv.gameTitle}</strong> in Room{' '}
                  <span className="font-mono text-white">{inv.roomCode}</span>
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      multiplayerClient.dismissInvite(inv.inviteId);
                      if (targetGame) {
                        handlePlayGame(targetGame, {
                          mode: 'multiplayer',
                          roomCode: inv.roomCode,
                        });
                      }
                    }}
                    className="flex-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3 py-2 text-xs font-bold text-slate-950"
                  >
                    Accept &amp; Join
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      multiplayerClient.dismissInvite(inv.inviteId);
                    }}
                    className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-300"
                  >
                    Ignore
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer */}
      <footer className="border-t border-white/10 bg-[#080B13] py-6 px-4 sm:px-6 text-xs text-slate-400">
        <div className="mx-auto max-w-[1400px] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 font-display font-bold text-white">
            <img
              src="/assets/aistudio/NEXUS_466b088c.jpeg"
              alt="NEXUS"
              referrerPolicy="no-referrer"
              className="h-6 w-6 rounded-lg object-cover border border-white/15"
            />
            <span>NEXUS Arcade</span>
          </div>
          <p>
            15 Official Instant Browser Games · Universal Multiplayer &amp; Friends · Community Game Creator
          </p>
        </div>
      </footer>

      {authModalOpen && (
        <AuthModal
          initialMode={authMode}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={handleAuthSuccess}
        />
      )}
    </div>
  );
}

function CategorySection({
  title,
  subtitle,
  games,
  onPlay,
  onToggleFavorite,
}: {
  title: string;
  subtitle: string;
  games: GameRecord[];
  onPlay: (g: GameRecord) => void;
  onToggleFavorite: (g: GameRecord) => void;
}) {
  if (games.length === 0) return null;
  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-xl sm:text-2xl font-bold text-white">{title}</h2>
        <p className="text-xs text-slate-400">{subtitle}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {games.map((game) => (
          <GameCard
            key={game.id}
            game={game}
            onPlay={onPlay}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>
    </section>
  );
}

export function App() {
  return (
    <ToastProvider>
      <NexusArcadeApp />
    </ToastProvider>
  );
}

export default App;
