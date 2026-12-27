import { useEffect, useState } from 'react';
import { CHESS_BOTS, INFINIT_ENTITY } from '../data/chessBots';
import {
  DEFAULT_BRAWL_SETTINGS,
  type BrawlAutoPlayStatus,
  type BrawlHighlightMode,
  type BrawlPermissionState,
  type BrawlPersonality,
  type BrawlSettings,
  type BrawlSideSelection,
  type BrawlSuggestion,
  type BrawlTimeControlClass,
  type BrawlWhichPlay,
} from '../types/brawl';
import {
  BRAWL_SCAN_POLL_MS,
  clampResponseTimeMs,
  getNexusFloatingBridge,
} from './brawlLogic';
import {
  clearBrawlSuggestion,
  resetBrawlLiveSnapshot,
} from './brawlLiveStore';

interface NativeBrawlSyncBridge {
  getBrawlSyncState?: () => string;
  syncBrawlSettingsFromWeb?: (json: string) => void;
  syncLastAnalysisFromWeb?: (json: string) => void;
  openBrawlPanel?: () => void;
  enableFloatingLogo?: () => void;
  disableFloatingLogo?: () => void;
  getFloatingLogoStatus?: () => string;
  openOverlayPermissionSettings?: () => void;
  openBatteryOptimizationSettings?: () => void;
  requestNotificationPermission?: () => void;
  openAppNotificationSettings?: () => void;
  requestScreenCapturePermission?: () => void;
  activateBrawlBoom?: () => void;
  stopBrawlBoom?: () => void;
  toggleBrawlBoomScan?: () => void;
  minimizeToBackground?: () => void;
}

export interface NativeFloatingLogoStatus {
  enabled: boolean;
  tempHidden: boolean;
  hasOverlayPermission: boolean;
  hasNotificationPermission?: boolean;
  notificationRequired?: boolean;
  notificationDeniedPermanently?: boolean;
  batteryUnrestricted?: boolean;
  androidSdkInt?: number;
  serviceRunning: boolean;
  bubbleVisible?: boolean;
  hasMediaProjection?: boolean;
  scanning?: boolean;
  active?: boolean;
  boardDetected?: boolean;
  boardConfidence?: number;
  detectedTurn?: string;
  suggestedMoveSan?: string;
  suggestedPiece?: string;
  evalLabel?: string;
  lastReason?: string;
  version?: string;
}

export function isFloatingOverlayRoute(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.pathname.replace(/\/+$/, '') === '/floating-brawl';
}

function getNativeSyncBridge(): NativeBrawlSyncBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as Window & { NexusAndroid?: NativeBrawlSyncBridge }).NexusAndroid;
  return bridge || null;
}

export function hasNativeAndroidBridge(): boolean {
  const bridge = getNativeSyncBridge();
  return Boolean(bridge && typeof bridge.getFloatingLogoStatus === 'function');
}

export function getNativeFloatingLogoStatus(): NativeFloatingLogoStatus | null {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.getFloatingLogoStatus !== 'function') return null;
  try {
    const raw = bridge.getFloatingLogoStatus();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeFloatingLogoStatus>;
    return {
      enabled: Boolean(parsed.enabled),
      tempHidden: Boolean(parsed.tempHidden),
      hasOverlayPermission: Boolean(parsed.hasOverlayPermission),
      hasNotificationPermission:
        typeof parsed.hasNotificationPermission === 'boolean'
          ? parsed.hasNotificationPermission
          : undefined,
      notificationRequired:
        typeof parsed.notificationRequired === 'boolean' ? parsed.notificationRequired : undefined,
      notificationDeniedPermanently:
        typeof parsed.notificationDeniedPermanently === 'boolean'
          ? parsed.notificationDeniedPermanently
          : undefined,
      batteryUnrestricted:
        typeof parsed.batteryUnrestricted === 'boolean' ? parsed.batteryUnrestricted : undefined,
      androidSdkInt:
        typeof parsed.androidSdkInt === 'number' ? parsed.androidSdkInt : undefined,
      serviceRunning: Boolean(parsed.serviceRunning),
      bubbleVisible: typeof parsed.bubbleVisible === 'boolean' ? parsed.bubbleVisible : undefined,
      hasMediaProjection:
        typeof parsed.hasMediaProjection === 'boolean' ? parsed.hasMediaProjection : undefined,
      scanning: typeof parsed.scanning === 'boolean' ? parsed.scanning : undefined,
      active: typeof parsed.active === 'boolean' ? parsed.active : undefined,
      boardDetected: typeof parsed.boardDetected === 'boolean' ? parsed.boardDetected : undefined,
      boardConfidence:
        typeof parsed.boardConfidence === 'number' ? parsed.boardConfidence : undefined,
      detectedTurn: typeof parsed.detectedTurn === 'string' ? parsed.detectedTurn : undefined,
      suggestedMoveSan:
        typeof parsed.suggestedMoveSan === 'string' ? parsed.suggestedMoveSan : undefined,
      suggestedPiece: typeof parsed.suggestedPiece === 'string' ? parsed.suggestedPiece : undefined,
      evalLabel: typeof parsed.evalLabel === 'string' ? parsed.evalLabel : undefined,
      lastReason: typeof parsed.lastReason === 'string' ? parsed.lastReason : undefined,
      version: typeof parsed.version === 'string' ? parsed.version : undefined,
    };
  } catch {
    return null;
  }
}

