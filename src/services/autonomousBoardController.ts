import { useSyncExternalStore } from 'react';

export type ControlState = 'USER_CONTROL' | 'SYSTEM_CONTROL' | 'PAUSED';
export type ControlPermissionStatus = 'unset' | 'granted' | 'denied';
export type SessionRememberPreference = 'ask_each_time' | 'this_session' | 'persistent';

export interface AutonomousBoardSnapshot {
  controlState: ControlState;
  permission: ControlPermissionStatus;
  sessionPreference: SessionRememberPreference;
  activeBoardId: string | null;
  activeBoardLabel: string | null;
  pendingPromptBoardId: string | null;
  pendingPromptBoardLabel: string | null;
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

function createInitialSnapshot(): AutonomousBoardSnapshot {
  const stored = readStoredPermission();
  return {
    controlState: 'USER_CONTROL',
    permission: stored?.permission ?? 'unset',
    sessionPreference: stored?.sessionPreference ?? 'this_session',
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    activityStatus: 'User in manual control',
    speedMs: typeof stored?.speedMs === 'number' ? Math.max(250, stored.speedMs) : 500,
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
    if (keepBoardId !== null && id !== state.activeBoardId) continue;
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

export function setAutonomousSpeedMs(speedMs: number): void {
  const clamped = Math.max(40, Math.min(60000, Math.round(speedMs)));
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
 * If permission has already been explicitly granted under the active session preference,
 * activates SYSTEM_CONTROL immediately (and disconnects any previously controlled board).
 * Otherwise opens the "May I take over the board?" permission dialog without starting control.
 */
export function requestBoardControl(
  boardId: string,
  boardLabel: string
): 'activated' | 'prompted' {
  // Prevent duplicate activations if already controlling this exact board
  if (
    state.permission === 'granted' &&
    state.activeBoardId === boardId &&
    state.controlState === 'SYSTEM_CONTROL'
  ) {
    return 'activated';
  }

  if (state.permission === 'granted') {
    invokeCleanupForOtherBoards(boardId);
    setState({
      controlState: 'SYSTEM_CONTROL',
      activeBoardId: boardId,
      activeBoardLabel: boardLabel,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      activityStatus: `System controlling ${boardLabel}`,
      generation: state.generation + 1,
    });
    return 'activated';
  }

  setState({
    pendingPromptBoardId: boardId,
    pendingPromptBoardLabel: boardLabel,
  });
  return 'prompted';
}

export function respondToControlPermission(
  decision: 'grant' | 'deny' | 'not_now',
  sessionPreference: SessionRememberPreference = state.sessionPreference
): AutonomousBoardSnapshot {
  const targetBoardId = state.pendingPromptBoardId || state.activeBoardId || 'nexus-chess';
  const targetBoardLabel = state.pendingPromptBoardLabel || state.activeBoardLabel || 'NEXUS Board';

  if (decision === 'grant') {
    invokeCleanupForOtherBoards(targetBoardId);
    persistPermissionPreference('granted', sessionPreference, state.speedMs);
    setState({
      permission: 'granted',
      sessionPreference,
      controlState: 'SYSTEM_CONTROL',
      activeBoardId: targetBoardId,
      activeBoardLabel: targetBoardLabel,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      activityStatus: `System controlling ${targetBoardLabel}`,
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
      controlState: 'USER_CONTROL',
      activeBoardId: null,
      activeBoardLabel: null,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      activityStatus: 'Control permission denied — User control active',
      generation: state.generation + 1,
    });
    return state;
  }

  // 'not_now': close dialog cleanly without taking control or saving permanent denial
  setState({
    controlState: 'USER_CONTROL',
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    activityStatus: 'User in manual control',
  });
  return state;
}

export function pauseAutonomousControl(boardId?: string): void {
  if (boardId && state.activeBoardId && state.activeBoardId !== boardId) return;
  if (state.controlState !== 'SYSTEM_CONTROL') return;
  setState({
    controlState: 'PAUSED',
    activityStatus: 'System control paused — User can act or resume',
    generation: state.generation + 1,
  });
}

export function resumeAutonomousControl(boardId: string, boardLabel?: string): boolean {
  if (state.permission !== 'granted') {
    requestBoardControl(boardId, boardLabel || 'NEXUS Board');
    return false;
  }
  invokeCleanupForOtherBoards(boardId);
  setState({
    controlState: 'SYSTEM_CONTROL',
    activeBoardId: boardId,
    activeBoardLabel: boardLabel || state.activeBoardLabel || 'NEXUS Board',
    activityStatus: `Resumed system control on ${boardLabel || state.activeBoardLabel || 'board'}`,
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
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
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
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    activityStatus: 'Permission revoked — User control active',
    generation: state.generation + 1,
  });
}

/**
 * Safely disconnects autonomous control when a game ends, restarts, or switches.
 * If remember preference is 'ask_each_time', resets granted permission after disconnect.
 */
export function disconnectBoardController(boardId: string, reason = 'Session disconnected'): void {
  cleanupCallbacks.get(boardId)?.();
  const shouldClearOneTimePermission = state.sessionPreference === 'ask_each_time';
  if (state.activeBoardId === boardId || state.pendingPromptBoardId === boardId) {
    setState({
      controlState: 'USER_CONTROL',
      permission: shouldClearOneTimePermission ? 'unset' : state.permission,
      activeBoardId: null,
      activeBoardLabel: null,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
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
    state.generation === expectedGeneration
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
    activeBoardId: null,
    activeBoardLabel: null,
    pendingPromptBoardId: null,
    pendingPromptBoardLabel: null,
    activityStatus: 'User in manual control',
    speedMs: 500,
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
      activeBoardId: null,
      activeBoardLabel: null,
      pendingPromptBoardId: null,
      pendingPromptBoardLabel: null,
      activityStatus: 'User in manual control',
      speedMs: 500,
      generation: 1,
    })
  );
}
