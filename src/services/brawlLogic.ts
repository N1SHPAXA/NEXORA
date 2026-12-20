import { fenToState, generateLegalMoves } from '../../shared/chessRules';
import type { BrawlWhichPlay, DetectedBoardInfo } from '../types/brawl';

export const MIN_RESPONSE_TIME_MS = 250;
export const MAX_RESPONSE_TIME_MS = 15000;
export const RESPONSE_TIME_STEP_MS = 50;
export const BRAWL_SCAN_POLL_MS = 650;

export interface ResponseTimeOption {
  ms: number;
  label: string;
  desc: string;
}

/** Reference markers along the continuous 0.25s – 15s response-time slider. */
export const BRAWL_RESPONSE_TIME_OPTIONS: readonly ResponseTimeOption[] = [
  { ms: 250, label: '0.25s', desc: 'Instant' },
  { ms: 500, label: '0.5s', desc: 'Fast' },
  { ms: 1000, label: '1s', desc: 'Balanced' },
  { ms: 2000, label: '2s', desc: 'Strong' },
  { ms: 3000, label: '3s', desc: 'Deep' },
  { ms: 5000, label: '5s', desc: 'Tactical' },
  { ms: 10000, label: '10s', desc: 'Master' },
  { ms: 15000, label: '15s', desc: 'Maximum' },
] as const;

export const ALLOWED_RESPONSE_TIME_MS = BRAWL_RESPONSE_TIME_OPTIONS.map((o) => o.ms);

/**
 * Clamps any response-time value smoothly into [250ms, 15000ms] at 50ms precision.
 * Intermediate values (e.g. 1.35s, 4.2s, 7.75s) are preserved rather than snapped.
 */
export function clampResponseTimeMs(raw: unknown, fallback = 1000): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : 1000;
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : safeFallback;
  const clamped = Math.max(MIN_RESPONSE_TIME_MS, Math.min(MAX_RESPONSE_TIME_MS, value));
  return Math.round(clamped / RESPONSE_TIME_STEP_MS) * RESPONSE_TIME_STEP_MS;
}

/** Compatibility alias that preserves continuous 0.25s–15s precision. */
export function snapToResponseTimeOption(raw: unknown, fallback = 1000): number {
  return clampResponseTimeMs(raw, fallback);
}

export function formatResponseTimeLabel(ms: number): string {
  const clamped = clampResponseTimeMs(ms);
  const seconds = clamped / 1000;
  if (Number.isInteger(seconds)) return `${seconds}s`;
  return `${seconds.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}s`;
}

export function resolveEffectiveFen(
  board: DetectedBoardInfo | null,
  whichPlay: BrawlWhichPlay
): string | null {
  if (!board || !board.fen || board.isLivePvpLocked) return null;
  if (board.source === 'nexus_dom') {
    if (board.turn !== whichPlay) return null;
    const st = fenToState(board.fen);
    if (!st || generateLegalMoves(st).length === 0) return null;
    return board.fen;
  }

  // External DOM boards & screen-capture frames honor WHICH PIECE? (WHITE / BLACK) directly
  const parts = board.fen.trim().split(/\s+/);
  if (parts.length < 4) return null;
  parts[1] = whichPlay;
  const forcedFen = parts.join(' ');
  const st = fenToState(forcedFen);
  if (!st || generateLegalMoves(st).length === 0) return null;
  return forcedFen;
}

export function buildBoardStateKey(board: DetectedBoardInfo): string {
  return `${board.id}|${board.fen}|${board.orientation}|${board.turn}|${board.isLivePvpLocked}|${board.legalMovesCount}`;
}

export function buildBoardGeometryKey(board: DetectedBoardInfo): string {
  const r = board.rect;
  if (!r) return 'no-rect';
  return `${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.width)}:${Math.round(r.height)}`;
}

export interface NativeFloatingBoardPayload {
  found: boolean;
  uncertain?: boolean;
  fen?: string;
  orientation?: 'w' | 'b';
  turn?: 'w' | 'b';
  confidence?: number;
  legalMovesCount?: number;
  reason?: string;
  hasPermission?: boolean;
  scanning?: boolean;
  rect?: { left: number; top: number; width: number; height: number } | null;
}

export interface NexusFloatingBridge {
  startScreenScan?: () => void;
  stopScreenScan?: () => void;
  minimizePanel?: () => void;
  requestPanelFocus?: (focused: boolean) => void;
  onHeaderDrag?: (phase: string, rawX: number, rawY: number) => void;
  onPanelHeightChanged?: (heightCssPx: number) => void;
  onSuggestionUpdated?: (json: string) => void;
  getFloatingState?: () => string;
  syncSettingsFromFloating?: (json: string) => void;
  getDetectedBoardState?: () => string;
  requestDisableFloating?: () => void;
  confirmDisableFloating?: () => void;
  cancelDisableFloating?: () => void;
}

export function getNexusFloatingBridge(): NexusFloatingBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { NexusFloatingBridge?: NexusFloatingBridge };
  return w.NexusFloatingBridge || null;
}