export function isNativeFloatingOrbActive(): boolean {
  const st = getNativeFloatingLogoStatus();
  if (!st) return false;
  return Boolean(st.hasOverlayPermission && !st.tempHidden && (st.serviceRunning || st.enabled));
}

export function openNativeBrawlPanel(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.openBrawlPanel !== 'function') return false;
  try {
    bridge.openBrawlPanel();
    return true;
  } catch {
    return false;
  }
}

export function disableNativeFloatingLogo(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.disableFloatingLogo !== 'function') return false;
  try {
    bridge.disableFloatingLogo();
    return true;
  } catch {
    return false;
  }
}

export function openNativeOverlaySettings(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.openOverlayPermissionSettings !== 'function') return false;
  try {
    bridge.openOverlayPermissionSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeBatterySettings(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.openBatteryOptimizationSettings !== 'function') return false;
  try {
    bridge.openBatteryOptimizationSettings();
    return true;
  } catch {
    return false;
  }
}

export function requestNativeNotificationPermission(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.requestNotificationPermission !== 'function') return false;
  try {
    bridge.requestNotificationPermission();
    return true;
  } catch {
    return false;
  }
}

export function openNativeNotificationSettings(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.openAppNotificationSettings !== 'function') return false;
  try {
    bridge.openAppNotificationSettings();
    return true;
  } catch {
    return false;
  }
}

export function requestNativeScreenCapture(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.requestScreenCapturePermission !== 'function') return false;
  try {
    bridge.requestScreenCapturePermission();
    return true;
  } catch {
    return false;
  }
}

