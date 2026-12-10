import { useEffect, useState } from 'react';
import { apiRequest } from './api';
import {
  DEFAULT_CHESS_CUSTOMIZATION,
  type BoardBackgroundId,
  type BoardOrientationPref,
  type BoardThemeId,
  type ChessCustomizationConfig,
  type CoordinatesMode,
  type LegalIndicatorStyle,
  type PieceSetId,
} from '../types/chess';

const LOCAL_PREF_KEY = 'nexus_chess_void_prefs_v1';

const VALID_THEMES = new Set<BoardThemeId>([
  'classic_brown',
  'tournament_green',
  'ocean_blue',
  'purple_void',
  'midnight_black',
  'marble',
  'wooden',
  'glass',
  'metallic',
  'minimal_white',
  'custom',
]);

const VALID_PIECES = new Set<PieceSetId>([
  'classic_staunton',
  'modern',
  'minimal',
  'wooden',
  'glass',
  'metallic',
  'three_d',
  'artistic',
]);

const VALID_BACKGROUNDS = new Set<BoardBackgroundId>([
  'void_obsidian',
  'midnight_slate',
  'warm_mahogany',
  'emerald_felt',
  'minimal_dark',
  'custom',
]);

const VALID_COORDS = new Set<CoordinatesMode>(['inside', 'outside', 'none']);
const VALID_LEGALS = new Set<LegalIndicatorStyle>(['dots', 'rings', 'subtle', 'none']);
const VALID_ORIENTATIONS = new Set<BoardOrientationPref>(['auto', 'white', 'black']);

export function sanitizeChessCustomization(raw: unknown): ChessCustomizationConfig {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const hex = (v: unknown, fb: string) =>
    typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v : fb;
  const pieceSizeNum = Number(obj.pieceSize);
  return {
    boardTheme: VALID_THEMES.has(obj.boardTheme as BoardThemeId)
      ? (obj.boardTheme as BoardThemeId)
      : DEFAULT_CHESS_CUSTOMIZATION.boardTheme,
    pieceSet: VALID_PIECES.has(obj.pieceSet as PieceSetId)
      ? (obj.pieceSet as PieceSetId)
      : DEFAULT_CHESS_CUSTOMIZATION.pieceSet,
    boardBackground: VALID_BACKGROUNDS.has(obj.boardBackground as BoardBackgroundId)
      ? (obj.boardBackground as BoardBackgroundId)
      : DEFAULT_CHESS_CUSTOMIZATION.boardBackground,
    customBoardBgColor: hex(obj.customBoardBgColor, DEFAULT_CHESS_CUSTOMIZATION.customBoardBgColor),
    customLightSquare: hex(obj.customLightSquare, DEFAULT_CHESS_CUSTOMIZATION.customLightSquare),
    customDarkSquare: hex(obj.customDarkSquare, DEFAULT_CHESS_CUSTOMIZATION.customDarkSquare),
    customLastMoveColor: hex(obj.customLastMoveColor, DEFAULT_CHESS_CUSTOMIZATION.customLastMoveColor),
    pieceSize: Number.isFinite(pieceSizeNum)
      ? Math.max(64, Math.min(92, Math.round(pieceSizeNum)))
      : DEFAULT_CHESS_CUSTOMIZATION.pieceSize,
    coordinates: VALID_COORDS.has(obj.coordinates as CoordinatesMode)
      ? (obj.coordinates as CoordinatesMode)
      : DEFAULT_CHESS_CUSTOMIZATION.coordinates,
    lastMoveHighlight:
      typeof obj.lastMoveHighlight === 'boolean'
        ? obj.lastMoveHighlight
        : DEFAULT_CHESS_CUSTOMIZATION.lastMoveHighlight,
    legalMoveIndicators: VALID_LEGALS.has(obj.legalMoveIndicators as LegalIndicatorStyle)
      ? (obj.legalMoveIndicators as LegalIndicatorStyle)
      : DEFAULT_CHESS_CUSTOMIZATION.legalMoveIndicators,
    checkHighlight:
      typeof obj.checkHighlight === 'boolean'
        ? obj.checkHighlight
        : DEFAULT_CHESS_CUSTOMIZATION.checkHighlight,
    moveAnimations:
      typeof obj.moveAnimations === 'boolean'
        ? obj.moveAnimations
        : DEFAULT_CHESS_CUSTOMIZATION.moveAnimations,
    soundEffects:
      typeof obj.soundEffects === 'boolean'
        ? obj.soundEffects
        : DEFAULT_CHESS_CUSTOMIZATION.soundEffects,
    captureEffects:
      typeof obj.captureEffects === 'boolean'
        ? obj.captureEffects
        : DEFAULT_CHESS_CUSTOMIZATION.captureEffects,
    boardOrientation: VALID_ORIENTATIONS.has(obj.boardOrientation as BoardOrientationPref)
      ? (obj.boardOrientation as BoardOrientationPref)
      : DEFAULT_CHESS_CUSTOMIZATION.boardOrientation,
  };
}

let cachedConfig: ChessCustomizationConfig = (() => {
  if (typeof window === 'undefined') return DEFAULT_CHESS_CUSTOMIZATION;
  try {
    const raw = window.localStorage.getItem(LOCAL_PREF_KEY);
    if (raw) return sanitizeChessCustomization(JSON.parse(raw));
  } catch {
    // ignore storage errors
  }
  return DEFAULT_CHESS_CUSTOMIZATION;
})();

const listeners = new Set<(cfg: ChessCustomizationConfig) => void>();

function notifyListeners(cfg: ChessCustomizationConfig) {
  cachedConfig = cfg;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCAL_PREF_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }
  for (const fn of listeners) fn(cfg);
}

export async function syncChessPreferencesFromServer(isAuthed: boolean): Promise<ChessCustomizationConfig> {
  if (!isAuthed) return cachedConfig;
  try {
    const res = await apiRequest<{ config: ChessCustomizationConfig | null }>('/api/chess/preferences');
    if (res.config) {
      const clean = sanitizeChessCustomization(res.config);
      notifyListeners(clean);
      return clean;
    }
  } catch {
    // fallback to local preferences
  }
  return cachedConfig;
}

export async function saveChessPreferences(
  next: ChessCustomizationConfig,
  isAuthed: boolean
): Promise<ChessCustomizationConfig> {
  const clean = sanitizeChessCustomization(next);
  notifyListeners(clean);
  if (isAuthed) {
    const res = await apiRequest<{ config: ChessCustomizationConfig }>('/api/chess/preferences', {
      method: 'PUT',
      body: JSON.stringify({ config: clean }),
    });
    if (res.config) {
      const serverClean = sanitizeChessCustomization(res.config);
      notifyListeners(serverClean);
      return serverClean;
    }
  }
  return clean;
}

export function useChessPreferences(): ChessCustomizationConfig {
  const [config, setConfig] = useState<ChessCustomizationConfig>(cachedConfig);
  useEffect(() => {
    listeners.add(setConfig);
    setConfig(cachedConfig);
    return () => {
      listeners.delete(setConfig);
    };
  }, []);
  return config;
}
