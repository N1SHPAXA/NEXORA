import { useSyncExternalStore } from 'react';
import type { BrawlSideSelection } from '../types/brawl';
import type { ControlledSide } from './autonomousBoardController';

export interface LiveNexusBoardState {
  boardId: string;
  boardLabel: string;
  turn: 'w' | 'b';
  fen: string;
  started: boolean;
  isOnline: boolean;
  result: string | null;
  resultCode: '*' | '1-0' | '0-1' | '1/2-1/2';
  legalMovesCount: number;
  applySideSelection: (side: BrawlSideSelection | null) => void;
  pauseAutoPlay: () => void;
  resumeAutoPlay: () => void;
  stopAutoPlay: () => void;
}

/**
 * Maps the user's "Choose Your Side" choice in Brawl to the side the system automatically plays:
 * - User chooses White -> System automatically plays Black
 * - User chooses Black -> System automatically plays White
 * - User chooses Both  -> System automatically controls both sides
 */
export function mapBrawlSideToSystemSide(
  side: BrawlSideSelection | null
): ControlledSide | null {
  if (side === 'white') return 'black';
  if (side === 'black') return 'white';
  if (side === 'both') return 'both';
  return null;
}

export function formatBrawlSideSummary(side: BrawlSideSelection | null): string {
  if (side === 'white') return 'You: White · System plays Black';
  if (side === 'black') return 'You: Black · System plays White';
  if (side === 'both') return 'System controls Both Sides';
  return 'No side selected';
}

let currentBoard: LiveNexusBoardState | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) {
    fn();
  }
}

export function registerLiveNexusBoard(board: LiveNexusBoardState): () => void {
  currentBoard = board;
  emit();
  return () => {
    if (currentBoard?.boardId === board.boardId) {
      currentBoard = null;
      emit();
    }
  };
}

export function updateLiveNexusBoard(board: LiveNexusBoardState): void {
  currentBoard = board;
  emit();
}

export function getLiveNexusBoard(): LiveNexusBoardState | null {
  return currentBoard;
}

export function subscribeLiveNexusBoard(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLiveNexusBoard(): LiveNexusBoardState | null {
  return useSyncExternalStore(subscribeLiveNexusBoard, getLiveNexusBoard, () => null);
}
