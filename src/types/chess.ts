export type BoardThemeId =
  | 'classic_brown'
  | 'tournament_green'
  | 'ocean_blue'
  | 'purple_void'
  | 'midnight_black'
  | 'marble'
  | 'wooden'
  | 'glass'
  | 'metallic'
  | 'minimal_white'
  | 'custom';

export type PieceSetId =
  | 'classic_staunton'
  | 'modern'
  | 'minimal'
  | 'wooden'
  | 'glass'
  | 'metallic'
  | 'three_d'
  | 'artistic';

export type BoardBackgroundId =
  | 'void_obsidian'
  | 'midnight_slate'
  | 'warm_mahogany'
  | 'emerald_felt'
  | 'minimal_dark'
  | 'custom';

export type CoordinatesMode = 'inside' | 'outside' | 'none';
export type LegalIndicatorStyle = 'dots' | 'rings' | 'subtle' | 'none';
export type BoardOrientationPref = 'auto' | 'white' | 'black';

export interface ChessCustomizationConfig {
  boardTheme: BoardThemeId;
  pieceSet: PieceSetId;
  boardBackground: BoardBackgroundId;
  customBoardBgColor: string;
  customLightSquare: string;
  customDarkSquare: string;
  customLastMoveColor: string;
  pieceSize: number; // 64 to 92
  coordinates: CoordinatesMode;
  lastMoveHighlight: boolean;
  legalMoveIndicators: LegalIndicatorStyle;
  checkHighlight: boolean;
  moveAnimations: boolean;
  soundEffects: boolean;
  captureEffects: boolean;
  boardOrientation: BoardOrientationPref;
}

export const DEFAULT_CHESS_CUSTOMIZATION: ChessCustomizationConfig = {
  boardTheme: 'purple_void',
  pieceSet: 'classic_staunton',
  boardBackground: 'void_obsidian',
  customBoardBgColor: '#0E101A',
  customLightSquare: '#E6DFCE',
  customDarkSquare: '#6E52A8',
  customLastMoveColor: '#FACC15',
  pieceSize: 80,
  coordinates: 'inside',
  lastMoveHighlight: true,
  legalMoveIndicators: 'dots',
  checkHighlight: true,
  moveAnimations: true,
  soundEffects: true,
  captureEffects: true,
  boardOrientation: 'auto',
};

import {
  CHESS_TIME_CONTROLS,
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  getTimeControlPreset,
  type ChessTimeCategory,
  type TimeControlPreset,
} from '../../shared/chessRules';

export type { ChessTimeCategory, TimeControlPreset };
export { TIMED_CHESS_CONTROLS, NO_TIME_CONTROL, getTimeControlPreset };
export const TIME_CONTROLS: TimeControlPreset[] = CHESS_TIME_CONTROLS;

export type BotDifficultyTier =
  | 'Beginner'
  | 'Casual'
  | 'Intermediate'
  | 'Advanced'
  | 'Expert'
  | 'Master'
  | 'Grandmaster'
  | 'Elite'
  | 'FINAL BOSS'
  | 'ULTIMATE';

export type BotPlayStyle =
  | 'Casual'
  | 'Aggressive'
  | 'Tactical'
  | 'Positional'
  | 'Gambiteer'
  | 'Endgame Specialist'
  | 'Solid'
  | 'Hypermodern'
  | 'Omniscient';

export interface ChessBotProfile {
  id: string;
  name: string;
  title?: string;
  classification?: string;
  subtitle?: string;
  rating: number;
  tier: BotDifficultyTier;
  style: BotPlayStyle;
  personality: string;
  difficultySummary?: string;
  avatarAccent: string;
  avatarSecondary: string;
  avatarMotif: 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king' | 'crown' | 'void';
  avatarImage?: string;
  isFinalBoss?: boolean;
  isInfinit?: boolean;
  isUnrated?: boolean;
  skillLevel: number; // 0..20 Stockfish Skill Level
  limitStrengthElo: number; // 400..3500 target calibrated Elo
  moveTimeMs: number;
  maxDepth: number;
  blunderRate: number; // 0..0.45 calibrated imperfection for sub-1320 bots
  contempt: number;
  preferredOpenings: string[]; // UCI sequences
}

export interface InfinitMatchConfig {
  thinkTimeMs: number;
  maxDepth: number; // 0 = depth unrestricted (time-bounded)
  threads: number;
  hashMb: number;
  multiPv: number;
  takebacksEnabled: boolean;
}

export interface InfinitCapabilities {
  engineName: string;
  binaryVariant: 'multithreaded-full-nnue' | 'lite-single';
  nnueFiles: string[];
  cpuCores: number;
  totalMemoryMb: number;
  freeMemoryMb: number;
  safeMaxThreads: number;
  recommendedThreads: number;
  safeMaxHashMb: number;
  recommendedHashMb: number;
  supportsMultithreading: boolean;
  supportsWdl: boolean;
}

export interface InfinitPvLine {
  multipv: number;
  depth: number;
  seldepth: number;
  scoreCp: number | null;
  mateIn: number | null;
  wdl: { white: number; draw: number; black: number } | null;
  nodes: number;
  nps: number;
  hashfull: number;
  timeMs: number;
  pvUci: string[];
  pvSan: string[];
  bestMoveUci: string;
}

