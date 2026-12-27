import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Power,
  Radar,
  ShieldCheck,
  Smartphone,
  Square,
  Swords,
  Zap,
} from 'lucide-react';
import {
  activateNativeBrawlBoom,
  getNativeFloatingLogoStatus,
  hasNativeAndroidBridge,
  setBrawlMasterActive,
  stopNativeBrawlBoom,
  toggleNativeBrawlBoomScan,
  useBrawlSettings,
  type NativeFloatingLogoStatus,
} from '../../services/brawlPreferences';
import type { ToastType } from '../ToastContext';
import { BrawlControlHub } from './BrawlControlHub';
import { BrawlLogo } from './BrawlLogo';

export interface BrawlBoomViewProps {
  onBack: () => void;
  onOpenDownload: () => void;
  onOpenEngineBrawl: () => void;
  onNotify?: (message: string, tone?: ToastType) => void;
}

export function BrawlBoomView({
  onBack,
  onOpenDownload,
  onOpenEngineBrawl,
  onNotify,
}: BrawlBoomViewProps) {
  const settings = useBrawlSettings();
  const [nativeAvailable, setNativeAvailable] = useState(() => hasNativeAndroidBridge());
  const [nativeStatus, setNativeStatus] = useState<NativeFloatingLogoStatus | null>(() =>
    getNativeFloatingLogoStatus()
  );

  useEffect(() => {
    const syncNative = () => {
      setNativeAvailable(hasNativeAndroidBridge());
      setNativeStatus(getNativeFloatingLogoStatus());
    };
    syncNative();
    window.addEventListener('nexus-native-status-changed', syncNative);
    window.addEventListener('focus', syncNative);
    return () => {
      window.removeEventListener('nexus-native-status-changed', syncNative);
      window.removeEventListener('focus', syncNative);
    };
  }, []);

  const isActive = Boolean(nativeStatus?.active || nativeStatus?.serviceRunning || settings.active);
  const isScanning = Boolean(nativeStatus?.scanning || settings.scanningEnabled);

  function handleActivate() {
    if (nativeAvailable && activateNativeBrawlBoom()) {
      setBrawlMasterActive(true, { openPanel: false, autoScan: true });
      setNativeStatus(getNativeFloatingLogoStatus());
      onNotify?.('BRAWL BOOM floating assistant activated.', 'success');
      return;
    }
    setBrawlMasterActive(true, { openPanel: true, autoScan: true });
    onNotify?.('BRAWL BOOM activated in browser mode.', 'success');
  }

  function handleStop() {
    if (nativeAvailable && stopNativeBrawlBoom()) {
      setBrawlMasterActive(false);
      setNativeStatus(getNativeFloatingLogoStatus());
      onNotify?.('BRAWL BOOM stopped.', 'info');
      return;
    }
    setBrawlMasterActive(false);
    onNotify?.('BRAWL BOOM stopped.', 'info');
  }

  function handleToggleScan() {
    if (nativeAvailable && toggleNativeBrawlBoomScan()) {
      setNativeStatus(getNativeFloatingLogoStatus());
      onNotify?.(isScanning ? 'Board scan paused.' : 'Board scan started.', 'info');
      return;
    }
    const next = !settings.scanningEnabled;
    setBrawlMasterActive(true, { openPanel: true, autoScan: next });
    onNotify?.(next ? 'Board scan started.' : 'Board scan paused.', 'info');
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 animate-panel-enter">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenEngineBrawl}
            className="inline-flex items-center gap-2 rounded-xl border border-purple-400/30 bg-purple-500/10 px-3.5 py-2 text-xs font-semibold text-purple-100 hover:bg-purple-500/20"
          >
            <Swords className="h-4 w-4" />
            <span>Engine Brawl</span>
          </button>
          {!nativeAvailable && (
            <button
              type="button"
              onClick={onOpenDownload}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:from-violet-500 hover:to-indigo-500"
            >
              <Download className="h-4 w-4" />
              <span>Get Android App</span>
            </button>
          )}
        </div>
      </div>

      <section className="relative overflow-hidden rounded-3xl border border-purple-400/35 bg-[linear-gradient(145deg,rgba(14,10,30,0.96)_0%,rgba(7,6,15,0.98)_58%,rgba(8,15,32,0.96)_100%)] p-5 sm:p-7 shadow-[inset_0_1px_0_rgba(233,213,255,0.16),0_26px_64px_-24px_rgba(109,40,217,0.65)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_70%_at_10%_0%,rgba(139,92,246,0.24),transparent_60%),radial-gradient(ellipse_50%_60%_at_95%_100%,rgba(56,189,248,0.18),transparent_60%)]"
        />

        <div className="relative z-10 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2.5">
            <BrawlLogo
              size="lg"
              active={isActive}
              animated={isActive}
              scanning={isActive && isScanning}
              subtitle="Instant Launch · Live Board Detection · Unified Controls"
            />
            <p className="max-w-xl text-sm text-slate-300">
              Launch and control the NEXORA BRAWL floating chess assistant from one screen. Use
              it directly in the browser or with the native Android floating overlay.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!isActive ? (
              <button
                type="button"
                onClick={handleActivate}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-violet-900/40 hover:from-violet-500 hover:to-indigo-500"
              >
                <Zap className="h-4 w-4" />
                <span>Activate BRAWL BOOM</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleToggleScan}
                  className="inline-flex items-center gap-2 rounded-xl border border-purple-300/45 bg-purple-500/20 px-4 py-2.5 text-xs font-bold text-purple-100 hover:bg-purple-500/30"
                >
                  {isScanning ? <Square className="h-3.5 w-3.5" /> : <Radar className="h-3.5 w-3.5" />}
                  <span>{isScanning ? 'Pause Scan' : 'Start Scan'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25"
                >
                  <Power className="h-3.5 w-3.5" />
                  <span>Stop</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="relative z-10 mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Zap className="h-4 w-4 text-violet-400" />
              <span>Engine Status</span>
            </div>
            <p className="mt-1.5 font-mono text-xs text-slate-400">
              {isActive ? (isScanning ? 'Active · Scanning' : 'Active · Standby') : 'Inactive'}
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Smartphone className="h-4 w-4 text-sky-400" />
              <span>Runtime Bridge</span>
            </div>
            <p className="mt-1.5 font-mono text-xs text-slate-400">
              {nativeAvailable ? 'Android Native Overlay Connected' : 'Web Floating Assistant Mode'}
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>Permissions</span>
            </div>
            <p className="mt-1.5 font-mono text-xs text-slate-400">
              {nativeAvailable
                ? nativeStatus?.hasOverlayPermission
                  ? 'Overlay Granted'
                  : 'Overlay Permission Needed'
                : 'Ready in Browser'}
            </p>
          </div>
        </div>
      </section>

      <BrawlControlHub />
    </div>
  );
}
