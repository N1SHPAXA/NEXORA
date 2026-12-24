import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Gamepad2,
  Heart,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
  Palette,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { getGameMultiplayerInfo } from '../engine/multiplayerSdk';
import { multiplayerClient, type NexusHubSnapshot } from '../services/multiplayerClient';
import { GameRegistry } from '../games/GameRegistry';
import type { MultiplayerMatchContext } from '../games/GameProps';
import { ErrorBoundary } from './ErrorBoundary';
import { MultiplayerLobbyPanel } from './MultiplayerLobbyPanel';
import { useToast } from './ToastContext';
import type { GameRecord, LeaderboardEntry, UserProfile } from '../types';
import type { ChessBotProfile, InfinitMatchConfig } from '../types/chess';

interface Props {
  game: GameRecord;
  allGames: GameRecord[];
  user: UserProfile | null;
  initialMode?: 'solo' | 'multiplayer';
  defaultTimeControlId?: string;
  selectedBot?: ChessBotProfile | null;
  defaultPlayerColor?: 'w' | 'b';
  defaultPlayMode?: 'ai' | 'local';
  autoStartBot?: boolean;
  infinitConfig?: InfinitMatchConfig | null;
  pendingRoomCode?: string | null;
  onClearPendingRoomCode?: () => void;
  onOpenAuth: () => void;
  onBack: () => void;
  onSelectGame: (game: GameRecord) => void;
  onToggleFavorite: (game: GameRecord) => void;
  onPlayRecorded: (gameId: string, playsCount: number) => void;
  onBalanceUpdate: (credits: number) => void;
  onOpenCustomize?: () => void;
  onOpenBots?: () => void;
  onOpenCustomBoard?: () => void;
  onAnalyzePgn?: (pgn: string, title?: string) => void;
  onOpenInfinitAnalysis?: (pgnOrFen: string, title?: string) => void;
  initialFen?: string | null;
  isExperimental?: boolean;
  customSetupLabel?: string | null;
  matchLaunchNonce?: number;
  onSelectBot?: (bot: ChessBotProfile | null) => void;
}