export interface InfinitSearchSnapshot {
  searchId: string;
  fen: string;
  depth: number;
  seldepth: number;
  nodes: number;
  nps: number;
  hashfull: number;
  thinkingTimeMs: number;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  scoreCp: number | null;
  mateIn: number | null;
  wdl: { white: number; draw: number; black: number } | null;
  lines: InfinitPvLine[];
  engineConfig: {
    engineName: string;
    threads: number;
    hashMb: number;
    nnueFiles: string[];
    skillLevel: number;
    limitStrength: boolean;
  };
  cancelled: boolean;
  source?: 'server-infinit' | 'local-fallback';
}

export interface InfinitAiExplanation {
  summary: string;
  tacticalThemes: string[];
  strategicPlans: string[];
  candidateComparison: string;
  model: string;
  generatedAt: string;
}

export interface ChessRatingsSummary {
  bullet: number;
  blitz: number;
  rapid: number;
  classical: number;
  puzzle_rating: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  puzzle_streak: number;
  best_puzzle_streak: number;
}

export interface StoredChessGameSummary {
  id: string;
  mode: 'online' | 'bot' | 'local' | 'custom' | 'experimental';
  time_control: string;
  rated: boolean;
  white_user_id: string | null;
  white_name: string;
  white_rating: number;
  black_user_id: string | null;
  black_name: string;
  black_rating: number;
  bot_id: string | null;
  result: string;
  termination: string;
  winner_color: 'w' | 'b' | null;
  white_delta: number;
  black_delta: number;
  initial_fen?: string | null;
  final_fen: string;
  is_saved?: number | boolean;
  pgn: string;
  duration_ms: number;
  created_at: string;
}

export interface CustomPositionRecord {
  id: string;
  name: string;
  fen: string;
  mode: 'standard' | 'experimental';
  created_at: string;
  updated_at: string;
}

export interface BotVictoryRecord {
  bot_id: string;
  wins: number;
  losses: number;
  draws: number;
  fastest_win_moves: number | null;
  best_time_ms: number | null;
  first_beaten_at: string | null;
  last_played_at: string;
}

export interface ChessProgressionSummary {
  ratings: ChessRatingsSummary;
  botRecords: BotVictoryRecord[];
  recentGames: StoredChessGameSummary[];
  customPositionsCount: number;
  savedGamesCount: number;
}

export type BrawlEmotion =
  | 'confident'
  | 'amused'
  | 'frustrated'
  | 'excited'
  | 'provocative'
  | 'calm'
  | 'guarded'
  | 'decisive'
  | 'respectful';

export type BrawlVoiceHierarchy =
  | 'beginner'
  | 'intermediate'
  | 'advanced'
  | 'grandmaster'
  | 'infinit';

export type GeminiVoiceName =
  | 'Puck'
  | 'Charon'
  | 'Kore'
  | 'Fenrir'
  | 'Zephyr'
  | 'Orus'
  | 'Leda'
  | 'Aoede';

export interface BrawlCharacterIdentity {
  botId: string;
  voiceHierarchy: BrawlVoiceHierarchy;
  prebuiltVoiceName: GeminiVoiceName;
  ttsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  archetype: string;
  personalityDirective: string;
  immutableVoiceStyle: string;
  speechCadence: string;
  chimeBaseHz: number;
  chimeTimbre: OscillatorType;
  speakingFrequencyBias: 'bright' | 'balanced' | 'deep' | 'bass' | 'synthetic';
  talkativeness: number; // 0.35 (INFINT minimal) .. 0.92 (Rookie chatty)
}

export interface BrawlChatMessage {
  id: string;
  speakerColor: 'w' | 'b';
  speakerBotId: string;
  speakerName: string;
  text: string;
  emotion: BrawlEmotion;
  deliveryDirection: string;
  ply: number;
  moveSan: string | null;
  voiceAudioUrl?: string | null;
  ttsError?: string | null;
  createdAt: string;
}

export interface BrawlCommentaryEntry {
  id: string;
  ply: number;
  moveSan: string;
  headline: string;
  commentary: string;
  verifiedEvalLabel: string;
  eventTags: string[];
  model: string;
  createdAt: string;
}

export interface BrawlAudioSettings {
  masterVolume: number; // 0..1
  voicesVolume: number; // 0..1
  sfxVolume: number; // 0..1
  ambienceVolume: number; // 0..1
  muted: boolean;
  voicesEnabled: boolean;
  chatEnabled: boolean;
  subtitlesEnabled: boolean;
  liveCommentaryEnabled: boolean;
  ambienceEnabled: boolean;
  muteWhiteVoice: boolean;
  muteBlackVoice: boolean;
}

export interface BrawlSideConfig {
  bot: ChessBotProfile;
  thinkTimeMs: number;
  maxDepth: number; // 0 = bot default / unrestricted
  bookDelayMs?: number;
  threads?: number;
  hashMb?: number;
}

export type BrawlTournamentFormat = 'duel' | 'round_robin' | 'knockout';
export type BrawlTournamentSize = 2 | 4 | 8;

export interface BrawlTournamentMatch {
  id: string;
  round: number;
  roundLabel: string;
  bracketIndex: number;
  whiteBotId: string | null;
  blackBotId: string | null;
  status: 'pending' | 'active' | 'completed' | 'bye';
  winnerBotId: string | null;
  resultText: string | null;
  whiteScore?: number;
  blackScore?: number;
  gamesPlayed: number;
  bestOf: number;
  pgn?: string;
}

export interface BrawlTournamentStanding {
  botId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
}

export interface BrawlCompletedGameRecord {
  id: string;
  whiteBotId: string;
  blackBotId: string;
  whiteName: string;
  blackName: string;
  result: string;
  termination: string;
  movesCount: number;
  pgn: string;
  initialFen: string;
  durationMs: number;
  tournamentMatchId?: string;
  createdAt: string;
}


