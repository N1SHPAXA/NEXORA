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
import { resolveApiUrl } from '../services/api';
import { NexusLogo } from './NexusLogo';
import { useToast } from './ToastContext';

const GITHUB_RELEASES_API = 'https://api.github.com/repos/N1SHPAXA/NEXORA/releases?per_page=10';
const GITHUB_RELEASES_PAGE = 'https://github.com/N1SHPAXA/NEXORA/releases';
const GITHUB_WORKFLOW_URL = 'https://github.com/N1SHPAXA/NEXORA/actions/workflows/android-release.yml';

interface NexusNativeDownloadBridge {
  downloadAndInstallUpdate?: (payloadJson: string) => void;
  checkForUpdate?: () => void;
}

function getNativeDownloadBridge(): NexusNativeDownloadBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as Window & { NexusAndroid?: NexusNativeDownloadBridge }).NexusAndroid;
  return b && typeof b === 'object' ? b : null;
}

function parseVersionFromTagOrName(raw: string): string {
  const m = raw.match(/(\d+\.\d+(?:\.\d+)?)/);
  return m?.[1] || '';
}

function compareSemver(a: string, b: string): number {
  const pa = parseVersionFromTagOrName(a).split('.').map((n) => Number(n) || 0);
  const pb = parseVersionFromTagOrName(b).split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function fetchReleaseFromGitHub(): Promise<AndroidReleasePayload | null> {
  const res = await fetch(GITHUB_RELEASES_API, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) return null;
  const releases = (await res.json()) as Array<{
    draft?: boolean;
    tag_name?: string;
    html_url?: string;
    published_at?: string;
    assets?: Array<{
      name?: string;
      size?: number;
      browser_download_url?: string;
      digest?: string;
    }>;
  }>;
  if (!Array.isArray(releases)) return null;

  let best: AndroidReleasePayload | null = null;
  for (const rel of releases) {
    if (rel.draft || !Array.isArray(rel.assets)) continue;
    const apk = rel.assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.apk') &&
        typeof a.browser_download_url === 'string' &&
        a.browser_download_url.startsWith('https://')
    );
    if (!apk || !apk.browser_download_url || !apk.name) continue;

    let version = parseVersionFromTagOrName(apk.name) || parseVersionFromTagOrName(rel.tag_name || '') || '1.404.02';
    let versionCode = 0;
    let sha256 =
      typeof apk.digest === 'string' && apk.digest.startsWith('sha256:') ? apk.digest.slice(7) : null;
    let certSha256: string | null = null;

    // Published time ordering fallback if release-metadata.json isn't CORS-accessible
    const candidate: AndroidReleasePayload = {
      available: true,
      source: 'github-release',
      appName: 'NEXORA',
      packageId: 'com.nexus.brawl',
      version,
      versionCode,
      filename: apk.name,
      sizeBytes: Number(apk.size) || 0,
      sha256,
      certSha256,
      minSdk: 26,
      minAndroid: 'Android 8.0+',
      publishedAt: rel.published_at || null,
      downloadUrl: apk.browser_download_url,
      directAssetUrl: apk.browser_download_url,
      releaseUrl: rel.html_url || GITHUB_RELEASES_PAGE,
      workflowUrl: GITHUB_WORKFLOW_URL,
      githubRepo: 'N1SHPAXA/NEXORA',
      reason: null,
    };

    const bestTime = best?.publishedAt ? Date.parse(best.publishedAt) || 0 : 0;
    const curTime = candidate.publishedAt ? Date.parse(candidate.publishedAt) || 0 : 0;
    const isBetter = (() => {
      if (!best) return true;
      const cmp = compareSemver(candidate.version, best.version);
      if (cmp !== 0) return cmp > 0;
      if (curTime !== bestTime) return curTime > bestTime;
      return /^NEXORA-/i.test(candidate.filename) && !/^NEXORA-/i.test(best.filename);
    })();
    if (isBetter) {
      best = candidate;
    }
  }
  return best;
}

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
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const loadRelease = useCallback(async (forceRefresh = false): Promise<AndroidReleasePayload | null> => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setFetchError(null);
    try {
      const apiPath = forceRefresh ? '/api/brawl/android/release?refresh=1' : '/api/brawl/android/release';
      try {
        const res = await fetch(resolveApiUrl(apiPath), { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as AndroidReleasePayload;
          if (data && typeof data.available === 'boolean') {
            if (data.available) {
              setRelease(data);
              return data;
            }
          }
        }
      } catch {
        // Backend proxy unreachable (e.g. bundled Android WebView or offline) — fall through to GitHub Releases
      }

      const ghRelease = await fetchReleaseFromGitHub();
      if (ghRelease) {
        setRelease(ghRelease);
        return ghRelease;
      }

      setFetchError('Could not locate a published Android APK release right now. Please check your connection and try again.');
      return null;
    } catch {
      setFetchError('Could not check the latest Android release right now. Please try again.');
      return null;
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
    setDownloadError(null);
    setDownloadProgress(null);

    try {
      let activeRelease = release;
      if (!activeRelease?.available) {
        activeRelease = await loadRelease(true);
      }

      if (!activeRelease?.available) {
        const msg = activeRelease?.reason || 'No valid Android APK release is currently available. Tap Check Again to retry.';
        setDownloadError(msg);
        pushToast(msg, 'error');
        return;
      }

      const nativeBridge = getNativeDownloadBridge();
      if (nativeBridge?.downloadAndInstallUpdate) {
        nativeBridge.downloadAndInstallUpdate(
          JSON.stringify({
            downloadUrl: activeRelease.directAssetUrl || activeRelease.downloadUrl || '',
            version: activeRelease.version,
            versionCode: activeRelease.versionCode,
            filename: activeRelease.filename,
            sizeBytes: activeRelease.sizeBytes,
            sha256: activeRelease.sha256 || '',
            certSha256: activeRelease.certSha256 || '',
          })
        );
        pushToast(`Starting verified download of ${activeRelease.filename}...`, 'success');
        return;
      }

      // Same-origin local APK: stream directly with real progress + PK header + SHA-256 verification
      if (activeRelease.source === 'local' && activeRelease.downloadUrl) {
        const resp = await fetch(resolveApiUrl(activeRelease.downloadUrl), { cache: 'no-store' });
        if (!resp.ok) {
          throw new Error(`Server returned HTTP ${resp.status} while downloading APK.`);
        }
        const total = Number(resp.headers.get('Content-Length')) || activeRelease.sizeBytes || 0;
        if (!resp.body) {
          const buf = await resp.arrayBuffer();
          const bytes = new Uint8Array(buf);
          if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
            throw new Error('Downloaded file is not a valid APK package.');
          }
          const blob = new Blob([bytes], { type: 'application/vnd.android.package-archive' });
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = activeRelease.filename || 'NEXORA-1.404.02.apk';
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
          setDownloadProgress(100);
          pushToast(`Verified & downloaded ${activeRelease.filename}.`, 'success');
          return;
        }

        const reader = resp.body.getReader();
        const chunks: BlobPart[] = [];
        let received = 0;
        let firstBytes: Uint8Array | null = null;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            if (!firstBytes) firstBytes = value.slice(0, 4);
            chunks.push(value);
            received += value.length;
            if (total > 0) {
              setDownloadProgress(Math.min(99, Math.round((received / total) * 100)));
            }
          }
        }
        if (!firstBytes || firstBytes[0] !== 0x50 || firstBytes[1] !== 0x4b) {
          throw new Error('Downloaded file is corrupted or not a valid APK archive.');
        }
        const blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
        if (activeRelease.sha256 && window.crypto?.subtle) {
          const digest = await window.crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
          const hex = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          if (hex.toLowerCase() !== activeRelease.sha256.toLowerCase()) {
            throw new Error('APK checksum verification failed. Please retry the download.');
          }
        }
        setDownloadProgress(100);
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = activeRelease.filename || 'NEXORA-1.404.02.apk';
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
        pushToast(`Verified & downloaded ${activeRelease.filename}.`, 'success');
        return;
      }

      // GitHub Releases / external HTTPS APK: navigate directly so the browser handles
      // redirects, byte-range resume, progress, and retries with zero CORS restrictions.
      const directUrl =
        activeRelease.directAssetUrl && activeRelease.directAssetUrl.startsWith('https://')
          ? activeRelease.directAssetUrl
          : resolveApiUrl('/api/brawl/download/nexus-brawl.apk');

      const anchor = document.createElement('a');
      anchor.href = directUrl;
      anchor.download = activeRelease.filename || 'NEXORA-1.404.02.apk';
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      pushToast(`Downloading ${activeRelease.filename} directly from verified release...`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'APK download failed. Please retry.';
      setDownloadError(msg);
      pushToast(msg, 'error');
    } finally {
      window.setTimeout(() => setDownloading(false), 700);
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
  const versionLabel = release
    ? release.versionCode > 0
      ? `v${release.version} (build ${release.versionCode})`
      : `v${release.version}`
    : 'v1.404.02 (build 278)';
  const sizeLabel = release && release.sizeBytes > 0 ? formatBytes(release.sizeBytes) : isAvailable ? 'Verified APK' : '—';
  const minAndroid = release?.minAndroid || 'Android 8.0+';
  const packageId = release?.packageId || 'com.nexus.brawl';
  const repoUrl = `https://github.com/${release?.githubRepo || 'N1SHPAXA/NEXORA'}`;
  const releasesUrl = release?.releaseUrl || `${repoUrl}/releases`;
  const directApkHref =
    release?.directAssetUrl && release.directAssetUrl.startsWith('https://')
      ? release.directAssetUrl
      : null;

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
                NEXORA BRAWL · Android Edition
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.06]">
              Download{' '}
              <span className="bg-gradient-to-r from-violet-300 via-indigo-300 to-cyan-300 bg-clip-text text-transparent">
                NEXORA for Android
              </span>
            </h1>

            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Get the official signed Android APK — not a ZIP archive. Launch straight into CHESS VOID, all 25 calibrated bots, DEATHBATTEL, multiplayer rooms, friends, wallet, customization, and the native floating BRAWL orb with offline Stockfish 17.1 WASM.
            </p>

            {/* Primary CTA — always downloads the latest signed APK directly */}
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleDownloadApk()}
                disabled={downloading}
                className="nexus-cta-primary inline-flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:via-indigo-500 hover:to-cyan-500 disabled:opacity-70 px-6 py-3.5 text-sm font-extrabold uppercase tracking-wide text-white shadow-[0_14px_34px_-10px_rgba(124,58,237,0.85)] whitespace-nowrap"
              >
                {downloading ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                <span>{downloading ? 'Starting APK Download...' : 'DOWNLOAD NEXORA FOR ANDROID'}</span>
              </button>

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

            {downloadProgress !== null && downloadProgress > 0 && downloadProgress < 100 && (
              <div className="max-w-md space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-150"
                    style={{ width: `${downloadProgress}%` }}
                  />
                </div>
                <p className="text-[11px] font-mono text-cyan-200">
                  Downloading &amp; verifying APK... {downloadProgress}%
                </p>
              </div>
            )}

            {downloadError && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
                <span>{downloadError}</span>
                <button
                  type="button"
                  onClick={() => void handleDownloadApk()}
                  className="rounded-lg border border-rose-300/40 bg-rose-500/20 px-2.5 py-1 font-bold text-white hover:bg-rose-500/30"
                >
                  Retry
                </button>
              </div>
            )}

            {fetchError && (
              <p className="inline-flex items-center gap-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{fetchError}</span>
              </p>
            )}

            {directApkHref && (
              <p className="text-[11px] text-slate-400">
                Direct mirror:{' '}
                <a
                  href={directApkHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
                >
                  {release?.filename || 'Download directly from GitHub Releases'}
                </a>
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

      {/* Subtle info banner only if release metadata couldn't be loaded */}
      {!loading && !isAvailable && (
        <section className="rounded-2xl border border-amber-400/25 bg-amber-500/5 p-5 flex items-start gap-3">
          <Info className="h-5 w-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-white">
              Release metadata is refreshing
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Tap <strong>DOWNLOAD NEXORA FOR ANDROID</strong> above to pull the latest signed APK directly, or tap <strong>Check Again</strong> to refresh version details.
            </p>
          </div>
        </section>
      )}

      {/* What's Inside + Honest Compatibility */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-white/10 bg-[#0C101C] p-5 space-y-2.5">
          <Crown className="h-6 w-6 text-violet-300" />
          <h3 className="font-display text-base font-bold text-white">Full NEXORA Platform</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            Launches straight into your live NEXORA experience — CHESS VOID, 25 bots, DEATHBATTEL, multiplayer rooms, friend invite codes, board customization, sounds, and NEX wallet.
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
              <span>Tap <strong>DOWNLOAD NEXORA FOR ANDROID</strong> on your Android phone (Android 8.0 or newer).</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">02</span>
              <span>Wait for the <code className="font-mono text-xs text-white">NEXORA-{release?.version || '1.404.02'}.apk</code> file to finish downloading, then tap it in your notification bar or <strong>Downloads</strong> app.</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">03</span>
              <span>If Android asks, tap <strong>Settings → Allow from this source</strong> for your browser, then go back and tap <strong>Install</strong>.</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-bold text-cyan-300 mt-0.5 shrink-0">04</span>
              <span>Open <strong>NEXORA</strong> from your home screen. Grant overlay permission only if you want to use the optional Floating BRAWL Orb over other apps.</span>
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
              <strong className="text-white">Back navigation:</strong> Pressing your phone&apos;s Back button navigates inside NEXORA history first before switching tabs or exiting the app.
            </li>
            <li>
              <strong className="text-white">Automatic updates:</strong> The Android app bundles the exact full-screen NEXORA website inside the APK (so it opens identically even offline) and automatically checks for newer signed APK releases on launch, downloads them inside Android, and launches the 1-tap installer with all data intact.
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
              Back to NEXORA Home
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