export function activateNativeBrawlBoom(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge) return false;
  try {
    if (typeof bridge.activateBrawlBoom === 'function') {
      bridge.activateBrawlBoom();
      return true;
    }
    if (typeof bridge.enableFloatingLogo === 'function') {
      bridge.enableFloatingLogo();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function stopNativeBrawlBoom(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge) return false;
  try {
    if (typeof bridge.stopBrawlBoom === 'function') {
      bridge.stopBrawlBoom();
      return true;
    }
    if (typeof bridge.disableFloatingLogo === 'function') {
      bridge.disableFloatingLogo();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function toggleNativeBrawlBoomScan(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.toggleBrawlBoomScan !== 'function') return false;
  try {
    bridge.toggleBrawlBoomScan();
    return true;
  } catch {
    return false;
  }
}

export function minimizeAndroidApp(): boolean {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.minimizeToBackground !== 'function') return false;
  try {
    bridge.minimizeToBackground();
    return true;
  } catch {
    return false;
  }
}

export function snapResponseDelayMs(raw: unknown): number {
  return clampResponseTimeMs(raw, DEFAULT_BRAWL_SETTINGS.responseDelayMs);
}

const STORAGE_KEY = 'nexus_brawl_settings_v3';
const CHANNEL_NAME = 'nexus_brawl_sync_v3';
const VALID_BOT_IDS = new Set([...CHESS_BOTS.map((b) => b.id), INFINIT_ENTITY.id]);

const VALID_PERSONALITIES = new Set<BrawlPersonality>([
  'balanced',
  'aggressive',
  'defensive',
  'positional',
  'tactical',
  'endgame_specialist',
]);

const VALID_TIME_CLASSES = new Set<BrawlTimeControlClass>([
  'classical',
  'rapid',
  'blitz',
  'bullet',
  'ultrabullet',
]);

const VALID_HIGHLIGHTS = new Set<BrawlHighlightMode>([
  'none',
  'which_piece',
  'hint',
  'best_move',
  'analysis',
]);

const VALID_SIDE_SELECTIONS = new Set<BrawlSideSelection>(['white', 'black', 'both']);
const VALID_AUTO_PLAY_STATUSES = new Set<BrawlAutoPlayStatus>([
  'idle',
  'running',
  'paused',
  'stopped',
]);

let cachedSettings: BrawlSettings | null = null;
const listeners = new Set<(next: BrawlSettings, meta?: { fromExtension?: boolean; fromNative?: boolean }) => void>();

/**
 * Merges only shared engine/config fields from another window or native process
 * so opening `/floating-brawl` never forces `MainActivity` to mount a second logo/scanner.
 */
function mergeSharedConfigOnly(cur: BrawlSettings, incoming: BrawlSettings): BrawlSettings {
  return sanitizeBrawlSettings({
    ...cur,
    sessionId: incoming.sessionId,
    updatedAt: incoming.updatedAt,
    selectedBotId: incoming.selectedBotId,
    personality: incoming.personality,
    whichPlay: incoming.whichPlay,
    responseDelayMs: incoming.responseDelayMs,
    timeLoopMs: incoming.timeLoopMs,
    difficultyEloOverride: incoming.difficultyEloOverride,
    timeControlClass: incoming.timeControlClass,
    highlightMode: incoming.highlightMode,
    autoDetectBoard: incoming.autoDetectBoard,
    showNotification: incoming.showNotification,
    overlay: { ...incoming.overlay },
  });
}

function hasSharedConfigDiff(a: BrawlSettings, b: BrawlSettings): boolean {
  return (
    a.sessionId !== b.sessionId ||
    a.selectedBotId !== b.selectedBotId ||
    a.personality !== b.personality ||
    a.whichPlay !== b.whichPlay ||
    a.responseDelayMs !== b.responseDelayMs ||
    a.timeLoopMs !== b.timeLoopMs ||
    a.overlay.enabled !== b.overlay.enabled ||
    Math.abs(a.overlay.opacity - b.overlay.opacity) > 0.001
  );
}

let syncChannel: BroadcastChannel | null = null;
if (typeof BroadcastChannel !== 'undefined') {
  try {
    syncChannel = new BroadcastChannel(CHANNEL_NAME);
    syncChannel.addEventListener('message', (evt) => {
      if (evt.data && evt.data.type === 'settings' && evt.data.payload) {
        const incoming = sanitizeBrawlSettings(evt.data.payload);
        if (cachedSettings && incoming.updatedAt < cachedSettings.updatedAt) {
          return;
        }
        // Inside Android's floating overlay or main app shell, only sync shared engine config
        // across windows — never hijack shell visibility/position/scanner state from the other window.
        const isolateShell = isFloatingOverlayRoute() || getNativeSyncBridge() !== null;
        const merged =
          isolateShell && cachedSettings
            ? mergeSharedConfigOnly(cachedSettings, incoming)
            : incoming;
        if (
          cachedSettings &&
          merged.updatedAt === cachedSettings.updatedAt &&
          !hasSharedConfigDiff(cachedSettings, merged) &&
          (isolateShell ||
            (merged.active === cachedSettings.active &&
              merged.panelOpen === cachedSettings.panelOpen &&
              merged.scanningEnabled === cachedSettings.scanningEnabled))
        ) {
          return;
        }
        cachedSettings = merged;
        if (!isFloatingOverlayRoute()) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
          } catch {
            // ignore storage quota errors
          }
        }
        listeners.forEach((fn) => fn(merged, { fromNative: true }));
      }
    });
  } catch {
    syncChannel = null;
  }
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, v));
}

function normalizeWhichPlay(raw: unknown, fallback: BrawlWhichPlay = 'w'): BrawlWhichPlay {
  if (typeof raw !== 'string') return fallback;
  const wp = raw.trim().toLowerCase();
  if (wp === 'b' || wp === 'black' || wp === 'which_black') return 'b';
  if (wp === 'w' || wp === 'white' || wp === 'which_white') return 'w';
  return fallback;
}

