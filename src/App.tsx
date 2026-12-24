import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Bot,
  Coins,
  Crown,
  Download,
  FlaskConical,
  History,
  Home,
  Infinity as InfinityIcon,
  Menu,
  Microscope,
  RefreshCw,
  Settings,
  Swords,
  User as UserIcon,
  Users,
  X,
  Zap,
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
import { syncChessPreferencesFromServer } from './services/chessPreferences';
import { NexusLandingView } from './components/NexusLandingView';
import { ChessHomeView } from './components/chess/ChessHomeView';
import { CustomBoardLabView } from './components/chess/CustomBoardLabView';
import { ChessVoidView } from './components/chess/ChessVoidView';
import { GameHistoryView } from './components/chess/GameHistoryView';
import { CustomizationStudio } from './components/chess/CustomizationStudio';
import { BotSelectorView } from './components/chess/BotSelectorView';
import { ChessLeaderboardView } from './components/chess/ChessLeaderboardView';
import { PuzzleTrainerView } from './components/chess/PuzzleTrainerView';
import { OpeningExplorerView } from './components/chess/OpeningExplorerView';
import { AnalysisView } from './components/chess/AnalysisView';
import { ChessModal, type ChessModalChallengePayload } from './components/chess/ChessModal';
import { InfinitAnalysisView } from './components/chess/InfinitAnalysisView';
import { EngineBrawlView } from './components/chess/EngineBrawlView';
import { INFINIT_ENTITY } from './data/chessBots';
import type { ChessBotProfile, InfinitMatchConfig } from './types/chess';
import { GameDetailView } from './components/GameDetailView';
import { FriendsView } from './components/FriendsView';
import { NexusLoader, NexusLogo } from './components/NexusLogo';
import { SoundMixerPopover } from './components/SoundMixerPopover';
import { WalletView } from './components/WalletView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { AuthModal, type AuthRewardInfo } from './components/AuthModal';
import { ToastProvider, useToast } from './components/ToastContext';
import { BrawlAssistantHost } from './components/brawl/BrawlAssistantHost';
import { BrawlBoomView } from './components/brawl/BrawlBoomView';
import { BrawlMark } from './components/brawl/BrawlLogo';
import { FloatingBrawlShell } from './components/brawl/FloatingBrawlShell';
import { AutonomousPermissionModal } from './components/AutonomousPermissionModal';
import { AndroidDownloadView } from './components/AndroidDownloadView';
import {
  isNativeFloatingOrbActive,
  openNativeBrawlPanel,
  toggleBrawlActive,
  updateBrawlSettings,
  useBrawlSettings,
} from './services/brawlPreferences';
import type { AppView, GameRecord, UserProfile } from './types';

const PATH_TO_VIEW: Record<string, AppView> = {
  '/': 'home',
  '/chess': 'chess-home',
  '/bots': 'bots',
  '/custom-board': 'custom-board',
  '/chess-void': 'chess-void',
  '/puzzles': 'puzzles',
  '/openings': 'openings',
  '/analysis': 'analysis',
  '/infinit-analysis': 'infinit-analysis',
  '/engine-brawl': 'engine-brawl',
  '/history': 'history',
  '/leaderboard': 'leaderboard',
  '/customize': 'customize',
  '/settings': 'customize',
  '/friends': 'friends',
  '/wallet': 'wallet',
  '/profile': 'profile',
  '/download': 'download',
  '/android': 'download',
  '/brawl-boom': 'brawl-boom',
};

const VIEW_TO_PATH: Record<Exclude<AppView, 'play'>, string> = {
  home: '/',
  'chess-home': '/chess',
  bots: '/bots',
  'custom-board': '/custom-board',
  'chess-void': '/chess-void',
  puzzles: '/puzzles',
  openings: '/openings',
  analysis: '/analysis',
  'infinit-analysis': '/infinit-analysis',
  'engine-brawl': '/engine-brawl',
  history: '/history',
  leaderboard: '/leaderboard',
  customize: '/settings',
  friends: '/friends',
  wallet: '/wallet',
  profile: '/profile',
  download: '/download',
  'brawl-boom': '/brawl-boom',
};

