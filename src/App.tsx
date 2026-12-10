import { useEffect, useMemo, useRef, useState } from 'react';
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
  RefreshCw,
  Rocket,
  Search,
  Sparkles,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, isFirebaseConfigured } from './firebase';
import { apiRequest, onUnauthorizedResponse, setAuthToken } from './services/api';
import { arcadeAudio } from './engine/arcadeAudio';
import { multiplayerClient, type NexusHubSnapshot } from './services/multiplayerClient';
import {
  checkExistingFirestoreBranchWallet,
  loadPublishedGamesFromFirestore,
  signOutFirebase,
  syncBalanceSnapshotToFirestore,
} from './services/firebaseBridge';
import { ARCADE_HERO_IMAGE } from './components/GameThumbnail';
import { GameCard, GameCardSkeleton } from './components/GameCard';
import { GameDetailView } from './components/GameDetailView';
import { GameCreatorView } from './components/GameCreatorView';
import { FriendsView } from './components/FriendsView';
import { NexusLoader, NexusLogo } from './components/NexusLogo';
import { RevealSection } from './components/RevealSection';
import { SoundMixerPopover } from './components/SoundMixerPopover';
import { WalletView } from './components/WalletView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { AuthModal, type AuthRewardInfo } from './components/AuthModal';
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

const PATH_TO_VIEW: Record<string, AppView> = {
  '/': 'home',
  '/discover': 'discover',
  '/categories': 'categories',
  '/friends': 'friends',
  '/my-games': 'my-games',
  '/creator': 'creator',
  '/wallet': 'wallet',
  '/profile': 'profile',
};

const VIEW_TO_PATH: Record<Exclude<AppView, 'play'>, string> = {
  home: '/',
  discover: '/discover',
  categories: '/categories',
  friends: '/friends',
  'my-games': '/my-games',
  creator: '/creator',
  wallet: '/wallet',
  profile: '/profile',
};

function parseBrowserRoute(): {
  view: AppView;
  slug: string | null;
  roomCode: string | null;
  mode: 'solo' | 'multiplayer';
} {
  if (typeof window === 'undefined') {
    return { view: 'home', slug: null, roomCode: null, mode: 'solo' };
  }
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room')?.trim().toUpperCase() || null;
  const gameQuery = params.get('game')?.trim() || null;
  const modeParam = params.get('mode') === 'multiplayer' || Boolean(roomParam) ? 'multiplayer' : 'solo';

  if (path.startsWith('/play/')) {
    const slug = decodeURIComponent(path.slice('/play/'.length).split('/')[0] || '').trim();
    if (slug) {
      return { view: 'play', slug, roomCode: roomParam, mode: modeParam };
    }
  }
  if (gameQuery) {
    return { view: 'play', slug: gameQuery, roomCode: roomParam, mode: modeParam };
  }

  const mapped = PATH_TO_VIEW[path];
  return {
    view: mapped || 'home',
    slug: null,
    roomCode: roomParam,
    mode: modeParam,
  };
}

