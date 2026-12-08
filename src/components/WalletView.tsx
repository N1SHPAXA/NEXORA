import { useEffect, useState } from 'react';
import { Coins, Gift, History, Rocket, Trophy } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import type { TransactionRecord, UserProfile } from '../types';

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
  const [loading, setLoading] = useState(false);
  const [claiming, setClaiming] = useState(false);

  async function fetchWallet() {
    if (!user) return;
    setLoading(true);
    try {
      const data = await apiRequest<WalletResponse>('/api/wallet');
      setWallet(data);
      onBalanceUpdate(data.credits);
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchWallet();
  }, [user?.id]);

  async function claimDailyBonus() {
    if (!user || claiming) return;
    setClaiming(true);
    try {
      const res = await apiRequest<{ ok: boolean; awarded: number; credits: number }>(
        '/api/wallet/daily-bonus',
        { method: 'POST' }
      );
      onBalanceUpdate(res.credits);
      pushToast(`+${res.awarded} NEX Daily Check-in Bonus claimed!`, 'success');
      fetchWallet();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to claim daily bonus', 'error');
    } finally {
      setClaiming(false);
    }
  }

  if (!user) {
    return (
      <div className="animate-panel-enter rounded-2xl border border-white/10 bg-[#121827] p-8 text-center max-w-xl mx-auto space-y-4">
        <Coins className="h-10 w-10 text-amber-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-white">NEX Wallet</h1>
        <p className="text-sm text-slate-400">
          Sign in or create a free NEXUS account to receive <strong>500 starter NEX</strong>, earn score rewards, and publish your own arcade games.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="rounded-xl bg-cyan-500 hover:bg-cyan-400 px-6 py-2.5 text-sm font-bold text-slate-950"
        >
          Sign In / Claim 500 NEX
        </button>
      </div>
    );
  }

  const credits = wallet?.credits ?? user.credits;

  return (
    <div className="animate-panel-enter space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Balance Card */}
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#121827] p-6 flex flex-col justify-between gap-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Available Balance
              </span>
              <div className="mt-2 flex items-baseline gap-2.5">
                <span className="font-display text-4xl sm:text-5xl font-extrabold text-white font-mono tabular-nums">
                  {credits.toLocaleString()}
                </span>
                <span className="font-display text-lg font-bold text-amber-400">NEX</span>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Publishing a custom game in Game Creator costs exactly{' '}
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
            <div className="rounded-xl bg-slate-950 border border-white/10 p-3.5 flex items-center justify-between gap-3">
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

            <div className="rounded-xl bg-slate-950 border border-white/10 p-3.5 flex items-center gap-3">
              <Trophy className="h-6 w-6 text-cyan-400 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-white">Arcade Score Milestones</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Finish matches &amp; submit high scores across any of the 15 official games to earn +20 NEX rewards.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Economy Transparency Card */}
        <div className="rounded-2xl border border-white/10 bg-[#121827] p-6 space-y-3">
          <h2 className="font-display text-base font-bold text-white">Publishing Rules</h2>
          <ul className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
            <li>• Balance must be at least 500 NEX before publishing starts.</li>
            <li>• NEX is deducted only after your game is saved and live.</li>
            <li>• Failed or cancelled publishes deduct 0 NEX.</li>
            <li>• Editing your already-published games or drafts costs 0 NEX.</li>
          </ul>
        </div>
      </div>

      {/* Transaction History */}
      <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-cyan-400" />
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
