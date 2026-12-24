import { useSyncExternalStore } from 'react';

export type ControlState = 'USER_CONTROL' | 'SYSTEM_CONTROL' | 'PAUSED';
export type ControlPermissionStatus = 'unset' | 'granted' | 'denied';
export type SessionRememberPreference = 'ask_each_time' | 'this_session' | 'persistent';
export type ControlledSide = 'white' | 'black' | 'both';

export interface AutonomousBoardSnapshot {
  controlState: ControlState;
  permission: ControlPermissionStatus;
  sessionPreference: SessionRememberPreference;
  controlledSide: ControlledSide | null;
  activeBoardId: string | null;
  activeBoardLabel: string | null;
  pendingPromptBoardId: string | null;
  pendingPromptBoardLabel: string | null;
  pendingPromptRequestedSide: ControlledSide | null;
  activityStatus: string;
  speedMs: number;
  generation: number;
}

const SESSION_KEY = 'nexus_autonomous_board_session_v1';
const PERSISTENT_KEY = 'nexus_autonomous_board_persistent_v1';

interface StoredPermissionPayload {
  permission: ControlPermissionStatus;
  sessionPreference: SessionRememberPreference;
  speedMs?: number;
}

function readStoredPermission(): StoredPermissionPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const sessRaw = window.sessionStorage.getItem(SESSION_KEY);
    if (sessRaw) {
      const parsed = JSON.parse(sessRaw) as Partial<StoredPermissionPayload>;
      if (parsed.permission === 'granted' || parsed.permission === 'denied') {
        return {
          permission: parsed.permission,
          sessionPreference: 'this_session',
          speedMs: typeof parsed.speedMs === 'number' ? parsed.speedMs : undefined,
        };
      }
    }
    const localRaw = window.localStorage.getItem(PERSISTENT_KEY);
    if (localRaw) {
      const parsed = JSON.parse(localRaw) as Partial<StoredPermissionPayload>;
      if (parsed.permission === 'granted' || parsed.permission === 'denied') {
        return {
          permission: parsed.permission,
          sessionPreference: 'persistent',
          speedMs: typeof parsed.speedMs === 'number' ? parsed.speedMs : undefined,
        };
      }
    }
  } catch {
    // ignore storage failures
  }
  return null;
}

function persistPermissionPreference(
  permission: ControlPermissionStatus,
  sessionPreference: SessionRememberPreference,
  speedMs: number
) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(PERSISTENT_KEY);
    if (permission === 'unset' || sessionPreference === 'ask_each_time') {
      return;
    }
    const payload = JSON.stringify({ permission, sessionPreference, speedMs });
    if (sessionPreference === 'this_session') {
      window.sessionStorage.setItem(SESSION_KEY, payload);
    } else if (sessionPreference === 'persistent') {
      window.localStorage.setItem(PERSISTENT_KEY, payload);
    }
  } catch {
    // ignore storage errors
  }
}

export function doesControlledSideMatchTurn(
  controlledSide: ControlledSide | null,
  turn: 'w' | 'b'
): boolean {
  if (controlledSide === 'both') return true;
  if (controlledSide === 'white') return turn === 'w';
  if (controlledSide === 'black') return turn === 'b';
  return false;
}

export function formatControlledSideLabel(controlledSide: ControlledSide | null): string {
  if (controlledSide === 'white') return 'Play White';
  if (controlledSide === 'black') return 'Play Black';
  if (controlledSide === 'both') return 'Play Both';
  return 'Not Selected';
}

function createInitialSnapshot(): AutonomousBoardSnapshot {
  const stored = readStoredPermission();
  return {
    controlState: 'USER_CONTROL',
    permission: stored?.permission ?? 'unset',
    sessionPreference: stored?.sessionPreference ?? 'this_session',
    controlledSide: null,
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    pendingPromptRequestedSide: null,
    activityStatus: 'User in manual control',
    speedMs: typeof stored?.speedMs === 'number' ? Math.max(0, stored.speedMs) : 350,
    generation: 1,
  };
}