export function sanitizeBrawlSettings(raw: unknown): BrawlSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_BRAWL_SETTINGS,
      overlay: { ...DEFAULT_BRAWL_SETTINGS.overlay },
      permissions: { ...DEFAULT_BRAWL_SETTINGS.permissions },
    };
  }
  const r = raw as Record<string, unknown>;
  const ov = (r.overlay && typeof r.overlay === 'object' ? r.overlay : {}) as Record<string, unknown>;
  const pm = (r.permissions && typeof r.permissions === 'object' ? r.permissions : {}) as Record<string, unknown>;

  const rawBotId = typeof r.selectedBotId === 'string' ? r.selectedBotId : DEFAULT_BRAWL_SETTINGS.selectedBotId;
  const selectedBotId = VALID_BOT_IDS.has(rawBotId) ? rawBotId : DEFAULT_BRAWL_SETTINGS.selectedBotId;

  const personality: BrawlPersonality = VALID_PERSONALITIES.has(r.personality as BrawlPersonality)
    ? (r.personality as BrawlPersonality)
    : 'balanced';
  const timeControlClass: BrawlTimeControlClass = VALID_TIME_CLASSES.has(r.timeControlClass as BrawlTimeControlClass)
    ? (r.timeControlClass as BrawlTimeControlClass)
    : 'blitz';
  const highlightMode: BrawlHighlightMode = VALID_HIGHLIGHTS.has(r.highlightMode as BrawlHighlightMode)
    ? (r.highlightMode as BrawlHighlightMode)
    : 'best_move';

  const sessionId =
    typeof r.sessionId === 'string' && r.sessionId.trim().length > 0
      ? r.sessionId.trim().slice(0, 64)
      : DEFAULT_BRAWL_SETTINGS.sessionId;
  const updatedAt =
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt >= 0
      ? Math.round(r.updatedAt)
      : 0;

  const active = Boolean(r.active);
  const scanningEnabled = active ? Boolean(r.scanningEnabled) : false;
  const whichPlay = normalizeWhichPlay(r.whichPlay, 'w');
  const timeLoopMs = Math.round(clamp(r.timeLoopMs, 250, 15000, BRAWL_SCAN_POLL_MS));
  const responseDelayMs = clampResponseTimeMs(r.responseDelayMs, DEFAULT_BRAWL_SETTINGS.responseDelayMs);

  const rawSide = VALID_SIDE_SELECTIONS.has(r.sideSelection as BrawlSideSelection)
    ? (r.sideSelection as BrawlSideSelection)
    : null;
  const sideSelection = active ? rawSide : null;
  const rawAutoStatus = VALID_AUTO_PLAY_STATUSES.has(r.autoPlayStatus as BrawlAutoPlayStatus)
    ? (r.autoPlayStatus as BrawlAutoPlayStatus)
    : 'idle';
  const autoPlayStatus: BrawlAutoPlayStatus =
    active && sideSelection ? rawAutoStatus : 'idle';

  const buttonPosRaw = r.buttonPos as { x?: unknown; y?: unknown } | null;
  const buttonPos =
    buttonPosRaw && typeof buttonPosRaw.x === 'number' && typeof buttonPosRaw.y === 'number'
      ? { x: Math.round(buttonPosRaw.x), y: Math.round(buttonPosRaw.y) }
      : null;

  const panelPosRaw = r.panelPos as { x?: unknown; y?: unknown } | null;
  const panelPos =
    panelPosRaw && typeof panelPosRaw.x === 'number' && typeof panelPosRaw.y === 'number'
      ? { x: Math.round(panelPosRaw.x), y: Math.round(panelPosRaw.y) }
      : null;

  const permissions: BrawlPermissionState = {
    screenReadingGranted: pm.screenReadingGranted === undefined ? true : Boolean(pm.screenReadingGranted),
    screenCaptureGranted: Boolean(pm.screenCaptureGranted),
    overlayDisplayGranted: pm.overlayDisplayGranted === undefined ? true : Boolean(pm.overlayDisplayGranted),
    grantedAt: typeof pm.grantedAt === 'number' && Number.isFinite(pm.grantedAt) ? pm.grantedAt : null,
  };

  return {
    sessionId,
    updatedAt,
    active,
    panelOpen: Boolean(active && r.panelOpen),
    scanningEnabled,
    whichPlay,
    timeLoopMs,
    responseDelayMs,
    buttonPos,
    panelPos,
    selectedBotId,
    personality,
    difficultyEloOverride:
      typeof r.difficultyEloOverride === 'number' && Number.isFinite(r.difficultyEloOverride)
        ? Math.round(clamp(r.difficultyEloOverride, 400, 3500, 1800))
        : null,
    timeControlClass,
    responseBudgetMs: responseDelayMs,
    customBudgetMs: responseDelayMs,
    highlightMode,
    sideSelection,
    autoPlayStatus,
    autoDetectBoard: r.autoDetectBoard === undefined ? true : Boolean(r.autoDetectBoard),
    autoSync: true,
    showNotification: r.showNotification === undefined ? true : Boolean(r.showNotification),
    overlay: {
      enabled: ov.enabled === undefined ? true : Boolean(ov.enabled),
      opacity: clamp(ov.opacity, 0.2, 1.0, DEFAULT_BRAWL_SETTINGS.overlay.opacity),
      brightness: clamp(ov.brightness, 0.6, 1.6, DEFAULT_BRAWL_SETTINGS.overlay.brightness),
      purpleIntensity: clamp(ov.purpleIntensity, 0.3, 1.5, DEFAULT_BRAWL_SETTINGS.overlay.purpleIntensity),
      animationSpeed: clamp(ov.animationSpeed, 0.5, 2.0, DEFAULT_BRAWL_SETTINGS.overlay.animationSpeed),
      showArrow: false,
    },
    permissions,
  };
}

