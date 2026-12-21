import type { Color, Move, PieceType, PromoType } from '../../shared/chessRules';

export type BrawlPersonality =
  | 'balanced'
  | 'aggressive'
  | 'defensive'
  | 'positional'
  | 'tactical'
  | 'endgame_specialist';

export type BrawlTimeControlClass =
  | 'classical'
  | 'rapid'
  | 'blitz'
  | 'bullet'
  | 'ultrabullet';

export type BrawlHighlightMode =
  | 'none'
  | 'which_piece'
  | 'hint'
  | 'best_move'
  | 'analysis';

export type BrawlWhichPlay = Color; // Strictly 'w' (WHITE) or 'b' (BLACK)

export type BrawlSideSelection = 'white' | 'black' | 'both';

export type BrawlAutoPlayStatus = 'idle' | 'running' | 'paused' | 'stopped';

export type BrawlLifecycleState =
  | 'DISABLED'
  | 'ACTIVE'
  | 'SCANNING'
  | 'ANALYZING'
  | 'MINIMIZED'
  | 'PAUSED';

export type BrawlBoardContext =
  | 'analysis'
  | 'bot_game'
  | 'practice'
  | 'puzzle'
  | 'puzzles'
  | 'openings'
  | 'custom_lab'
  | 'pvp_live'
  | 'sandbox';

export type BrawlPlatformKind =
  | 'nexus'
  | 'chesscom'
  | 'lichess'
  | 'facebook'
  | 'embedded_dom'
  | 'universal_screen'
  | 'web';

export type BrawlScanPhase =
  | 'idle'
  | 'scanning'
  | 'ready'
  | 'not_found'
  | 'uncertain'
  | 'locked_pvp';

export interface BrawlPermissionState {
  screenReadingGranted: boolean;
  screenCaptureGranted: boolean;
  overlayDisplayGranted: boolean;
  grantedAt: number | null;
}

export interface BrawlOverlayConfig {
  enabled: boolean;
  opacity: number; // 0.2 - 1.0
  brightness: number; // 0.6 - 1.6
  purpleIntensity: number; // 0.3 - 1.5
  animationSpeed: number; // 0.5 - 2.0
  showArrow: boolean;
}

export interface BrawlSettings {
  sessionId: string;
  updatedAt: number;
  active: boolean;
  panelOpen: boolean;
  scanningEnabled: boolean;
  whichPlay: BrawlWhichPlay;
  timeLoopMs: number;
  responseDelayMs: number;
  buttonPos: { x: number; y: number } | null;
  panelPos: { x: number; y: number } | null;
  selectedBotId: string;
  personality: BrawlPersonality;
  difficultyEloOverride: number | null;
  timeControlClass: BrawlTimeControlClass;
  responseBudgetMs: number;
  customBudgetMs: number;
  highlightMode: BrawlHighlightMode;
  sideSelection: BrawlSideSelection | null;
  autoPlayStatus: BrawlAutoPlayStatus;
  autoDetectBoard: boolean;
  autoSync: boolean;
  showNotification: boolean;
  overlay: BrawlOverlayConfig;
  permissions: BrawlPermissionState;
}

export const DEFAULT_BRAWL_SETTINGS: BrawlSettings = {
  sessionId: 'nexus-brawl-primary',
  updatedAt: 0,
  active: false,
  panelOpen: false,
  scanningEnabled: false,
  whichPlay: 'w',
  timeLoopMs: 650,
  responseDelayMs: 1000,
  buttonPos: null,
  panelPos: null,
  selectedBotId: 'bot_strategist_1800',
  personality: 'balanced',
  difficultyEloOverride: null,
  timeControlClass: 'blitz',
  responseBudgetMs: 1000,
  customBudgetMs: 1000,
  highlightMode: 'best_move',
  sideSelection: null,
  autoPlayStatus: 'idle',
  autoDetectBoard: true,
  autoSync: true,
  showNotification: true,
  overlay: {
    enabled: true,
    opacity: 0.94,
    brightness: 1.08,
    purpleIntensity: 1.05,
    animationSpeed: 1.0,
    showArrow: false,
  },
  permissions: {
    screenReadingGranted: true,
    screenCaptureGranted: false,
    overlayDisplayGranted: true,
    grantedAt: null,
  },
};

export interface DetectedBoardInfo {
  id: string;
  label: string;
  platform: BrawlPlatformKind;
  source: 'nexus_dom' | 'external_dom' | 'screen_capture' | 'manual_pick';
  context: BrawlBoardContext;
  fen: string;
  orientation: Color;
  turn: Color;
  legalMovesCount: number;
  confidence: number; // 0..100
  clockRemainingSec: number | null;
  isLivePvpLocked: boolean;
  fairPlayReason: string | null;
  rect: { left: number; top: number; width: number; height: number } | null;
}

export interface BrawlSuggestion {
  fen: string;
  uci: string;
  san: string;
  fromSquare: string;
  toSquare: string;
  move: Move;
  movedPiece: PieceType;
  capturedPiece: PieceType | null;
  promo: PromoType | null;
  isCheck: boolean;
  isCheckmate: boolean;
  pieceSquareLabel: string;
  hintText: string;
  scoreCp: number | null;
  mateIn: number | null;
  evalLabel: string;
  depth: number;
  pvSan: string[];
  explanation: string;
  botId: string;
  botName: string;
  personality: BrawlPersonality;
  timeControlClass: BrawlTimeControlClass;
  computeMs: number;
  targetBudgetMs: number;
  isProvisional: boolean;
  source: 'worker' | 'server_infinit' | 'cache';
  computedAt: number;
}

export function resolveBrawlLifecycleState(params: {
  active: boolean;
  panelOpen: boolean;
  scanningEnabled: boolean;
  phase: BrawlScanPhase;
  analyzing: boolean;
}): BrawlLifecycleState {
  if (!params.active) return 'DISABLED';
  if (params.phase === 'scanning') return 'SCANNING';
  if (params.analyzing) return 'ANALYZING';
  if (!params.panelOpen) return 'MINIMIZED';
  if (!params.scanningEnabled) return 'PAUSED';
  return 'ACTIVE';
}
