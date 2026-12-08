import { useEffect, useState, type FormEvent } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Cloud,
  Copy,
  Check,
  KeyRound,
  Link2,
  RefreshCw,
  Ticket,
  Trash2,
  Code2,
  ArrowRightLeft,
} from 'lucide-react';
import { auth, firebaseConfig, isFirebaseConfigured } from '../firebase';
import { apiRequest, setAuthToken } from '../services/api';
import {
  loadFirestoreWalletOverview,
  mirrorPlatformToFirestore,
  mirrorVoucherToFirestore,
  signInWithFirebaseGoogle,
  syncWalletToFirestore,
  type FirestoreTokenEvent,
  type FirestoreWalletSnapshot,
} from '../services/firebaseBridge';
import { useToast } from './ToastContext';
import type {
  ExternalPlatformRecord,
  TokenVoucherRecord,
  TrustedFirebaseProjectRecord,
  UserProfile,
} from '../types';

interface Props {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onCreditsUpdated: (credits: number) => void;
  onUserUpdated: (user: UserProfile) => void;
}

export function FirebaseBridgePanel({
  user,
  onRequireAuth,
  onCreditsUpdated,
  onUserUpdated,
}: Props) {
  const { pushToast } = useToast();
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(auth.currentUser);
  const [fbReady, setFbReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [cloudWallet, setCloudWallet] = useState<FirestoreWalletSnapshot | null>(null);
  const [cloudEvents, setCloudEvents] = useState<FirestoreTokenEvent[]>([]);

  const [platforms, setPlatforms] = useState<ExternalPlatformRecord[]>([]);
  const [vouchers, setVouchers] = useState<TokenVoucherRecord[]>([]);
  const [trustedFbProjects, setTrustedFbProjects] = useState<TrustedFirebaseProjectRecord[]>([]);
  const [newKeyReveal, setNewKeyReveal] = useState<{
    name: string;
    apiKey: string;
    webhookSecret: string;
  } | null>(null);

  // Trusted external Firebase project form
  const [fbProjectInput, setFbProjectInput] = useState('');
  const [fbProjectLabel, setFbProjectLabel] = useState('');
  const [addingFbProject, setAddingFbProject] = useState(false);

  // Register platform form
  const [platName, setPlatName] = useState('');
  const [platType, setPlatType] = useState<'web' | 'game_engine' | 'mobile' | 'bot'>('web');
  const [platOrigin, setPlatOrigin] = useState('https://');
  const [platWebhook, setPlatWebhook] = useState('');
  const [creatingPlat, setCreatingPlat] = useState(false);

  // Mint / Redeem voucher form
  const [mintAmount, setMintAmount] = useState(50);
  const [mintTarget, setMintTarget] = useState('External Web App');
  const [redeemCode, setRedeemCode] = useState('');
  const [processingVoucher, setProcessingVoucher] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<'rest' | 'firebase' | 'cross_auth'>('cross_auth');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setFbReady(true);
    });
    return unsub;
  }, []);

  async function refreshTrustedProjects() {
    try {
      const res = await apiRequest<{ trustedProjects: TrustedFirebaseProjectRecord[] }>(
        '/api/bridge/v1/trusted-firebase'
      );
      setTrustedFbProjects(res.trustedProjects);
    } catch {
      // ignore
    }
  }

  async function refreshBridgeData() {
    await refreshTrustedProjects();
    if (!user) return;
    try {
      const res = await apiRequest<{
        platforms: ExternalPlatformRecord[];
        vouchers: TokenVoucherRecord[];
      }>('/api/bridge/v1/platforms');
      setPlatforms(res.platforms);
      setVouchers(res.vouchers);
    } catch {
      // ignore
    }

    if (auth.currentUser && auth.currentUser.emailVerified) {
      try {
        const cloud = await loadFirestoreWalletOverview();
        setCloudWallet(cloud.wallet);
        setCloudEvents(cloud.events);
      } catch {
        // surfaced cleanly in console via handleFirestoreError if triggered
      }
    }
  }

  useEffect(() => {
    void refreshTrustedProjects();
  }, []);

  useEffect(() => {
    if (user && fbReady) {
      const t = window.setTimeout(() => {
        void refreshBridgeData();
      }, 900);
      return () => window.clearTimeout(t);
    }
  }, [user?.id, user?.credits, fbReady, fbUser?.uid]);

  function copyText(id: string, text: string, label: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(id);
      pushToast(`${label} copied to clipboard.`, 'success');
      window.setTimeout(() => setCopiedId(null), 2000);
    }).catch(() => {
      pushToast('Clipboard permission unavailable.', 'error');
    });
  }

  async function handleConnectFirebase() {
    setSyncing(true);
    try {
      const fb = await signInWithFirebaseGoogle();
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken: fb.idToken }),
      });
      setAuthToken(res.token);
      onUserUpdated(res.user);
      await syncWalletToFirestore(res.user, platforms.filter((p) => p.status === 'active').length);
      await refreshBridgeData();
      pushToast('Google Firebase account linked and NX wallet synced to Firestore!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to connect Firebase.', 'error');
    } finally {
      setSyncing(false);
    }
  }

  async function handleManualWalletSync() {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!fbUser) {
      await handleConnectFirebase();
      return;
    }
    setSyncing(true);
    try {
      await syncWalletToFirestore(user, platforms.filter((p) => p.status === 'active').length);
      await refreshBridgeData();
      pushToast('NX Currency Wallet synchronized to Firebase Firestore.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Firestore sync failed.', 'error');
    } finally {
      setSyncing(false);
    }
  }

  async function handleRegisterPlatform(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setCreatingPlat(true);
    try {
      const res = await apiRequest<{
        platform: ExternalPlatformRecord;
        apiKey: string;
        webhookSecret: string;
      }>('/api/bridge/v1/platforms', {
        method: 'POST',
        body: JSON.stringify({
          name: platName,
          platform_type: platType,
          allowed_origin: platOrigin.trim() || '*',
          webhook_url: platWebhook.trim(),
        }),
      });
      setNewKeyReveal({
        name: res.platform.name,
        apiKey: res.apiKey,
        webhookSecret: res.webhookSecret,
      });
      if (fbUser && fbUser.emailVerified) {
        await mirrorPlatformToFirestore({
          platformId: res.platform.id,
          nexusUserId: user.id,
          platformName: res.platform.name,
          platformType: res.platform.platform_type,
          allowedOrigin: res.platform.allowed_origin,
          status: 'active',
          isNew: true,
        });
      }
      setPlatName('');
      setPlatWebhook('');
      await refreshBridgeData();
      pushToast(`Connected "${res.platform.name}"! Copy your Platform API Key below.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to register external platform.', 'error');
    } finally {
      setCreatingPlat(false);
    }
  }

  async function handleRevokePlatform(plat: ExternalPlatformRecord) {
    try {
      await apiRequest(`/api/bridge/v1/platforms/${plat.id}/revoke`, { method: 'POST' });
      if (fbUser && fbUser.emailVerified) {
        await mirrorPlatformToFirestore({
          platformId: plat.id,
          nexusUserId: plat.owner_id,
          platformName: plat.name,
          platformType: plat.platform_type,
          allowedOrigin: plat.allowed_origin,
          status: 'revoked',
          isNew: false,
        });
      }
      await refreshBridgeData();
      pushToast(`Revoked API access for "${plat.name}".`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to revoke platform.', 'error');
    }
  }

  async function handleAddTrustedFbProject(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setAddingFbProject(true);
    try {
      const res = await apiRequest<{ trustedProject: TrustedFirebaseProjectRecord }>(
        '/api/bridge/v1/trusted-firebase',
        {
          method: 'POST',
          body: JSON.stringify({
            project_input: fbProjectInput,
            label: fbProjectLabel.trim() || undefined,
          }),
        }
      );
      setFbProjectInput('');
      setFbProjectLabel('');
      await refreshTrustedProjects();
      pushToast(
        `Trusted Firebase project "${res.trustedProject.project_id}" connected!`,
        'success'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not link Firebase project.',
        'error'
      );
    } finally {
      setAddingFbProject(false);
    }
  }

  async function handleRevokeTrustedFbProject(proj: TrustedFirebaseProjectRecord) {
    try {
      await apiRequest(`/api/bridge/v1/trusted-firebase/${proj.id}/revoke`, { method: 'POST' });
      await refreshTrustedProjects();
      pushToast(`Revoked trust for "${proj.project_id}".`, 'info');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not revoke Firebase project.',
        'error'
      );
    }
  }

  async function handleMintVoucher(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setProcessingVoucher(true);
    try {
      const res = await apiRequest<{ voucher: TokenVoucherRecord; credits: number }>(
        '/api/bridge/v1/vouchers/mint',
        {
          method: 'POST',
          body: JSON.stringify({ amount: mintAmount, target_platform: mintTarget }),
        }
      );
      onCreditsUpdated(res.credits);
      if (fbUser && fbUser.emailVerified) {
        const updatedUser = { ...user, credits: res.credits };
        await mirrorVoucherToFirestore({
          bridgeId: res.voucher.id,
          nexusUserId: user.id,
          voucherCode: res.voucher.code,
          amountNx: res.voucher.amount,
          targetPlatform: res.voucher.target_platform,
          status: 'active',
        });
        await syncWalletToFirestore(
          updatedUser,
          platforms.filter((p) => p.status === 'active').length,
          'voucher_mint',
          -res.voucher.amount,
          res.voucher.target_platform
        );
      }
      await refreshBridgeData();
      pushToast(`Minted ${res.voucher.amount} NX voucher: ${res.voucher.code}`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Voucher minting failed.', 'error');
    } finally {
      setProcessingVoucher(false);
    }
  }

  async function handleRedeemVoucher(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setProcessingVoucher(true);
    try {
      const res = await apiRequest<{
        voucherId: string;
        code: string;
        amountNx: number;
        credits?: number;
      }>('/api/bridge/v1/vouchers/redeem', {
        method: 'POST',
        body: JSON.stringify({ code: redeemCode.trim().toUpperCase() }),
      });
      if (typeof res.credits === 'number') {
        onCreditsUpdated(res.credits);
      }
      if (fbUser && fbUser.emailVerified) {
        const updatedUser = { ...user, credits: res.credits ?? user.credits + res.amountNx };
        await syncWalletToFirestore(
          updatedUser,
          platforms.filter((p) => p.status === 'active').length,
          'voucher_claim',
          res.amountNx,
          'NEXUS Wallet'
        );
      }
      setRedeemCode('');
      await refreshBridgeData();
      pushToast(`Redeemed +${res.amountNx} NX into your wallet!`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Redemption failed.', 'error');
    } finally {
      setProcessingVoucher(false);
    }
  }

  const originBase = typeof window !== 'undefined' ? window.location.origin : '';
  const firebaseClientJson = JSON.stringify(
    {
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      appId: firebaseConfig.appId,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
    },
    null,
    2
  );

  const restSnippet = `// Call from your external website, backend, or game server
const NEXUS_URL = "${originBase}";
const PLATFORM_KEY = "YOUR_NXP_LIVE_KEY";

// 1. Read player's verified NX Currency Balance
const bal = await fetch(\`\${NEXUS_URL}/api/bridge/v1/balance\`, {
  headers: { "X-Nexus-Platform-Key": PLATFORM_KEY }
}).then(r => r.json());

// 2. Debit or Credit NX tokens on your external platform
const tx = await fetch(\`\${NEXUS_URL}/api/bridge/v1/tokens/transfer\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Nexus-Platform-Key": PLATFORM_KEY
  },
  body: JSON.stringify({
    direction: "debit", // or "credit"
    amount: 25,
    memo: "External Web Store Unlock"
  })
}).then(r => r.json());`;

  const firebaseSnippet = `// Direct Firebase SDK connection from another web app
import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc } from "firebase/firestore";

const cfg = ${firebaseClientJson};
const app = initializeApp(cfg);
const db = getFirestore(app, cfg.firestoreDatabaseId);

// Read authenticated user's synced NX wallet
const walletSnap = await getDoc(doc(db, "wallets", currentUser.uid));
console.log("NX Balance:", walletSnap.data()?.balanceNx);`;

  const crossAuthSnippet = `// Run inside your other Firebase app (e.g. aqueous-chess-6bpf3)
// Keeps NX balance 1:1 synced (100 here = 100 everywhere)
import { getAuth } from "firebase/auth";

const NEXUS_URL = "${originBase}";
const idToken = await getAuth().currentUser.getIdToken();

// 1. Sign into / link NEXUS account using your other Firebase Auth domain
const session = await fetch(\`\${NEXUS_URL}/api/auth/firebase\`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ idToken })
}).then(r => r.json());

// 2. Read the exact shared NX balance (same 100 NX everywhere)
const wallet = await fetch(\`\${NEXUS_URL}/api/bridge/v1/balance\`, {
  headers: { Authorization: \`Bearer \${idToken}\` }
}).then(r => r.json());

// 3. Spend NX tokens directly from aqueous-chess-6bpf3 (updates NEXUS instantly!)
// For awarding ("credit"), include header: "X-Nexus-Platform-Key": "YOUR_NXP_LIVE_KEY"
const spend = await fetch(\`\${NEXUS_URL}/api/bridge/v1/tokens/transfer\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: \`Bearer \${idToken}\`
  },
  body: JSON.stringify({ direction: "debit", amount: 1, memo: "Match Entry" })
}).then(r => r.json());`;

  return (
    <div className="space-y-6">
      {/* 1. Firebase Cloud Wallet & Sync Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-xl border border-white/10 bg-[#11151E] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-cyan-400" />
                <h2 className="font-display text-lg font-bold text-white">
                  Firebase Cloud &amp; NX Token Sync
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Project <span className="font-mono text-slate-200">{firebaseConfig.projectId}</span> · Database{' '}
                <span className="font-mono text-slate-200">{firebaseConfig.firestoreDatabaseId}</span>
              </p>
            </div>
            <span
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                fbUser
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }`}
            >
              {!isFirebaseConfigured
                ? 'Not Provisioned'
                : fbUser
                  ? `1:1 Live Sync · ${fbUser.email || fbUser.uid.slice(0, 10)}`
                  : 'Firebase Auth Not Linked'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-white/10 bg-[#090B10] p-3">
              <p className="text-[11px] text-slate-400">Local NX Balance</p>
              <p className="mt-1 font-mono text-base font-bold text-amber-400 tabular-nums">
                {user ? `${user.credits.toLocaleString()} NX` : 'Sign in'}
              </p>
            </div>
            <div className="rounded-lg border border-white/10 bg-[#090B10] p-3">
              <p className="text-[11px] text-slate-400">Firestore Synced Balance</p>
              <p className="mt-1 font-mono text-base font-bold text-cyan-300 tabular-nums">
                {cloudWallet ? `${cloudWallet.balanceNx.toLocaleString()} NX` : 'Not synced yet'}
              </p>
            </div>
            <div className="rounded-lg border border-white/10 bg-[#090B10] p-3">
              <p className="text-[11px] text-slate-400">Linked External Apps</p>
              <p className="mt-1 font-mono text-base font-bold text-white tabular-nums">
                {platforms.filter((p) => p.status === 'active').length}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {!fbUser ? (
              <button
                type="button"
                disabled={syncing}
                onClick={handleConnectFirebase}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                <Cloud className="h-4 w-4" />
                <span>{syncing ? 'Connecting...' : 'Connect Google Firebase & Sync NX'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={syncing}
                onClick={handleManualWalletSync}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'Sync NX Wallet to Firestore Now'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => copyText('fb-cfg', firebaseClientJson, 'Firebase SDK Config')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/5"
            >
              {copiedId === 'fb-cfg' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>Copy Firebase Config JSON</span>
            </button>
          </div>
        </div>

        {/* Cloud Audit Feed */}
        <div className="rounded-xl border border-white/10 bg-[#11151E] p-5 flex flex-col justify-between">
          <div>
            <h3 className="font-display text-sm font-bold text-white">Firestore Token Events</h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Immutable ledger under <span className="font-mono">wallets/{'{uid}'}/token_events</span>
            </p>
            <div className="mt-3 space-y-2 max-h-40 overflow-y-auto pr-1">
              {cloudEvents.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  Connect Google Firebase and sync your wallet to view live Firestore token events.
                </p>
              ) : (
                cloudEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between rounded-lg border border-white/5 bg-[#090B10] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-slate-200 font-medium truncate">{ev.platformName}</p>
                      <p className="text-[10px] text-slate-500 capitalize">
                        {ev.eventType.replace('_', ' ')}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-cyan-300 shrink-0">
                      {ev.amountNx >= 0 ? `+${ev.amountNx}` : ev.amountNx} NX
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 2. External Web & Platform Connections + Integration Kit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-white/10 bg-[#11151E] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-cyan-400" />
            <h2 className="font-display text-base font-bold text-white">
              Connect Another Web App or Platform
            </h2>
          </div>

          <form onSubmit={handleRegisterPlatform} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  External App / Platform Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={platName}
                  onChange={(e) => setPlatName(e.target.value)}
                  placeholder="My Web Store / Unity Game"
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Platform Type
                </label>
                <select
                  value={platType}
                  onChange={(e) => setPlatType(e.target.value as typeof platType)}
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-white"
                >
                  <option value="web">External Website / Web App</option>
                  <option value="game_engine">Game Engine (Unity / Godot / Unreal)</option>
                  <option value="mobile">Mobile App (iOS / Android)</option>
                  <option value="bot">Discord / Community Bot</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  Allowed Web Origin
                </label>
                <input
                  type="text"
                  value={platOrigin}
                  onChange={(e) => setPlatOrigin(e.target.value)}
                  placeholder="https://my-other-site.com"
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">
                  HTTPS Webhook URL (Optional)
                </label>
                <input
                  type="url"
                  value={platWebhook}
                  onChange={(e) => setPlatWebhook(e.target.value)}
                  placeholder="https://api.example.com/nexus-hook"
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-white font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={creatingPlat}
              className="w-full rounded-lg bg-cyan-500 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {creatingPlat ? 'Generating Platform Key...' : user ? 'Generate Platform API Key' : 'Sign In to Connect Platform'}
            </button>
          </form>

          {newKeyReveal && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-xs">
              <p className="font-bold text-emerald-300">
                Credentials for {newKeyReveal.name} (copy now — shown once)
              </p>
              <div className="flex items-center justify-between gap-2 rounded bg-[#090B10] px-2.5 py-1.5 font-mono text-[11px] text-white">
                <span className="truncate">API Key: {newKeyReveal.apiKey}</span>
                <button
                  type="button"
                  onClick={() => copyText('apikey', newKeyReveal.apiKey, 'Platform API Key')}
                  className="text-cyan-400 hover:text-cyan-300 shrink-0"
                >
                  Copy
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded bg-[#090B10] px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
                <span className="truncate">Webhook Secret: {newKeyReveal.webhookSecret}</span>
                <button
                  type="button"
                  onClick={() => copyText('wsec', newKeyReveal.webhookSecret, 'Webhook Secret')}
                  className="text-cyan-400 hover:text-cyan-300 shrink-0"
                >
                  Copy
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2 pt-2 border-t border-white/10">
            <h3 className="text-xs font-semibold text-slate-300">Registered External Platforms</h3>
            {platforms.length === 0 ? (
              <p className="text-xs text-slate-500">No external websites or platforms connected yet.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {platforms.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">
                        {p.name}{' '}
                        <span className="text-[10px] font-normal text-slate-400">({p.platform_type})</span>
                      </p>
                      <p className="font-mono text-[10px] text-slate-400 truncate">
                        <KeyRound className="inline h-3 w-3 mr-1" />
                        {p.api_key_prefix} · {p.total_transferred} NX bridged
                      </p>
                    </div>
                    {p.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => handleRevokePlatform(p)}
                        className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/10 shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Revoke</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500 shrink-0">Revoked</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Integration Code Kit */}
        <div className="rounded-xl border border-white/10 bg-[#11151E] p-5 space-y-3 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-cyan-400" />
              <h2 className="font-display text-base font-bold text-white">
                External Platform Integration SDK
              </h2>
            </div>
            <div className="flex rounded-lg bg-[#090B10] p-0.5 border border-white/10 text-[11px]">
              <button
                type="button"
                onClick={() => setSnippetTab('cross_auth')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  snippetTab === 'cross_auth' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                Cross-Auth
              </button>
              <button
                type="button"
                onClick={() => setSnippetTab('rest')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  snippetTab === 'rest' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                Token REST API
              </button>
              <button
                type="button"
                onClick={() => setSnippetTab('firebase')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  snippetTab === 'firebase' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                Firebase SDK
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-400">
            Drop this into any external web app (such as{' '}
            <span className="font-mono text-slate-200">aqueous-chess-6bpf3</span>) to connect auth and read/transfer NX tokens.
          </p>

          <pre className="flex-1 rounded-lg border border-white/10 bg-[#090B10] p-3 text-[11px] font-mono text-cyan-200 overflow-x-auto max-h-72 leading-relaxed">
            <code>
              {snippetTab === 'cross_auth'
                ? crossAuthSnippet
                : snippetTab === 'rest'
                  ? restSnippet
                  : firebaseSnippet}
            </code>
          </pre>

          <button
            type="button"
            onClick={() =>
              copyText(
                'sdk-snippet',
                snippetTab === 'cross_auth'
                  ? crossAuthSnippet
                  : snippetTab === 'rest'
                    ? restSnippet
                    : firebaseSnippet,
                snippetTab === 'cross_auth'
                  ? 'Cross-Auth Bridge Snippet'
                  : snippetTab === 'rest'
                    ? 'Token REST Snippet'
                    : 'Firebase SDK Snippet'
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs font-semibold text-white hover:bg-white/5"
          >
            {copiedId === 'sdk-snippet' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>Copy Integration Snippet</span>
          </button>
        </div>
      </div>

      {/* 2B. Trusted External Firebase Auth Domains */}
      <div className="rounded-xl border border-white/10 bg-[#11151E] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-white">
              Trusted External Firebase Auth Projects
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Firebase ID tokens issued by these external auth domains are accepted by NEXUS and linked by verified email to the same NX wallet.
            </p>
          </div>
          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
            {trustedFbProjects.filter((p) => p.status === 'active').length} Active Auth Bridges
          </span>
        </div>

        <form onSubmit={handleAddTrustedFbProject} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={fbProjectInput}
            onChange={(e) => setFbProjectInput(e.target.value)}
            placeholder="Project ID, .firebaseapp.com, or Firebase Console URL"
            className="md:col-span-2 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-white font-mono"
          />
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={60}
              value={fbProjectLabel}
              onChange={(e) => setFbProjectLabel(e.target.value)}
              placeholder="Label (optional)"
              className="flex-1 min-w-0 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={addingFbProject}
              className="rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 shrink-0"
            >
              {addingFbProject ? 'Linking...' : 'Trust Auth'}
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {trustedFbProjects.map((proj) => (
            <div
              key={proj.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#090B10] px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white truncate">{proj.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      proj.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-700/40 text-slate-400'
                    }`}
                  >
                    {proj.status}
                  </span>
                </div>
                <p className="font-mono text-[11px] text-cyan-300 truncate mt-0.5">
                  {proj.project_id} · {proj.auth_domain}
                </p>
              </div>
              {proj.status === 'active' && (
                <button
                  type="button"
                  onClick={() => handleRevokeTrustedFbProject(proj)}
                  className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/10 shrink-0"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Revoke</span>
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 3. Portable NX Token Vouchers (Send Out / Claim Back) */}
      <div className="rounded-xl border border-white/10 bg-[#11151E] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <ArrowRightLeft className="h-4 w-4 text-amber-400" />
          <h2 className="font-display text-base font-bold text-white">
            Portable NX Token Vouchers
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <form onSubmit={handleMintVoucher} className="rounded-lg border border-white/10 bg-[#090B10] p-4 space-y-3">
            <p className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Ticket className="h-3.5 w-3.5 text-amber-400" />
              <span>Export NX Tokens to External Platform</span>
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Amount (NX)</label>
                <input
                  type="number"
                  min={10}
                  max={100000}
                  value={mintAmount}
                  onChange={(e) => setMintAmount(Number(e.target.value) || 10)}
                  className="w-full rounded border border-white/10 bg-[#11151E] px-2.5 py-1.5 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Destination App</label>
                <input
                  type="text"
                  maxLength={64}
                  value={mintTarget}
                  onChange={(e) => setMintTarget(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#11151E] px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={processingVoucher}
              className="w-full rounded-lg bg-amber-500 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Mint Portable NX Voucher
            </button>
          </form>

          <form onSubmit={handleRedeemVoucher} className="rounded-lg border border-white/10 bg-[#090B10] p-4 space-y-3">
            <p className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>Claim NX Token Voucher into Wallet</span>
            </p>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Voucher Code</label>
              <input
                type="text"
                required
                value={redeemCode}
                onChange={(e) => setRedeemCode(e.target.value.toUpperCase())}
                placeholder="NX-A1B2-C3D4"
                className="w-full rounded border border-white/10 bg-[#11151E] px-3 py-1.5 text-xs text-white font-mono uppercase"
              />
            </div>
            <button
              type="submit"
              disabled={processingVoucher}
              className="w-full rounded-lg bg-emerald-500 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Redeem Voucher to NEXUS Balance
            </button>
          </form>
        </div>

        {vouchers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
            {vouchers.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => copyText(v.id, v.code, 'Voucher code')}
                    className="font-mono font-bold text-cyan-300 hover:underline flex items-center gap-1"
                  >
                    <span>{v.code}</span>
                    <Copy className="h-3 w-3" />
                  </button>
                  <p className="text-[10px] text-slate-400 truncate">
                    {v.target_platform} · {v.status}
                  </p>
                </div>
                <span className="font-mono font-bold text-amber-400 shrink-0">{v.amount} NX</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
