import type { RoomPlayer } from '../types';
import type { ChessBotProfile, InfinitMatchConfig } from '../types/chess';

export interface MultiplayerMatchContext {
  roomCode: string;
  myUserId: string;
  mySlot: 1 | 2;
  matchSeed: number;
  timeControlId?: string;
  rated?: boolean;
  opponent: RoomPlayer | null;
  latestState?: unknown;
  sendGameEvent: (event: unknown) => void;
  subscribeGameEvents: (fn: (fromUserId: string, slot: 1 | 2, event: unknown) => void) => () => void;
  sendStateSnapshot: (state: unknown) => void;
  reportScore: (score: number, finished?: boolean) => void;
  reportMatchResult: (outcome: 'win' | 'loss' | 'draw') => void;
  requestRematch: () => void;
  chessMove: (move: { fr: number; fc: number; tr: number; tc: number; promo?: 'q' | 'r' | 'b' | 'n' }) => void;
  chessResign: () => void;
  chessOfferDraw: () => void;
  chessRespondDraw: (accept: boolean) => void;
}

export interface PlayableGameProps {
  onScoreSubmit?: (score: number, timeMs?: number) => void;
  multiplayer?: MultiplayerMatchContext | null;
  paused?: boolean;
  onTogglePause?: () => void;
  defaultTimeControlId?: string;
  selectedBot?: ChessBotProfile | null;
  defaultPlayerColor?: 'w' | 'b';
  defaultPlayMode?: 'ai' | 'local';
  autoStartBot?: boolean;
  isAuthed?: boolean;
  onOpenCustomize?: () => void;
  onOpenBots?: () => void;
  onOpenCustomBoard?: () => void;
  onAnalyzePgn?: (pgn: string, title?: string) => void;
  onOpenInfinitAnalysis?: (pgnOrFen: string, title?: string) => void;
  onSwitchToMultiplayer?: () => void;
  initialFen?: string | null;
  isExperimental?: boolean;
  customSetupLabel?: string | null;
  voidFocusMode?: boolean;
  infinitConfig?: InfinitMatchConfig | null;
  onSelectBot?: (bot: ChessBotProfile | null) => void;
}
