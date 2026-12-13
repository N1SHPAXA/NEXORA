import { useSyncExternalStore } from 'react';
import {
  getBrawlSettings,
  subscribeBrawlSettings,
  updateBrawlSettings,
} from './brawlPreferences';
import type { BrawlSettings } from '../types/brawl';

export interface ExtensionBridgeStatus {
  connected: boolean;
  version: string | null;
}

let bridgeStatus: ExtensionBridgeStatus = {
  connected: false,
  version: null,
};

const statusListeners = new Set<() => void>();
let initialized = false;

function emitStatus() {
  for (const fn of statusListeners) fn();
}

function toExtensionPatch(settings: BrawlSettings) {
  return {
    active: settings.active,
    panelOpen: settings.panelOpen,
    buttonPos: settings.buttonPos,
    panelPos: settings.panelPos,
    botId: settings.selectedBotId,
    personality: settings.personality,
    timeControlClass: settings.timeControlClass,
    responseBudgetMs: settings.responseBudgetMs,
    highlightMode: settings.highlightMode,
    sideSelection: settings.sideSelection,
    autoPlayStatus: settings.autoPlayStatus,
    screenReadingGranted: settings.permissions.screenReadingGranted,
    overlayDisplayGranted: settings.permissions.overlayDisplayGranted,
    overlayEnabled: settings.overlay.enabled,
    overlayOpacity: settings.overlay.opacity,
    overlayArrow: settings.overlay.showArrow,
    serverOrigin: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
  };
}

function sendSyncToExtension(settings: BrawlSettings) {
  if (typeof window === 'undefined') return;
  try {
    window.postMessage(
      {
        source: 'nexus-brawl-web',
        type: 'NEXUS_BRAWL_WEB_SYNC',
        payload: toExtensionPatch(settings),
      },
      window.location.origin
    );
  } catch {
    // ignore postMessage restrictions
  }
}

export function initBrawlExtensionBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  document.documentElement.dataset.nexusBrawlWebHost = 'true';

  if (initialized) {
    sendSyncToExtension(getBrawlSettings());
    return () => {};
  }
  initialized = true;

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as {
      source?: string;
      type?: string;
      version?: string;
      settings?: Record<string, unknown>;
    } | null;
    if (!data || data.source !== 'nexus-brawl-ext') return;

    if (data.type === 'NEXUS_BRAWL_EXT_HELLO') {
      bridgeStatus = {
        connected: true,
        version: typeof data.version === 'string' ? data.version : '1.0.0',
      };
      emitStatus();
      sendSyncToExtension(getBrawlSettings());
      return;
    }

    if (data.type === 'NEXUS_BRAWL_EXT_SYNC' && data.settings && typeof data.settings === 'object') {
      const ext = data.settings;
      const cur = getBrawlSettings();
      updateBrawlSettings(
        {
          active: typeof ext.active === 'boolean' ? ext.active : cur.active,
          panelOpen: typeof ext.panelOpen === 'boolean' ? ext.panelOpen : cur.panelOpen,
          buttonPos:
            ext.buttonPos && typeof ext.buttonPos === 'object'
              ? (ext.buttonPos as { x: number; y: number })
              : cur.buttonPos,
          panelPos:
            ext.panelPos && typeof ext.panelPos === 'object'
              ? (ext.panelPos as { x: number; y: number })
              : cur.panelPos,
          selectedBotId: typeof ext.botId === 'string' ? ext.botId : cur.selectedBotId,
          personality:
            typeof ext.personality === 'string'
              ? (ext.personality as BrawlSettings['personality'])
              : cur.personality,
          timeControlClass:
            typeof ext.timeControlClass === 'string'
              ? (ext.timeControlClass as BrawlSettings['timeControlClass'])
              : cur.timeControlClass,
          responseBudgetMs:
            typeof ext.responseBudgetMs === 'number' ? ext.responseBudgetMs : cur.responseBudgetMs,
          highlightMode:
            typeof ext.highlightMode === 'string'
              ? (ext.highlightMode as BrawlSettings['highlightMode'])
              : cur.highlightMode,
          sideSelection:
            ext.sideSelection === 'white' || ext.sideSelection === 'black' || ext.sideSelection === 'both'
              ? ext.sideSelection
              : ext.sideSelection === null
                ? null
                : cur.sideSelection,
          autoPlayStatus:
            ext.autoPlayStatus === 'idle' ||
            ext.autoPlayStatus === 'running' ||
            ext.autoPlayStatus === 'paused' ||
            ext.autoPlayStatus === 'stopped'
              ? ext.autoPlayStatus
              : cur.autoPlayStatus,
          overlay: {
            enabled: typeof ext.overlayEnabled === 'boolean' ? ext.overlayEnabled : cur.overlay.enabled,
            opacity: typeof ext.overlayOpacity === 'number' ? ext.overlayOpacity : cur.overlay.opacity,
            showArrow: typeof ext.overlayArrow === 'boolean' ? ext.overlayArrow : cur.overlay.showArrow,
          },
          permissions: {
            screenReadingGranted:
              typeof ext.screenReadingGranted === 'boolean'
                ? ext.screenReadingGranted
                : cur.permissions.screenReadingGranted,
            overlayDisplayGranted:
              typeof ext.overlayDisplayGranted === 'boolean'
                ? ext.overlayDisplayGranted
                : cur.permissions.overlayDisplayGranted,
          },
        },
        { fromExtension: true }
      );
    }
  };

  window.addEventListener('message', onMessage);
  const unsubPrefs = subscribeBrawlSettings((next, meta) => {
    if (!meta?.fromExtension) {
      sendSyncToExtension(next);
    }
  });

  // Ping extension in case content script loaded before React mounted
  try {
    window.postMessage(
      {
        source: 'nexus-brawl-web',
        type: 'NEXUS_BRAWL_WEB_HELLO',
        payload: toExtensionPatch(getBrawlSettings()),
      },
      window.location.origin
    );
  } catch {
    // ignore
  }

  return () => {
    window.removeEventListener('message', onMessage);
    unsubPrefs();
    initialized = false;
  };
}

export function subscribeExtensionBridgeStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function getExtensionBridgeStatus(): ExtensionBridgeStatus {
  return bridgeStatus;
}

export function useExtensionBridgeStatus(): ExtensionBridgeStatus {
  return useSyncExternalStore(
    subscribeExtensionBridgeStatus,
    getExtensionBridgeStatus,
    () => ({ connected: false, version: null })
  );
}
