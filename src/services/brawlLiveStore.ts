import { useEffect, useState } from 'react';
import type {
  BrawlScanPhase,
  BrawlSuggestion,
  DetectedBoardInfo,
} from '../types/brawl';

export interface BrawlLiveSnapshot {
  phase: BrawlScanPhase;
  detectedBoard: DetectedBoardInfo | null;
  statusMessage: string | null;
  suggestion: BrawlSuggestion | null;
  analyzing: boolean;
  justConfirmed: boolean;
  engineUnavailable?: boolean;
  unavailableReason?: string | null;
}

export interface BrawlLiveActions {
  requestScan: () => void;
  stopScanning: () => void;
}

const DEFAULT_SNAPSHOT: BrawlLiveSnapshot = {
  phase: 'idle',
  detectedBoard: null,
  statusMessage: null,
  suggestion: null,
  analyzing: false,
  justConfirmed: false,
  engineUnavailable: false,
  unavailableReason: null,
};

let currentSnapshot: BrawlLiveSnapshot = DEFAULT_SNAPSHOT;
let registeredActions: BrawlLiveActions | null = null;
const snapshotListeners = new Set<(snap: BrawlLiveSnapshot) => void>();

export function getBrawlLiveSnapshot(): BrawlLiveSnapshot {
  return currentSnapshot;
}

export function publishBrawlLiveSnapshot(next: BrawlLiveSnapshot): void {
  currentSnapshot = next;
  snapshotListeners.forEach((fn) => fn(next));
}

export function resetBrawlLiveSnapshot(): void {
  currentSnapshot = DEFAULT_SNAPSHOT;
  snapshotListeners.forEach((fn) => fn(currentSnapshot));
}

export function clearBrawlSuggestion(statusMessage?: string | null): void {
  const next: BrawlLiveSnapshot = {
    ...currentSnapshot,
    suggestion: null,
    analyzing: false,
    justConfirmed: false,
    ...(statusMessage !== undefined ? { statusMessage } : {}),
  };
  currentSnapshot = next;
  snapshotListeners.forEach((fn) => fn(next));
}

export function registerBrawlLiveActions(actions: BrawlLiveActions | null): void {
  registeredActions = actions;
}

export function triggerBrawlScan(): boolean {
  if (!registeredActions) return false;
  registeredActions.requestScan();
  return true;
}

export function triggerBrawlStop(): boolean {
  if (!registeredActions) return false;
  registeredActions.stopScanning();
  return true;
}

export function useBrawlLiveState(): BrawlLiveSnapshot {
  const [snap, setSnap] = useState<BrawlLiveSnapshot>(() => currentSnapshot);

  useEffect(() => {
    setSnap(currentSnapshot);
    snapshotListeners.add(setSnap);
    return () => {
      snapshotListeners.delete(setSnap);
    };
  }, []);

  return snap;
}