let state: AutonomousBoardSnapshot = createInitialSnapshot();
const listeners = new Set<() => void>();
const cleanupCallbacks = new Map<string, () => void>();

function emit() {
  for (const fn of listeners) {
    fn();
  }
}

function setState(patch: Partial<AutonomousBoardSnapshot>) {
  state = { ...state, ...patch };
  emit();
}

export function registerBoardCleanup(boardId: string, onDisconnect: () => void): () => void {
  cleanupCallbacks.set(boardId, onDisconnect);
  return () => {
    if (cleanupCallbacks.get(boardId) === onDisconnect) {
      cleanupCallbacks.delete(boardId);
    }
  };
}

function invokeCleanupForOtherBoards(keepBoardId: string | null) {
  for (const [id, fn] of cleanupCallbacks.entries()) {
    if (id === keepBoardId) continue;
    try {
      fn();
    } catch {
      // ignore cleanup error
    }
  }
}

export function getAutonomousBoardSnapshot(): AutonomousBoardSnapshot {
  return state;
}

export function getAutonomousSpeedMs(): number {
  return state.speedMs;
}

export function setAutonomousSpeedMs(speedMs: number): void {
  const clamped = Math.max(0, Math.min(60000, Math.round(speedMs)));
  if (clamped === state.speedMs) return;
  persistPermissionPreference(state.permission, state.sessionPreference, clamped);
  setState({ speedMs: clamped });
}

export function setSessionPreference(sessionPreference: SessionRememberPreference): void {
  persistPermissionPreference(state.permission, sessionPreference, state.speedMs);
  setState({ sessionPreference });
}

/**
 * Requests Autonomous System Control for a given board.
 * Never selects a side automatically: if no side has been explicitly authorized for
 * this board (or permission is not yet granted), opens the side-selection & permission dialog.
 */
export function requestBoardControl(
  boardId: string,
  boardLabel: string,
  requestedSide: ControlledSide | null = null
): 'activated' | 'prompted' {
  if (
    state.permission === 'granted' &&
    state.activeBoardId === boardId &&
    state.controlState === 'SYSTEM_CONTROL' &&
    state.controlledSide !== null &&
    (requestedSide === null || state.controlledSide === requestedSide)
  ) {
    return 'activated';
  }

  if (
    state.permission === 'granted' &&
    state.activeBoardId === boardId &&
    state.controlledSide !== null &&
    (requestedSide === null || state.controlledSide === requestedSide)
  ) {
    invokeCleanupForOtherBoards(boardId);
    setState({
      controlState: 'SYSTEM_CONTROL',
      activeBoardId: boardId,
      activeBoardLabel: boardLabel,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      pendingPromptRequestedSide: null,
      activityStatus: `System controlling ${boardLabel} (${formatControlledSideLabel(state.controlledSide)})`,
      generation: state.generation + 1,
    });
    return 'activated';
  }

  // Always ask user for explicit side selection & permission confirmation before starting
  setState({
    controlledSide: null,
    pendingPromptBoardId: boardId,
    pendingPromptBoardLabel: boardLabel,
    pendingPromptRequestedSide: requestedSide ?? null,
  });
  return 'prompted';
}

/**
 * Directly authorizes Autonomous System Control when the user explicitly picks
 * White, Black, or Both inside the Brawl side-selection control.
 */
export function activateBrawlAutonomousControl(
  boardId: string,
  boardLabel: string,
  systemSide: ControlledSide
): boolean {
  if (systemSide !== 'white' && systemSide !== 'black' && systemSide !== 'both') {
    return false;
  }
  invokeCleanupForOtherBoards(boardId);
  persistPermissionPreference('granted', state.sessionPreference, state.speedMs);
  setState({
    permission: 'granted',
    controlledSide: systemSide,
    controlState: 'SYSTEM_CONTROL',
    activeBoardId: boardId,
    activeBoardLabel: boardLabel,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    pendingPromptRequestedSide: null,
    activityStatus: `Brawl active — System plays ${
      systemSide === 'both' ? 'Both sides' : systemSide === 'white' ? 'White' : 'Black'
    }`,
    generation: state.generation + 1,
  });
  return true;
}

