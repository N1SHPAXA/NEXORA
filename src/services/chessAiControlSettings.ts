import { useSyncExternalStore } from 'react';

export type PlayAsOption = 'white' | 'black' | 'both';
export type ResponsePresetSec = 0.25 | 0.5 | 1 | 2 | 5 | 10;
export type SnipeeStageKey = 'opening' | 'middlegame' | 'endgame';

export const RESPONSE_TIME_PRESETS: ReadonlyArray<ResponsePresetSec> = [0.25, 0.5, 1, 2, 5, 10];

export interface ResponseTimeConfig {
  mode: 'preset' | 'custom_range';
  presetSec: ResponsePresetSec;
  rangeMinSec: number;
  rangeMaxSec: number;
}

export interface SnipeeStageConfig {
  enabled: boolean;
  botId: string;
}

export interface SnipeeConfig {
  enabled: boolean;
  openingStartMove: number;
  openingEndMove: number;
  opening: SnipeeStageConfig;
  middlegame: SnipeeStageConfig;
  endgame: SnipeeStageConfig;
}

export interface AutoPlayConfig {
  permission: 'unset' | 'allowed' | 'denied';
  enabled: boolean;
  paused: boolean;
}

export interface ChessAiControlSettings {
  playAs: PlayAsOption;
  responseTime: ResponseTimeConfig;
  snipee: SnipeeConfig;
  autoPlay: AutoPlayConfig;
}

const STORAGE_KEY = 'nexus_chess_ai_control_v1';

export function createDefaultChessAiControlSettings(): ChessAiControlSettings {
  return {
    playAs: 'black',
    responseTime: {
      mode: 'preset',
      presetSec: 0.5,
      rangeMinSec: 2,
      rangeMaxSec: 30,
    },
    snipee: {
      enabled: false,
      openingStartMove: 1,
      openingEndMove: 10,
      opening: {
        enabled: true,
        botId: 'bot_tactician_1150',
      },
      middlegame: {
        enabled: true,
        botId: 'bot_viktor_2460',
      },
      endgame: {
        enabled: true,
        botId: 'bot_void_king_3500',
      },
    },
    autoPlay: {
      permission: 'unset',
      enabled: false,
      paused: false,
    },
  };
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function sanitizeResponsePreset(value: unknown): ResponsePresetSec {
  if (typeof value === 'number' && (RESPONSE_TIME_PRESETS as ReadonlyArray<number>).includes(value)) {
    return value as ResponsePresetSec;
  }
  return 0.5;
}

function sanitizeStage(raw: unknown, fallback: SnipeeStageConfig): SnipeeStageConfig {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Record<string, unknown>;
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    botId: typeof obj.botId === 'string' && obj.botId.trim().length > 0 ? obj.botId : fallback.botId,
  };
}

export function sanitizeChessAiControlSettings(raw: unknown): ChessAiControlSettings {
  const defaults = createDefaultChessAiControlSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const playAs: PlayAsOption =
    obj.playAs === 'white' || obj.playAs === 'black' || obj.playAs === 'both'
      ? obj.playAs
      : defaults.playAs;

  const rtRaw = (obj.responseTime && typeof obj.responseTime === 'object'
    ? obj.responseTime
    : {}) as Record<string, unknown>;
  const rangeMinSec = Math.round(clampNumber(rtRaw.rangeMinSec, defaults.responseTime.rangeMinSec, 0.25, 60) * 100) / 100;
  const rangeMaxSec = Math.round(
    clampNumber(rtRaw.rangeMaxSec, defaults.responseTime.rangeMaxSec, rangeMinSec, 60) * 100
  ) / 100;
  const responseTime: ResponseTimeConfig = {
    mode: rtRaw.mode === 'custom_range' ? 'custom_range' : 'preset',
    presetSec: sanitizeResponsePreset(rtRaw.presetSec),
    rangeMinSec,
    rangeMaxSec: Math.max(rangeMinSec, rangeMaxSec),
  };

  const snRaw = (obj.snipee && typeof obj.snipee === 'object'
    ? obj.snipee
    : {}) as Record<string, unknown>;
  const openingStartMove = Math.round(
    clampNumber(snRaw.openingStartMove, defaults.snipee.openingStartMove, 1, 20)
  );
  const openingEndMove = Math.round(
    clampNumber(snRaw.openingEndMove, defaults.snipee.openingEndMove, openingStartMove, 30)
  );

  const snipee: SnipeeConfig = {
    enabled: typeof snRaw.enabled === 'boolean' ? snRaw.enabled : defaults.snipee.enabled,
    openingStartMove,
    openingEndMove: Math.max(openingStartMove, openingEndMove),
    opening: sanitizeStage(snRaw.opening, defaults.snipee.opening),
    middlegame: sanitizeStage(snRaw.middlegame, defaults.snipee.middlegame),
    endgame: sanitizeStage(snRaw.endgame, defaults.snipee.endgame),
  };

  const apRaw = (obj.autoPlay && typeof obj.autoPlay === 'object'
    ? obj.autoPlay
    : {}) as Record<string, unknown>;
  const permission: AutoPlayConfig['permission'] =
    apRaw.permission === 'allowed' || apRaw.permission === 'denied' ? apRaw.permission : 'unset';
  const enabled = permission === 'allowed' && apRaw.enabled === true;
  // On initial page reload, start paused if autoPlay was left enabled so pieces never fly unexpectedly
  const paused = enabled ? (typeof apRaw.paused === 'boolean' ? apRaw.paused : true) : false;

  return {
    playAs,
    responseTime,
    snipee,
    autoPlay: {
      permission,
      enabled,
      paused,
    },
  };
}

