import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Bot,
  ChevronRight,
  Clock,
  Coins,
  Crown,
  Globe,
  Home,
  Menu,
  Microscope,
  Palette,
  Play,
  Puzzle,
  RefreshCw,
  Shield,
  Sparkles,
  Trophy,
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
  consumeFirebaseRedirectResult,
  signOutFirebase,
  syncBalanceSnapshotToFirestore,
} from './services/firebaseBridge';
import { syncChessPreferencesFromServer, useChessPreferences } from './services/chessPreferences';
import { createInitialChessState } from './engine/chessEngine';
import { ChessBoardView } from './components/chess/ChessBoardView';
import { CustomizationStudio } from './components/chess/CustomizationStudio';
import { BotSelectorView } from './components/chess/BotSelectorView';
import { ChessLeaderboardView } from './components/chess/ChessLeaderboardView';
import { PuzzleTrainerView } from './components/chess/PuzzleTrainerView';
import { OpeningExplorerView } from './components/chess/OpeningExplorerView';
import { AnalysisView } from './components/chess/AnalysisView';
import { TIME_CONTROLS, type ChessBotProfile } from './types/chess';
import { CHESS_VOID_HERO_IMAGE } from './components/GameThumbnail';
import { GameDetailView } from './components/GameDetailView';
import { FriendsView } from './components/FriendsView';
import { NexusLoader, NexusLogo } from './components/NexusLogo';
import { SoundMixerPopover } from './components/SoundMixerPopover';
import { WalletView } from './components/WalletView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { AuthModal, type AuthRewardInfo } from './components/AuthModal';
import { ToastProvider, useToast } from './components/ToastContext';
import type { AppView, GameRecord, UserProfile } from './types';

const PATH_TO_VIEW: Record<string, AppView> = {
  '/': 'home',
  '/bots': 'bots',
  '/puzzles': 'puzzles',
  '/openings': 'openings',
  '/analysis': 'analysis',
  '/leaderboard': 'leaderboard',
  '/customize': 'customize',
  '/friends': 'friends',
  '/wallet': 'wallet',
  '/profile': 'profile',
};