/**
 * Stops the currently active board controller safely, clears existing side authorization,
 * and asks the user to explicitly select and approve the new controlled side.
 */
export function requestSideChange(
  boardId: string,
  boardLabel: string,
  requestedSide: ControlledSide | null = null
): void {
  state = {
    ...state,
    pendingPromptBoardId: boardId,
    pendingPromptBoardLabel: boardLabel,
    pendingPromptRequestedSide: requestedSide ?? null,
  };
  invokeCleanupForOtherBoards(null);
  setState({
    controlState: 'USER_CONTROL',
    controlledSide: null,
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: boardId,
    pendingPromptBoardLabel: boardLabel,
    pendingPromptRequestedSide: requestedSide ?? null,
    activityStatus: 'Side selection required — existing controller stopped',
    generation: state.generation + 1,
  });
}

export function respondToControlPermission(
  decision: 'grant' | 'deny' | 'not_now',
  sessionPreference: SessionRememberPreference = state.sessionPreference,
  selectedSide: ControlledSide | null = null
): AutonomousBoardSnapshot {
  const targetBoardId = state.pendingPromptBoardId || state.activeBoardId || 'nexus-chess';
  const targetBoardLabel = state.pendingPromptBoardLabel || state.activeBoardLabel || 'NEXORA Board';

  if (decision === 'grant') {
    if (selectedSide !== 'white' && selectedSide !== 'black' && selectedSide !== 'both') {
      return state;
    }
    invokeCleanupForOtherBoards(targetBoardId);
    persistPermissionPreference('granted', sessionPreference, state.speedMs);
    setState({
      permission: 'granted',
      sessionPreference,
      controlledSide: selectedSide,
      controlState: 'SYSTEM_CONTROL',
      activeBoardId: targetBoardId,
      activeBoardLabel: targetBoardLabel,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      pendingPromptRequestedSide: null,
      activityStatus: `System controlling ${targetBoardLabel} (${formatControlledSideLabel(selectedSide)})`,
      generation: state.generation + 1,
    });
    return state;
  }

  if (decision === 'deny') {
    invokeCleanupForOtherBoards(null);
    persistPermissionPreference('denied', sessionPreference, state.speedMs);
    setState({
      permission: 'denied',
      sessionPreference,
      controlledSide: null,
      controlState: 'USER_CONTROL',
      activeBoardId: null,
      activeBoardLabel: null,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      pendingPromptRequestedSide: null,
      activityStatus: 'Control permission denied — User control active',
      generation: state.generation + 1,
    });
    return state;
  }

  // 'not_now': close dialog cleanly without taking control or saving permanent denial
  setState({
    controlState: state.activeBoardId && state.controlledSide ? state.controlState : 'USER_CONTROL',
    controlledSide: state.activeBoardId ? state.controlledSide : null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    pendingPromptRequestedSide: null,
    activityStatus:
      state.activeBoardId && state.controlledSide ? state.activityStatus : 'User in manual control',
  });
  return state;
}

export function pauseAutonomousControl(boardId?: string): void {
  if (boardId && state.activeBoardId && state.activeBoardId !== boardId) return;
  if (state.controlState !== 'SYSTEM_CONTROL') return;
  setState({
    controlState: 'PAUSED',
    activityStatus: `System control paused (${formatControlledSideLabel(state.controlledSide)})`,
    generation: state.generation + 1,
  });
}

export function resumeAutonomousControl(boardId: string, boardLabel?: string): boolean {
  if (
    state.permission !== 'granted' ||
    state.controlledSide === null ||
    state.activeBoardId !== boardId
  ) {
    requestBoardControl(boardId, boardLabel || 'NEXORA Board');
    return false;
  }
  invokeCleanupForOtherBoards(boardId);
  setState({
    controlState: 'SYSTEM_CONTROL',
    activeBoardId: boardId,
    activeBoardLabel: boardLabel || state.activeBoardLabel || 'NEXORA Board',
    activityStatus: `Resumed ${formatControlledSideLabel(state.controlledSide)} on ${boardLabel || state.activeBoardLabel || 'board'}`,
    generation: state.generation + 1,
  });
  return true;
}