function loadInitialSettings(): ChessAiControlSettings {
  if (typeof window === 'undefined') return createDefaultChessAiControlSettings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultChessAiControlSettings();
    const parsed = JSON.parse(raw) as unknown;
    const sanitized = sanitizeChessAiControlSettings(parsed);
    // Start in paused state if Auto Play was previously left enabled across browser sessions
    if (sanitized.autoPlay.enabled) {
      return {
        ...sanitized,
        autoPlay: { ...sanitized.autoPlay, paused: true },
      };
    }
    return sanitized;
  } catch {
    return createDefaultChessAiControlSettings();
  }
}

let currentSettings: ChessAiControlSettings = loadInitialSettings();
const listeners = new Set<() => void>();

function persistSettings(next: ChessAiControlSettings) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota failures
  }
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getChessAiControlSettings(): ChessAiControlSettings {
  return currentSettings;
}

export function updateChessAiControlSettings(
  updater:
    | Partial<ChessAiControlSettings>
    | ((prev: ChessAiControlSettings) => ChessAiControlSettings)
): ChessAiControlSettings {
  const draft =
    typeof updater === 'function'
      ? updater(currentSettings)
      : { ...currentSettings, ...updater };

  // Preserve live paused flag if caller didn't explicitly restore across reload
  const normalizedRangeMin = Math.round(
    clampNumber(draft.responseTime.rangeMinSec, 2, 0.25, 60) * 100
  ) / 100;
  const normalizedRangeMax = Math.round(
    clampNumber(draft.responseTime.rangeMaxSec, 30, normalizedRangeMin, 60) * 100
  ) / 100;
  const openingStart = Math.round(clampNumber(draft.snipee.openingStartMove, 1, 1, 20));
  const openingEnd = Math.round(clampNumber(draft.snipee.openingEndMove, 10, openingStart, 30));

  const next: ChessAiControlSettings = {
    playAs: draft.playAs,
    responseTime: {
      mode: draft.responseTime.mode,
      presetSec: sanitizeResponsePreset(draft.responseTime.presetSec),
      rangeMinSec: normalizedRangeMin,
      rangeMaxSec: Math.max(normalizedRangeMin, normalizedRangeMax),
    },
    snipee: {
      enabled: Boolean(draft.snipee.enabled),
      openingStartMove: openingStart,
      openingEndMove: Math.max(openingStart, openingEnd),
      opening: {
        enabled: Boolean(draft.snipee.opening.enabled),
        botId: draft.snipee.opening.botId,
      },
      middlegame: {
        enabled: Boolean(draft.snipee.middlegame.enabled),
        botId: draft.snipee.middlegame.botId,
      },
      endgame: {
        enabled: Boolean(draft.snipee.endgame.enabled),
        botId: draft.snipee.endgame.botId,
      },
    },
    autoPlay: {
      permission: draft.autoPlay.permission,
      enabled: draft.autoPlay.permission === 'allowed' && Boolean(draft.autoPlay.enabled),
      paused:
        draft.autoPlay.permission === 'allowed' && Boolean(draft.autoPlay.enabled)
          ? Boolean(draft.autoPlay.paused)
          : false,
    },
  };

  currentSettings = next;
  persistSettings(next);
  emit();
  return next;
}

export function resetChessAiControlSettings(): ChessAiControlSettings {
  const fresh = createDefaultChessAiControlSettings();
  currentSettings = fresh;
  persistSettings(fresh);
  emit();
  return fresh;
}

export function allowScreenControl(options?: { enableAutoPlay?: boolean; playBothSides?: boolean }): ChessAiControlSettings {
  return updateChessAiControlSettings((prev) => ({
    ...prev,
    playAs: options?.playBothSides ? 'both' : prev.playAs,
    autoPlay: {
      permission: 'allowed',
      enabled: options?.enableAutoPlay ?? true,
      paused: false,
    },
  }));
}

export function denyScreenControl(): ChessAiControlSettings {
  return updateChessAiControlSettings((prev) => ({
    ...prev,
    autoPlay: {
      permission: 'denied',
      enabled: false,
      paused: false,
    },
  }));
}

export function revokeScreenControlPermission(): ChessAiControlSettings {
  return updateChessAiControlSettings((prev) => ({
    ...prev,
    autoPlay: {
      permission: 'unset',
      enabled: false,
      paused: false,
    },
  }));
}

export function stopAutoPlay(): ChessAiControlSettings {
  return updateChessAiControlSettings((prev) => ({
    ...prev,
    autoPlay: {
      ...prev.autoPlay,
      enabled: false,
      paused: false,
    },
  }));
}

export function subscribeChessAiControlSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useChessAiControlSettings(): ChessAiControlSettings {
  return useSyncExternalStore(
    subscribeChessAiControlSettings,
    getChessAiControlSettings,
    createDefaultChessAiControlSettings
  );
}
