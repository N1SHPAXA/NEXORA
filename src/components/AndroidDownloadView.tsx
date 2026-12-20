import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Download,
  ExternalLink,
  HardDrive,
  Info,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Swords,
  WifiOff,
} from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { NexusLogo } from './NexusLogo';
import { useToast } from './ToastContext';

interface AndroidReleasePayload {
  available: boolean;
  source: 'local' | 'github-release' | 'configured-url' | 'none';
  appName: string;
  packageId: string;
  version: string;
  versionCode: number;
  filename: string;
  sizeBytes: number;
  sha256: string | null;
  certSha256: string | null;
  minSdk: number;
  minAndroid: string;
  publishedAt: string | null;
  downloadUrl: string | null;
  directAssetUrl: string | null;
  releaseUrl: string | null;
  workflowUrl: string;
  githubRepo: string;
  reason: string | null;
}

interface Props {
  onBackHome: () => void;
  onEnterChessWorld: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Available on release';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatReleaseDate(iso: string | null): string {
  if (!iso) return 'Pending first release';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function AndroidDownloadView({ onBackHome, onEnterChessWorld }: Props) {
  const { pushToast } = useToast();
  const [release, setRelease] = useState<AndroidReleasePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const loadRelease = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch(
        forceRefresh ? '/api/brawl/android/release?refresh=1' : '/api/brawl/android/release',
        { cache: 'no-store' }
      );
      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as AndroidReleasePayload;
      setRelease(data);
    } catch {
      setFetchError('Could not check the latest Android release right now. Please try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadRelease(false);
  }, [loadRelease]);