export function getBrawlSettings(): BrawlSettings {
  if (cachedSettings) return cachedSettings;
  if (typeof window === 'undefined') {
    cachedSettings = sanitizeBrawlSettings(DEFAULT_BRAWL_SETTINGS);
    return cachedSettings;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedSettings = sanitizeBrawlSettings(DEFAULT_BRAWL_SETTINGS);
    } else {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      // Preserve user preferences (bot, side, response delay, overlay style),
      // but NEVER auto-activate BRAWL or scanning on cold launch / page reload.
      cachedSettings = sanitizeBrawlSettings({
        ...parsed,
        active: false,
        panelOpen: false,
        scanningEnabled: false,
        sideSelection: null,
        autoPlayStatus: 'idle',
      });
    }
  } catch {
    cachedSettings = sanitizeBrawlSettings(DEFAULT_BRAWL_SETTINGS);
  }
  return cachedSettings;
}

export type BrawlSettingsPatch = Partial<Omit<BrawlSettings, 'overlay' | 'permissions'>> & {
  overlay?: Partial<BrawlSettings['overlay']>;
  permissions?: Partial<BrawlSettings['permissions']>;
};

export function updateBrawlSettings(
  updater: BrawlSettingsPatch | ((prev: BrawlSettings) => BrawlSettings),
  meta?: { fromExtension?: boolean; fromNative?: boolean }
): BrawlSettings {
  const prev = getBrawlSettings();
  const merged =
    typeof updater === 'function'
      ? updater(prev)
      : {
          ...prev,
          ...updater,
          overlay: {
            ...prev.overlay,
            ...(updater.overlay || {}),
          },
          permissions: {
            ...prev.permissions,
            ...(updater.permissions || {}),
          },
        };

  if (merged.active === false) {
    // Disabling the floating interface never deletes user preferences (bot, side, response time, sessionId).
    merged.panelOpen = false;
    merged.scanningEnabled = false;
    merged.sideSelection = null;
    merged.autoPlayStatus = 'idle';
  }

  merged.sessionId = prev.sessionId || DEFAULT_BRAWL_SETTINGS.sessionId;
  if (!meta?.fromNative) {
    merged.updatedAt = Math.max(Date.now(), prev.updatedAt + 1);
  } else if (typeof merged.updatedAt !== 'number' || merged.updatedAt <= 0) {
    merged.updatedAt = Date.now();
  }

  const next = sanitizeBrawlSettings(merged);
  cachedSettings = next;
  if (typeof window !== 'undefined') {
    const onOverlayRoute = isFloatingOverlayRoute();
    if (!onOverlayRoute) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    }
    if (!meta?.fromNative) {
      syncChannel?.postMessage({ type: 'settings', payload: next });
      const payload = JSON.stringify({
        sessionId: next.sessionId,
        updatedAt: next.updatedAt,
        selectedBotId: next.selectedBotId,
        personality: next.personality,
        whichPlay: next.whichPlay,
        responseDelayMs: next.responseDelayMs,
        timeLoopMs: next.timeLoopMs,
        overlayEnabled: next.overlay.enabled,
        overlayOpacity: next.overlay.opacity,
      });
      const bridge = getNativeSyncBridge();
      if (bridge && typeof bridge.syncBrawlSettingsFromWeb === 'function') {
        try {
          bridge.syncBrawlSettingsFromWeb(payload);
        } catch {
          // ignore bridge sync errors
        }
      }
      const floatingBridge = getNexusFloatingBridge();
      if (floatingBridge && typeof floatingBridge.syncSettingsFromFloating === 'function') {
        try {
          floatingBridge.syncSettingsFromFloating(payload);
        } catch {
          // ignore floating bridge sync errors
        }
      }
    }
  }
  if (!next.active) {
    resetBrawlLiveSnapshot();
  } else if (!next.scanningEnabled) {
    clearBrawlSuggestion();
  }
  listeners.forEach((fn) => fn(next, meta));
  return next;
}

