import type { RoomPlayer } from '../types';

export interface MultiplayerMatchContext {
  roomCode: string;
  myUserId: string;
  mySlot: 1 | 2;
  matchSeed: number;
  opponent: RoomPlayer | null;
  latestState?: unknown;
  sendGameEvent: (event: unknown) => void;
  subscribeGameEvents: (fn: (fromUserId: string, slot: 1 | 2, event: unknown) => void) => () => void;
  sendStateSnapshot: (state: unknown) => void;
  reportScore: (score: number, finished?: boolean) => void;
  reportMatchResult: (outcome: 'win' | 'loss' | 'draw') => void;
  requestRematch: () => void;
}

export interface PlayableGameProps {
  onScoreSubmit?: (score: number, timeMs?: number) => void;
  multiplayer?: MultiplayerMatchContext | null;
  paused?: boolean;
  onTogglePause?: () => void;
}
