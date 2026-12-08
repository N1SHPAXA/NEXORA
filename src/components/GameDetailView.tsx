import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Heart,
  LogOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
  Gamepad2,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { arcadeAudio } from '../engine/arcadeAudio';
import { multiplayerClient, type NexusHubSnapshot } from '../services/multiplayerClient';
import { GameRegistry } from '../games/GameRegistry';
import type { MultiplayerMatchContext } from '../games/GameProps';
import { GameCard } from './GameCard';
import { MultiplayerLobbyPanel } from './MultiplayerLobbyPanel';
import { useToast } from './ToastContext';
import type { GameRecord, LeaderboardEntry, UserProfile } from '../types';

interface Props {
  game: GameRecord;
  allGames: GameRecord[];
  user: UserProfile | null;
  initialMode?: 'solo' | 'multiplayer';
  pendingRoomCode?: string | null;
  onClearPendingRoomCode?: () => void;
  onOpenAuth: () => void;
  onBack: () => void;
  onSelectGame: (game: GameRecord) => void;
  onToggleFavorite: (game: GameRecord) => void;
  onPlayRecorded: (gameId: string, playsCount: number) => void;
  onBalanceUpdate: (credits: number) => void;
}

export function GameDetailView({
  game,
  allGames,
  user,
  initialMode = 'solo',
  pendingRoomCode,
  onClearPendingRoomCode,
  onOpenAuth,
  onBack,
  onSelectGame,
  onToggleFavorite,
  onPlayRecorded,
  onBalanceUpdate,
}: Props) {
  const { pushToast } = useToast();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const recordedPlayForIdRef = useRef<string | null>(null);
  const finishedSoundKeyRef = useRef<string | null>(null);

  const [muted, setMuted] = useState(arcadeAudio.muted);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [playsCount, setPlaysCount] = useState(game.plays_count);
  const [playMode, setPlayMode] = useState<'solo' | 'multiplayer'>(initialMode);
  const [hub, setHub] = useState<NexusHubSnapshot>(() => multiplayerClient.getSnapshot());
  const [latestScore, setLatestScore] = useState(0);

  useEffect(() => {
    const unsub = multiplayerClient.subscribe(setHub);
    return () => unsub();
  }, []);

  useEffect(() => {
    setPlaysCount(game.plays_count);
    setLatestScore(0);
    arcadeAudio.playGameLoad();
    multiplayerClient.updateActivity(game.id, game.title);
    return () => {
      multiplayerClient.updateActivity(null, null);
    };
  }, [game.id, game.title]);

  useEffect(() => {
    if (pendingRoomCode) {
      setPlayMode('multiplayer');
      multiplayerClient.joinRoom(pendingRoomCode);
      onClearPendingRoomCode?.();
    }
  }, [pendingRoomCode]);

  useEffect(() => {
    if (
      (hub.room && hub.room.gameId === game.id) ||
      (hub.matchmaking.searching && hub.matchmaking.gameId === game.id)
    ) {
      setPlayMode('multiplayer');
    }
  }, [hub.room?.code, hub.room?.gameId, hub.matchmaking.searching, hub.matchmaking.gameId, game.id]);

  const activeRoom = hub.room && hub.room.gameId === game.id ? hub.room : null;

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
    apiRequest<{ game: GameRecord; leaderboard: LeaderboardEntry[] }>(`/api/games/${game.id}`)
      .then((res) => {
        if (!active) return;
        setLeaderboard(res.leaderboard || []);
        setPlaysCount(res.game.plays_count);
      })
      .catch(() => {});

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

  function toggleMute() {
    const next = !muted;
    arcadeAudio.muted = next;
    setMuted(next);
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

  async function handleScoreSubmit(score: number, timeMs?: number) {
    setLatestScore(score);
    if (activeRoom && activeRoom.status === 'playing') {
      multiplayerClient.reportScore(score, false);
    }
    if (!user || score <= 0) return;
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
        onBalanceUpdate(res.credits);
        pushToast(`+${res.awardedNex} NEX score milestone reward!`, 'success');
      }
      const detail = await apiRequest<{ leaderboard: LeaderboardEntry[] }>(`/api/games/${game.id}`);
      setLeaderboard(detail.leaderboard || []);
    } catch {
      // Non-blocking leaderboard sync
    }
  }

  const mpContext = useMemo<MultiplayerMatchContext | null>(() => {
    if (
      playMode !== 'multiplayer' ||
      !activeRoom ||
      (activeRoom.status !== 'playing' && activeRoom.status !== 'finished')
    ) {
      return null;
    }
    const me = activeRoom.players.find((p) => p.userId === hub.sessionUserId);
    const opponent = activeRoom.players.find((p) => p.userId !== hub.sessionUserId) || null;
    return {
      roomCode: activeRoom.code,
      myUserId: hub.sessionUserId,
      mySlot: me?.slot || 1,
      matchSeed: activeRoom.matchSeed,
      opponent,
      sendGameEvent: (event: unknown) => multiplayerClient.sendGameEvent(event),
      subscribeGameEvents: (fn) => multiplayerClient.subscribeGameEvents(fn),
      reportScore: (score: number, finished = false) =>
        multiplayerClient.reportScore(score, finished),
      reportMatchResult: (outcome) => multiplayerClient.reportMatchResult(outcome),
    };
  }, [
    playMode,
    activeRoom?.code,
    activeRoom?.status,
    activeRoom?.matchSeed,
    activeRoom?.players,
    hub.sessionUserId,
  ]);

  const related = allGames
    .filter((g) => g.id !== game.id && g.is_published)
    .sort((a, b) => (a.category === game.category ? -1 : 1) - (b.category === game.category ? -1 : 1))
    .slice(0, 4);

  const isDirectPvpTitle = game.slug === 'nexus-chess' || game.slug === 'nexus-ping-pong';
  const mePlayer = activeRoom?.players.find((p) => p.userId === hub.sessionUserId) || null;
  const isHost = activeRoom?.hostUserId === hub.sessionUserId;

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
              {game.category} · {game.is_official ? 'NEXUS Official' : `By ${game.creator_name}`} ·{' '}
              <span className="font-mono tabular-nums text-slate-300">
                {playsCount.toLocaleString()} plays
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Solo / Multiplayer Mode Switcher */}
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
        className="rounded-2xl border border-white/10 bg-[#0B0F1A] p-3 sm:p-5 flex flex-col items-center justify-center shadow-2xl gap-4"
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
                      {isHost && activeRoom.players.length === 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            arcadeAudio.playClick();
                            multiplayerClient.startMatch();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-3.5 py-2 text-xs font-bold text-slate-950"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Rematch</span>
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

            <GameRegistry
              key={
                mpContext
                  ? `${game.id}-${mpContext.roomCode}-${mpContext.matchSeed}`
                  : game.id
              }
              game={game}
              multiplayer={mpContext}
              onScoreSubmit={handleScoreSubmit}
            />
          </>
        )}
      </div>

      {/* Instructions + Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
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
          {leaderboard.length === 0 ? (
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

      {/* More Games */}
      {related.length > 0 && (
        <section className="space-y-3 pt-2">
          <h2 className="font-display text-lg font-bold text-white">More Games to Try</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {related.map((item) => (
              <GameCard
                key={item.id}
                game={item}
                onPlay={onSelectGame}
                onToggleFavorite={onToggleFavorite}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