export function pullNativeBrawlSync(): void {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.getBrawlSyncState !== 'function') return;
  try {
    const raw = bridge.getBrawlSyncState();
    if (!raw) return;
    const data = JSON.parse(raw) as Record<string, unknown>;
    const cur = getBrawlSettings();
    const remoteUpdatedAt =
      typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : 0;
    if (remoteUpdatedAt > 0 && cur.updatedAt > 0 && remoteUpdatedAt < cur.updatedAt) {
      return;
    }

    const patch: BrawlSettingsPatch = {};
    if (typeof data.sessionId === 'string' && data.sessionId.trim() && data.sessionId.trim() !== cur.sessionId) {
      patch.sessionId = data.sessionId.trim();
    }
    if (typeof data.selectedBotId === 'string' && VALID_BOT_IDS.has(data.selectedBotId) && data.selectedBotId !== cur.selectedBotId) {
      patch.selectedBotId = data.selectedBotId;
    }
    if (typeof data.personality === 'string' && VALID_PERSONALITIES.has(data.personality as BrawlPersonality) && data.personality !== cur.personality) {
      patch.personality = data.personality as BrawlPersonality;
    }
    if (typeof data.whichPlay === 'string') {
      const normalizedSide = normalizeWhichPlay(data.whichPlay, cur.whichPlay);
      if (normalizedSide !== cur.whichPlay) {
        patch.whichPlay = normalizedSide;
      }
    }
    if (typeof data.responseDelayMs === 'number' && Number.isFinite(data.responseDelayMs)) {
      const clampedDelay = clampResponseTimeMs(data.responseDelayMs);
      if (clampedDelay !== cur.responseDelayMs) {
        patch.responseDelayMs = clampedDelay;
      }
    }
    if (typeof data.timeLoopMs === 'number' && Number.isFinite(data.timeLoopMs)) {
      const clampedLoop = clamp(Math.round(data.timeLoopMs / 50) * 50, 250, 15000, cur.timeLoopMs);
      if (clampedLoop !== cur.timeLoopMs) {
        patch.timeLoopMs = clampedLoop;
      }
    }
    const overlayPatch: Partial<BrawlSettings['overlay']> = {};
    if (typeof data.overlayEnabled === 'boolean' && data.overlayEnabled !== cur.overlay.enabled) {
      overlayPatch.enabled = data.overlayEnabled;
    }
    if (typeof data.overlayOpacity === 'number' && Number.isFinite(data.overlayOpacity)) {
      const nextOpacity = clamp(data.overlayOpacity, 0.25, 1.0, 0.94);
      if (Math.abs(nextOpacity - cur.overlay.opacity) > 0.001) {
        overlayPatch.opacity = nextOpacity;
      }
    }
    if (Object.keys(overlayPatch).length > 0) {
      patch.overlay = overlayPatch;
    }
    // Skip no-op updates to eliminate cross-WebView sync ping-pong
    if (Object.keys(patch).length === 0) {
      return;
    }
    if (remoteUpdatedAt > 0) {
      patch.updatedAt = remoteUpdatedAt;
    }
    updateBrawlSettings(patch, { fromNative: true });
  } catch {
    // ignore malformed native sync payload
  }
}

