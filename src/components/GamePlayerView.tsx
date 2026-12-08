import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Send,
  Users,
  Eye,
  EyeOff,
  Hand,
  Crosshair,
  UserPlus,
  Settings,
  Volume2,
  VolumeX,
  Wifi,
  Play,
  Sun,
  Moon,
  CloudRain,
  Sparkles,
  Camera,
  Zap,
} from 'lucide-react';
import { NexusWorldRuntime, type WorldHudState } from '../engine/worldRuntime';
import type { WeatherMode } from '../engine/weatherAndTimeSystem';
import { nexusSfx } from '../engine/soundEffects';
import { ConfirmDialog } from './ConfirmDialog';
import { apiRequest, getAuthToken } from '../services/api';
import type {
  CameraMode,
  ChatMessage,
  FriendRelation,
  GameRecord,
  RemotePlayerState,
  UserProfile,
  WorldMemoryData,
} from '../types';

interface Props {
  game: GameRecord;
  preferredServerId?: string;
  user: UserProfile | null;
  friends: FriendRelation[];
  onExit: () => void;
  onCreditsUpdated: (credits: number) => void;
}

const CAMERA_MODE_LABELS: Array<{ mode: CameraMode; label: string }> = [
  { mode: 'third_person', label: '3rd Person' },
  { mode: 'over_shoulder', label: 'Shoulder' },
  { mode: 'first_person', label: '1st Person' },
  { mode: 'cinematic', label: 'Cinema' },
  { mode: 'high_angle', label: 'Aerial' },
];

