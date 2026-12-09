import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Cloud,
  Coins,
  Copy,
  Gift,
  History,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Ticket,
  Trash2,
  Trophy,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import {
  loadFirestoreWalletOverview,
  mirrorPlatformToFirestore,
  mirrorVoucherToFirestore,
  syncWalletToFirestore,
  type FirestoreTokenEvent,
  type FirestoreWalletSnapshot,
} from '../services/firebaseBridge';
import { auth, isFirebaseConfigured } from '../firebase';
import { arcadeAudio } from '../engine/arcadeAudio';
import { useToast } from './ToastContext';
import type {
  NepexoBridgeVoucher,
  NepexoOverviewResponse,
  NepexoPlatformRecord,
  TransactionRecord,
  UserProfile,
} from '../types';

interface Props {
  user: UserProfile | null;
  onOpenAuth: () => void;
  onBalanceUpdate: (credits: number) => void;
  onGoCreator: () => void;
}

interface WalletResponse {
  credits: number;
  creator_earnings: number;
  publishCost: number;
  canClaimDaily: boolean;
  nextDailyAt: string | null;
  transactions: TransactionRecord[];
}

export function WalletView({ user, onOpenAuth, onBalanceUpdate, onGoCreator }: Props) {
  const { pushToast } = useToast();
  const [wallet, setWallet] = useState<WalletResponse | null>(null);
  const [nepexo, setNepexo] = useState<NepexoOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  // Connect Nepexo platform form
  const [showAddPlatform, setShowAddPlatform] = useState(false);
  const [platformName, setPlatformName] = useState('');
  const [platformSlug, setPlatformSlug] = useState('');
  const [platformType, setPlatformType] = useState<'web' | 'game_engine' | 'mobile' | 'bot'>('web');
  const [allowedOrigin, setAllowedOrigin] = useState('');
  const [firebaseProjectId, setFirebaseProjectId] = useState('');
  const [creatingPlatform, setCreatingPlatform] = useState(false);
  const [revealedKey, setRevealedKey] = useState<{ platformName: string; apiKey: string } | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Bridge Mint & Redeem
  const [mintAmount, setMintAmount] = useState('50');
  const [mintTarget, setMintTarget] = useState('');
  const [minting, setMinting] = useState(false);
  const [redeemCode, setRedeemCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  // Firestore Snapshot
  const [fbSnapshot, setFbSnapshot] = useState<{
    wallet: FirestoreWalletSnapshot | null;
    events: FirestoreTokenEvent[];
  }>({ wallet: null, events: [] });
  const [syncingFb, setSyncingFb] = useState(false);

  async function copyToClipboard(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      pushToast(`${label} copied to clipboard.`, 'info');
      window.setTimeout(() => setCopiedText((c) => (c === text ? null : c)), 2000);
    } catch {
      pushToast('Unable to copy automatically — please select and copy manually.', 'error');
    }
  }

  async function fetchAllWalletData() {
    if (!user) return;
    setLoading(true);
    setWalletError(null);
    try {
      const [walletData, nepexoData] = await Promise.all([
        apiRequest<WalletResponse>('/api/wallet'),
        apiRequest<NepexoOverviewResponse>('/api/nepexo/overview'),
      ]);
      setWallet(walletData);
      setNepexo(nepexoData);
      onBalanceUpdate(walletData.credits);

      if (isFirebaseConfigured && auth?.currentUser) {
        loadFirestoreWalletOverview()
          .then((snap) => setFbSnapshot(snap))
          .catch(() => {});
      }
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : 'Unable to load wallet data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!user) {
      setWallet(null);
      setNepexo(null);
      setWalletError(null);
      setFbSnapshot({ wallet: null, events: [] });
      return;
    }
    fetchAllWalletData();
  }, [user?.id]);

  async function claimDailyBonus() {
    if (!user || claiming) return;
    setClaiming(true);
    try {
      const res = await apiRequest<{ ok: boolean; awarded: number; credits: number }>(
        '/api/wallet/daily-bonus',
        { method: 'POST' }
      );
      arcadeAudio.playWin();
      onBalanceUpdate(res.credits);
      pushToast(`+${res.awarded} NEX Daily Check-in Bonus claimed!`, 'success');
      fetchAllWalletData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to claim daily bonus', 'error');
    } finally {
      setClaiming(false);
    }
  }

  async function handleAddPlatform(e: FormEvent) {
    e.preventDefault();
    if (!user || creatingPlatform) return;
    setCreatingPlatform(true);
    try {
      const res = await apiRequest<{ platform: NepexoPlatformRecord; apiKey: string }>(
        '/api/nepexo/platforms',
        {
          method: 'POST',
          body: JSON.stringify({
            platformName: platformName.trim(),
            platformSlug: platformSlug.trim() || undefined,
            platformType,
            allowedOrigin: allowedOrigin.trim() || '*',
            firebaseProjectId: firebaseProjectId.trim() || undefined,
          }),
        }
      );
      arcadeAudio.playClick();
      setRevealedKey({ platformName: res.platform.platform_name, apiKey: res.apiKey });
      setPlatformName('');
      setPlatformSlug('');
      setAllowedOrigin('');
      setFirebaseProjectId('');
      setShowAddPlatform(false);
      pushToast(`Connected "${res.platform.platform_name}" to Nepexo NEX!`, 'success');

      mirrorPlatformToFirestore({
        platformId: res.platform.id,
        nexusUserId: user.id,
        platformName: res.platform.platform_name,
        platformType: res.platform.platform_type,
        allowedOrigin: res.platform.allowed_origin,
        status: res.platform.status,
        totalTransferredNx: 0,
        isNew: true,
      }).catch(() => {});

      fetchAllWalletData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to connect platform', 'error');
    } finally {
      setCreatingPlatform(false);
    }
  }

  async function handleTogglePlatform(p: NepexoPlatformRecord) {
    if (!user) return;
    const nextStatus = p.status === 'active' ? 'revoked' : 'active';
    try {
      await apiRequest<{ platform: NepexoPlatformRecord }>(`/api/nepexo/platforms/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      arcadeAudio.playClick();
      pushToast(
        `${p.platform_name} ${nextStatus === 'active' ? 'reactivated' : 'revoked'}.`,
        'info'
      );
      mirrorPlatformToFirestore({
        platformId: p.id,
        nexusUserId: user.id,
        platformName: p.platform_name,
        platformType: p.platform_type,
        allowedOrigin: p.allowed_origin,
        status: nextStatus,
      }).catch(() => {});
      fetchAllWalletData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to update platform status', 'error');
    }
  }

  async function handleDeletePlatform(p: NepexoPlatformRecord) {
    try {
      await apiRequest<{ ok: boolean }>(`/api/nepexo/platforms/${p.id}`, { method: 'DELETE' });
      arcadeAudio.playClick();
      pushToast(`Removed ${p.platform_name} from Nepexo links.`, 'info');
      fetchAllWalletData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to remove platform', 'error');
    }
  }

  async function handleMintVoucher(e: FormEvent) {
    e.preventDefault();
    if (!user || minting) return;
    const amt = Math.round(Number(mintAmount));
    if (!Number.isFinite(amt) || amt < 1) {
      pushToast('Enter a valid NEX amount (1 or more).', 'error');
      return;
    }
    setMinting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        credits: number;
        voucher: NepexoBridgeVoucher;
      }>('/api/nepexo/bridge/mint', {
        method: 'POST',
        body: JSON.stringify({
          amountNx: amt,
          targetPlatform: mintTarget.trim() || 'nepexo-partner',
        }),
      });
      arcadeAudio.playClick();
      onBalanceUpdate(res.credits);
      setMintTarget('');
      pushToast(`Minted ${res.voucher.voucher_code} (${amt} NEX)!`, 'success');

      mirrorVoucherToFirestore({
        bridgeId: res.voucher.id,
        nexusUserId: user.id,
        voucherCode: res.voucher.voucher_code,
        amountNx: res.voucher.amount_nx,
        targetPlatform: res.voucher.target_platform,
        status: 'active',
      }).catch(() => {});

      fetchAllWalletData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to mint bridge voucher', 'error');
    } finally {
      setMinting(false);
    }
  }

  async function handleRedeemVoucher(e: FormEvent) {
    e.preventDefault();
    if (!user || redeeming) return;
    const code = redeemCode.trim().toUpperCase();
    if (!code) return;
    setRedeeming(true);
    try {
      const res = await apiRequest<{ ok: boolean; redeemedNx: number; credits: number }>(
        '/api/nepexo/bridge/redeem',
        {
          method: 'POST',
          body: JSON.stringify({ voucherCode: code }),
        }
      );
      arcadeAudio.playWin();
      onBalanceUpdate(res.credits);
      setRedeemCode('');
      pushToast(`Redeemed +${res.redeemedNx} NEX from Nepexo bridge voucher!`, 'success');
      fetchAllWalletData();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to redeem voucher', 'error');
    } finally {
      setRedeeming(false);
    }
  }

  async function handleManualFirestoreSync() {
    if (!user || syncingFb) return;
    setSyncingFb(true);
    try {
      await syncWalletToFirestore(
        user,
        nepexo?.platforms.filter((p) => p.status === 'active').length ?? 0,
        'wallet_sync',
        user.credits,
        'NEXUS Arcade (Nepexo)'
      );
      const snap = await loadFirestoreWalletOverview();
      setFbSnapshot(snap);
      pushToast('Synced shared NEX wallet snapshot to Firebase.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Firebase sync skipped.', 'error');
    } finally {
      setSyncingFb(false);
    }
  }

  if (!user) {
    return (
      <div className="animate-panel-enter rounded-2xl border border-violet-400/20 bg-[#101320] p-8 text-center max-w-xl mx-auto space-y-4">
        <Coins className="h-10 w-10 text-amber-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-white">NEX Wallet · Nepexo Branch</h1>
        <p className="text-sm text-slate-400">
          Sign in for the first time anywhere in the <strong className="text-indigo-300">Nepexo</strong> branch to receive{' '}
          <strong className="text-amber-300">351 NEX</strong> once. Logging in across sibling Nepexo platforms shares your balance with no duplicate reward.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-6 py-2.5 text-sm font-bold text-white shadow-[0_8px_22px_-6px_rgba(124,58,237,0.7)]"
        >
          Sign In / Claim 351 NEX
        </button>
      </div>
    );
  }

  const credits = wallet?.credits ?? user.credits;
  const activePlatformsCount = nepexo?.platforms.filter((p) => p.status === 'active').length ?? 0;

  return (
    <div className="animate-panel-enter space-y-6">
      {walletError && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <span>{walletError}</span>
          <button
            type="button"
            onClick={fetchAllWalletData}
            className="rounded-lg bg-indigo-500 hover:bg-indigo-400 px-3 py-1.5 font-bold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary Balance + Publishing Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#101320] p-6 flex flex-col justify-between gap-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Available Nepexo Balance
                </span>
                <span className="rounded-md border border-violet-400/30 bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-violet-200">
                  Branch: {nepexo?.branchId || 'nepexo'}
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="font-display text-4xl sm:text-5xl font-extrabold text-white font-mono tabular-nums">
                  {credits.toLocaleString()}
                </span>
                <span className="font-display text-lg font-bold text-amber-400">NEX</span>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Publishing a custom game in Game Creator costs{' '}
                <strong className="text-slate-200">500 NEX</strong>. Saving drafts &amp; previewing is always free.
              </p>
            </div>

            <button
              type="button"
              onClick={onGoCreator}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2.5 text-xs font-bold text-slate-950"
            >
              <Rocket className="h-4 w-4" />
              Open Game Creator
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-white/10">
            <div className="rounded-xl bg-[#070910] border border-white/10 p-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Gift className="h-4 w-4 text-emerald-400" />
                  <span>Daily Check-in (+150 NEX)</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {wallet?.canClaimDaily
                    ? 'Ready to claim now'
                    : 'Claimed for today — check back in 24h'}
                </p>
              </div>
              <button
                type="button"
                disabled={!wallet?.canClaimDaily || claiming}
                onClick={claimDailyBonus}
                className="rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 px-3 py-2 text-xs font-bold text-slate-950 shrink-0"
              >
                {claiming ? 'Claiming...' : wallet?.canClaimDaily ? 'Claim' : 'Claimed'}
              </button>
            </div>

            <div className="rounded-xl bg-[#070910] border border-white/10 p-3.5 flex items-center gap-3">
              <Trophy className="h-6 w-6 text-indigo-400 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-white">Arcade Score Milestones</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Finish matches &amp; submit high scores across any official game to earn +20 NEX rewards.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Nepexo Single-Reward & Economy Card */}
        <div className="rounded-2xl border border-violet-400/20 bg-[#101320] p-6 space-y-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-violet-400" />
            <h2 className="font-display text-base font-bold text-white">Nepexo NEX Rules</h2>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#070910] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">351 NEX Branch Reward</span>
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {nepexo?.firstLoginClaimed ? 'Claimed' : 'Active'}
              </span>
            </div>
            {nepexo?.claimInfo && (
              <p className="text-[11px] text-slate-400">
                Origin platform:{' '}
                <span className="font-mono text-slate-200">{nepexo.claimInfo.first_platform}</span>
              </p>
            )}
          </div>

          <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
            <li>• First-ever login on any Nepexo platform awards <strong>351 NEX</strong> once.</li>
            <li>• Signing in on sibling platforms in the same branch grants <strong>0 extra NEX</strong>.</li>
            <li>• Game Creator publishing still verifies <strong>500 NEX</strong> before going live.</li>
          </ul>
        </div>
      </div>

      {/* Nepexo Ecosystem Connections + Bridge */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Connected Nepexo Platforms */}
        <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Link2 className="h-5 w-5 text-violet-400" />
              <div>
                <h2 className="font-display text-lg font-bold text-white">
                  Connected Nepexo Platforms ({activePlatformsCount})
                </h2>
                <p className="text-[11px] text-slate-400">
                  Link sibling apps under branch <span className="font-mono text-indigo-300">nepexo</span> to share NEX accounts
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                setShowAddPlatform((s) => !s);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-3 py-2 text-xs font-bold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showAddPlatform ? 'Cancel' : 'Connect Platform'}</span>
            </button>
          </div>

          {revealedKey && (
            <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <KeyRound className="h-4 w-4" />
                  Platform API Key for {revealedKey.platformName} (Save Now)
                </span>
                <button
                  type="button"
                  onClick={() => setRevealedKey(null)}
                  className="text-[11px] text-slate-300 hover:text-white"
                >
                  Dismiss
                </button>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded-lg bg-[#070910] px-2.5 py-2 font-mono text-[11px] text-emerald-200 border border-white/10">
                  {revealedKey.apiKey}
                </code>
                <button
                  type="button"
                  onClick={() => copyToClipboard('Platform API Key', revealedKey.apiKey)}
                  className="rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-2 text-xs font-bold text-slate-950 shrink-0"
                >
                  {copiedText === revealedKey.apiKey ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-300">
                Send header <code className="font-mono text-indigo-200">X-Nepexo-Platform-Key</code> to{' '}
                <code className="font-mono text-indigo-200">POST /api/nepexo/external-login</code> or{' '}
                <code className="font-mono text-indigo-200">POST /api/nepexo/sync-balance</code>.
              </p>
            </div>
          )}

          {showAddPlatform && (
            <form onSubmit={handleAddPlatform} className="rounded-xl border border-white/10 bg-[#070910] p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Platform Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={64}
                    value={platformName}
                    onChange={(e) => setPlatformName(e.target.value)}
                    placeholder="Aqueous Chess"
                    className="w-full rounded-lg border border-white/10 bg-[#101320] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Platform Slug
                  </label>
                  <input
                    type="text"
                    value={platformSlug}
                    onChange={(e) => setPlatformSlug(e.target.value)}
                    placeholder="aqueous-chess"
                    className="w-full rounded-lg border border-white/10 bg-[#101320] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Type</label>
                  <select
                    value={platformType}
                    onChange={(e) => setPlatformType(e.target.value as typeof platformType)}
                    className="w-full rounded-lg border border-white/10 bg-[#101320] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value="web">Web App</option>
                    <option value="game_engine">Game Engine</option>
                    <option value="mobile">Mobile App</option>
                    <option value="bot">Bot / Service</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Allowed Origin
                  </label>
                  <input
                    type="text"
                    value={allowedOrigin}
                    onChange={(e) => setAllowedOrigin(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full rounded-lg border border-white/10 bg-[#101320] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Firebase Project (Optional)
                  </label>
                  <input
                    type="text"
                    value={firebaseProjectId}
                    onChange={(e) => setFirebaseProjectId(e.target.value)}
                    placeholder="aqueous-chess-6bpf3"
                    className="w-full rounded-lg border border-white/10 bg-[#101320] px-3 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingPlatform}
                className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 py-2 text-xs font-bold text-slate-950"
              >
                {creatingPlatform ? 'Linking...' : 'Generate Nepexo Platform Key'}
              </button>
            </form>
          )}

          {!nepexo || nepexo.platforms.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-[#070910] p-5 text-center text-xs text-slate-400">
              No sibling Nepexo platforms linked yet. Click <strong>Connect Platform</strong> to issue an API key for another app in your Nepexo branch.
            </div>
          ) : (
            <div className="space-y-2.5">
              {nepexo.platforms.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-white/10 bg-[#070910] p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-white">{p.platform_name}</span>
                      <span className="font-mono text-[10px] text-indigo-300">{p.platform_slug}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          p.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400 font-mono truncate">
                      Key: {p.api_key_prefix} · Bridged: {p.total_transferred_nx.toLocaleString()} NEX
                      {p.firebase_project_id ? ` · FB: ${p.firebase_project_id}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTogglePlatform(p)}
                      className="rounded-lg border border-white/15 bg-[#101320] hover:bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200"
                    >
                      {p.status === 'active' ? 'Revoke' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePlatform(p)}
                      aria-label={`Remove ${p.platform_name}`}
                      className="rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 p-1.5 text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Cross-Platform NEX Bridge + Firestore Cloud Sync */}
        <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="font-display text-lg font-bold text-white">Nepexo NEX Bridge Vouchers</h2>
              <p className="text-[11px] text-slate-400">
                Move NEX between NEXUS and sibling Nepexo platforms with portable voucher codes
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <form onSubmit={handleMintVoucher} className="rounded-xl border border-white/10 bg-[#070910] p-3.5 space-y-2.5">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <Ticket className="h-3.5 w-3.5 text-amber-400" />
                <span>Mint Outbound Voucher</span>
              </div>
              <input
                type="number"
                min={1}
                max={1000000}
                value={mintAmount}
                onChange={(e) => setMintAmount(e.target.value)}
                placeholder="Amount NEX"
                className="w-full rounded-lg border border-white/10 bg-[#101320] px-2.5 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
              />
              <input
                type="text"
                value={mintTarget}
                onChange={(e) => setMintTarget(e.target.value)}
                placeholder="Target slug (e.g. aqueous-chess)"
                className="w-full rounded-lg border border-white/10 bg-[#101320] px-2.5 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={minting}
                className="w-full rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 py-1.5 text-xs font-bold text-slate-950"
              >
                {minting ? 'Minting...' : 'Mint NEX Voucher'}
              </button>
            </form>

            <form onSubmit={handleRedeemVoucher} className="rounded-xl border border-white/10 bg-[#070910] p-3.5 space-y-2.5">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>Redeem Inbound Voucher</span>
              </div>
              <input
                type="text"
                value={redeemCode}
                onChange={(e) => setRedeemCode(e.target.value.toUpperCase())}
                placeholder="NEPEXO-NEX-XXXXXXXX"
                className="w-full rounded-lg border border-white/10 bg-[#101320] px-2.5 py-1.5 font-mono text-xs text-white focus:border-violet-400 focus:outline-none"
              />
              <p className="text-[11px] text-slate-400">
                Redeeming credits your shared NEXUS wallet immediately.
              </p>
              <button
                type="submit"
                disabled={redeeming || !redeemCode.trim()}
                className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 py-1.5 text-xs font-bold text-slate-950"
              >
                {redeeming ? 'Redeeming...' : 'Claim NEX'}
              </button>
            </form>
          </div>

          {nepexo && nepexo.vouchers.length > 0 && (
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {nepexo.vouchers.slice(0, 6).map((v) => (
                <div
                  key={v.id}
                  className="rounded-lg border border-white/10 bg-[#070910] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-slate-200">{v.voucher_code}</span>
                    <span className="ml-2 text-amber-300 font-mono">{v.amount_nx} NEX</span>
                    <div className="text-[10px] text-slate-400">
                      {v.source_platform} → {v.target_platform}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        v.status === 'active'
                          ? 'bg-amber-400/15 text-amber-300'
                          : v.status === 'redeemed'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-700/40 text-slate-400'
                      }`}
                    >
                      {v.status}
                    </span>
                    {v.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard('Voucher Code', v.voucher_code)}
                        aria-label="Copy voucher code"
                        className="rounded border border-white/10 p-1 text-slate-300 hover:text-white"
                      >
                        {copiedText === v.voucher_code ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {isFirebaseConfigured && auth?.currentUser && (
            <div className="rounded-xl border border-indigo-400/20 bg-[#070910] p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Cloud className="h-4 w-4 text-indigo-400 shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-white">
                    Firebase Shared Wallet ({auth.currentUser.email})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {fbSnapshot.wallet
                      ? `Cloud snapshot: ${fbSnapshot.wallet.balanceNx.toLocaleString()} NEX · ${fbSnapshot.events.length} events`
                      : 'Click Sync Cloud to mirror your NEX wallet to Firestore'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={syncingFb}
                onClick={handleManualFirestoreSync}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 py-1.5 text-xs font-semibold text-indigo-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingFb ? 'animate-spin' : ''}`} />
                <span>{syncingFb ? 'Syncing...' : 'Sync Cloud'}</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Transaction History */}
      <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-indigo-400" />
            <h2 className="font-display text-lg font-bold text-white">Transaction History</h2>
          </div>
          {loading && <span className="text-xs text-slate-400">Refreshing...</span>}
        </div>

        {!wallet || wallet.transactions.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">No NEX transactions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="pb-2.5 font-medium">Description</th>
                  <th className="pb-2.5 font-medium">Type</th>
                  <th className="pb-2.5 font-medium text-right">Amount</th>
                  <th className="pb-2.5 font-medium text-right">Balance After</th>
                  <th className="pb-2.5 font-medium text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {wallet.transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-3 pr-3 font-medium text-white">{tx.description}</td>
                    <td className="py-3 pr-3 text-slate-400 capitalize">
                      {tx.tx_type.replace('_', ' ')}
                    </td>
                    <td
                      className={`py-3 pr-3 text-right font-mono font-bold tabular-nums ${
                        tx.amount >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} NEX
                    </td>
                    <td className="py-3 pr-3 text-right font-mono text-slate-300 tabular-nums">
                      {tx.balance_after !== null ? `${tx.balance_after} NEX` : '—'}
                    </td>
                    <td className="py-3 text-right text-slate-400 whitespace-nowrap">
                      {new Date(tx.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