function NexusArcadeApp() {
  const { pushToast } = useToast();
  const initialRoute = useMemo(() => parseBrowserRoute(), []);

  const [view, setView] = useState<AppView>(initialRoute.view);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [games, setGames] = useState<GameRecord[]>([]);
  const [myGames, setMyGames] = useState<GameRecord[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [loadingGames, setLoadingGames] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const userRef = useRef<UserProfile | null>(null);
  userRef.current = user;
  const loggingOutRef = useRef(false);
  const restoringFirebaseRef = useRef(false);

  const [activeGame, setActiveGame] = useState<GameRecord | null>(null);
  const [targetGameSlug, setTargetGameSlug] = useState<string | null>(initialRoute.slug);
  const [resolvingDirectGame, setResolvingDirectGame] = useState(Boolean(initialRoute.slug));
  const [directGameError, setDirectGameError] = useState<string | null>(null);
  const [previousView, setPreviousView] = useState<AppView>('home');
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(initialRoute.roomCode);
  const [pendingInitialMode, setPendingInitialMode] = useState<'solo' | 'multiplayer'>(initialRoute.mode);
  const [incomingFriendCount, setIncomingFriendCount] = useState(0);
  const [hub, setHub] = useState<NexusHubSnapshot>(() => multiplayerClient.getSnapshot());

  const [searchQuery, setSearchQuery] = useState('');
  const [discoverSort, setDiscoverSort] = useState<'popular' | 'newest' | 'favorites'>('popular');
  const [selectedCategory, setSelectedCategory] = useState<'All' | GameCategory>('All');

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerSearchOpen, setHeaderSearchOpen] = useState(false);
  const headerSearchRef = useRef<HTMLInputElement | null>(null);
  const headerSearchWrapRef = useRef<HTMLDivElement | null>(null);
  const heroRef = useRef<HTMLElement | null>(null);
  const heroRafRef = useRef<number | null>(null);

  async function refreshIncomingFriendCount(hasUser: boolean) {
    if (!hasUser) {
      setIncomingFriendCount(0);
      return;
    }
    try {
      const res = await apiRequest<{ incomingRequests: unknown[] }>('/api/friends');
      setIncomingFriendCount((res.incomingRequests || []).length);
    } catch {
      setIncomingFriendCount(0);
    }
  }

  async function loadCatalog() {
    setCatalogError(null);
    setLoadingGames(true);
    try {
      const serverRes = await apiRequest<{ games: GameRecord[]; recentIds: string[] }>('/api/games');
      const baseGames = serverRes.games || [];
      setGames(baseGames);
      setRecentIds(serverRes.recentIds || []);

      // Merge any extra Firestore community-published games in the background without blocking catalog render
      void loadPublishedGamesFromFirestore()
        .then((firestoreCommunity) => {
          if (!firestoreCommunity.length) return;
          const seenIds = new Set(baseGames.map((g) => g.id));
          const seenSlugs = new Set(baseGames.map((g) => g.slug));
          const missingFromServer = firestoreCommunity.filter(
            (g) => !seenIds.has(g.id) && !seenSlugs.has(g.slug)
          );
          if (missingFromServer.length === 0) return;
          void apiRequest('/api/games/sync-community', {
            method: 'POST',
            body: JSON.stringify({ games: missingFromServer }),
          }).catch(() => {});
          setGames((prev) => {
            const prevIds = new Set(prev.map((g) => g.id));
            const prevSlugs = new Set(prev.map((g) => g.slug));
            const extra = missingFromServer.filter(
              (g) => !prevIds.has(g.id) && !prevSlugs.has(g.slug)
            );
            return extra.length > 0 ? [...prev, ...extra] : prev;
          });
        })
        .catch(() => {});
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to load NEXUS game catalog.');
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
      setMyGames(res.games || []);
    } catch {
      setMyGames([]);
    }
  }

  useEffect(() => {
    onUnauthorizedResponse(() => {
      setUser(null);
      setMyGames([]);
      setIncomingFriendCount(0);
    });
    return () => onUnauthorizedResponse(null);
  }, []);

  useEffect(() => {
    apiRequest<{ user: UserProfile | null }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setAuthChecked(true);
        loadCatalog();
        loadMyGames(Boolean(res.user));
        refreshIncomingFriendCount(Boolean(res.user));
      })
      .catch(() => {
        setAuthChecked(true);
        loadCatalog();
      });
  }, []);

  async function resolveDirectGameBySlug(slug: string) {
    setResolvingDirectGame(true);
    setDirectGameError(null);
    const localMatch = games.find((g) => g.slug === slug || g.id === slug);
    if (localMatch) {
      setActiveGame(localMatch);
      setResolvingDirectGame(false);
      return;
    }
    try {
      const res = await apiRequest<{ game: GameRecord }>(`/api/games/${encodeURIComponent(slug)}`);
      if (res.game) {
        setActiveGame(res.game);
        setResolvingDirectGame(false);
        return;
      }
    } catch (err) {
      const firestoreGames = await Promise.race([
        loadPublishedGamesFromFirestore().catch(() => [] as GameRecord[]),
        new Promise<GameRecord[]>((resolve) => window.setTimeout(() => resolve([]), 3000)),
      ]);
      const fbMatch = firestoreGames.find((g) => g.slug === slug || g.id === slug);
      if (fbMatch) {
        void apiRequest('/api/games/sync-community', {
          method: 'POST',
          body: JSON.stringify({ games: [fbMatch] }),
        }).catch(() => {});
        setActiveGame(fbMatch);
        setResolvingDirectGame(false);
        return;
      }
      setDirectGameError(err instanceof Error ? err.message : 'Game could not be loaded.');
    }
    setResolvingDirectGame(false);
  }

  useEffect(() => {
    if (view === 'play' && targetGameSlug) {
      void resolveDirectGameBySlug(targetGameSlug);
    } else if (view !== 'play') {
      setResolvingDirectGame(false);
      setDirectGameError(null);
    }
  }, [view, targetGameSlug, games.length]);

  useEffect(() => {
    const onPopState = () => {
      const route = parseBrowserRoute();
      setView(route.view);
      setTargetGameSlug(route.slug);
      setPendingInitialMode(route.mode);
      setPendingRoomCode(route.roomCode);
      if (route.view === 'play' && route.slug) {
        const match = games.find((g) => g.slug === route.slug || g.id === route.slug);
        if (match) setActiveGame(match);
      } else {
        setActiveGame(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [games]);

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
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        arcadeAudio.playMenuOpen();
        setHeaderSearchOpen(true);
        window.setTimeout(() => headerSearchRef.current?.focus(), 40);
      } else if (e.key === 'Escape' && headerSearchOpen) {
        setHeaderSearchOpen(false);
      }
    };
    const onOutsideClick = (e: MouseEvent) => {
      if (
        headerSearchOpen &&
        headerSearchWrapRef.current &&
        !headerSearchWrapRef.current.contains(e.target as Node)
      ) {
        setHeaderSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    window.addEventListener('mousedown', onOutsideClick);
    return () => {
      window.removeEventListener('keydown', onGlobalKey);
      window.removeEventListener('mousedown', onOutsideClick);
    };
  }, [headerSearchOpen]);

  useEffect(() => {
    return () => {
      if (heroRafRef.current !== null) cancelAnimationFrame(heroRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) return;
      if (userRef.current) return;
      if (authChecked && !loggingOutRef.current && !restoringFirebaseRef.current) {
        restoringFirebaseRef.current = true;
        try {
          const idToken = await fbUser.getIdToken();
          const walletCheck = await checkExistingFirestoreBranchWallet();
          const res = await apiRequest<{
            token: string;
            user: UserProfile;
            firstLoginReward?: boolean;
            rewardGranted?: number;
          }>('/api/auth/firebase', {
            method: 'POST',
            body: JSON.stringify({
              idToken,
              hasExistingBranchWallet: walletCheck.exists,
            }),
          });
          setAuthToken(res.token);
          setUser(res.user);
          loadCatalog();
          loadMyGames(true);
          refreshIncomingFriendCount(true);
          if (res.firstLoginReward && (res.rewardGranted ?? 0) > 0) {
            pushToast(`+${res.rewardGranted} NEX Nepexo first-login reward granted!`, 'success');
          }
        } catch {
          // User can manually sign in via modal if automatic restore fails
        } finally {
          restoringFirebaseRef.current = false;
        }
      }
    });
    return () => unsub();
  }, [authChecked, pushToast]);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth || !user) return;
    syncBalanceSnapshotToFirestore(user, 0).catch(() => {});
  }, [user?.id, user?.credits, user?.creator_earnings]);

  function openAuth(mode: 'login' | 'signup' = 'login') {
    arcadeAudio.playClick();
    setAuthMode(mode);
    setAuthModalOpen(true);
  }

  function handleAuthSuccess(loggedInUser: UserProfile, rewardInfo?: AuthRewardInfo) {
    loggingOutRef.current = false;
    setUser(loggedInUser);
    setAuthModalOpen(false);
    multiplayerClient.resetForAuthChange();
    loadCatalog();
    loadMyGames(true);
    refreshIncomingFriendCount(true);
    if (rewardInfo?.firstLoginReward && (rewardInfo.rewardGranted ?? 0) > 0) {
      pushToast(
        `Welcome, ${loggedInUser.username}! +${rewardInfo.rewardGranted} NEX Nepexo first-login reward granted.`,
        'success'
      );
    } else {
      pushToast(`Welcome, ${loggedInUser.username}!`, 'success');
    }
  }

  async function handleLogout() {
    arcadeAudio.playClick();
    loggingOutRef.current = true;
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local session teardown
    }
    setAuthToken(null);
    await signOutFirebase().catch(() => {});
    setUser(null);
    setMyGames([]);
    setRecentIds([]);
    setIncomingFriendCount(0);
    multiplayerClient.resetForAuthChange();
    loadCatalog();
    setView('home');
    pushToast('Signed out.', 'info');
    window.setTimeout(() => {
      loggingOutRef.current = false;
    }, 400);
  }

  function handleBalanceUpdate(nextCredits: number) {
    setUser((prev) => (prev ? { ...prev, credits: nextCredits } : null));
  }

  function syncUrlForPlay(slug: string, mode?: 'solo' | 'multiplayer', roomCode?: string | null) {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (mode === 'multiplayer') params.set('mode', 'multiplayer');
    if (roomCode) params.set('room', roomCode);
    const qs = params.toString();
    const nextUrl = `/play/${encodeURIComponent(slug)}${qs ? `?${qs}` : ''}`;
    if (window.location.pathname + window.location.search !== nextUrl) {
      window.history.pushState({ view: 'play', slug }, '', nextUrl);
    }
  }

  function handlePlayGame(
    game: GameRecord,
    options?: { mode?: 'solo' | 'multiplayer'; roomCode?: string }
  ) {
    const nextMode = options?.mode || 'solo';
    const nextCode = options?.roomCode || null;
    setPreviousView(view === 'play' ? previousView : view);
    setPendingInitialMode(nextMode);
    setPendingRoomCode(nextCode);
    setTargetGameSlug(game.slug);
    setDirectGameError(null);
    setResolvingDirectGame(false);
    setActiveGame(game);
    setView('play');
    syncUrlForPlay(game.slug, nextMode, nextCode);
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

  const quickSearchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return games
      .filter(
        (g) =>
          g.title.toLowerCase().includes(q) ||
          g.category.toLowerCase().includes(q) ||
          g.creator_name.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [games, searchQuery]);

  function navigate(target: AppView) {
    arcadeAudio.playClick();
    setView(target);
    if (target !== 'play') {
      setTargetGameSlug(null);
      setDirectGameError(null);
      const nextPath = VIEW_TO_PATH[target];
      if (
        typeof window !== 'undefined' &&
        window.location.pathname + window.location.search !== nextPath
      ) {
        window.history.pushState({ view: target }, '', nextPath);
      }
    }
    setMobileMenuOpen(false);
    setHeaderSearchOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleHeroPointerMove(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse' || !heroRef.current) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = heroRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    if (heroRafRef.current !== null) cancelAnimationFrame(heroRafRef.current);
    heroRafRef.current = requestAnimationFrame(() => {
      if (!heroRef.current) return;
      heroRef.current.style.setProperty('--hero-px', `${(nx * -12).toFixed(2)}px`);
      heroRef.current.style.setProperty('--hero-py', `${(ny * -8).toFixed(2)}px`);
    });
  }

  function handleHeroPointerLeave() {
    if (!heroRef.current) return;
    if (heroRafRef.current !== null) cancelAnimationFrame(heroRafRef.current);
    heroRef.current.style.setProperty('--hero-px', '0px');
    heroRef.current.style.setProperty('--hero-py', '0px');
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070910]/88 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Animated NEXUS Brand Logo */}
          <button
            type="button"
            onClick={() => navigate('home')}
            onMouseEnter={() => arcadeAudio.playHover()}
            aria-label="NEXUS Home"
            className="flex items-center shrink-0 text-left focus-visible:outline-none rounded-xl"
          >
            <NexusLogo size="md" animated />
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
                  onMouseEnter={() => arcadeAudio.playHover()}
                  className={`relative inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-150 ${
                    active
                      ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-[0_6px_18px_-6px_rgba(124,58,237,0.75)]'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {Boolean(item.count && item.count > 0) && (
                    <span
                      className={`animate-modal-enter inline-flex items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-violet-500/25 text-violet-200 border border-violet-400/35'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Animated Expandable Search + Sound Mixer + NEX Wallet + Profile */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Desktop Expandable Search */}
            <div ref={headerSearchWrapRef} className="relative hidden sm:block">
              <div
                className={`flex items-center rounded-xl border bg-[#101320] transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden ${
                  headerSearchOpen
                    ? 'w-56 md:w-64 border-violet-400/55 shadow-[0_0_20px_-6px_rgba(124,58,237,0.6)]'
                    : 'w-28 md:w-36 border-white/10 hover:border-white/25'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    setHeaderSearchOpen((prev) => {
                      const next = !prev;
                      if (next) window.setTimeout(() => headerSearchRef.current?.focus(), 40);
                      return next;
                    });
                  }}
                  aria-label="Search games"
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs text-slate-400 hover:text-white shrink-0"
                >
                  <Search className="h-3.5 w-3.5 text-indigo-400" />
                  {!headerSearchOpen && (
                    <span className="truncate">Search...</span>
                  )}
                </button>
                {headerSearchOpen ? (
                  <input
                    ref={headerSearchRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        navigate('discover');
                      }
                    }}
                    placeholder="Search games..."
                    className="w-full bg-transparent pr-2 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none"
                  />
                ) : (
                  <span className="hidden md:inline-block ml-auto pr-2.5 text-[10px] font-mono text-slate-500">
                    Ctrl+K
                  </span>
                )}
              </div>

              {headerSearchOpen && searchQuery.trim().length > 0 && (
                <div className="animate-modal-enter absolute right-0 mt-2 w-72 rounded-2xl border border-violet-400/25 bg-[#101320]/95 backdrop-blur-xl p-2 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.85)] z-50">
                  {quickSearchMatches.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-slate-400">
                      No titles matched &ldquo;{searchQuery}&rdquo;
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {quickSearchMatches.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => {
                            setHeaderSearchOpen(false);
                            handlePlayGame(g);
                          }}
                          className="w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-violet-500/15 text-slate-200 hover:text-white"
                        >
                          <span className="font-semibold truncate">{g.title}</span>
                          <span className="text-[11px] text-slate-400 shrink-0">{g.category}</span>
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => navigate('discover')}
                        className="w-full rounded-xl border-t border-white/10 mt-1 pt-2 pb-1.5 px-3 text-left text-[11px] font-semibold text-indigo-300 hover:text-indigo-200"
                      >
                        See all results in Discover →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Mobile Search Button */}
            <button
              type="button"
              onClick={() => navigate('discover')}
              aria-label="Search games"
              className="sm:hidden inline-flex items-center justify-center rounded-xl border border-white/10 bg-[#101320] p-2 text-slate-300"
            >
              <Search className="h-4 w-4" />
            </button>

            <SoundMixerPopover />

            <button
              type="button"
              onClick={() => navigate('wallet')}
              onMouseEnter={() => arcadeAudio.playHover()}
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
                onMouseEnter={() => arcadeAudio.playHover()}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  view === 'profile'
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#101320] text-slate-200 hover:border-white/25 hover:bg-white/10'
                }`}
              >
                <UserIcon className="h-4 w-4 text-indigo-400" />
                <span className="hidden sm:inline max-w-[110px] truncate">{user.username}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuth('login')}
                onMouseEnter={() => arcadeAudio.playHover()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 hover:bg-white/15 px-3.5 py-2 text-xs font-bold text-white whitespace-nowrap shrink-0"
              >
                <UserIcon className="h-4 w-4" />
                <span>Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                setMobileMenuOpen((o) => !o);
              }}
              aria-label="Toggle navigation menu"
              className="lg:hidden rounded-xl border border-white/10 bg-[#101320] p-2 text-slate-200"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="animate-panel-enter lg:hidden border-t border-white/10 bg-[#070910] px-4 py-3 flex flex-wrap gap-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                    active
                      ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white'
                      : 'bg-[#101320] text-slate-200'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {Boolean(item.count && item.count > 0) && (
                    <span className="font-mono text-[11px] tabular-nums">({item.count})</span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => navigate('profile')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#101320] px-3.5 py-2 text-xs font-semibold text-slate-200"
            >
              <UserIcon className="h-4 w-4" />
              <span>Profile &amp; Settings</span>
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 sm:px-6 py-6 sm:py-8">
        {view === 'play' && resolvingDirectGame && !activeGame && (
          <div className="py-16">
            <NexusLoader label="Loading game..." />
          </div>
        )}

        {view === 'play' && !resolvingDirectGame && !activeGame && (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-8 text-center space-y-4 max-w-lg mx-auto my-8">
            <h2 className="font-display text-xl font-bold text-white">Unable to Launch Game</h2>
            <p className="text-xs text-rose-200">
              {directGameError || 'This game could not be found or is no longer published.'}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              {targetGameSlug && (
                <button
                  type="button"
                  onClick={() => void resolveDirectGameBySlug(targetGameSlug)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('home')}
                className="rounded-xl border border-white/15 bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Back to Arcade
              </button>
            </div>
          </div>
        )}

        {view === 'play' && activeGame && (
          <GameDetailView
            game={activeGame}
            allGames={games}
            user={user}
            initialMode={pendingInitialMode}
            pendingRoomCode={pendingRoomCode}
            onClearPendingRoomCode={() => setPendingRoomCode(null)}
            onOpenAuth={() => openAuth('login')}
            onBack={() => navigate(previousView === 'play' ? 'home' : previousView)}
            onSelectGame={(g) => handlePlayGame(g)}
            onToggleFavorite={handleToggleFavorite}
            onPlayRecorded={handlePlayRecorded}
            onBalanceUpdate={handleBalanceUpdate}
          />
        )}

        {view === 'home' && (
          <div className="animate-panel-enter space-y-12">
            {/* Cinematic Lightweight Hero */}
            <section
              ref={heroRef}
              onPointerMove={handleHeroPointerMove}
              onPointerLeave={handleHeroPointerLeave}
              className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#0D101B] shadow-[0_24px_64px_-24px_rgba(79,70,229,0.35)]"
            >
              {/* Parallax Backdrop Image */}
              <div
                aria-hidden="true"
                style={{
                  transform: 'translate3d(var(--hero-px, 0px), var(--hero-py, 0px), 0) scale(1.04)',
                  transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
                className="pointer-events-none absolute inset-0"
              >
                <img
                  src={ARCADE_HERO_IMAGE}
                  alt="NEXUS Browser Arcade"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover opacity-40"
                />
              </div>

              {/* Subtle Animated Electric Violet/Blue Gradient */}
              <div
                aria-hidden="true"
                className="nexus-hero-ambient pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_80%_at_80%_25%,rgba(124,58,237,0.32),transparent_65%),radial-gradient(ellipse_55%_65%_at_20%_85%,rgba(59,130,246,0.22),transparent_65%)]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#070910] via-[#070910]/85 to-[#070910]/25"
              />

              {/* Lightweight Pure-CSS Floating Light Particles */}
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                {[
                  { left: '14%', top: '76%', dur: '8.5s', delay: '0s', size: 'h-1 w-1', color: 'bg-indigo-300/70' },
                  { left: '28%', top: '64%', dur: '10.5s', delay: '1.4s', size: 'h-1.5 w-1.5', color: 'bg-violet-400/60' },
                  { left: '44%', top: '80%', dur: '9.2s', delay: '0.7s', size: 'h-1 w-1', color: 'bg-blue-300/65' },
                  { left: '62%', top: '72%', dur: '11.4s', delay: '2.1s', size: 'h-1.5 w-1.5', color: 'bg-purple-300/55' },
                  { left: '74%', top: '82%', dur: '9.8s', delay: '1.1s', size: 'h-1 w-1', color: 'bg-indigo-300/70' },
                  { left: '84%', top: '66%', dur: '12s', delay: '2.9s', size: 'h-1 w-1', color: 'bg-violet-300/65' },
                  { left: '53%', top: '54%', dur: '10s', delay: '3.4s', size: 'h-1 w-1', color: 'bg-blue-200/55' },
                  { left: '91%', top: '74%', dur: '8.8s', delay: '0.4s', size: 'h-1.5 w-1.5', color: 'bg-indigo-400/55' },
                ].map((p, idx) => (
                  <span
                    key={idx}
                    style={
                      {
                        left: p.left,
                        top: p.top,
                        '--p-dur': p.dur,
                        '--p-delay': p.delay,
                      } as Record<string, string>
                    }
                    className={`nexus-particle absolute rounded-full ${p.size} ${p.color}`}
                  />
                ))}
              </div>

              <div className="relative z-10 flex flex-col justify-center px-6 py-11 sm:px-10 sm:py-14 max-w-2xl">
                <div className="nexus-hero-stagger-1 inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-indigo-300">
                  <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                  <span>Instant Browser Arcade · Zero Downloads</span>
                </div>
                <h1 className="nexus-hero-stagger-2 mt-2.5 font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.08] text-balance">
                  Play 15 Official Arcade Games{' '}
                  <span className="bg-gradient-to-r from-blue-300 via-indigo-300 to-purple-300 bg-clip-text text-transparent">
                    Instantly
                  </span>
                </h1>
                <p className="nexus-hero-stagger-3 mt-3.5 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                  Jump straight into chess, table tennis, racing circuits, truck hauling, puzzle classics, and sports shootouts — or build and publish your own game for 500 NEX.
                </p>
                <div className="nexus-hero-stagger-4 mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onMouseEnter={() => arcadeAudio.playHover()}
                    onClick={() => {
                      arcadeAudio.playClick();
                      if (featuredGames[0]) handlePlayGame(featuredGames[0]);
                      else navigate('discover');
                    }}
                    className="nexus-cta-primary group/heroplay inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 hover:from-violet-500 hover:via-indigo-500 hover:to-blue-500 hover:-translate-y-0.5 px-5 py-3 text-sm font-bold text-white shadow-[0_12px_28px_-8px_rgba(124,58,237,0.75)] whitespace-nowrap"
                  >
                    <Play className="h-4 w-4 fill-white transition-transform duration-150 group-hover/heroplay:translate-x-0.5" />
                    <span>Play Featured Game</span>
                  </button>
                  <button
                    type="button"
                    onMouseEnter={() => arcadeAudio.playHover()}
                    onClick={() => navigate('creator')}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-[#101320]/80 hover:border-violet-400/50 hover:bg-[#171C30] hover:-translate-y-0.5 px-5 py-3 text-sm font-bold text-white whitespace-nowrap"
                  >
                    <Rocket className="h-4 w-4 text-amber-400" />
                    <span>Create a Game (500 NEX)</span>
                  </button>
                </div>
              </div>
            </section>

            {loadingGames ? (
              <div className="space-y-8">
                <NexusLoader label="Preparing NEXUS Arcade..." />
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {Array.from({ length: 3 }, (_, idx) => (
                    <GameCardSkeleton key={`f_${idx}`} variant="featured" />
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {Array.from({ length: 8 }, (_, idx) => (
                    <GameCardSkeleton key={`d_${idx}`} />
                  ))}
                </div>
              </div>
            ) : catalogError ? (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-bold text-white">Failed to load arcade catalog</h2>
                  <p className="mt-1 text-xs text-rose-200">{catalogError}</p>
                </div>
                <button
                  type="button"
                  onClick={loadCatalog}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-2 text-xs font-bold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : games.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#101320] p-8 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-bold text-white">No arcade games available yet</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    The NEXUS catalog is currently empty. Retry loading or create the first game in Workshop.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadCatalog}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-2 text-xs font-bold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh Catalog</span>
                </button>
              </div>
            ) : (
              <>
                {/* Featured Games */}
                <RevealSection className="space-y-4">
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
                      className="text-xs font-semibold text-indigo-300 hover:text-indigo-200 whitespace-nowrap"
                    >
                      View all →
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {featuredGames.map((game, idx) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        variant="featured"
                        index={idx}
                        animateOnScroll
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </RevealSection>

                {/* Official NEXUS Games (All 15) */}
                <RevealSection className="space-y-4">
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
                    {officialGames.map((game, idx) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        index={idx}
                        animateOnScroll
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </RevealSection>

                {/* Popular Games */}
                <RevealSection className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                      Popular Games
                    </h2>
                    <p className="text-xs text-slate-400">Ranked by real player sessions</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {popularGames.map((game, idx) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        index={idx}
                        animateOnScroll
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </RevealSection>

                {/* Recently Added */}
                <RevealSection className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                      Recently Added
                    </h2>
                    <p className="text-xs text-slate-400">
                      Freshly published official and community creations
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {recentlyAddedGames.map((game, idx) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        index={idx}
                        animateOnScroll
                        onPlay={handlePlayGame}
                        onToggleFavorite={handleToggleFavorite}
                      />
                    ))}
                  </div>
                </RevealSection>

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
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#101320] p-5">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">Discover Games</h1>
                <p className="text-xs text-slate-400">
                  Browse all {games.length} playable browser titles across NEXUS
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Search className="h-4 w-4 text-indigo-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, genre, creator..."
                    className="w-full rounded-xl border border-white/10 bg-[#070910] pl-9 pr-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
                  />
                </div>
                <select
                  value={discoverSort}
                  onChange={(e) => {
                    arcadeAudio.playClick();
                    setDiscoverSort(e.target.value as 'popular' | 'newest' | 'favorites');
                  }}
                  className="rounded-xl border border-white/10 bg-[#070910] px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
                >
                  <option value="popular">Most Played</option>
                  <option value="favorites">Most Favorited</option>
                  <option value="newest">Recently Added</option>
                </select>
              </div>
            </div>

            {discoverGames.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#101320] p-10 text-center text-sm text-slate-400">
                No games matched &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div key={`${discoverSort}_${searchQuery}`} className="animate-panel-enter grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
            <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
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
                      onClick={() => {
                        arcadeAudio.playClick();
                        setSelectedCategory(cat);
                      }}
                      className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                        active
                          ? 'border-violet-400/60 bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-[0_4px_14px_-4px_rgba(124,58,237,0.7)]'
                          : 'border-white/10 bg-[#070910] text-slate-300 hover:border-violet-400/35 hover:text-white'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            <div key={selectedCategory} className="animate-panel-enter grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#101320] p-5">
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
              <div className="rounded-2xl border border-white/10 bg-[#101320] p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">
                  Sign in to access your saved favorites, play history, and custom game drafts.
                </p>
                <button
                  type="button"
                  onClick={() => openAuth('login')}
                  className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-5 py-2.5 text-sm font-bold text-white shadow-[0_8px_20px_-6px_rgba(124,58,237,0.7)]"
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
                className="animate-modal-enter rounded-2xl border border-violet-400/40 bg-[#101320] p-4 shadow-2xl space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-violet-300">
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
      <footer className="border-t border-white/10 bg-[#05070C] py-6 px-4 sm:px-6 text-xs text-slate-400">
        <div className="mx-auto max-w-[1400px] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2 font-display font-bold text-white"
          >
            <NexusLogo size="sm" animated={false} />
          </button>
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
    <RevealSection className="space-y-4">
      <div>
        <h2 className="font-display text-xl sm:text-2xl font-bold text-white">{title}</h2>
        <p className="text-xs text-slate-400">{subtitle}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {games.map((game, idx) => (
          <GameCard
            key={game.id}
            game={game}
            index={idx}
            animateOnScroll
            onPlay={onPlay}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>
    </RevealSection>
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
