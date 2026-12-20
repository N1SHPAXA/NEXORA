import { fenToState, generateLegalMoves } from '../../shared/chessRules';
import type { BrawlWhichPlay, DetectedBoardInfo } from '../types/brawl';

export interface ResponseTimeOption {
  ms: number;
  label: string;
  desc: string;
}

export const BRAWL_RESPONSE_TIME_OPTIONS: readonly ResponseTimeOption[] = [
  { ms: 250, label: '0.25s', desc: 'Instant' },
  { ms: 500, label: '0.5s', desc: 'Fast' },
  { ms: 1000, label: '1s', desc: 'Default' },
  { ms: 1500, label: '1.5s', desc: 'Steady' },
  { ms: 2000, label: '2s', desc: 'Deep' },
  { ms: 3000, label: '3s', desc: 'Thorough' },
] as const;

export const ALLOWED_RESPONSE_TIME_MS = BRAWL_RESPONSE_TIME_OPTIONS.map((o) => o.ms);

export function snapToResponseTimeOption(raw: unknown, fallback = 1000): number {
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  let nearest = BRAWL_RESPONSE_TIME_OPTIONS[2].ms;
  let bestDiff = Infinity;
  for (const opt of BRAWL_RESPONSE_TIME_OPTIONS) {
    const diff = Math.abs(opt.ms - value);
    if (diff < bestDiff) {
      bestDiff = diff;
      nearest = opt.ms;
    }
  }
  return nearest;
}

export function formatResponseTimeLabel(ms: number): string {
  const snapped = snapToResponseTimeOption(ms);
  const match = BRAWL_RESPONSE_TIME_OPTIONS.find((o) => o.ms === snapped);
  return match ? match.label : `${(snapped / 1000).toFixed(2).replace(/\.?0+$/, '')}s`;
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

  // External DOM boards & screen-capture frames honor WHICH PLAY? directly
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
}

export function getNexusFloatingBridge(): NexusFloatingBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { NexusFloatingBridge?: NexusFloatingBridge };
  return w.NexusFloatingBridge || null;
}