  async function handleDownloadApk() {
    if (downloading) return;
    arcadeAudio.playClick();
    setDownloading(true);
    try {
      const res = await fetch('/api/brawl/android/release?refresh=1', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as AndroidReleasePayload | null;
      if (data) setRelease(data);

      if (
        res.ok &&
        data?.available &&
        typeof data.downloadUrl === 'string' &&
        (data.downloadUrl.startsWith('/api/brawl/download/') || data.downloadUrl.startsWith('https://'))
      ) {
        const anchor = document.createElement('a');
        anchor.href = data.downloadUrl;
        anchor.download = data.filename || `NEXUS-${data.version || '2.3.0'}.apk`;
        anchor.rel = 'noopener';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        pushToast(`Downloading ${data.filename || 'NEXUS Android APK'}...`, 'success');
      } else {
        pushToast(
          data?.reason ||
            'No signed Android APK has been published yet. Run the GitHub Actions release workflow first.',
          'info'
        );
      }
    } catch {
      pushToast('Failed to start APK download. Please check your connection and retry.', 'error');
    } finally {
      setDownloading(false);
    }
  }

  async function handleCopyHash() {
    if (!release?.sha256) return;
    try {
      await navigator.clipboard.writeText(release.sha256);
      setCopiedHash(true);
      pushToast('SHA-256 checksum copied.', 'success');
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      pushToast('Could not copy checksum automatically.', 'info');
    }
  }

  const isAvailable = Boolean(release?.available);
  const versionLabel = release ? `v${release.version} (build ${release.versionCode})` : 'v2.3.0 (build 230)';
  const sizeLabel = release && release.sizeBytes > 0 ? formatBytes(release.sizeBytes) : isAvailable ? 'Verified APK' : '—';
  const minAndroid = release?.minAndroid || 'Android 8.0+';
  const packageId = release?.packageId || 'com.nexus.brawl';
  const repoUrl = `https://github.com/${release?.githubRepo || 'N1SHPAXA/NEXUS'}`;
  const releasesUrl = release?.releaseUrl || `${repoUrl}/releases`;
  const workflowUrl = release?.workflowUrl || `${repoUrl}/actions/workflows/android-release.yml`;

  return (
    <div className="animate-panel-enter space-y-8 pb-12">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl border border-violet-400/25 bg-[#0A0D18] p-6 sm:p-10 shadow-[0_30px_90px_-30px_rgba(79,70,229,0.5)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_75%_at_85%_20%,rgba(124,58,237,0.32),transparent_65%),radial-gradient(ellipse_55%_65%_at_12%_85%,rgba(34,211,238,0.18),transparent_65%)]"
        />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-center">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <NexusLogo size="md" animated />
              <span className="h-5 w-px bg-white/15" />
              <span className="inline-flex items-center gap-1.5 font-display text-xs font-extrabold tracking-[0.2em] text-cyan-300 uppercase">
                <Swords className="h-3.5 w-3.5 text-violet-300" />
                NEXUS BRAWL · Android Edition
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.06]">
              Download{' '}
              <span className="bg-gradient-to-r from-violet-300 via-indigo-300 to-cyan-300 bg-clip-text text-transparent">
                NEXUS for Android
              </span>
            </h1>

            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Get the official signed Android APK — not a ZIP archive. Launch straight into CHESS VOID, all 25 calibrated bots, DEATHBATTEL, multiplayer rooms, friends, wallet, customization, and the native floating BRAWL orb with offline Stockfish 17.1 WASM.
            </p>

            {/* Primary CTA */}
            <div className="pt-1 flex flex-wrap items-center gap-3">
              {loading ? (
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center gap-2 rounded-xl border border-violet-300/30 bg-violet-600/40 px-6 py-3.5 text-sm font-extrabold uppercase tracking-wide text-white/80"
                >
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Checking Latest Release...</span>
                </button>
              ) : isAvailable ? (
                <button
                  type="button"
                  onClick={() => void handleDownloadApk()}
                  disabled={downloading}
                  className="nexus-cta-primary inline-flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:via-indigo-500 hover:to-cyan-500 disabled:opacity-70 px-6 py-3.5 text-sm font-extrabold uppercase tracking-wide text-white shadow-[0_14px_34px_-10px_rgba(124,58,237,0.85)] whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  <span>{downloading ? 'Starting APK Download...' : 'DOWNLOAD NEXUS FOR ANDROID'}</span>
                </button>
              ) : (
                <a
                  href={workflowUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-6 py-3.5 text-sm font-extrabold uppercase tracking-wide text-white shadow-[0_14px_34px_-10px_rgba(124,58,237,0.7)] whitespace-nowrap"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open Release Workflow on GitHub</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => void loadRelease(true)}
                disabled={refreshing}
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#101320] hover:border-violet-400/50 hover:bg-[#171C30] px-4 py-3.5 text-xs font-bold text-slate-200 whitespace-nowrap"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Checking...' : 'Check Again'}</span>
              </button>
            </div>

            {fetchError && (
              <p className="inline-flex items-center gap-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{fetchError}</span>
              </p>
            )}
          </div>

          {/* Release Metadata Card */}
          <div className="rounded-2xl border border-white/15 bg-[#0C101C]/95 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3.5">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-widest text-violet-300">
                  Release Status
                </div>
                <div className="mt-1 flex items-center gap-2 font-display text-lg font-bold text-white">
                  {loading ? (
                    <span className="text-slate-300">Checking...</span>
                  ) : isAvailable ? (
                    <>
                      <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
                      <span>Signed APK Live</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-5 w-5 text-amber-400 shrink-0" />
                      <span>Awaiting First Publish</span>
                    </>
                  )}
                </div>
              </div>
              <Smartphone className="h-8 w-8 text-cyan-300/80 shrink-0" />
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-slate-400">Version</dt>
                <dd className="mt-0.5 font-mono font-semibold text-white">{versionLabel}</dd>
              </div>
              <div>
                <dt className="text-slate-400">APK Size</dt>
                <dd className="mt-0.5 font-mono font-semibold text-white">{sizeLabel}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Minimum Android</dt>
                <dd className="mt-0.5 font-semibold text-cyan-200">{minAndroid} (API {release?.minSdk || 26})</dd>
              </div>
              <div>
                <dt className="text-slate-400">Published</dt>
                <dd className="mt-0.5 font-semibold text-slate-200">
                  {isAvailable ? formatReleaseDate(release?.publishedAt || null) : 'Not yet released'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-400">Package ID</dt>
                <dd className="mt-0.5 font-mono text-slate-200">{packageId}</dd>
              </div>
            </dl>

            {release?.sha256 && (
              <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/5 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    SHA-256 Checksum
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyHash()}
                    className="inline-flex items-center gap-1 text-emerald-200 hover:text-white font-semibold"
                  >
                    {copiedHash ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedHash ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="font-mono text-[10px] leading-relaxed text-slate-300 break-all">
                  {release.sha256}
                </p>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3 text-[11px]">
              <a
                href={releasesUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-cyan-300 hover:text-cyan-200"
              >
                <span>GitHub Releases</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              <span className="text-slate-500">Direct .apk · No ZIP</span>
            </div>
          </div>
        </div>
      </section>

      {/* Clear Empty State Banner when no release exists yet */}
      {!loading && !isAvailable && (
        <section className="rounded-2xl border border-amber-400/30 bg-amber-500/5 p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <Info className="h-5 w-5 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="font-display text-lg font-bold text-white">
                No signed APK release has been published yet
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {release?.reason ||
                  'Once the automated GitHub Actions build finishes and publishes to Releases, the Download NEXUS for Android button above turns live automatically with the real signed APK file.'}
              </p>
            </div>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-300">
            <li className="rounded-xl border border-white/10 bg-[#0C101C] p-3.5 space-y-1">
              <div className="font-bold text-white">1. Sync repo to GitHub</div>
              <p className="text-slate-400">
                Push the updated Android project and <code className="font-mono text-violet-300">.github/workflows/android-release.yml</code> to <code className="font-mono text-slate-200">{release?.githubRepo || 'N1SHPAXA/NEXUS'}</code>.
              </p>
            </li>
            <li className="rounded-xl border border-white/10 bg-[#0C101C] p-3.5 space-y-1">
              <div className="font-bold text-white">2. Confirm 4 GitHub Secrets</div>
              <p className="text-slate-400">
                In GitHub <strong>Settings → Secrets and variables → Actions</strong>, ensure <code className="font-mono text-slate-200">NEXUS_KEYSTORE_BASE64</code>, <code className="font-mono text-slate-200">NEXUS_KEYSTORE_PASSWORD</code>, <code className="font-mono text-slate-200">NEXUS_KEY_ALIAS</code>, and <code className="font-mono text-slate-200">NEXUS_KEY_PASSWORD</code> are saved.
              </p>
            </li>
            <li className="rounded-xl border border-white/10 bg-[#0C101C] p-3.5 space-y-1">
              <div className="font-bold text-white">3. Run the release workflow</div>
              <p className="text-slate-400">
                Open <strong>Actions → Build &amp; Publish NEXUS Android Release APK → Run workflow</strong>. It signs, verifies, and publishes the real <code className="font-mono text-emerald-300">.apk</code> to Releases automatically.
              </p>
            </li>
          </ol>
        </section>
      )}

      {/* What's Inside + Honest Compatibility */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-white/10 bg-[#0C101C] p-5 space-y-2.5">
          <Crown className="h-6 w-6 text-violet-300" />
          <h3 className="font-display text-base font-bold text-white">Full NEXUS Platform</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Launches straight into your live NEXUS experience — CHESS VOID, 25 bots, DEATHBATTEL, multiplayer rooms, friend invite codes, board customization, sounds, and NEX wallet.
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0C101C] p-5 space-y-2.5">
          <WifiOff className="h-6 w-6 text-cyan-300" />
          <h3 className="font-display text-base font-bold text-white">Offline Floating BRAWL Orb</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Switch to the native Floating Orb tab anytime for the draggable 3D orb, local Stockfish 17.1 WASM engine, Kotlin chess rules fallback, and automatic reconnect when internet returns.
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0C101C] p-5 space-y-2.5">
          <ShieldCheck className="h-6 w-6 text-emerald-300" />
          <h3 className="font-display text-base font-bold text-white">Verified &amp; HTTPS-Hardened</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Signed with your permanent release key (v1/v2/v3), verified via <code className="font-mono text-slate-200">apksigner</code>, enforces HTTPS via <code className="font-mono text-slate-200">network_security_config.xml</code>, and requests only essential permissions.
          </p>
        </div>
      </section>

      {/* Install Instructions + Known Notes */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-white/10 bg-[#0C101C] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-5 w-5 text-violet-300" />
            <h2 className="font-display text-xl font-bold text-white">How to Install on Android</h2>
          </div>

          <ol className="space-y-3 text-sm text-slate-300">
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">01</span>
              <span>Tap <strong>DOWNLOAD NEXUS FOR ANDROID</strong> on your Android phone (Android 8.0 or newer).</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">02</span>
              <span>Wait for the <code className="font-mono text-xs text-white">NEXUS-{release?.version || '2.3.0'}.apk</code> file to finish downloading, then tap it in your notification bar or <strong>Downloads</strong> app.</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">03</span>
              <span>If Android asks, tap <strong>Settings → Allow from this source</strong> for your browser, then go back and tap <strong>Install</strong>.</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">04</span>
              <span>Open <strong>NEXUS</strong> from your home screen. Grant overlay permission only if you want to use the optional Floating BRAWL Orb over other apps.</span>
            </li>
          </ol>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0C101C] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-cyan-300" />
            <h2 className="font-display text-xl font-bold text-white">Compatibility &amp; Updates</h2>
          </div>

          <ul className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
            <li>
              <strong className="text-white">Sign-in note:</strong> Email &amp; password sign-in works seamlessly inside the Android app with persistent sessions. Google Sign-In popups are restricted by Google inside embedded Android WebViews on some devices, so use email/password in the app if Google blocks the popup.
            </li>
            <li>
              <strong className="text-white">Back navigation:</strong> Pressing your phone&apos;s Back button navigates inside NEXUS history first before switching tabs or exiting the app.
            </li>
            <li>
              <strong className="text-white">Future updates:</strong> Bump <code className="font-mono text-xs text-violet-300">versionCode</code> and <code className="font-mono text-xs text-violet-300">versionName</code> in <code className="font-mono text-xs text-slate-200">app/build.gradle.kts</code> and push to <code className="font-mono text-xs text-slate-200">main</code>. Users install the new APK directly over the old one with all data intact.
            </li>
          </ul>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={onEnterChessWorld}
              className="rounded-xl border border-violet-400/40 bg-violet-600/20 hover:bg-violet-600/30 px-4 py-2 text-xs font-bold text-violet-100"
            >
              Play CHESS VOID in Browser
            </button>
            <button
              type="button"
              onClick={onBackHome}
              className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-bold text-slate-200"
            >
              Back to NEXUS Home
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
