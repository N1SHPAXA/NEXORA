import { getBotById } from '../data/chessBots';
import type { ChessBotProfile } from '../types/chess';
import type { ChessState, Color } from './chessEngine';
import type {
  PlayAsOption,
  ResponseTimeConfig,
  SnipeeConfig,
  SnipeeStageKey,
} from '../services/chessAiControlSettings';

export interface PhaseMetrics {
  phase: SnipeeStageKey;
  fullMoveNumber: number;
  nonPawnMaterialCp: number;
  nonPawnPieces: number;
  queensCount: number;
}

const PIECE_PHASE_CP: Record<string, number> = {
  n: 320,
  b: 330,
  r: 500,
  q: 900,
};

/**
 * Automatically detects the current chess game phase (Opening, Middlegame, Endgame)
 * based on material remaining on the board and configurable opening move boundaries.
 */
export function detectChessGamePhase(
  state: ChessState,
  plyCount: number,
  snipee?: Pick<SnipeeConfig, 'openingStartMove' | 'openingEndMove'>
): PhaseMetrics {
  let nonPawnMaterialCp = 0;
  let nonPawnPieces = 0;
  let queensCount = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = state.board[r][c];
      if (!piece || piece.type === 'k' || piece.type === 'p') continue;
      nonPawnPieces += 1;
      nonPawnMaterialCp += PIECE_PHASE_CP[piece.type] ?? 0;
      if (piece.type === 'q') queensCount += 1;
    }
  }

  const fullMoveNumber = Math.max(
    state.fullmove || 1,
    Math.floor(plyCount / 2) + 1
  );

  // Endgame takes priority whenever major/minor material is low enough
  const isEndgame =
    nonPawnMaterialCp <= 2600 ||
    nonPawnPieces <= 6 ||
    (queensCount === 0 && nonPawnMaterialCp <= 3100);

  if (isEndgame) {
    return {
      phase: 'endgame',
      fullMoveNumber,
      nonPawnMaterialCp,
      nonPawnPieces,
      queensCount,
    };
  }

  const startMove = snipee?.openingStartMove ?? 1;
  const endMove = snipee?.openingEndMove ?? 10;

  if (fullMoveNumber >= startMove && fullMoveNumber <= endMove) {
    return {
      phase: 'opening',
      fullMoveNumber,
      nonPawnMaterialCp,
      nonPawnPieces,
      queensCount,
    };
  }

  return {
    phase: 'middlegame',
    fullMoveNumber,
    nonPawnMaterialCp,
    nonPawnPieces,
    queensCount,
  };
}

export interface EffectiveBotResolution {
  effectiveBot: ChessBotProfile;
  metrics: PhaseMetrics;
  snipeeOverrideActive: boolean;
  stageEnabled: boolean;
}

/**
 * Resolves which AI bot should handle the current move:
 * - If SNIPEE is enabled and the current phase's stage is enabled, uses that stage's selected bot.
 * - Otherwise smoothly falls back to the active match opponent bot.
 */
export function resolveSnipeeBot(
  state: ChessState,
  plyCount: number,
  snipee: SnipeeConfig,
  fallbackBot: ChessBotProfile
): EffectiveBotResolution {
  const metrics = detectChessGamePhase(state, plyCount, snipee);
  if (!snipee.enabled) {
    return {
      effectiveBot: fallbackBot,
      metrics,
      snipeeOverrideActive: false,
      stageEnabled: false,
    };
  }

  const stageCfg = snipee[metrics.phase];
  if (!stageCfg.enabled) {
    return {
      effectiveBot: fallbackBot,
      metrics,
      snipeeOverrideActive: false,
      stageEnabled: false,
    };
  }

  const stageBot = getBotById(stageCfg.botId);
  if (!stageBot) {
    return {
      effectiveBot: fallbackBot,
      metrics,
      snipeeOverrideActive: false,
      stageEnabled: true,
    };
  }

  return {
    effectiveBot: stageBot,
    metrics,
    snipeeOverrideActive: true,
    stageEnabled: true,
  };
}

export function doesPlayAsMatchTurn(playAs: PlayAsOption, turn: Color): boolean {
  if (playAs === 'both') return true;
  if (playAs === 'white') return turn === 'w';
  return turn === 'b';
}

export interface ResponseBudgetPick {
  targetMs: number;
  maxMs: number;
  minMs: number;
  isRange: boolean;
  label: string;
}

/**
 * Computes the AI response time target and strict upper deadline in milliseconds.
 * When a custom range is active, samples uniformly inside [minMs, maxMs], never exceeding maxMs.
 */
export function sampleResponseBudget(
  config: ResponseTimeConfig,
  randomFn: () => number = Math.random
): ResponseBudgetPick {
  if (config.mode === 'custom_range') {
    const minMs = Math.max(250, Math.round(config.rangeMinSec * 1000));
    const maxMs = Math.max(minMs, Math.round(config.rangeMaxSec * 1000));
    const unit = Math.max(0, Math.min(1, randomFn()));
    const targetMs = Math.min(maxMs, Math.round(minMs + unit * (maxMs - minMs)));
    return {
      targetMs,
      maxMs,
      minMs,
      isRange: true,
      label: `${(targetMs / 1000).toFixed(2)}s (${config.rangeMinSec}–${config.rangeMaxSec}s)`,
    };
  }

  const presetMs = Math.max(250, Math.round(config.presetSec * 1000));
  return {
    targetMs: presetMs,
    maxMs: presetMs,
    minMs: presetMs,
    isRange: false,
    label: `${config.presetSec}s`,
  };
}