export function GamePlayerView({
  game,
  preferredServerId,
  user,
  friends,
  onExit,
  onCreditsUpdated,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<NexusWorldRuntime | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const remoteMapRef = useRef<Map<string, RemotePlayerState>>(new Map());
  const memoryTimerRef = useRef<number | null>(null);

  const [loadingScreen, setLoadingScreen] = useState(true);
  const [hudHidden, setHudHidden] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);

  const [camSens, setCamSens] = useState(0.006);
  const [fov, setFov] = useState(60);
  const [sfxMuted, setSfxMuted] = useState(nexusSfx.muted);
  const [sfxVol, setSfxVol] = useState(nexusSfx.volume);
  const [quality, setQuality] = useState<'auto' | 'high' | 'performance'>('auto');
  const [cinemaMode, setCinemaMode] = useState(false);
  const [autoTime, setAutoTime] = useState(true);
  const [eventNowMs, setEventNowMs] = useState(() => Date.now());

  const [serverInfo, setServerInfo] = useState<{
    serverId: string;
    region: string;
    status: 'connecting' | 'connected' | 'solo';
  }>({
    serverId: 'Solo',
    region: 'Local',
    status: user && game.id !== 'studio_preview' ? 'connecting' : 'solo',
  });

  const [hud, setHud] = useState<WorldHudState>({
    hp: 100,
    score: 0,
    timerSec: 0,
    speedKmh: 0,
    lap: 1,
    maxLaps: 3,
    tycoonCash: 100,
    backpack: 0,
    backpackMax: 10,
    objectiveText: 'Loading world...',
    victory: false,
    timeOfDay: 16,
    weather: 'clear',
    interactivePrompt: null,
    cameraMode: 'third_person',
    fov: 60,
    isIndoor: false,
    isDrivingCruiser: false,
    isSitting: false,
    rainMistIntensity: 0,
    activeEvent: null,
  });

  const [remotePlayersCount, setRemotePlayersCount] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [showInviteMenu, setShowInviteMenu] = useState(false);
  const [inviteToast, setInviteToast] = useState('');
  const [respawnBanner, setRespawnBanner] = useState('');

  useEffect(() => {
    if (game.id !== 'studio_preview') {
      apiRequest(`/api/games/${game.id}/play`, { method: 'POST' }).catch(() => {});
    }
  }, [game.id]);

  useEffect(() => {
    runtimeRef.current?.setPaused(pauseOpen || confirmExitOpen);
  }, [pauseOpen, confirmExitOpen]);

  useEffect(() => {
    if (!hud.activeEvent) return;
    const t = window.setInterval(() => setEventNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hud.activeEvent?.id]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const avatarCfg = user?.avatar_config || {
      skinTone: '#E8B89A',
      hairStyle: 'spiky',
      hairColor: '#1E293B',
      torsoColor: '#0EA5E9',
      shirtStyle: 'tactical',
      legsColor: '#1E293B',
      shoeColor: '#F8FAFC',
      accessory: 'none',
    };

    const scheduleMemorySave = (memory: WorldMemoryData) => {
      if (!user || game.id === 'studio_preview') return;
      if (memoryTimerRef.current) {
        window.clearTimeout(memoryTimerRef.current);
      }
      memoryTimerRef.current = window.setTimeout(() => {
        apiRequest(`/api/worlds/${game.id}/memory`, {
          method: 'PUT',
          body: JSON.stringify({ memory }),
        }).catch(() => {});
      }, 1100);
    };

    const runtime = new NexusWorldRuntime({
      container: el,
      game,
      avatarConfig: avatarCfg,
      onHudUpdate: (nextHud) => {
        setHud(nextHud);
        setFov(nextHud.fov);
      },
      onRespawnNotice: (reason) => {
        setRespawnBanner(reason);
        window.setTimeout(() => setRespawnBanner(''), 2200);
      },
      onMoveEmit: (position, rotationY, animState, respawn) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'player:move',
              position,
              rotationY,
              animState,
              respawn,
            })
          );
        }
      },
      onWorldInteract: (propId, state) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'world:interact',
              propId,
              state,
            })
          );
        }
      },
      onWorldEventClaim: (eventId, nodeId) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'world:event_claim',
              eventId,
              nodeId,
            })
          );
        }
      },
      onMemorySave: scheduleMemorySave,
      onMilestoneReach: (scoreDelta, timeMs, tycoonCash, claimReward) => {
        if (user && game.id !== 'studio_preview') {
          apiRequest<{ credits: number; awardedCredits: number }>(
            `/api/games/${game.id}/progress`,
            {
              method: 'POST',
              body: JSON.stringify({
                scoreDelta,
                timeMs,
                tycoonCash,
                claimMilestoneReward: claimReward,
              }),
            }
          )
            .then((res) => {
              onCreditsUpdated(res.credits);
              if (res.awardedCredits > 0) {
                setChatMessages((prev) => [
                  ...prev.slice(-30),
                  {
                    id: `sys_${Date.now()}`,
                    userId: 'system',
                    username: 'NEXUS',
                    text: `Milestone reward: +${res.awardedCredits} NX credited to your account.`,
                    timestamp: Date.now(),
                    system: true,
                  },
                ]);
              }
            })
            .catch(() => {});
        }
      },
      onFireWeapon: (origin, direction) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: 'combat:fire', origin, direction })
          );
        }
      },
    });
    runtimeRef.current = runtime;

    if (user && game.id !== 'studio_preview') {
      apiRequest<{ memory: WorldMemoryData | null }>(`/api/worlds/${game.id}/memory`)
        .then((res) => {
          if (res.memory) {
            runtime.applyWorldMemory(res.memory);
            if (typeof res.memory.fov === 'number') setFov(res.memory.fov);
            if (res.memory.quality) setQuality(res.memory.quality);
            if (res.memory.cameraMode === 'cinematic') setCinemaMode(true);
          }
        })
        .catch(() => {});
    }

    const loadTimer = window.setTimeout(() => setLoadingScreen(false), 520);

    let ws: WebSocket | null = null;
    if (user && game.id !== 'studio_preview') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getAuthToken();
      const wsUrl = `${proto}//${window.location.host}/ws${
        token ? `?token=${encodeURIComponent(token)}` : ''
      }`;
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        ws?.send(
          JSON.stringify({
            type: 'room:join',
            gameId: game.id,
            serverId: preferredServerId,
          })
        );
      };

      ws.onclose = () => {
        setServerInfo((prev) => ({ ...prev, status: 'solo' }));
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'room:joined') {
            setServerInfo({
              serverId: msg.serverId,
              region: msg.region,
              status: 'connected',
            });
            remoteMapRef.current.clear();
            for (const p of msg.players as RemotePlayerState[]) {
              remoteMapRef.current.set(p.id, p);
            }
            setRemotePlayersCount(remoteMapRef.current.size);
            runtime.syncRemotePlayers(Array.from(remoteMapRef.current.values()));
            if (Array.isArray(msg.chatHistory)) {
              setChatMessages(msg.chatHistory);
            }
            if (msg.worldState) {
              runtime.syncServerAtmosphere(
                msg.worldState.weather,
                msg.worldState.timeOfDay,
                Boolean(msg.worldState.timeLocked)
              );
              setAutoTime(!msg.worldState.timeLocked);
              if (msg.worldState.interactStates) {
                for (const [propId, state] of Object.entries(msg.worldState.interactStates)) {
                  runtime.applySyncedInteractState(propId, Boolean(state));
                }
              }
              if (msg.worldState.activeEvent) {
                runtime.setWorldEvent(msg.worldState.activeEvent);
              }
            }
          } else if (msg.type === 'player:joined') {
            const p = msg.player as RemotePlayerState;
            remoteMapRef.current.set(p.id, p);
            setRemotePlayersCount(remoteMapRef.current.size);
            runtime.syncRemotePlayers(Array.from(remoteMapRef.current.values()));
            setChatMessages((prev) => [
              ...prev.slice(-30),
              {
                id: `join_${Date.now()}_${p.id}`,
                userId: 'system',
                username: 'NEXUS',
                text: `${p.username} joined the server.`,
                timestamp: Date.now(),
                system: true,
              },
            ]);
          } else if (msg.type === 'player:left') {
            remoteMapRef.current.delete(msg.userId);
            setRemotePlayersCount(remoteMapRef.current.size);
            runtime.syncRemotePlayers(Array.from(remoteMapRef.current.values()));
          } else if (msg.type === 'player:moved') {
            const existing = remoteMapRef.current.get(msg.userId);
            if (existing) {
              existing.position = msg.position;
              existing.rotationY = msg.rotationY;
              existing.animState = msg.animState;
              runtime.syncRemotePlayers(Array.from(remoteMapRef.current.values()));
            }
          } else if (msg.type === 'player:reconcile') {
            runtime.applyAuthoritativePosition(msg.position);
          } else if (msg.type === 'world:state_updated') {
            runtime.applySyncedInteractState(msg.propId, Boolean(msg.state));
          } else if (msg.type === 'world:weather_sync') {
            runtime.syncServerAtmosphere(msg.weather, msg.timeOfDay, Boolean(msg.timeLocked));
            setAutoTime(!msg.timeLocked);
          } else if (msg.type === 'world:event_started') {
            runtime.setWorldEvent(msg.event);
            setChatMessages((prev) => [
              ...prev.slice(-30),
              {
                id: `evt_${Date.now()}`,
                userId: 'system',
                username: 'Event',
                text: `${msg.event.title} begun! Reach glowing beacons (+${msg.event.rewardCredits} NX/node).`,
                timestamp: Date.now(),
                system: true,
              },
            ]);
          } else if (msg.type === 'world:event_node_claimed') {
            runtime.markEventNodeClaimed(
              msg.eventId,
              msg.nodeId,
              msg.claimedBy,
              msg.claimedByName
            );
            if (msg.claimedBy === user.id && typeof msg.claimerCredits === 'number') {
              onCreditsUpdated(msg.claimerCredits);
            }
            setChatMessages((prev) => [
              ...prev.slice(-30),
              {
                id: `evtc_${Date.now()}_${msg.nodeId}`,
                userId: 'system',
                username: 'Event',
                text: `${msg.claimedByName} secured a world event beacon (+${msg.rewardCredits || 15} NX).`,
                timestamp: Date.now(),
                system: true,
              },
            ]);
          } else if (msg.type === 'world:event_completed') {
            runtime.setWorldEvent(null);
            setChatMessages((prev) => [
              ...prev.slice(-30),
              {
                id: `evtf_${Date.now()}`,
                userId: 'system',
                username: 'Event',
                text: 'World Event complete! Aether field stabilized.',
                timestamp: Date.now(),
                system: true,
              },
            ]);
          } else if (msg.type === 'chat:message') {
            setChatMessages((prev) => [...prev.slice(-30), msg.message]);
          } else if (msg.type === 'chat:notice' || msg.type === 'error') {
            setChatMessages((prev) => [
              ...prev.slice(-30),
              {
                id: `err_${Date.now()}`,
                userId: 'system',
                username: 'Safety',
                text: msg.message,
                timestamp: Date.now(),
                system: true,
              },
            ]);
          } else if (msg.type === 'combat:projectile') {
            if (msg.shooterId !== user.id) {
              runtime.spawnRemoteProjectile(msg.origin, msg.direction);
            }
          } else if (msg.type === 'combat:hit') {
            if (msg.targetId === user.id) {
              runtime.applyLocalDamage(msg.targetHp);
            }
          } else if (msg.type === 'combat:eliminated') {
            setChatMessages((prev) => [
              ...prev.slice(-30),
              {
                id: `elim_${Date.now()}`,
                userId: 'system',
                username: 'Arena',
                text: `${msg.eliminatorName} eliminated ${msg.targetName}!`,
                timestamp: Date.now(),
                system: true,
              },
            ]);
          } else if (msg.type === 'player:respawned') {
            if (msg.userId === user.id) {
              runtime.applyAuthoritativePosition(msg.position);
              runtime.applyLocalDamage(100);
            }
          }
        } catch {
          // ignore malformed packet
        }
      };
    }

    const onKeyGlobal = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === 'h' || e.key === 'H') setHudHidden((v) => !v);
      if (e.key === 'Escape') {
        setPauseOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyGlobal);

    return () => {
      clearTimeout(loadTimer);
      if (memoryTimerRef.current) clearTimeout(memoryTimerRef.current);
      window.removeEventListener('keydown', onKeyGlobal);
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'room:leave' }));
        }
        ws.close();
      }
      runtime.dispose();
    };
  }, [game.id, preferredServerId]);

  function broadcastAtmosphere(weather: WeatherMode, timeOfDay: number, timeLocked: boolean) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'world:weather',
          weather,
          timeOfDay,
          timeLocked,
        })
      );
    }
  }

  function sendChat(e: FormEvent) {
    e.preventDefault();
    if (!chatInput.trim() || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'chat:send', text: chatInput.trim() }));
    setChatInput('');
  }

  function inviteFriend(friendId: string, username: string) {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'invite:friend', friendUserId: friendId }));
    setInviteToast(`Invite sent to ${username}`);
    setShowInviteMenu(false);
    setTimeout(() => setInviteToast(''), 2500);
  }

  const onlineFriends = friends.filter((f) => f.status === 'friend' && f.online);
  const activeEventRemainingSec = hud.activeEvent
    ? Math.max(0, Math.ceil((hud.activeEvent.expiresAt - eventNowMs) / 1000))
    : 0;
  const activeEventNodesLeft = hud.activeEvent
    ? hud.activeEvent.nodes.filter((n) => !n.claimedBy).length
    : 0;

  return (
    <div className="fixed inset-0 z-40 bg-[#090717] overflow-hidden select-none">
      {/* 3D WebGL Canvas Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Rain Mist & Window Condensation Edge Overlay (No backdrop-blur over WebGL) */}
      {hud.rainMistIntensity > 0.05 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[5] transition-opacity duration-700"
          style={{
            opacity: Math.min(0.65, hud.rainMistIntensity * 0.72),
            background:
              'radial-gradient(circle at 50% 50%, rgba(148,163,184,0) 58%, rgba(125,211,252,0.14) 88%, rgba(56,189,248,0.22) 100%)',
          }}
        />
      )}

      {/* Animated Loading Screen */}
      {loadingScreen && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-[#090717]">
          <div className="h-11 w-11 rounded-xl border-2 border-cyan-500 border-t-transparent animate-spin" />
          <h2 className="mt-5 font-display text-2xl font-bold text-white">{game.title}</h2>
          <p className="mt-1 text-xs text-slate-400">
            Initializing 3D environment &amp; multiplayer sync...
          </p>
        </div>
      )}

      {/* Top HUD Bar */}
      {!hudHidden && (
        <div className="absolute top-4 left-4 right-4 z-10 flex items-start justify-between gap-4 pointer-events-none">
          <div className="flex items-center gap-3 pointer-events-auto rounded-xl border border-white/10 bg-[#090717]/90 px-3.5 py-2.5">
            <button
              type="button"
              onClick={() => setConfirmExitOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Exit</span>
            </button>
            <div>
              <h1 className="font-display text-sm font-bold text-white leading-tight">
                {game.title}
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>{game.category}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Wifi
                    className={`h-3 w-3 ${
                      serverInfo.status === 'connected'
                        ? 'text-emerald-400'
                        : serverInfo.status === 'connecting'
                          ? 'text-amber-400'
                          : 'text-slate-400'
                    }`}
                  />
                  {serverInfo.status === 'connected'
                    ? `${serverInfo.region} (${serverInfo.serverId})`
                    : serverInfo.status === 'connecting'
                      ? 'Connecting...'
                      : 'Solo Session'}
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-cyan-300 font-mono">
                  <Users className="h-3 w-3" />
                  {remotePlayersCount + 1}
                </span>
                {hud.isIndoor && (
                  <>
                    <span>·</span>
                    <span className="text-amber-300 font-medium">Indoor</span>
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => runtimeRef.current?.cycleCameraMode()}
              title="Cycle Camera Mode (V)"
              aria-label="Cycle Camera Mode"
              className="ml-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-[11px] font-semibold text-slate-200 hover:bg-white/15 hover:text-white flex items-center gap-1.5"
            >
              <Camera className="h-3.5 w-3.5 text-cyan-400" />
              <span className="hidden sm:inline">
                {CAMERA_MODE_LABELS.find((c) => c.mode === hud.cameraMode)?.label ?? 'Camera'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPauseOpen(true)}
              title="Pause & Settings (Esc)"
              aria-label="Pause and Settings"
              className="rounded-lg border border-white/10 bg-white/5 p-2 text-slate-200 hover:bg-white/15 hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>

          {/* Right Gameplay Telemetry */}
          <div className="flex items-center gap-2 pointer-events-auto">
            <div className="rounded-xl border border-white/10 bg-[#090717]/90 px-4 py-2 text-right">
              <p className="text-[11px] text-slate-400">
                {game.scene_config.mode === 'Racing'
                  ? `Lap ${hud.lap}/${hud.maxLaps}`
                  : hud.isDrivingCruiser
                    ? 'Cruiser'
                    : game.scene_config.mode === 'Tycoon'
                      ? 'Tycoon Cash'
                      : 'Score'}
              </p>
              <p className="font-mono text-lg font-bold text-cyan-400 tabular-nums">
                {game.scene_config.mode === 'Racing' || hud.isDrivingCruiser
                  ? `${hud.speedKmh} KM/H`
                  : game.scene_config.mode === 'Tycoon'
                    ? `$${hud.tycoonCash}`
                    : hud.score}
              </p>
            </div>

            {(game.scene_config.mode === 'Battle Arena' || game.scene_config.mode === 'Survival') && (
              <div className="rounded-xl border border-white/10 bg-[#090717]/90 px-4 py-2 text-right">
                <p className="text-[11px] text-slate-400">Health</p>
                <p className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                  {Math.round(hud.hp)}%
                </p>
              </div>
            )}

            <div className="rounded-xl border border-white/10 bg-[#090717]/90 px-4 py-2 text-right">
              <p className="text-[11px] text-slate-400">Time</p>
              <p className="font-mono text-lg font-bold text-white tabular-nums">
                {hud.timerSec.toFixed(1)}s
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Objective Banner, World Event Banner, Interactive Prompt & Respawn Notice */}
      {!hudHidden && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 pointer-events-none">
          <div className="rounded-lg border border-white/10 bg-[#090717]/90 px-4 py-1.5 text-xs font-medium text-slate-200 flex items-center gap-3">
            <span>{hud.objectiveText}</span>
            <span className="text-slate-500">|</span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-300">
              {hud.timeOfDay >= 6 && hud.timeOfDay < 19 ? (
                <Sun className="h-3 w-3" />
              ) : (
                <Moon className="h-3 w-3 text-sky-300" />
              )}
              {String(Math.floor(hud.timeOfDay)).padStart(2, '0')}:
              {String(Math.floor((hud.timeOfDay % 1) * 60)).padStart(2, '0')}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] capitalize text-sky-300">
              <CloudRain className="h-3 w-3" />
              {hud.weather.replace('_', ' ')}
            </span>
          </div>

          {hud.activeEvent && (
            <div className="animate-panel-enter rounded-lg border border-amber-400/40 bg-[#18130B]/95 px-4 py-1.5 text-xs font-medium text-amber-200 flex items-center gap-2.5">
              <Zap className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span className="font-semibold text-white">{hud.activeEvent.title}</span>
              <span className="text-amber-300 font-mono">
                {activeEventNodesLeft}/{hud.activeEvent.nodes.length} nodes · {activeEventRemainingSec}s
              </span>
            </div>
          )}

          {hud.interactivePrompt && (
            <div className="animate-panel-enter rounded-lg border border-cyan-500/50 bg-[#0D1A26] px-4 py-1.5 text-xs font-semibold text-cyan-200">
              {hud.interactivePrompt}
            </div>
          )}
          {respawnBanner && (
            <div className="animate-panel-enter rounded-lg border border-amber-500/40 bg-[#1B150E] px-3.5 py-1 text-xs font-semibold text-amber-300">
              {respawnBanner}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left Multiplayer Chat & Social */}
      {!hudHidden && (
        <div className="absolute bottom-4 left-4 z-10 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-white/10 bg-[#090717]/90 p-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-2">
            <span className="text-xs font-semibold text-slate-200">Server Chat</span>
            <div className="flex items-center gap-1.5">
              {user && (
                <button
                  type="button"
                  onClick={() => setShowInviteMenu((v) => !v)}
                  className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] font-medium text-cyan-300 hover:bg-white/20"
                >
                  <UserPlus className="h-3 w-3" />
                  <span>Invite</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => runtimeRef.current?.triggerEmoteWave()}
                className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/20"
              >
                <Hand className="h-3 w-3" />
                <span>Wave</span>
              </button>
              {game.scene_config.mode === 'Battle Arena' && (
                <button
                  type="button"
                  onClick={() => runtimeRef.current?.firePlasma()}
                  className="flex items-center gap-1 rounded bg-red-500/20 px-2 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/30"
                >
                  <Crosshair className="h-3 w-3" />
                  <span>Fire</span>
                </button>
              )}
            </div>
          </div>

          {showInviteMenu && (
            <div className="animate-panel-enter mb-2 rounded-lg border border-white/10 bg-[#120E24] p-2 space-y-1">
              <p className="text-[11px] font-semibold text-slate-300">Invite Online Friends</p>
              {onlineFriends.length === 0 ? (
                <p className="text-[11px] text-slate-400">No friends currently online.</p>
              ) : (
                onlineFriends.map((f) => (
                  <button
                    key={f.user_id}
                    type="button"
                    onClick={() => inviteFriend(f.user_id, f.username)}
                    className="w-full text-left px-2 py-1 rounded text-xs text-cyan-300 hover:bg-white/5"
                  >
                    + Invite {f.username}
                  </button>
                ))
              )}
            </div>
          )}

          {inviteToast && <div className="mb-2 text-[11px] text-emerald-400">{inviteToast}</div>}

          <div className="h-28 overflow-y-auto space-y-1 text-xs mb-2 pr-1">
            {chatMessages.length === 0 ? (
              <p className="text-slate-500 text-[11px]">
                {user
                  ? 'Connected to room chat. Child-safety filter active.'
                  : 'Sign in to chat and sync with multiplayer players.'}
              </p>
            ) : (
              chatMessages.map((m) => (
                <div key={m.id} className={m.system ? 'text-amber-300' : 'text-slate-200'}>
                  <span className="font-semibold text-cyan-400">{m.username}: </span>
                  <span>{m.text}</span>
                </div>
              ))
            )}
          </div>

          <form onSubmit={sendChat} className="flex gap-1.5">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              disabled={!user || serverInfo.status !== 'connected'}
              placeholder={user ? 'Type a message...' : 'Sign in to chat'}
              className="flex-1 rounded-lg border border-white/10 bg-[#120E24] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!user || serverInfo.status !== 'connected'}
              aria-label="Send message"
              className="rounded-lg bg-cyan-500 px-2.5 py-1.5 text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}

      {/* Bottom-Right HUD Toggle & Controls Guide */}
      <div className="absolute bottom-4 right-4 z-10 flex items-center gap-2">
        {!hudHidden && (
          <div className="hidden md:block rounded-lg border border-white/10 bg-[#090717]/90 px-3 py-1.5 text-[11px] text-slate-300">
            WASD Move · Space Jump · E Interact · V Camera · Drag Look · Esc Pause · H HUD
          </div>
        )}
        <button
          type="button"
          onClick={() => setHudHidden((v) => !v)}
          className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090717]/90 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          {hudHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          <span>{hudHidden ? 'Show HUD' : 'Hide HUD'}</span>
        </button>
      </div>

      {/* Pause & Settings Menu */}
      {pauseOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="animate-modal-enter w-full max-w-md max-h-[90vh] overflow-y-auto rounded-xl border border-white/10 bg-[#120E24] p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h2 className="font-display text-xl font-bold text-white">World Settings</h2>
                <p className="text-xs text-slate-400">{game.title} · Paused</p>
              </div>
              <button
                type="button"
                onClick={() => setPauseOpen(false)}
                className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Resume</span>
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1.5">
                  Camera Perspective (Shortcut: V)
                </label>
                <div className="grid grid-cols-5 gap-1.5">
                  {CAMERA_MODE_LABELS.map((item) => (
                    <button
                      key={item.mode}
                      type="button"
                      onClick={() => {
                        runtimeRef.current?.setCameraMode(item.mode);
                        setCinemaMode(item.mode === 'cinematic');
                      }}
                      className={`rounded-lg border py-1.5 text-[11px] font-semibold ${
                        hud.cameraMode === item.mode
                          ? 'border-cyan-500 bg-cyan-500/15 text-white'
                          : 'border-white/10 bg-[#090717] text-slate-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between text-slate-300 font-medium mb-1.5">
                    <span>Sensitivity</span>
                    <span className="font-mono text-cyan-400">{Math.round(camSens * 1000)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.002}
                    max={0.014}
                    step={0.001}
                    value={camSens}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setCamSens(v);
                      runtimeRef.current?.setCameraSensitivity(v);
                    }}
                    className="w-full accent-cyan-500"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-300 font-medium mb-1.5">
                    <span>Field of View</span>
                    <span className="font-mono text-cyan-400">{fov}°</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={95}
                    step={1}
                    value={fov}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setFov(v);
                      runtimeRef.current?.setFov(v);
                    }}
                    className="w-full accent-cyan-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-slate-300 font-medium mb-1.5">
                  <span>Spatial &amp; Acoustic Audio</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !sfxMuted;
                      setSfxMuted(next);
                      nexusSfx.muted = next;
                    }}
                    className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/20"
                  >
                    {sfxMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    <span>{sfxMuted ? 'Muted' : 'Active'}</span>
                  </button>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={sfxVol}
                  disabled={sfxMuted}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setSfxVol(v);
                    nexusSfx.volume = v;
                  }}
                  className="w-full accent-cyan-500 disabled:opacity-40"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1.5">
                  3D Graphics Quality &amp; Cinema Framing
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['auto', 'high', 'performance'] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setQuality(q);
                        runtimeRef.current?.setQualityMode(q);
                      }}
                      className={`rounded-lg border py-2 font-semibold capitalize ${
                        quality === q
                          ? 'border-cyan-500 bg-cyan-500/15 text-white'
                          : 'border-white/10 bg-[#090717] text-slate-400 hover:text-white'
                      }`}
                    >
                      {q}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !cinemaMode;
                      setCinemaMode(next);
                      runtimeRef.current?.setCinemaMode(next);
                    }}
                    className={`flex items-center justify-center gap-1 rounded-lg border py-2 font-semibold ${
                      cinemaMode
                        ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                        : 'border-white/10 bg-[#090717] text-slate-400 hover:text-white'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Cinema</span>
                  </button>
                </div>
              </div>

              <div className="border-t border-white/10 pt-3 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-slate-300 font-medium mb-1.5">
                    <span>Astronomical Time (Room Synced)</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-amber-300">
                        {String(Math.floor(hud.timeOfDay)).padStart(2, '0')}:
                        {String(Math.floor((hud.timeOfDay % 1) * 60)).padStart(2, '0')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !autoTime;
                          setAutoTime(next);
                          runtimeRef.current?.setAutoTimeCycle(next);
                          broadcastAtmosphere(hud.weather, hud.timeOfDay, !next);
                        }}
                        className="rounded bg-white/10 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-white/20"
                      >
                        {autoTime ? 'Auto' : 'Locked'}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={23.9}
                    step={0.1}
                    value={hud.timeOfDay}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setAutoTime(false);
                      runtimeRef.current?.setTimeOfDay(v);
                      setHud((prev) => ({ ...prev, timeOfDay: v }));
                      broadcastAtmosphere(hud.weather, v, true);
                    }}
                    className="w-full accent-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-medium mb-1.5">
                    Dynamic Weather Simulation (Room Synced)
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        ['clear', 'Clear'],
                        ['overcast', 'Overcast'],
                        ['rain', 'Rain'],
                        ['thunderstorm', 'Storm'],
                        ['fog', 'Fog'],
                        ['heavy_rain', 'Downpour'],
                        ['snow', 'Snow'],
                      ] as Array<[WeatherMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          runtimeRef.current?.setWeatherMode(mode);
                          setHud((prev) => ({ ...prev, weather: mode }));
                          broadcastAtmosphere(mode, hud.timeOfDay, !autoTime);
                        }}
                        className={`rounded-lg border py-1.5 text-[11px] font-semibold ${
                          hud.weather === mode
                            ? 'border-cyan-500 bg-cyan-500/15 text-white'
                            : 'border-white/10 bg-[#090717] text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={() => setConfirmExitOpen(true)}
                className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
              >
                Leave World
              </button>
              <button
                type="button"
                onClick={() => setPauseOpen(false)}
                className="rounded-lg border border-white/15 bg-[#090717] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/5"
              >
                Close Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exit World Confirmation Dialog */}
      <ConfirmDialog
        open={confirmExitOpen}
        title="Leave this 3D world?"
        description="Your earned Nexus Credits, world memory discoveries, and milestone progress are saved, and you will disconnect from the current multiplayer room."
        confirmLabel="Leave World"
        cancelLabel="Stay in Game"
        destructive
        onConfirm={() => {
          setConfirmExitOpen(false);
          onExit();
        }}
        onCancel={() => setConfirmExitOpen(false)}
      />
    </div>
  );
}