const CHESS_WORLD_VIEWS = new Set<AppView>([
  'chess-home',
  'bots',
  'custom-board',
  'chess-void',
  'play',
  'analysis',
  'infinit-analysis',
  'engine-brawl',
  'history',
  'customize',
  'puzzles',
  'openings',
  'leaderboard',
]);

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
  const modeParam =
    params.get('mode') === 'multiplayer' || Boolean(roomParam) ? 'multiplayer' : 'solo';

  if (path.startsWith('/play/')) {
    const slug =
      decodeURIComponent(path.slice('/play/'.length).split('/')[0] || '').trim() || 'chess-void';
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

  const [view, setView] = useState<AppView>(initialRoute.view);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [games, setGames] = useState<GameRecord[]>([]);
  const [authChecked, setAuthChecked] = useState(false);
  const userRef = useRef<UserProfile | null>(null);
  userRef.current = user;
  const loggingOutRef = useRef(false);
  const restoringFirebaseRef = useRef(false);

  const [activeGame, setActiveGame] = useState<GameRecord | null>(null);
  const [targetGameSlug, setTargetGameSlug] = useState<string | null>(initialRoute.slug);
  const [resolvingDirectGame, setResolvingDirectGame] = useState(Boolean(initialRoute.slug));
  const [directGameError, setDirectGameError] = useState<string | null>(null);
  const [previousView, setPreviousView] = useState<AppView>('chess-home');
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(initialRoute.roomCode);
  const [pendingInitialMode, setPendingInitialMode] = useState<'solo' | 'multiplayer'>(
    initialRoute.mode
  );
  const [selectedTimeControlId, setSelectedTimeControlId] = useState<string>('10+0');
  const [selectedBot, setSelectedBot] = useState<ChessBotProfile | null>(null);
  const [selectedBotColor, setSelectedBotColor] = useState<'w' | 'b'>('w');
  const [autoStartBot, setAutoStartBot] = useState(false);
  const [infinitConfig, setInfinitConfig] = useState<InfinitMatchConfig | null>(null);
  const [matchLaunchNonce, setMatchLaunchNonce] = useState(0);
  const [chessModalOpen, setChessModalOpen] = useState(false);
  const [chessModalSection, setChessModalSection] = useState<'overview' | 'infinit'>('overview');

  const [customLabFen, setCustomLabFen] = useState<string | null>(null);
  const [customMatchConfig, setCustomMatchConfig] = useState<{
    fen: string;
    isExperimental: boolean;
    label: string;
    localMode?: boolean;
  } | null>(null);

  const [analysisPgn, setAnalysisPgn] = useState<string | null>(null);
  const [analysisTitle, setAnalysisTitle] = useState<string | undefined>(undefined);
  const [infinitAnalysisTarget, setInfinitAnalysisTarget] = useState<{
    pgnOrFen: string | null;
    title?: string;
  }>({ pgnOrFen: null, title: undefined });
  const [incomingFriendCount, setIncomingFriendCount] = useState(0);
  const [hub, setHub] = useState<NexusHubSnapshot>(() => multiplayerClient.getSnapshot());

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const brawlSettings = useBrawlSettings();
  const isInsideAndroidApp = useMemo(
    () =>
      typeof navigator !== 'undefined' &&
      (navigator.userAgent.includes('NexoraAndroidApp/') ||
        navigator.userAgent.includes('NexusAndroidApp/')),
    []
  );

  const inChessWorld = CHESS_WORLD_VIEWS.has(view);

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
    try {
      const serverRes = await apiRequest<{ games: GameRecord[] }>('/api/games');
      setGames(serverRes.games || []);
    } catch {
      // handled when launching /play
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
        void loadCatalog();
        void refreshIncomingFriendCount(Boolean(res.user));
        if (res.user) {
          void syncChessPreferencesFromServer(true);
        }
      })
      .catch(() => {
        setAuthChecked(true);
        void loadCatalog();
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
      const res = await apiRequest<{ game: GameRecord }>(
        `/api/games/${encodeURIComponent(normalizedSlug)}`
      );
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
    void refreshIncomingFriendCount(Boolean(user));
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
          void loadCatalog();
          void refreshIncomingFriendCount(true);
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
      if (!fbUser || userRef.current) return;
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
          void loadCatalog();
          void refreshIncomingFriendCount(true);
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
    void loadCatalog();
    void refreshIncomingFriendCount(true);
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
      // ignore
    }
    setAuthToken(null);
    await signOutFirebase().catch(() => {});
    setUser(null);
    setIncomingFriendCount(0);
    multiplayerClient.resetForAuthChange();
    void loadCatalog();
    navigate('home');
    pushToast('Signed out.', 'info');
    window.setTimeout(() => {
      loggingOutRef.current = false;
    }, 400);
  }

  function handleBalanceUpdate(nextCredits: number) {
    setUser((prev) => (prev ? { ...prev, credits: nextCredits } : null));
  }

  function handleOpenDownloadPage() {
    arcadeAudio.playClick();
    navigate('download');
  }

  function handleDirectApkDownload() {
    arcadeAudio.playClick();
    const nativeBridge = (window as Window & {
      NexusAndroid?: { downloadAndInstallUpdate?: (payload: string) => void; checkForUpdate?: () => void };
    }).NexusAndroid;
    if (nativeBridge?.downloadAndInstallUpdate) {
      nativeBridge.downloadAndInstallUpdate('{}');
      pushToast('Starting verified NEXORA Android APK download...', 'success');
      return;
    }
    navigate('download');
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
    customFen?: string | null;
    isExperimental?: boolean;
    customLabel?: string | null;
    localMode?: boolean;
  }) {
    const target = chessVoidGame || activeGame;
    if (options?.timeControlId) setSelectedTimeControlId(options.timeControlId);
    if (options?.bot !== undefined) setSelectedBot(options.bot);
    if (options?.playerColor) setSelectedBotColor(options.playerColor);
    setAutoStartBot(Boolean(options?.autoStart));
    if (options?.customFen !== undefined) {
      setCustomMatchConfig(
        options.customFen
          ? {
              fen: options.customFen,
              isExperimental: Boolean(options.isExperimental),
              label: options.customLabel || 'Custom Board Match',
              localMode: Boolean(options.localMode),
            }
          : null
      );
    } else if (options?.mode === 'multiplayer') {
      setCustomMatchConfig(null);
    }

    if (
      options?.bot !== undefined ||
      options?.customFen !== undefined ||
      options?.autoStart ||
      options?.timeControlId ||
      options?.playerColor
    ) {
      setMatchLaunchNonce((n) => n + 1);
    }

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

  function navigate(target: AppView) {
    arcadeAudio.playClick();
    if (target === 'play') {
      launchChessVoid();
      setMobileMenuOpen(false);
      return;
    }
    if (target === 'home' && arcadeAudio.voidAmbienceEnabled) {
      // Leave ambient Void drone running only if user wants, or smoothly keep user preference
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

  function openInfinitAnalysis(pgnOrFen?: string | null, title?: string) {
    setInfinitAnalysisTarget({
      pgnOrFen: pgnOrFen || null,
      title,
    });
    navigate('infinit-analysis');
  }

  function openChessModal(section: 'overview' | 'infinit' = 'overview') {
    arcadeAudio.playClick();
    setChessModalSection(section);
    setChessModalOpen(true);
  }

  function handleChessModalChallenge(payload: ChessModalChallengePayload) {
    setSelectedBot(payload.bot);
    setSelectedBotColor(payload.playerColor);
    setSelectedTimeControlId(payload.timeControlId);
    setInfinitConfig(payload.infinitConfig || null);
    setCustomMatchConfig(
      payload.customFen
        ? {
            fen: payload.customFen,
            isExperimental: false,
            label: payload.bot.isInfinit ? '∞ INFINIT Custom Position' : 'Custom Position',
          }
        : null
    );
    setMatchLaunchNonce((n) => n + 1);
    setChessModalOpen(false);
    navigate('chess-void');
  }

  type NavItem = { id: AppView; label: string; icon: typeof Crown; count?: number };

  const chessNavItems: NavItem[] = [
    { id: 'chess-home', label: 'Chess Home', icon: Home },
    { id: 'bots', label: 'Play Bots', icon: Bot },
    { id: 'custom-board', label: 'Custom Board', icon: FlaskConical },
    { id: 'chess-void', label: 'Chess Void', icon: Crown },
    { id: 'engine-brawl', label: 'Engine DEATHBATTEL', icon: Swords },
    { id: 'infinit-analysis', label: '∞ Analysis', icon: InfinityIcon },
    { id: 'analysis', label: 'Analysis Lab', icon: Microscope },
    { id: 'history', label: 'Game History', icon: History },
    { id: 'customize', label: 'Settings', icon: Settings },
  ];

  const nexusNavItems: NavItem[] = [
    { id: 'home', label: 'NEXORA Home', icon: Home },
    { id: 'brawl-boom', label: 'BRAWL BOOM', icon: Zap },
    { id: 'friends', label: 'Friends', icon: Users, count: incomingFriendCount },
  ];

  const activeNavList: NavItem[] = inChessWorld ? chessNavItems : nexusNavItems;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Adaptive Sticky Navigation: NEXORA Landing vs CHESS WORLD */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070910]/92 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6">
          {/* Left: Brand or Exit to NEXORA */}
          <div className="flex items-center gap-2 shrink-0">
            {inChessWorld && (
              <button
                type="button"
                onClick={() => navigate('home')}
                title="Exit Chess World back to NEXORA"
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#101320] hover:border-white/25 px-2 sm:px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">NEXORA</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate(inChessWorld ? 'chess-home' : 'home')}
              onMouseEnter={() => arcadeAudio.playHover()}
              aria-label={inChessWorld ? 'CHESS WORLD Home' : 'NEXORA Home'}
              className="flex items-center gap-2 text-left focus-visible:outline-none rounded-xl"
            >
              <span className="sm:hidden">
                <NexusLogo size="sm" showWordmark={false} animated />
              </span>
              <span className="hidden sm:inline-flex">
                <NexusLogo size="md" animated />
              </span>
              {inChessWorld && (
                <>
                  <span className="hidden xl:inline-block h-4 w-px bg-white/15" />
                  <span className="hidden xl:inline-block font-display text-xs font-extrabold tracking-widest text-violet-300 uppercase whitespace-nowrap">
                    CHESS VOID
                  </span>
                </>
              )}
            </button>
          </div>

          {/* Center: Shell-specific Navigation */}
          <nav className="hidden lg:flex items-center gap-1 overflow-x-auto no-scrollbar">
            {activeNavList.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              const badgeCount = item.count ?? 0;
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
                  {badgeCount > 0 && (
                    <span
                      className={`inline-flex items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-violet-500/25 text-violet-200 border border-violet-400/35'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Download NEXORA (Android only) + Brawl + Sound + AI Modal (in Chess World) + Wallet + Account */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isInsideAndroidApp && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleDirectApkDownload}
                  onMouseEnter={() => arcadeAudio.playHover()}
                  title="Download latest NEXORA for Android (APK)"
                  aria-label="Download NEXORA for Android"
                  className="inline-flex items-center gap-1 rounded-xl border border-violet-300/35 bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 hover:from-violet-500 hover:via-indigo-500 hover:to-blue-500 px-2 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-bold text-white shadow-[0_6px_18px_-6px_rgba(99,102,241,0.75)] whitespace-nowrap shrink-0 transition-all"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span className="sm:hidden">APK</span>
                  <span className="hidden sm:inline">Download NEXORA</span>
                </button>
                <span className="hidden xl:inline text-[10px] sm:text-[11px] font-medium text-slate-400 whitespace-nowrap leading-none">
                  Android
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                if (isInsideAndroidApp && openNativeBrawlPanel()) {
                  updateBrawlSettings({ active: false, panelOpen: false, scanningEnabled: false });
                  pushToast('Opening Floating BRAWL. Hold the floating logo for 3s to disable.', 'info');
                  return;
                }
                const next = toggleBrawlActive();
                pushToast(
                  next.active
                    ? 'BRAWL is now ACTIVE. Hold the floating logo for 3s anytime to close.'
                    : 'BRAWL is now INACTIVE.',
                  'info'
                );
              }}
              onMouseEnter={() => arcadeAudio.playHover()}
              title="Toggle Brawl floating chess assistant"
              className={`brawl-glass-btn group/brawl hidden md:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-extrabold tracking-wide whitespace-nowrap shrink-0 transition-all ${
                brawlSettings.active || (isInsideAndroidApp && isNativeFloatingOrbActive())
                  ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/35 to-indigo-600/25 text-white shadow-[0_0_18px_-4px_rgba(168,85,247,0.8)]'
                  : 'border-white/15 bg-[#101320] text-slate-300 hover:border-purple-400/55 hover:text-white'
              }`}
            >
              <BrawlMark
                size="xs"
                active={brawlSettings.active || (isInsideAndroidApp && isNativeFloatingOrbActive())}
                animated={brawlSettings.active || (isInsideAndroidApp && isNativeFloatingOrbActive())}
              />
              <span>BRAWL</span>
            </button>
            {inChessWorld && (
              <button
                type="button"
                onClick={() => openChessModal('infinit')}
                onMouseEnter={() => arcadeAudio.playHover()}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-violet-400/50 bg-[#05050A] hover:border-violet-300 px-3 py-2 text-xs font-bold text-violet-200 whitespace-nowrap shrink-0"
              >
                <InfinityIcon className="h-3.5 w-3.5 text-violet-300" />
                <span>∞ INFINIT</span>
              </button>
            )}
            <div className="hidden sm:flex">
              <SoundMixerPopover />
            </div>

            <button
              type="button"
              onClick={() => navigate('wallet')}
              onMouseEnter={() => arcadeAudio.playHover()}
              aria-label="NEX Wallet"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2 sm:px-3 py-1.5 sm:py-2 text-xs font-bold whitespace-nowrap shrink-0 ${
                view === 'wallet'
                  ? 'border-amber-400 bg-amber-400 text-slate-950'
                  : 'border-amber-400/35 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20'
              }`}
            >
              <Coins className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline font-mono tabular-nums">
                {user ? `${user.credits.toLocaleString()} NEX` : 'NEX Wallet'}
              </span>
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => navigate('profile')}
                onMouseEnter={() => arcadeAudio.playHover()}
                aria-label="Profile"
                className={`inline-flex items-center gap-2 rounded-xl border px-2 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
                  view === 'profile'
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#101320] text-slate-200 hover:border-white/25 hover:bg-white/10'
                }`}
              >
                <UserIcon className="h-4 w-4 text-indigo-400 shrink-0" />
                <span className="hidden sm:inline max-w-[110px] truncate">{user.username}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuth('login')}
                onMouseEnter={() => arcadeAudio.playHover()}
                aria-label="Sign In"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 hover:bg-white/15 px-2 sm:px-3.5 py-1.5 sm:py-2 text-xs font-bold text-white whitespace-nowrap shrink-0"
              >
                <UserIcon className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">Sign In</span>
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
            {activeNavList.map((item) => {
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
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => navigate('friends')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#101320] px-3.5 py-2 text-xs font-semibold text-slate-200"
            >
              <Users className="h-4 w-4" />
              <span>Friends{incomingFriendCount > 0 ? ` (${incomingFriendCount})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                setMobileMenuOpen(false);
                if (isInsideAndroidApp && openNativeBrawlPanel()) {
                  updateBrawlSettings({ active: false, panelOpen: false, scanningEnabled: false });
                  pushToast('Opening Floating BRAWL. Hold the floating logo for 3s to disable.', 'info');
                  return;
                }
                toggleBrawlActive();
              }}
              className={`brawl-glass-btn group/brawl inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold tracking-wide ${
                brawlSettings.active || (isInsideAndroidApp && isNativeFloatingOrbActive())
                  ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/50 to-indigo-600/40 text-white'
                  : 'bg-[#101320] text-slate-200 border-white/12'
              }`}
            >
              <BrawlMark
                size="xs"
                active={brawlSettings.active || (isInsideAndroidApp && isNativeFloatingOrbActive())}
                animated={brawlSettings.active || (isInsideAndroidApp && isNativeFloatingOrbActive())}
              />
              <span>BRAWL</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('profile')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#101320] px-3.5 py-2 text-xs font-semibold text-slate-200"
            >
              <UserIcon className="h-4 w-4" />
              <span>Account</span>
            </button>
            <div className="sm:hidden">
              <SoundMixerPopover />
            </div>
            {isInsideAndroidApp &&
              typeof window !== 'undefined' &&
              typeof (window as Window & { NexusAndroid?: { getFloatingLogoStatus?: () => string; openOrbSettings?: () => void } }).NexusAndroid?.getFloatingLogoStatus === 'function' && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    navigate('profile');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#101320] border border-violet-400/30 px-3.5 py-2 text-xs font-bold text-violet-200"
                >
                  <Swords className="h-4 w-4" />
                  <span>Floating Logo</span>
                </button>
              )}
            {!isInsideAndroidApp && (
              <button
                type="button"
                onClick={handleDirectApkDownload}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 py-2 text-xs font-bold text-white"
              >
                <Download className="h-4 w-4" />
                <span>Download APK</span>
              </button>
            )}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 sm:px-6 py-6 sm:py-8">
        {view === 'home' && (
          <NexusLandingView
            user={user}
            onEnterChessWorld={() => navigate('chess-home')}
            onOpenAuth={(mode) => openAuth(mode)}
            onOpenWallet={() => navigate('wallet')}
            onOpenFriends={() => navigate('friends')}
            onOpenAccount={() => navigate('profile')}
            onOpenDownload={handleOpenDownloadPage}
            hideDownloadCta={isInsideAndroidApp}
          />
        )}

        {view === 'download' && (
          <AndroidDownloadView
            onBackHome={() => navigate('home')}
            onEnterChessWorld={() => navigate('chess-home')}
          />
        )}

        {view === 'brawl-boom' && (
          <BrawlBoomView
            onBack={() => navigate(previousView === 'brawl-boom' ? 'home' : previousView)}
            onOpenDownload={() => navigate('download')}
            onOpenEngineBrawl={() => navigate('engine-brawl')}
            onNotify={(message, tone) => pushToast(message, tone)}
          />
        )}

        {view === 'chess-home' && (
          <ChessHomeView
            onNavigate={(dest) => navigate(dest)}
            onOpenChessModal={(section) => openChessModal(section)}
            onLaunchPlay={(opts) => {
              if (opts?.mode === 'multiplayer') {
                launchChessVoid({ mode: 'multiplayer' });
              } else if (opts?.bot) {
                setSelectedBot(opts.bot);
                setSelectedBotColor(opts.playerColor || 'w');
                setSelectedTimeControlId(opts.timeControlId || '10+0');
                setInfinitConfig(null);
                setCustomMatchConfig(null);
                setMatchLaunchNonce((n) => n + 1);
                navigate('chess-void');
              } else {
                launchChessVoid({
                  mode: 'solo',
                  timeControlId: opts?.timeControlId || '5+0',
                  customFen: null,
                });
              }
            }}
          />
        )}

        {view === 'bots' && (
          <BotSelectorView
            activeBotId={selectedBot?.id || null}
            isAuthed={Boolean(user)}
            onOpenChessModal={(section) => openChessModal(section)}
            onOpenInfinitAnalysis={() => openInfinitAnalysis(null)}
            onChallengeBot={(bot, color, tcId) => {
              setSelectedBot(bot);
              setSelectedBotColor(color);
              setSelectedTimeControlId(tcId);
              setInfinitConfig(null);
              setCustomMatchConfig(null);
              launchChessVoid({
                mode: 'solo',
                bot,
                playerColor: color,
                timeControlId: tcId,
                autoStart: true,
                customFen: null,
              });
            }}
            onPlayOnline={() => launchChessVoid({ mode: 'multiplayer' })}
          />
        )}

        {view === 'custom-board' && (
          <CustomBoardLabView
            isAuthed={Boolean(user)}
            initialFen={customLabFen}
            onLaunchCustomMatch={(opts) => {
              setSelectedBot(opts.bot);
              setSelectedBotColor(opts.playerColor);
              setSelectedTimeControlId(opts.timeControlId);
              setCustomMatchConfig({
                fen: opts.fen,
                isExperimental: opts.isExperimental,
                label: opts.label,
                localMode: opts.localMode,
              });
              if (opts.localMode) {
                launchChessVoid({
                  mode: 'solo',
                  bot: null,
                  playerColor: opts.playerColor,
                  timeControlId: opts.timeControlId,
                  autoStart: true,
                  customFen: opts.fen,
                  isExperimental: opts.isExperimental,
                  customLabel: opts.label,
                  localMode: true,
                });
              } else {
                launchChessVoid({
                  mode: 'solo',
                  bot: opts.bot,
                  playerColor: opts.playerColor,
                  timeControlId: opts.timeControlId,
                  autoStart: true,
                  customFen: opts.fen,
                  isExperimental: opts.isExperimental,
                  customLabel: opts.label,
                  localMode: false,
                });
              }
            }}
          />
        )}

        {view === 'chess-void' && (
          <ChessVoidView
            isAuthed={Boolean(user)}
            selectedBot={selectedBot}
            playerColor={selectedBotColor}
            defaultPlayMode={customMatchConfig?.localMode ? 'local' : undefined}
            timeControlId={selectedTimeControlId}
            initialFen={customMatchConfig?.fen || null}
            isExperimental={Boolean(customMatchConfig?.isExperimental)}
            customSetupLabel={customMatchConfig?.label || null}
            infinitConfig={infinitConfig}
            matchLaunchNonce={matchLaunchNonce}
            onSelectBot={setSelectedBot}
            onOpenCustomize={() => navigate('customize')}
            onOpenBots={() => openChessModal('overview')}
            onOpenCustomBoard={() => navigate('custom-board')}
            onAnalyzePgn={(pgn, title) => openAnalysis(pgn, title)}
            onOpenInfinitAnalysis={(pgnOrFen, title) => openInfinitAnalysis(pgnOrFen, title)}
            onOpenChessModal={(section) => openChessModal(section)}
          />
        )}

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
                onClick={() => navigate('chess-home')}
                className="rounded-xl border border-white/15 bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Back to Chess Home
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
            defaultPlayMode={customMatchConfig?.localMode ? 'local' : undefined}
            autoStartBot={autoStartBot}
            infinitConfig={infinitConfig}
            pendingRoomCode={pendingRoomCode}
            onClearPendingRoomCode={() => setPendingRoomCode(null)}
            onOpenAuth={() => openAuth('login')}
            onBack={() => navigate(previousView === 'play' ? 'chess-home' : previousView)}
            onSelectGame={() => launchChessVoid()}
            onToggleFavorite={handleToggleFavorite}
            onPlayRecorded={handlePlayRecorded}
            onBalanceUpdate={handleBalanceUpdate}
            onOpenCustomize={() => navigate('customize')}
            onOpenBots={() => openChessModal('overview')}
            onOpenCustomBoard={() => navigate('custom-board')}
            onAnalyzePgn={(pgn, title) => openAnalysis(pgn, title)}
            onOpenInfinitAnalysis={(pgnOrFen, title) => openInfinitAnalysis(pgnOrFen, title)}
            initialFen={customMatchConfig?.fen || null}
            isExperimental={Boolean(customMatchConfig?.isExperimental)}
            customSetupLabel={customMatchConfig?.label || null}
            matchLaunchNonce={matchLaunchNonce}
            onSelectBot={setSelectedBot}
          />
        )}

        {view === 'customize' && (
          <CustomizationStudio
            isAuthed={Boolean(user)}
            onBackToPlay={() => navigate('chess-void')}
          />
        )}

        {view === 'history' && (
          <GameHistoryView
            user={user}
            onOpenAuth={() => openAuth('login')}
            onAnalyzePgn={(pgn, title) => openAnalysis(pgn, title)}
            onChallengeBot={(bot) => {
              setSelectedBot(bot);
              setSelectedBotColor('w');
              setSelectedTimeControlId('10+0');
              setCustomMatchConfig(null);
              launchChessVoid({
                mode: 'solo',
                bot,
                playerColor: 'w',
                timeControlId: '10+0',
                autoStart: true,
                customFen: null,
              });
            }}
            onLoadCustomFen={(fen) => {
              setCustomLabFen(fen);
              navigate('custom-board');
            }}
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
            onPlayChess={() => navigate('chess-void')}
          />
        )}

        {view === 'analysis' && (
          <AnalysisView
            initialPgn={analysisPgn}
            initialTitle={analysisTitle}
            onBackToPlay={() => navigate('chess-void')}
            onOpenInfinitAnalysis={(pgnOrFen, title) => openInfinitAnalysis(pgnOrFen, title)}
          />
        )}

        {view === 'infinit-analysis' && (
          <InfinitAnalysisView
            initialPgnOrFen={infinitAnalysisTarget.pgnOrFen}
            initialTitle={infinitAnalysisTarget.title}
            onSwitchToStandardLab={() => openAnalysis(infinitAnalysisTarget.pgnOrFen || undefined, infinitAnalysisTarget.title)}
            onChallengeFromPosition={(fen) => {
              setSelectedBot(INFINIT_ENTITY);
              setSelectedBotColor('w');
              setSelectedTimeControlId('10+0');
              setInfinitConfig(null);
              setCustomMatchConfig({
                fen,
                isExperimental: false,
                label: '∞ INFINIT Analysis Position',
              });
              setMatchLaunchNonce((n) => n + 1);
              navigate('chess-void');
            }}
          />
        )}

        {view === 'engine-brawl' && (
          <EngineBrawlView
            onAnalyzePgn={(pgn, title) => openAnalysis(pgn, title)}
            onOpenInfinitAnalysis={(pgnOrFen, title) => openInfinitAnalysis(pgnOrFen, title)}
            onBackToChessHome={() => navigate('chess-home')}
          />
        )}

        {view === 'wallet' && (
          <WalletView
            user={user}
            onOpenAuth={() => openAuth('signup')}
            onBalanceUpdate={handleBalanceUpdate}
            onPlayChess={() => navigate('chess-home')}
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
            onPlayGame={() => navigate('chess-home')}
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
            {inChessWorld && <span className="font-mono text-[11px] text-violet-300">CHESS VOID</span>}
          </button>
          <div className="flex flex-wrap items-center gap-4">
            {!isInsideAndroidApp && (
              <button
                type="button"
                onClick={handleOpenDownloadPage}
                className="inline-flex items-center gap-1.5 font-semibold text-violet-300 hover:text-cyan-300 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Android APK</span>
              </button>
            )}
            <p>
              {inChessWorld
                ? 'NEXORA CHESS WORLD · CHESS VOID Arena · Stockfish 17.1 WASM'
                : 'NEXORA Multi-Gaming Platform · Nepexo Ecosystem & Friends'}
            </p>
          </div>
        </div>
      </footer>

      {chessModalOpen && (
        <ChessModal
          open={chessModalOpen}
          initialSection={chessModalSection}
          activeBotId={selectedBot?.id || null}
          isAuthed={Boolean(user)}
          onClose={() => setChessModalOpen(false)}
          onChallenge={handleChessModalChallenge}
          onOpenInfinitAnalysis={(fen) => {
            setChessModalOpen(false);
            openInfinitAnalysis(fen || null, fen ? '∞ INFINIT Custom Position' : undefined);
          }}
          onOpenCustomBoard={() => {
            setChessModalOpen(false);
            navigate('custom-board');
          }}
        />
      )}

      {authModalOpen && (
        <AuthModal
          initialMode={authMode}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={handleAuthSuccess}
        />
      )}

      <BrawlAssistantHost
        onChallengeBot={(bot, color) => {
          setSelectedBot(bot);
          setSelectedBotColor(color);
          setSelectedTimeControlId('10+0');
          setInfinitConfig(null);
          setCustomMatchConfig(null);
          launchChessVoid({
            mode: 'solo',
            bot,
            playerColor: color,
            timeControlId: '10+0',
            autoStart: true,
            customFen: null,
          });
        }}
        onLaunchSideMatch={(side, bot) => {
          const playerCol: 'w' | 'b' = side === 'black' ? 'b' : 'w';
          setSelectedBot(bot);
          setSelectedBotColor(playerCol);
          setSelectedTimeControlId('10+0');
          setInfinitConfig(null);
          setCustomMatchConfig(null);
          updateBrawlSettings({
            sideSelection: side,
            autoPlayStatus: 'running',
            panelOpen: false,
          });
          launchChessVoid({
            mode: 'solo',
            bot,
            playerColor: playerCol,
            timeControlId: '10+0',
            autoStart: true,
            customFen: null,
          });
        }}
      />
      <AutonomousPermissionModal />
    </div>
  );
}

export function App() {
  const isFloatingBrawlRoute =
    typeof window !== 'undefined' &&
    window.location.pathname.replace(/\/+$/, '') === '/floating-brawl';

  if (isFloatingBrawlRoute) {
    return <FloatingBrawlShell />;
  }

  return (
    <ToastProvider>
      <NexusChessVoidApp />
    </ToastProvider>
  );
}

export default App;
