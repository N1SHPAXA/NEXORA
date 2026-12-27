import { useCallback, useEffect, useState } from 'react';
import {
  BatteryCharging,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Power,
  ShieldAlert,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { NexusLogo } from './NexusLogo';

interface NexusAndroidBridge {
  openOrbSettings?: () => void;
  enableFloatingLogo?: () => void;
  disableFloatingLogo?: () => void;
  hideFloatingLogoTemporarily?: () => void;
  restoreFloatingLogo?: () => void;
  setDualLaunchEnabled?: (enabled: boolean) => void;
  openOverlayPermissionSettings?: () => void;
  openBatteryOptimizationSettings?: () => void;
  getFloatingLogoStatus?: () => string;
  checkForUpdate?: () => void;
  getAppVersion?: () => string;
}

interface FloatingLogoStatus {
  enabled: boolean;
  tempHidden: boolean;
  dualLaunchEnabled?: boolean;
  hasOverlayPermission: boolean;
  hasNotificationPermission: boolean;
  batteryUnrestricted: boolean;
  serviceRunning: boolean;
  version: string;
}

function getBridge(): NexusAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as Window & { NexusAndroid?: NexusAndroidBridge }).NexusAndroid;
  if (!bridge || typeof bridge.getFloatingLogoStatus !== 'function') return null;
  return bridge;
}