export function takeBackBoardControl(boardId?: string): void {
  if (boardId && state.activeBoardId && state.activeBoardId !== boardId) return;
  if (boardId) {
    cleanupCallbacks.get(boardId)?.();
  } else {
    invokeCleanupForOtherBoards(null);
  }
  setState({
    controlState: 'USER_CONTROL',
    controlledSide: null,
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    pendingPromptRequestedSide: null,
    activityStatus: 'User reclaimed control',
    generation: state.generation + 1,
  });
}

export function revokeAutonomousControlPermission(): void {
  invokeCleanupForOtherBoards(null);
  persistPermissionPreference('unset', state.sessionPreference, state.speedMs);
  setState({
    permission: 'unset',
    controlState: 'USER_CONTROL',
    controlledSide: null,
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    pendingPromptRequestedSide: null,
    activityStatus: 'Permission revoked — User control active',
    generation: state.generation + 1,
  });
}

/**
 * Safely disconnects autonomous control when a game ends, restarts, or switches.
 * Always clears controlledSide so the next autonomous session explicitly confirms side choice.
 */
export function disconnectBoardController(boardId: string, reason = 'Session disconnected'): void {
  cleanupCallbacks.get(boardId)?.();
  const shouldClearOneTimePermission = state.sessionPreference === 'ask_each_time';
  if (state.activeBoardId === boardId || state.pendingPromptBoardId === boardId) {
    setState({
      controlState: 'USER_CONTROL',
      permission: shouldClearOneTimePermission ? 'unset' : state.permission,
      controlledSide: null,
      activeBoardId: null,
      activeBoardLabel: null,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      pendingPromptRequestedSide: null,
      activityStatus: reason,
      generation: state.generation + 1,
    });
  }
}

export function setAutonomousActivityStatus(boardId: string, activityStatus: string): void {
  if (state.activeBoardId !== boardId || state.controlState !== 'SYSTEM_CONTROL') return;
  if (state.activityStatus === activityStatus) return;
  setState({ activityStatus });
}

export function canBoardExecuteAutonomous(boardId: string, expectedGeneration: number): boolean {
  return (
    state.permission === 'granted' &&
    state.controlState === 'SYSTEM_CONTROL' &&
    state.activeBoardId === boardId &&
    state.controlledSide !== null &&
    state.generation === expectedGeneration
  );
}

export function canSideExecuteAutonomous(
  boardId: string,
  turn: 'w' | 'b',
  expectedGeneration: number
): boolean {
  return (
    canBoardExecuteAutonomous(boardId, expectedGeneration) &&
    doesControlledSideMatchTurn(state.controlledSide, turn)
  );
}

export function resetAutonomousControllerForTests(): void {
  cleanupCallbacks.clear();
  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(PERSISTENT_KEY);
  }
  state = {
    controlState: 'USER_CONTROL',
    permission: 'unset',
    sessionPreference: 'this_session',
    controlledSide: null,
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    pendingPromptRequestedSide: null,
    activityStatus: 'User in manual control',
    speedMs: 350,
    generation: 1,
  };
  emit();
}

export function subscribeAutonomousBoardControl(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAutonomousBoardControl(): AutonomousBoardSnapshot {
  return useSyncExternalStore(
    subscribeAutonomousBoardControl,
    getAutonomousBoardSnapshot,
    () => ({
      controlState: 'USER_CONTROL',
      permission: 'unset',
      sessionPreference: 'this_session',
      controlledSide: null,
      activeBoardId: null,
      activeBoardLabel: null,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      pendingPromptRequestedSide: null,
      activityStatus: 'User in manual control',
      speedMs: 350,
      generation: 1,
    })
  );
}