export function pushLastAnalysisToNative(suggestion: BrawlSuggestion): void {
  const bridge = getNativeSyncBridge();
  if (!bridge || typeof bridge.syncLastAnalysisFromWeb !== 'function') return;
  try {
    bridge.syncLastAnalysisFromWeb(
      JSON.stringify({
        sessionId: getBrawlSettings().sessionId,
        fen: suggestion.fen,
        uci: suggestion.uci,
        san: suggestion.san,
        from: suggestion.fromSquare,
        to: suggestion.toSquare,
        piece: suggestion.movedPiece,
        promo: suggestion.promo,
        isCheck: suggestion.isCheck,
        isCheckmate: suggestion.isCheckmate,
        evaluationText: suggestion.evalLabel,
        depth: suggestion.depth,
        computeMs: suggestion.computeMs,
        pieceName: suggestion.movedPiece,
        moveCategory: suggestion.capturedPiece ? 'Tactical' : 'Strategic',
        consequence: suggestion.explanation || suggestion.hintText,
        botId: suggestion.botId,
        updatedAt: suggestion.computedAt,
      })
    );
  } catch {
    // ignore bridge errors
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('nexus-brawl-native-sync', () => {
    pullNativeBrawlSync();
  });
  queueMicrotask(() => {
    pullNativeBrawlSync();
  });
}

export function subscribeBrawlSettings(
  listener: (next: BrawlSettings, meta?: { fromExtension?: boolean; fromNative?: boolean }) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setBrawlMasterActive(
  nextActive: boolean,
  options?: { openPanel?: boolean; autoScan?: boolean }
): BrawlSettings {
  const hasNativeBridge = Boolean(getNativeSyncBridge()?.getFloatingLogoStatus);
  if (hasNativeBridge) {
    if (nextActive) {
      openNativeBrawlPanel();
      return updateBrawlSettings({
        active: true,
        panelOpen: options?.openPanel ?? false,
        scanningEnabled: options?.autoScan ?? true,
      });
    }
    disableNativeFloatingLogo();
    return updateBrawlSettings({
      active: false,
      panelOpen: false,
      scanningEnabled: false,
      sideSelection: null,
      autoPlayStatus: 'idle',
    });
  }

  return updateBrawlSettings({
    active: nextActive,
    panelOpen: nextActive ? (options?.openPanel ?? true) : false,
    scanningEnabled: nextActive ? (options?.autoScan ?? true) : false,
    ...(nextActive ? {} : { sideSelection: null, autoPlayStatus: 'idle' }),
  });
}

export function toggleBrawlActive(explicit?: boolean): BrawlSettings {
  const cur = getBrawlSettings();
  const nextActive = explicit !== undefined ? explicit : !cur.active;
  return setBrawlMasterActive(nextActive, { openPanel: nextActive, autoScan: nextActive });
}

export function clampFloatingCoord(
  x: number,
  y: number,
  width: number,
  height: number,
  margin = 12
): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y };
  const vv = window.visualViewport;
  const offsetLeft = vv?.offsetLeft ?? 0;
  const offsetTop = vv?.offsetTop ?? 0;
  const vw = vv?.width ?? window.innerWidth;
  const vh = vv?.height ?? window.innerHeight;
  const minX = offsetLeft + margin;
  const minY = offsetTop + margin;
  const maxX = Math.max(minX, offsetLeft + vw - width - margin);
  const maxY = Math.max(minY, offsetTop + vh - height - margin);
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, x))),
    y: Math.round(Math.max(minY, Math.min(maxY, y))),
  };
}

export function useBrawlSettings(): BrawlSettings {
  const [settings, setSettings] = useState<BrawlSettings>(() => getBrawlSettings());

  useEffect(() => {
    setSettings(getBrawlSettings());
    const handler = (next: BrawlSettings) => setSettings(next);
    listeners.add(handler);
    const onStorage = (evt: StorageEvent) => {
      if (evt.key === STORAGE_KEY && evt.newValue) {
        try {
          const parsed = sanitizeBrawlSettings(JSON.parse(evt.newValue));
          const isolateShell = isFloatingOverlayRoute() || getNativeSyncBridge() !== null;
          const next =
            isolateShell && cachedSettings
              ? mergeSharedConfigOnly(cachedSettings, parsed)
              : parsed;
          cachedSettings = next;
          setSettings(next);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(handler);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return settings;
}