export function FloatingLogoSettingsCard() {
  const bridge = getBridge();
  const [status, setStatus] = useState<FloatingLogoStatus | null>(null);

  const refresh = useCallback(() => {
    const b = getBridge();
    if (!b || typeof b.getFloatingLogoStatus !== 'function') return;
    try {
      const parsed = JSON.parse(b.getFloatingLogoStatus()) as FloatingLogoStatus;
      setStatus(parsed);
    } catch {
      // Ignore malformed bridge response
    }
  }, []);

  useEffect(() => {
    if (!bridge) return;
    refresh();
    const handler = () => refresh();
    window.addEventListener('nexus-native-status-changed', handler);
    window.addEventListener('focus', handler);
    return () => {
      window.removeEventListener('nexus-native-status-changed', handler);
      window.removeEventListener('focus', handler);
    };
  }, [bridge, refresh]);

  // Website keeps its exact normal interface; card only renders inside the Android APK
  if (!bridge) return null;

  const isEnabled = Boolean(status?.enabled);
  const isTempHidden = Boolean(status?.tempHidden);
  const dualLaunchOn = status?.dualLaunchEnabled !== false;
  const hasOverlay = Boolean(status?.hasOverlayPermission);
  const hasNotif = Boolean(status?.hasNotificationPermission);
  const batteryOk = Boolean(status?.batteryUnrestricted);

  const stateLabel = !isEnabled
    ? 'Disabled'
    : isTempHidden
      ? 'Hidden Temporarily'
      : 'Active Over Apps';

  const stateClass = !isEnabled
    ? 'text-slate-400 border-white/15 bg-white/5'
    : isTempHidden
      ? 'text-amber-300 border-amber-400/35 bg-amber-500/10'
      : 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10';

  return (
    <section className="rounded-2xl border border-violet-400/30 bg-[#0C101C] p-5 sm:p-6 space-y-5 shadow-[0_20px_50px_-24px_rgba(124,58,237,0.5)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="flex items-center gap-3">
          <NexusLogo size="sm" showWordmark={false} animated />
          <div>
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <span>NEXORA Floating Logo</span>
              <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                v{status?.version || '1.404.03'}
              </span>
            </h2>
            <p className="text-xs text-slate-400">
              System-wide draggable Android floating bubble — stays visible across apps and remembers your preference after restart.
            </p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold ${stateClass}`}>
          {isEnabled && !isTempHidden ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : isTempHidden ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Power className="h-3.5 w-3.5" />
          )}
          {stateLabel}
        </span>
      </div>

      {/* Overlay permission explanation */}
      {!hasOverlay && (
        <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-100 leading-relaxed">
            <ShieldAlert className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
            <span>
              <strong>Overlay permission required:</strong> Allow &ldquo;Display over other apps&rdquo; so Android lets the floating NEXORA logo stay visible on your home screen and over other apps.
            </span>
          </div>
          <button
            type="button"
            onClick={() => bridge.openOverlayPermissionSettings?.()}
            className="shrink-0 rounded-xl bg-amber-400 hover:bg-amber-300 px-3.5 py-2 text-xs font-extrabold text-slate-950 whitespace-nowrap"
          >
            Allow Overlay
          </button>
        </div>
      )}

      {/* Primary Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            bridge.enableFloatingLogo?.();
            window.setTimeout(refresh, 250);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-4 py-3 text-xs font-extrabold text-white"
        >
          <Sparkles className="h-4 w-4" />
          <span>Enable Floating Logo</span>
        </button>

        <button
          type="button"
          onClick={() => {
            bridge.disableFloatingLogo?.();
            window.setTimeout(refresh, 250);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 px-4 py-3 text-xs font-bold text-rose-200"
        >
          <Power className="h-4 w-4" />
          <span>Disable Floating Logo</span>
        </button>

        <button
          type="button"
          onClick={() => {
            bridge.hideFloatingLogoTemporarily?.();
            window.setTimeout(refresh, 250);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#121628] hover:bg-[#191F38] px-4 py-2.5 text-xs font-bold text-slate-200"
        >
          <EyeOff className="h-4 w-4 text-amber-300" />
          <span>Hide Temporarily</span>
        </button>

        <button
          type="button"
          onClick={() => {
            bridge.restoreFloatingLogo?.();
            window.setTimeout(refresh, 250);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-4 py-2.5 text-xs font-bold text-cyan-200"
        >
          <Eye className="h-4 w-4" />
          <span>Restore Logo</span>
        </button>
      </div>

      {/* Dual-Launch Icon Mode */}
      <div className="rounded-xl border border-white/10 bg-[#080B14] p-4 flex items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="text-xs font-bold text-white">Dual-Launch App Icon</div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            1st tap activates Floating BRAWL on your home screen &middot; 2nd tap opens the full app. Long-press the icon anytime for direct shortcuts.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={dualLaunchOn}
          onClick={() => {
            bridge.setDualLaunchEnabled?.(!dualLaunchOn);
            window.setTimeout(refresh, 150);
          }}
          className={`shrink-0 rounded-xl border px-3.5 py-2 text-[11px] font-extrabold transition-colors whitespace-nowrap ${
            dualLaunchOn
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
              : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
          }`}
        >
          {dualLaunchOn ? 'ON' : 'OFF'}
        </button>
      </div>

      {/* Android Permissions & Background Health */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
        <button
          type="button"
          onClick={() => bridge.openOverlayPermissionSettings?.()}
          className="rounded-xl border border-white/10 bg-[#080B14] hover:border-violet-400/40 p-3 text-left space-y-1"
        >
          <div className="flex items-center gap-1.5 text-slate-400">
            <Layers className="h-3.5 w-3.5 text-violet-300" />
            <span>Overlay Permission</span>
          </div>
          <div className={`font-bold ${hasOverlay ? 'text-emerald-300' : 'text-amber-300'}`}>
            {hasOverlay ? 'Granted' : 'Tap to Allow'}
          </div>
        </button>

        <div className="rounded-xl border border-white/10 bg-[#080B14] p-3 space-y-1">
          <div className="flex items-center gap-1.5 text-slate-400">
            <Smartphone className="h-3.5 w-3.5 text-cyan-300" />
            <span>Notifications (13+)</span>
          </div>
          <div className={`font-bold ${hasNotif ? 'text-emerald-300' : 'text-amber-300'}`}>
            {hasNotif ? 'Granted' : 'Recommended'}
          </div>
        </div>

        <button
          type="button"
          onClick={() => bridge.openBatteryOptimizationSettings?.()}
          className="rounded-xl border border-white/10 bg-[#080B14] hover:border-violet-400/40 p-3 text-left space-y-1"
        >
          <div className="flex items-center gap-1.5 text-slate-400">
            <BatteryCharging className="h-3.5 w-3.5 text-emerald-300" />
            <span>Battery Mode</span>
          </div>
          <div className={`font-bold ${batteryOk ? 'text-emerald-300' : 'text-cyan-200'}`}>
            {batteryOk ? 'Unrestricted' : 'Tap to Optimize'}
          </div>
        </button>
      </div>

      {/* Advanced native controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10 text-[11px] text-slate-400">
        <span>Drag freely anywhere on screen. Never covers secure screens or permission dialogs.</span>
        <button
          type="button"
          onClick={() => bridge.openOrbSettings?.()}
          className="font-bold text-violet-300 hover:text-violet-200 whitespace-nowrap"
        >
          Advanced Screen Vision &amp; Updates →
        </button>
      </div>
    </section>
  );
}