export function GameDetailView({
  game,
  allGames,
  user,
  initialMode = 'solo',
  defaultTimeControlId = '5+0',
  selectedBot = null,
  defaultPlayerColor = 'w',
  defaultPlayMode,
  autoStartBot = false,
  infinitConfig = null,
  pendingRoomCode,
  onClearPendingRoomCode,
  onOpenAuth,
  onBack,
  onSelectGame,
  onToggleFavorite,
  onPlayRecorded,
  onBalanceUpdate,
  onOpenCustomize,
  onOpenBots,
  onOpenCustomBoard,
  onAnalyzePgn,
  onOpenInfinitAnalysis,
  initialFen = null,
  isExperimental = false,
  customSetupLabel = null,
  matchLaunchNonce = 0,
  onSelectBot,
}: Props) {
  const { pushToast } = useToast();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const instructionsRef = useRef<HTMLElement | null>(null);
  const recordedPlayForIdRef = useRef<string | null>(null);
  const finishedSoundKeyRef = useRef<string | null>(null);

  const [muted, setMuted] = useState(arcadeAudio.muted);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [stageLoading, setStageLoading] = useState(true);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [playsCount, setPlaysCount] = useState(game.plays_count);
  const mpInfo = useMemo(() => getGameMultiplayerInfo(game), [game.slug, game.blueprint]);
  const [playMode, setPlayMode] = useState<'solo' | 'multiplayer'>(
    mpInfo.supported ? initialMode : 'solo'
  );
  const [hub, setHub] = useState<NexusHubSnapshot>(() => multiplayerClient.getSnapshot());
  const [latestScore, setLatestScore] = useState(0);
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [opponentProgress, setOpponentProgress] = useState<string | null>(null);

  useEffect(() => {
    const unsub = multiplayerClient.subscribe(setHub);
    return () => unsub();
  }, []);

  useEffect(() => {
    setPlaysCount(game.plays_count);
    setLatestScore(0);
    setOpponentProgress(null);
    setPaused(false);
    setStageLoading(true);
    if (!mpInfo.supported) {
      setPlayMode('solo');
    }
    const loadTimer = window.setTimeout(() => setStageLoading(false), 180);
    arcadeAudio.playGameLoad();
    multiplayerClient.updateActivity(game.id, game.title);
    return () => {
      window.clearTimeout(loadTimer);
      multiplayerClient.updateActivity(null, null);
    };
  }, [game.id, game.title, mpInfo.supported]);

  useEffect(() => {
    if (pendingRoomCode && mpInfo.supported) {
      setPlayMode('multiplayer');
      multiplayerClient.joinRoom(pendingRoomCode, game.id);
      onClearPendingRoomCode?.();
    }
  }, [pendingRoomCode, game.id, mpInfo.supported]);

  useEffect(() => {
    if (!mpInfo.supported) return;
    if (
      (hub.room && hub.room.gameId === game.id) ||
      (hub.matchmaking.searching && hub.matchmaking.gameId === game.id)
    ) {
      setPlayMode('multiplayer');
    }
  }, [hub.room?.code, hub.room?.gameId, hub.matchmaking.searching, hub.matchmaking.gameId, game.id, mpInfo.supported]);

  const activeRoom = hub.room && hub.room.gameId === game.id ? hub.room : null;

  // Keep browser query params synced with active multiplayer room so refreshes stay anchored
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    let changed = false;
    if (activeRoom && playMode === 'multiplayer') {
      if (url.searchParams.get('room') !== activeRoom.code) {
        url.searchParams.set('room', activeRoom.code);
        changed = true;
      }
      if (url.searchParams.get('mode') !== 'multiplayer') {
        url.searchParams.set('mode', 'multiplayer');
        changed = true;
      }
    } else {
      if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        changed = true;
      }
      if (playMode === 'multiplayer' && mpInfo.supported) {
        if (url.searchParams.get('mode') !== 'multiplayer') {
          url.searchParams.set('mode', 'multiplayer');
          changed = true;
        }
      } else if (url.searchParams.has('mode')) {
        url.searchParams.delete('mode');
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, [activeRoom?.code, playMode, mpInfo.supported]);

  useEffect(() => {
    if (!activeRoom || activeRoom.status !== 'playing') {
      setOpponentProgress(null);
      return;
    }
    const unsub = multiplayerClient.subscribeGameEvents((fromUserId, _slot, raw) => {
      if (fromUserId === hub.sessionUserId) return;
      if (!raw || typeof raw !== 'object') return;
      const ev = raw as Record<string, unknown>;
      if (ev.kind === 'progress' && typeof ev.detail === 'string') {
        setOpponentProgress(ev.detail.slice(0, 48));
      }
    });
    return () => unsub();
  }, [activeRoom?.code, activeRoom?.status, activeRoom?.matchSeed, hub.sessionUserId]);

  useEffect(() => {
    if (activeRoom && activeRoom.status === 'finished') {
      const key = `${activeRoom.code}-${activeRoom.matchSeed}-finished`;
      if (finishedSoundKeyRef.current !== key) {
        finishedSoundKeyRef.current = key;
        if (activeRoom.winnerUserId === hub.sessionUserId) {
          arcadeAudio.playWin();
        } else if (activeRoom.winnerUserId) {
          arcadeAudio.playGameOver();
        } else {
          arcadeAudio.playNotification();
        }
      }
    }
  }, [activeRoom?.status, activeRoom?.code, activeRoom?.matchSeed, activeRoom?.winnerUserId, hub.sessionUserId]);

  useEffect(() => {
    let active = true;
    setLeaderboardError(null);
    apiRequest<{ game: GameRecord; leaderboard: LeaderboardEntry[] }>(`/api/games/${game.id}`)
      .then((res) => {
        if (!active) return;
        setLeaderboard(res.leaderboard || []);
        setPlaysCount(res.game.plays_count);
      })
      .catch((err) => {
        if (!active) return;
        setLeaderboardError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
      });

    if (recordedPlayForIdRef.current !== game.id) {
      recordedPlayForIdRef.current = game.id;
      apiRequest<{ ok: boolean; plays_count: number }>(`/api/games/${game.id}/play`, {
        method: 'POST',
      })
        .then((res) => {
          if (!active) return;
          setPlaysCount(res.plays_count);
          onPlayRecorded(game.id, res.plays_count);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [game.id]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable)
      ) {
        return;
      }
      const isActivelyPlaying = playMode === 'solo' || activeRoom?.status === 'playing';
      if (isActivelyPlaying && (e.key === ' ' || e.key.startsWith('Arrow'))) {
        e.preventDefault();
      }
      if ((e.key === 'p' || e.key === 'P') && playMode === 'solo') {
        e.preventDefault();
        setPaused((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playMode, activeRoom?.status]);

  function toggleMute() {
    const next = !muted;
    arcadeAudio.muted = next;
    setMuted(next);
  }

  function handleRestartWorkspaceGame() {
    arcadeAudio.playClick();
    setPaused(false);
    setStageLoading(true);
    setRunKey((k) => k + 1);
    window.setTimeout(() => setStageLoading(false), 150);
  }

  function handleTogglePause() {
    if (playMode === 'multiplayer' && activeRoom) return;
    arcadeAudio.playClick();
    setPaused((p) => !p);
  }

  async function toggleFullscreen() {
    arcadeAudio.playClick();
    if (!stageRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await stageRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }

  const activeRoomRef = useRef(activeRoom);
  activeRoomRef.current = activeRoom;
  const userRef = useRef(user);
  userRef.current = user;
  const onBalanceUpdateRef = useRef(onBalanceUpdate);
  onBalanceUpdateRef.current = onBalanceUpdate;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;

  const handleScoreSubmit = useCallback(
    async (score: number, timeMs?: number) => {
      setLatestScore(score);
      if (activeRoomRef.current && activeRoomRef.current.status === 'playing') {
        multiplayerClient.reportScore(score, false);
      }
      if (!userRef.current || score <= 0) return;
      try {
        const res = await apiRequest<{
          ok: boolean;
          awardedNex: number;
          credits: number;
        }>(`/api/games/${game.id}/score`, {
          method: 'POST',
          body: JSON.stringify({ score, timeMs, claimReward: true }),
        });
        if (res.awardedNex > 0) {
          onBalanceUpdateRef.current(res.credits);
          pushToastRef.current(`+${res.awardedNex} NEX score milestone reward!`, 'success');
        }
        const detail = await apiRequest<{ leaderboard: LeaderboardEntry[] }>(`/api/games/${game.id}`);
        setLeaderboard(detail.leaderboard || []);
      } catch {
        // Non-blocking leaderboard sync
      }
    },
    [game.id]
  );

  const mpMe = activeRoom?.players.find((p) => p.userId === hub.sessionUserId) || null;
  const mpOpp = activeRoom?.players.find((p) => p.userId !== hub.sessionUserId) || null;
  const mpMeSlot = mpMe?.slot || 1;
  const mpOppUserId = mpOpp?.userId || '';
  const mpOppUsername = mpOpp?.username || '';
  const mpOppRating = mpOpp?.skillRating ?? 1000;
  const mpOppReady = mpOpp?.ready ?? false;
  const mpOppScore = mpOpp?.score ?? 0;
  const mpOppFinished = mpOpp?.finished ?? false;
  const mpOppConnected = mpOpp?.connected ?? true;
  const mpOppIsHost = mpOpp?.isHost ?? (mpMeSlot !== 1);

  const mpContext = useMemo<MultiplayerMatchContext | null>(() => {
    if (
      playMode !== 'multiplayer' ||
      !activeRoom ||
      (activeRoom.status !== 'playing' && activeRoom.status !== 'finished')
    ) {
      return null;
    }
    const opponent = mpOppUserId
      ? {
          userId: mpOppUserId,
          username: mpOppUsername,
          slot: (mpMeSlot === 1 ? 2 : 1) as 1 | 2,
          ready: mpOppReady,
          score: mpOppScore,
          finished: mpOppFinished,
          connected: mpOppConnected,
          isHost: mpOppIsHost,
          skillRating: mpOppRating,
        }
      : null;
    return {
      roomCode: activeRoom.code,
      myUserId: hub.sessionUserId,
      mySlot: mpMeSlot,
      matchSeed: activeRoom.matchSeed,
      timeControlId: activeRoom.timeControlId,
      rated: activeRoom.rated,
      opponent,
      latestState: activeRoom.latestState,
      sendGameEvent: (event: unknown) => multiplayerClient.sendGameEvent(event),
      subscribeGameEvents: (fn) => multiplayerClient.subscribeGameEvents(fn),
      sendStateSnapshot: (state: unknown) => multiplayerClient.sendStateSnapshot(state),
      reportScore: (score: number, finished = false) =>
        multiplayerClient.reportScore(score, finished),
      reportMatchResult: (outcome) => multiplayerClient.reportMatchResult(outcome),
      requestRematch: () => multiplayerClient.requestRematch(),
      chessMove: (move) => multiplayerClient.sendChessMove(move),
      chessResign: () => multiplayerClient.sendChessResign(),
      chessOfferDraw: () => multiplayerClient.sendChessDrawOffer(),
      chessRespondDraw: (accept) => multiplayerClient.sendChessDrawRespond(accept),
    };
  }, [
    playMode,
    activeRoom?.code,
    activeRoom?.status,
    activeRoom?.matchSeed,
    activeRoom?.timeControlId,
    activeRoom?.rated,
    activeRoom?.latestState,
    activeRoom?.winnerUserId,
    hub.sessionUserId,
    mpMeSlot,
    mpOppUserId,
    mpOppUsername,
    mpOppRating,
  ]);

  const isDirectPvpTitle = mpInfo.mode === 'pvp';
  const mePlayer = activeRoom?.players.find((p) => p.userId === hub.sessionUserId) || null;
  const oppPlayer = activeRoom?.players.find((p) => p.userId !== hub.sessionUserId) || null;
  const rematchVotes = activeRoom?.rematchVotes || [];
  const iVotedRematch = Boolean(hub.sessionUserId && rematchVotes.includes(hub.sessionUserId));
  const oppVotedRematch = Boolean(oppPlayer && rematchVotes.includes(oppPlayer.userId));

  async function handleCopyShareLink() {
    arcadeAudio.playClick();
    const url = `${window.location.origin}/play/${encodeURIComponent(game.slug)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShareLink(true);
      pushToast(`Copied direct link for ${game.title}`, 'success');
      window.setTimeout(() => setCopiedShareLink(false), 1800);
    } catch {
      pushToast(url, 'info');
    }
  }

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              onBack();
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-3.5 py-2 text-xs font-semibold text-white shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
              {game.title}
            </h1>
            <p className="text-xs text-slate-400 truncate">
              {game.category} · {game.is_official ? 'NEXORA Official' : `By ${game.creator_name}`} ·{' '}
              <span className="font-mono tabular-nums text-slate-300">
                {playsCount.toLocaleString()} plays
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Solo / Multiplayer Mode Switcher */}
          {mpInfo.supported ? (
            <div className="flex rounded-xl border border-white/10 bg-[#121827] p-1">
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  setPlayMode('solo');
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  playMode === 'solo'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <User className="h-3.5 w-3.5" />
                <span>Single Player</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  setPlayMode('multiplayer');
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  playMode === 'multiplayer'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Multiplayer</span>
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] px-3 py-2 text-xs font-semibold text-slate-300">
              <User className="h-3.5 w-3.5 text-cyan-400" />
              <span>{mpInfo.label}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleCopyShareLink}
            aria-label="Share direct game link"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200"
          >
            {copiedShareLink ? (
              <Check className="h-4 w-4 text-emerald-400" />
            ) : (
              <Share2 className="h-4 w-4 text-cyan-400" />
            )}
            <span className="hidden sm:inline">{copiedShareLink ? 'Copied' : 'Share'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              onToggleFavorite(game);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
              game.favorited
                ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                : 'border-white/10 bg-[#121827] text-slate-200 hover:bg-white/10'
            }`}
          >
            <Heart className={`h-4 w-4 ${game.favorited ? 'fill-rose-400 text-rose-400' : ''}`} />
            <span>{game.favorited ? 'Favorited' : 'Favorite'}</span>
          </button>

          {playMode === 'solo' && (
            <>
              <button
                type="button"
                onClick={handleTogglePause}
                aria-label={paused ? 'Resume game' : 'Pause game'}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  paused
                    ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                    : 'border-white/10 bg-[#121827] hover:bg-white/10 text-slate-200'
                }`}
              >
                {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                <span className="hidden sm:inline">{paused ? 'Resume' : 'Pause'}</span>
              </button>
              <button
                type="button"
                onClick={handleRestartWorkspaceGame}
                aria-label="Restart game"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200"
              >
                <RotateCcw className="h-4 w-4" />
                <span className="hidden sm:inline">Restart</span>
              </button>
            </>
          )}

          {onOpenCustomize && (
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                onOpenCustomize();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 px-3 py-2 text-xs font-semibold text-violet-200"
            >
              <Palette className="h-4 w-4" />
              <span className="hidden sm:inline">Customize</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              arcadeAudio.playClick();
              instructionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            aria-label="Jump to instructions"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200"
          >
            <BookOpen className="h-4 w-4 text-emerald-400" />
            <span className="hidden md:inline">Rules</span>
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute game audio' : 'Mute game audio'}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-cyan-400" />}
            <span className="hidden sm:inline">{muted ? 'Muted' : 'Sound'}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
          </button>
        </div>
      </div>

      {/* Playable Game Viewport or Multiplayer Lobby */}
      <div
        ref={stageRef}
        className="relative rounded-2xl border border-white/10 bg-[#0B0F1A] p-3 sm:p-5 flex flex-col items-center justify-center shadow-2xl gap-4 min-h-[380px]"
      >
        {playMode === 'multiplayer' &&
        (!activeRoom || activeRoom.status === 'waiting' || activeRoom.status === 'countdown') ? (
          <MultiplayerLobbyPanel
            game={game}
            user={user}
            hub={hub}
            onOpenAuth={onOpenAuth}
            onSwitchToRoomGame={(gid) => {
              const target = allGames.find((g) => g.id === gid);
              if (target) onSelectGame(target);
            }}
          />
        ) : (
          <>
            {playMode === 'multiplayer' && activeRoom && (
              <div className="w-full max-w-4xl space-y-3">
                {/* Live Match Status Bar */}
                <div className="rounded-xl border border-white/10 bg-[#121827] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        hub.connectionStatus === 'connected' ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                    <span className="font-mono font-bold text-cyan-300">
                      ROOM {activeRoom.code}
                    </span>
                    <span className="text-slate-400">
                      {hub.connectionStatus === 'connected' ? 'Live Sync' : 'Reconnecting...'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    {activeRoom.players.map((p) => (
                      <div key={p.userId} className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            p.connected ? 'bg-emerald-400' : 'bg-amber-400'
                          }`}
                        />
                        <span className="font-semibold text-white">
                          {p.username}
                          {p.userId === hub.sessionUserId ? ' (You)' : ''}
                        </span>
                        {!isDirectPvpTitle && (
                          <span className="font-mono font-bold text-amber-300 tabular-nums">
                            {p.score.toLocaleString()}
                            {p.finished ? ' ✓' : ''}
                          </span>
                        )}
                        {!isDirectPvpTitle &&
                          p.userId !== hub.sessionUserId &&
                          opponentProgress && (
                            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-mono text-cyan-300">
                              {opponentProgress}
                            </span>
                          )}
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    {!isDirectPvpTitle &&
                      activeRoom.status === 'playing' &&
                      mePlayer &&
                      !mePlayer.finished && (
                        <button
                          type="button"
                          onClick={() => {
                            arcadeAudio.playClick();
                            multiplayerClient.reportScore(
                              Math.max(latestScore, mePlayer.score),
                              true
                            );
                            pushToast('Score locked in! Waiting for opponent to finish.', 'info');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Lock Score</span>
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => {
                        arcadeAudio.playClick();
                        multiplayerClient.leaveRoom();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-xs font-semibold text-rose-200"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Leave Match</span>
                    </button>
                  </div>
                </div>

                {/* Match Finished Banner */}
                {activeRoom.status === 'finished' && (
                  <div className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-display text-base font-bold text-white">
                        {activeRoom.winnerUserId === null
                          ? 'Match Ended in a Draw!'
                          : activeRoom.winnerUserId === hub.sessionUserId
                            ? 'Victory! You Won the Match'
                            : 'Match Complete — Opponent Won'}
                      </div>
                      <p className="text-xs text-slate-300">
                        {activeRoom.players
                          .map((p) => `${p.username}${!isDirectPvpTitle ? `: ${p.score}` : ''}`)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {activeRoom.players.length === 2 && (
                        <button
                          type="button"
                          disabled={iVotedRematch}
                          onClick={() => {
                            arcadeAudio.playClick();
                            multiplayerClient.requestRematch();
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold ${
                            iVotedRematch
                              ? 'border border-cyan-400/40 bg-cyan-500/15 text-cyan-200 cursor-default'
                              : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                          }`}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>
                            {iVotedRematch
                              ? 'Waiting for opponent...'
                              : oppVotedRematch
                                ? 'Accept Rematch'
                                : 'Rematch'}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          arcadeAudio.playClick();
                          multiplayerClient.leaveRoom();
                        }}
                        className="rounded-lg border border-white/15 bg-slate-950 hover:bg-white/10 px-3.5 py-2 text-xs font-semibold text-white"
                      >
                        Back to Lobby
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <ErrorBoundary
              inline
              resetKey={`${game.id}-${runKey}-${mpContext?.roomCode || 'solo'}`}
              onReset={handleRestartWorkspaceGame}
              onBackToLibrary={onBack}
            >
              <div className="relative w-full flex flex-col items-center">
                <GameRegistry
                  key={
                    mpContext
                      ? `${game.id}-${mpContext.roomCode}-${mpContext.matchSeed}`
                      : `${game.id}-run-${runKey}-${matchLaunchNonce}-${defaultPlayerColor}-${initialFen || 'std'}-${isExperimental ? 'exp' : 'std'}`
                  }
                  game={game}
                  multiplayer={mpContext}
                  paused={playMode === 'solo' ? paused : false}
                  onTogglePause={handleTogglePause}
                  onScoreSubmit={handleScoreSubmit}
                  defaultTimeControlId={defaultTimeControlId}
                  selectedBot={selectedBot}
                  defaultPlayerColor={defaultPlayerColor}
                  defaultPlayMode={defaultPlayMode}
                  autoStartBot={autoStartBot}
                  infinitConfig={infinitConfig}
                  isAuthed={Boolean(user)}
                  onOpenCustomize={onOpenCustomize}
                  onOpenBots={onOpenBots}
                  onOpenCustomBoard={onOpenCustomBoard}
                  onAnalyzePgn={onAnalyzePgn}
                  onOpenInfinitAnalysis={onOpenInfinitAnalysis}
                  onSwitchToMultiplayer={() => setPlayMode('multiplayer')}
                  initialFen={initialFen}
                  isExperimental={isExperimental}
                  customSetupLabel={customSetupLabel}
                  onSelectBot={onSelectBot}
                />

                {playMode === 'solo' && paused && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-xl bg-[#070A13]/85 backdrop-blur-sm p-6 text-center">
                    <h3 className="font-display text-2xl font-bold text-white">Game Paused</h3>
                    <p className="mt-1 text-xs text-slate-300">
                      Press P or click Resume to continue playing {game.title}.
                    </p>
                    <div className="mt-5 flex flex-wrap justify-center gap-3">
                      <button
                        type="button"
                        onClick={handleTogglePause}
                        className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950"
                      >
                        <Play className="h-4 w-4" />
                        <span>Resume</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRestartWorkspaceGame}
                        className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-slate-900 hover:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>Restart</span>
                      </button>
                      <button
                        type="button"
                        onClick={onBack}
                        className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-slate-900 hover:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-200"
                      >
                        <ArrowLeft className="h-4 w-4" />
                        <span>Library</span>
                      </button>
                    </div>
                  </div>
                )}

                {stageLoading && (
                  <div className="absolute inset-0 z-30 flex flex-col items-center justify-center rounded-xl bg-[#070A13]/92 text-center">
                    <Loader2 className="h-7 w-7 animate-spin text-cyan-400" />
                    <span className="mt-2 text-xs font-semibold text-slate-300">
                      Launching {game.title}...
                    </span>
                  </div>
                )}
              </div>
            </ErrorBoundary>
          </>
        )}
      </div>

      {/* Instructions + Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section
          ref={instructionsRef}
          className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-white font-display font-bold text-lg">
            <Gamepad2 className="h-5 w-5 text-cyan-400" />
            <h2>How to Play</h2>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed">{game.description}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Objectives &amp; Rules
              </h3>
              <p className="mt-1.5 text-sm text-slate-200 leading-relaxed">{game.instructions}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Controls
              </h3>
              <p className="mt-1.5 text-sm font-mono text-cyan-300 leading-relaxed">
                {game.controls_hint}
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
          <div className="flex items-center gap-2 text-white font-display font-bold text-lg">
            <Trophy className="h-5 w-5 text-amber-400" />
            <h2>Top Scores</h2>
          </div>
          {leaderboardError ? (
            <p className="text-xs text-rose-300 py-4">{leaderboardError}</p>
          ) : leaderboard.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">
              {user
                ? 'Be the first to set a high score on this title.'
                : 'Sign in and finish a round to record your score on the leaderboard.'}
            </p>
          ) : (
            <ol className="divide-y divide-white/10">
              {leaderboard.slice(0, 8).map((entry, idx) => (
                <li key={entry.user_id} className="flex items-center justify-between py-2 text-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-xs text-slate-400 w-5 tabular-nums">
                      #{idx + 1}
                    </span>
                    <span className="font-medium text-white truncate">{entry.username}</span>
                  </div>
                  <span className="font-mono font-bold text-emerald-400 tabular-nums">
                    {entry.score.toLocaleString()}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