const VIEW_TO_PATH: Record<Exclude<AppView, 'play'>, string> = {
  home: '/',
  bots: '/bots',
  puzzles: '/puzzles',
  openings: '/openings',
  analysis: '/analysis',
  leaderboard: '/leaderboard',
  customize: '/customize',
  friends: '/friends',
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
    const slug = decodeURIComponent(path.slice('/play/'.length).split('/')[0] || '').trim() || 'chess-void';
    return { view: 'play', slug, roomCode: roomParam, mode: modeParam };
  }
  if (path === '/play') {
    return { view: 'play', slug: 'chess-void', roomCode: roomParam, mode: modeParam };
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

function NexusChessVoidApp() {
  const { pushToast } = useToast();
  const initialRoute = useMemo(() => parseBrowserRoute(), []);
  const chessPrefs = useChessPreferences();

  const [view, setView] = useState<AppView>(initialRoute.view);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [games, setGames] = useState<GameRecord[]>([]);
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
  const [selectedTimeControlId, setSelectedTimeControlId] = useState<string>('5+0');
  const [selectedBot, setSelectedBot] = useState<ChessBotProfile | null>(null);
  const [selectedBotColor, setSelectedBotColor] = useState<'w' | 'b'>('w');
  const [autoStartBot, setAutoStartBot] = useState(false);
  const [analysisPgn, setAnalysisPgn] = useState<string | null>(null);
  const [analysisTitle, setAnalysisTitle] = useState<string | undefined>(undefined);
  const [incomingFriendCount, setIncomingFriendCount] = useState(0);
  const [hub, setHub] = useState<NexusHubSnapshot>(() => multiplayerClient.getSnapshot());

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const heroRef = useRef<HTMLElement | null>(null);
  const heroRafRef = useRef<number | null>(null);

  const previewBoardState = useMemo(() => createInitialChessState(), []);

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
      const serverRes = await apiRequest<{ games: GameRecord[] }>('/api/games');
      const list = serverRes.games || [];
      setGames(list);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to load CHESS VOID.');
    } finally {
      setLoadingGames(false);
    }
  }

  useEffect(() => {
    onUnauthorizedResponse(() => {
      setUser(null);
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
        refreshIncomingFriendCount(Boolean(res.user));
        if (res.user) {
          void syncChessPreferencesFromServer(true);
        }
      })
      .catch(() => {
        setAuthChecked(true);
        loadCatalog();
      });
  }, []);

  const chessVoidGame = useMemo(
    () => games.find((g) => g.id === 'game_chess_void' || g.slug === 'chess-void') || games[0] || null,
    [games]
  );

  async function resolveDirectGameBySlug(slug: string) {
    setResolvingDirectGame(true);
    setDirectGameError(null);
    const normalizedSlug = slug === 'nexus-chess' || slug === 'game_nexus_chess' ? 'chess-void' : slug;
    const localMatch =
      games.find((g) => g.slug === normalizedSlug || g.id === normalizedSlug) || chessVoidGame;
    if (localMatch) {
      setActiveGame(localMatch);
      setResolvingDirectGame(false);
      return;
    }
    try {
      const res = await apiRequest<{ game: GameRecord }>(`/api/games/${encodeURIComponent(normalizedSlug)}`);
      if (res.game) {
        setActiveGame(res.game);
        setResolvingDirectGame(false);
        return;
      }
    } catch (err) {
      setDirectGameError(err instanceof Error ? err.message : 'CHESS VOID could not be loaded.');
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
      if (route.view === 'play') {
        if (chessVoidGame) setActiveGame(chessVoidGame);
      } else {
        setActiveGame(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [chessVoidGame]);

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
    return () => {
      if (heroRafRef.current !== null) cancelAnimationFrame(heroRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    let active = true;

    consumeFirebaseRedirectResult()
      .then(async (redirectRes) => {
        if (!active || !redirectRes || !redirectRes.idToken || userRef.current) return;
        if (restoringFirebaseRef.current || loggingOutRef.current) return;
        restoringFirebaseRef.current = true;
        try {
          const walletCheck = await checkExistingFirestoreBranchWallet();
          const res = await apiRequest<{
            token: string;
            user: UserProfile;
            firstLoginReward?: boolean;
            rewardGranted?: number;
          }>('/api/auth/firebase', {
            method: 'POST',
            body: JSON.stringify({
              idToken: redirectRes.idToken,
              hasExistingBranchWallet: walletCheck.exists,
            }),
          });
          setAuthToken(res.token);
          setUser(res.user);
          loadCatalog();
          refreshIncomingFriendCount(true);
          void syncChessPreferencesFromServer(true);
          if (res.firstLoginReward && (res.rewardGranted ?? 0) > 0) {
            pushToast(`+${res.rewardGranted} NEX Nepexo first-login reward granted!`, 'success');
          } else {
            pushToast(`Welcome, ${res.user.username}!`, 'success');
          }
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
        } finally {
          restoringFirebaseRef.current = false;
        }
      })
      .catch((err) => {
        if (active) {
          pushToast(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
        }
      });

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
          refreshIncomingFriendCount(true);
          void syncChessPreferencesFromServer(true);
          if (res.firstLoginReward && (res.rewardGranted ?? 0) > 0) {
            pushToast(`+${res.rewardGranted} NEX Nepexo first-login reward granted!`, 'success');
          }
        } catch {
          // User can manually sign in via modal
        } finally {
          restoringFirebaseRef.current = false;
        }
      }
    });
    return () => {
      active = false;
      unsub();
    };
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
    refreshIncomingFriendCount(true);
    void syncChessPreferencesFromServer(true);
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

  function launchChessVoid(options?: {
    mode?: 'solo' | 'multiplayer';
    roomCode?: string;
    timeControlId?: string;
    bot?: ChessBotProfile | null;
    playerColor?: 'w' | 'b';
    autoStart?: boolean;
  }) {
    const target = chessVoidGame || activeGame;
    if (options?.timeControlId) {
      setSelectedTimeControlId(options.timeControlId);
    }
    if (options?.bot !== undefined) {
      setSelectedBot(options.bot);
    }
    if (options?.playerColor) {
      setSelectedBotColor(options.playerColor);
    }
    setAutoStartBot(Boolean(options?.autoStart));
    const nextMode = options?.mode || 'solo';
    const nextCode = options?.roomCode || null;
    setPreviousView(view === 'play' ? previousView : view);
    setPendingInitialMode(nextMode);
    setPendingRoomCode(nextCode);
    const slug = target?.slug || 'chess-void';
    setTargetGameSlug(slug);
    setDirectGameError(null);
    setResolvingDirectGame(false);
    if (target) setActiveGame(target);
    setView('play');
    syncUrlForPlay(slug, nextMode, nextCode);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handlePlayRecorded(gameId: string, playsCount: number) {
    setGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, plays_count: playsCount } : g))
    );
  }

  async function handleToggleFavorite(game: GameRecord) {
    if (!user) {
      openAuth('login');
      pushToast('Sign in to favorite CHESS VOID.', 'info');
      return;
    }
    try {
      const res = await apiRequest<{ favorited: boolean; likes_count: number }>(
        `/api/games/${game.id}/favorite`,
        { method: 'POST' }
      );
      setGames((list) =>
        list.map((g) =>
          g.id === game.id ? { ...g, favorited: res.favorited, likes_count: res.likes_count } : g
        )
      );
      setActiveGame((prev) =>
        prev && prev.id === game.id
          ? { ...prev, favorited: res.favorited, likes_count: res.likes_count }
          : prev
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update favorite', 'error');
    }
  }

  const navItems: { id: AppView; label: string; icon: typeof Home; count?: number }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'play', label: 'Play', icon: Crown },
    { id: 'bots', label: 'Bots', icon: Bot },
    { id: 'customize', label: 'Customize', icon: Palette },
    { id: 'puzzles', label: 'Puzzles', icon: Puzzle },
    { id: 'openings', label: 'Openings', icon: BookOpen },
    { id: 'analysis', label: 'Analysis', icon: Microscope },
    { id: 'leaderboard', label: 'Ranks', icon: Trophy },
    { id: 'friends', label: 'Friends', icon: Users, count: incomingFriendCount },
  ];

  function navigate(target: AppView) {
    arcadeAudio.playClick();
    if (target === 'play') {
      launchChessVoid();
      setMobileMenuOpen(false);
      return;
    }
    setView(target);
    setTargetGameSlug(null);
    setDirectGameError(null);
    const nextPath = VIEW_TO_PATH[target];
    if (
      typeof window !== 'undefined' &&
      window.location.pathname + window.location.search !== nextPath
    ) {
      window.history.pushState({ view: target }, '', nextPath);
    }
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAnalysis(pgn?: string, title?: string) {
    setAnalysisPgn(pgn || null);
    setAnalysisTitle(title);
    navigate('analysis');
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
      {/* 3-Zone Sticky Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070910]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left: NEXUS Brand + CHESS VOID */}
          <button
            type="button"
            onClick={() => navigate('home')}
            onMouseEnter={() => arcadeAudio.playHover()}
            aria-label="NEXUS — CHESS VOID Home"
            className="flex items-center gap-2.5 shrink-0 text-left focus-visible:outline-none rounded-xl"
          >
            <NexusLogo size="md" animated />
            <span className="hidden xl:inline-block h-4 w-px bg-white/15" />
            <span className="hidden xl:inline-block font-display text-xs font-extrabold tracking-widest text-violet-300 uppercase whitespace-nowrap">
              CHESS VOID
            </span>
          </button>

          {/* Center: Core Destinations */}
          <nav className="hidden lg:flex items-center gap-1 overflow-x-auto no-scrollbar">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  onMouseEnter={() => arcadeAudio.playHover()}
                  className={`relative inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-150 ${
                    active
                      ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-[0_6px_18px_-6px_rgba(124,58,237,0.75)]'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {Boolean(item.count && item.count > 0) && (
                    <span
                      className={`inline-flex items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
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

          {/* Right: Sound Mixer + NEX Wallet + Account */}
          <div className="flex items-center gap-2 shrink-0">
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
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 sm:px-6 py-6 sm:py-8">
        {view === 'play' && resolvingDirectGame && !activeGame && (
          <div className="py-16">
            <NexusLoader label="Entering CHESS VOID..." />
          </div>
        )}

        {view === 'play' && !resolvingDirectGame && !activeGame && (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-8 text-center space-y-4 max-w-lg mx-auto my-8">
            <h2 className="font-display text-xl font-bold text-white">Unable to Launch CHESS VOID</h2>
            <p className="text-xs text-rose-200">
              {directGameError || 'CHESS VOID could not be loaded.'}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => void resolveDirectGameBySlug(targetGameSlug || 'chess-void')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('home')}
                className="rounded-xl border border-white/15 bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Back to Home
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
            defaultTimeControlId={selectedTimeControlId}
            selectedBot={selectedBot}
            defaultPlayerColor={selectedBotColor}
            autoStartBot={autoStartBot}
            pendingRoomCode={pendingRoomCode}
            onClearPendingRoomCode={() => setPendingRoomCode(null)}
            onOpenAuth={() => openAuth('login')}
            onBack={() => navigate(previousView === 'play' ? 'home' : previousView)}
            onSelectGame={() => launchChessVoid()}
            onToggleFavorite={handleToggleFavorite}
            onPlayRecorded={handlePlayRecorded}
            onBalanceUpdate={handleBalanceUpdate}
            onOpenCustomize={() => navigate('customize')}
            onOpenBots={() => navigate('bots')}
            onAnalyzePgn={(pgn, title) => openAnalysis(pgn, title)}
          />
        )}

        {view === 'home' && (
          <div className="animate-panel-enter space-y-10">
            {/* CHESS VOID Hero Stage */}
            <section
              ref={heroRef}
              onPointerMove={handleHeroPointerMove}
              onPointerLeave={handleHeroPointerLeave}
              className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#0D101B] shadow-[0_24px_64px_-24px_rgba(124,58,237,0.4)]"
            >
              <div
                aria-hidden="true"
                style={{
                  transform: 'translate3d(var(--hero-px, 0px), var(--hero-py, 0px), 0) scale(1.04)',
                  transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
                className="pointer-events-none absolute inset-0"
              >
                <img
                  src={CHESS_VOID_HERO_IMAGE}
                  alt="CHESS VOID on NEXUS"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover opacity-35"
                />
              </div>

              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_80%_at_80%_25%,rgba(124,58,237,0.34),transparent_65%),radial-gradient(ellipse_55%_65%_at_20%_85%,rgba(79,70,229,0.22),transparent_65%)]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#070910] via-[#070910]/90 to-[#070910]/45"
              />

              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-center px-6 py-10 sm:px-10 sm:py-12">
                <div className="max-w-2xl">
                  <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider uppercase text-violet-300">
                    <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                    <span>NEXUS Official Chess Arena</span>
                  </div>
                  <h1 className="mt-2.5 font-display text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.05]">
                    Enter{' '}
                    <span className="bg-gradient-to-r from-violet-300 via-indigo-300 to-cyan-300 bg-clip-text text-transparent">
                      CHESS VOID
                    </span>
                  </h1>
                  <p className="mt-3.5 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                    Pure, competitive browser chess powered by NEXUS. Customize 11 board textures and 8 piece sets, challenge calibrated AI engines, play real-time Bullet to Classical online matches, and study every move.
                  </p>

                  <div className="mt-6 flex flex-wrap gap-3">
                    <button
                      type="button"
                      onMouseEnter={() => arcadeAudio.playHover()}
                      onClick={() => launchChessVoid({ mode: 'multiplayer' })}
                      className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 hover:from-violet-500 hover:via-indigo-500 hover:to-blue-500 px-5 py-3 text-sm font-bold text-white shadow-[0_12px_28px_-8px_rgba(124,58,237,0.75)] whitespace-nowrap"
                    >
                      <Globe className="h-4 w-4" />
                      <span>Play Online Match</span>
                    </button>
                    <button
                      type="button"
                      onMouseEnter={() => arcadeAudio.playHover()}
                      onClick={() => launchChessVoid({ mode: 'solo', timeControlId: '5+0' })}
                      className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-[#101320]/90 hover:border-violet-400/50 hover:bg-[#171C30] px-5 py-3 text-sm font-bold text-white whitespace-nowrap"
                    >
                      <Play className="h-4 w-4 fill-white" />
                      <span>Instant Board</span>
                    </button>
                    <button
                      type="button"
                      onMouseEnter={() => arcadeAudio.playHover()}
                      onClick={() => navigate('customize')}
                      className="inline-flex items-center gap-2 rounded-xl border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 px-4 py-3 text-sm font-bold text-violet-200 whitespace-nowrap"
                    >
                      <Palette className="h-4 w-4" />
                      <span>Customize Board</span>
                    </button>
                  </div>
                </div>

                {/* Live Board Style Preview Card */}
                <div
                  onClick={() => navigate('customize')}
                  className="hidden lg:block group text-left rounded-2xl border border-white/15 bg-[#101320]/85 p-3 hover:border-violet-400/50 transition-all cursor-pointer"
                >
                  <ChessBoardView
                    gameState={previewBoardState}
                    config={chessPrefs}
                    orientation="w"
                    interactive={false}
                    maxWidthClass="max-w-[330px]"
                  />
                  <div className="mt-2.5 flex items-center justify-between px-1 text-xs">
                    <span className="font-semibold text-slate-300 group-hover:text-white">
                      Your Custom Board
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate('customize');
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-violet-300 hover:text-violet-200"
                    >
                      <span>Edit Look</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {loadingGames ? (
              <NexusLoader label="Loading CHESS VOID..." />
            ) : catalogError ? (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-bold text-white">Failed to connect to CHESS VOID</h2>
                  <p className="mt-1 text-xs text-rose-200">{catalogError}</p>
                </div>
                <button
                  type="button"
                  onClick={loadCatalog}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              </div>
            ) : (
              <>
                {/* Quick Play Time Controls */}
                <section className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                        Quick Play Time Controls
                      </h2>
                      <p className="text-xs text-slate-400">
                        Jump straight into Bullet, Blitz, Rapid, or Classical with your active board theme
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => launchChessVoid({ mode: 'multiplayer' })}
                      className="text-xs font-semibold text-violet-300 hover:text-violet-200"
                    >
                      Open Online Lobby →
                    </button>
                  </div>

                  <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5">
                    {TIME_CONTROLS.map((tc) => (
                      <button
                        key={tc.id}
                        type="button"
                        onClick={() => launchChessVoid({ mode: 'solo', timeControlId: tc.id })}
                        className="group rounded-2xl border border-white/10 bg-[#101320] hover:border-violet-400/55 hover:bg-violet-500/12 p-3.5 text-left transition-all"
                      >
                        <div className="flex items-center justify-between">
                          <Clock className="h-3.5 w-3.5 text-violet-400 group-hover:text-violet-300" />
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            {tc.category}
                          </span>
                        </div>
                        <div className="mt-2 font-mono text-lg font-extrabold text-white tabular-nums">
                          {tc.label}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>

                {/* Core CHESS VOID Modes */}
                <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[
                    {
                      title: 'Online Ranked & Private Rooms',
                      desc: 'Matchmaking by rating, private 6-character room codes, friend invites, and reconnection protection.',
                      icon: Shield,
                      cta: 'Enter Multiplayer Lobby',
                      action: () => launchChessVoid({ mode: 'multiplayer' }),
                    },
                    {
                      title: 'Board & Piece Studio',
                      desc: '11 board themes, 8 piece sets, live preview, coordinate modes, animations, capture & check effects.',
                      icon: Palette,
                      cta: 'Open Customization',
                      action: () => navigate('customize'),
                    },
                    {
                      title: 'Calibrated AI Opponents',
                      desc: 'Face 26 distinct Stockfish-powered chess bots calibrated from 400 to 3200 Elo.',
                      icon: Bot,
                      cta: 'Browse Bots',
                      action: () => navigate('bots'),
                    },
                    {
                      title: 'Daily Tactical Puzzles',
                      desc: 'Sharpen calculation with daily puzzles, mate nets, and tactical rating progression.',
                      icon: Puzzle,
                      cta: 'Solve Puzzles',
                      action: () => navigate('puzzles'),
                    },
                    {
                      title: 'Opening Explorer',
                      desc: 'Explore ECO chess openings with interactive lines and live CHESS VOID move statistics.',
                      icon: BookOpen,
                      cta: 'Explore Openings',
                      action: () => navigate('openings'),
                    },
                    {
                      title: 'Engine Game Analysis',
                      desc: 'Inspect engine evaluations, best-move arrows, accuracy %, mistakes, and blunders.',
                      icon: Microscope,
                      cta: 'Open Analysis',
                      action: () => navigate('analysis'),
                    },
                  ].map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.title}
                        type="button"
                        onClick={card.action}
                        className="group rounded-2xl border border-white/10 bg-[#101320] hover:border-violet-400/45 p-5 text-left flex flex-col justify-between gap-4 transition-all"
                      >
                        <div className="space-y-2">
                          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/15 text-violet-300">
                            <Icon className="h-5 w-5" />
                          </div>
                          <h3 className="font-display text-base font-bold text-white">{card.title}</h3>
                          <p className="text-xs text-slate-400 leading-relaxed">{card.desc}</p>
                        </div>
                        <div className="inline-flex items-center gap-1 text-xs font-bold text-violet-300 group-hover:text-violet-200">
                          <span>{card.cta}</span>
                          <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                        </div>
                      </button>
                    );
                  })}
                </section>
              </>
            )}
          </div>
        )}

        {view === 'customize' && (
          <CustomizationStudio
            isAuthed={Boolean(user)}
            onBackToPlay={() => launchChessVoid({ mode: 'solo' })}
          />
        )}

        {view === 'bots' && (
          <BotSelectorView
            activeBotId={selectedBot?.id || null}
            onChallengeBot={(bot, color, tcId) =>
              launchChessVoid({
                mode: 'solo',
                bot,
                playerColor: color,
                timeControlId: tcId,
                autoStart: true,
              })
            }
            onPlayOnline={() => launchChessVoid({ mode: 'multiplayer' })}
          />
        )}

        {view === 'leaderboard' && (
          <ChessLeaderboardView
            user={user}
            onPlayOnline={() => launchChessVoid({ mode: 'multiplayer' })}
            onAnalyzeGame={(pgn, title) => openAnalysis(pgn, title)}
          />
        )}

        {view === 'puzzles' && (
          <PuzzleTrainerView user={user} onOpenAuth={() => openAuth('login')} />
        )}

        {view === 'openings' && (
          <OpeningExplorerView
            onAnalyzePgn={(pgn, title) => openAnalysis(pgn, title)}
            onPlayChess={() => launchChessVoid({ mode: 'solo' })}
          />
        )}

        {view === 'analysis' && (
          <AnalysisView
            initialPgn={analysisPgn}
            initialTitle={analysisTitle}
            onBackToPlay={() => launchChessVoid({ mode: 'solo' })}
          />
        )}

        {view === 'wallet' && (
          <WalletView
            user={user}
            onOpenAuth={() => openAuth('signup')}
            onBalanceUpdate={handleBalanceUpdate}
            onPlayChess={() => launchChessVoid({ mode: 'solo' })}
          />
        )}

        {view === 'friends' && (
          <FriendsView
            user={user}
            games={games}
            onOpenAuth={() => openAuth('login')}
            onJoinRoomCode={(game, code) =>
              launchChessVoid({ mode: 'multiplayer', roomCode: code })
            }
            onFriendsCountChange={setIncomingFriendCount}
          />
        )}

        {view === 'profile' && (
          <ProfileSettingsView
            user={user}
            myGames={[]}
            onOpenAuth={() => openAuth('login')}
            onUserUpdated={setUser}
            onLogout={handleLogout}
            onPlayGame={() => launchChessVoid({ mode: 'solo' })}
            onAnalyzeGame={(pgn, title) => openAnalysis(pgn, title)}
          />
        )}
      </main>

      {/* Live Incoming Match Invites */}
      {hub.invites.length > 0 && (
        <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)]">
          {hub.invites.slice(0, 2).map((inv) => (
            <div
              key={inv.inviteId}
              className="animate-modal-enter rounded-2xl border border-violet-400/40 bg-[#101320] p-4 shadow-2xl space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-violet-300">
                  <Bell className="h-4 w-4" />
                  <span>Chess Challenge from {inv.fromUsername}</span>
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
                Play <strong>CHESS VOID</strong> in Room{' '}
                <span className="font-mono text-white">{inv.roomCode}</span>
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    multiplayerClient.dismissInvite(inv.inviteId);
                    launchChessVoid({ mode: 'multiplayer', roomCode: inv.roomCode });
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
          ))}
        </div>
      )}

      {/* Footer */}
      <footer className="border-t border-white/10 bg-[#05070C] py-6 px-4 sm:px-6 text-xs text-slate-400">
        <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2 font-display font-bold text-white"
          >
            <NexusLogo size="sm" animated={false} />
            <span className="font-mono text-[11px] text-violet-300">CHESS VOID</span>
          </button>
          <p>
            NEXUS Platform · Exclusive Home of CHESS VOID · Nepexo Ecosystem &amp; Friends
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

export function App() {
  return (
    <ToastProvider>
      <NexusChessVoidApp />
    </ToastProvider>
  );
}

export default App;
