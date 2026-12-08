import { useEffect, useState, type FormEvent } from 'react';
import { Coins, ShoppingBag, Check, PlusCircle, Receipt, Cloud } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import { FirebaseBridgePanel } from './FirebaseBridgePanel';
import type { MarketplaceItem, TransactionRecord, UserProfile } from '../types';

interface Props {
  user: UserProfile | null;
  items: MarketplaceItem[];
  onRequireAuth: () => void;
  onPurchased: (newCredits: number) => void;
  onRefreshMarketplace: () => void;
  onUserUpdated: (user: UserProfile) => void;
}

export function MarketplaceView({
  user,
  items,
  onRequireAuth,
  onPurchased,
  onRefreshMarketplace,
  onUserUpdated,
}: Props) {
  const [tab, setTab] = useState<'browse' | 'create' | 'ledger' | 'bridge'>('browse');
  const [filter, setFilter] = useState<'all' | 'hair' | 'outfit' | 'accessory' | 'game_pass'>('all');
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);

  // Creator listing form state
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newType, setNewType] = useState<'hair' | 'outfit' | 'accessory' | 'game_pass'>('accessory');
  const [newAssetKey, setNewAssetKey] = useState('wings');
  const [newPrice, setNewPrice] = useState(120);
  const [newColor, setNewColor] = useState('#06B6D4');
  const [creating, setCreating] = useState(false);
  const { pushToast } = useToast();

  useEffect(() => {
    if (user && tab === 'ledger') {
      apiRequest<{ transactions: TransactionRecord[] }>('/api/economy/transactions')
        .then((res) => setTransactions(res.transactions))
        .catch(() => {});
    }
  }, [user?.id, tab]);

  const filtered = items.filter((i) => filter === 'all' || i.item_type === filter);

  async function handleBuy(item: MarketplaceItem) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBuyingId(item.id);
    setNotice('');
    try {
      const res = await apiRequest<{ credits: number }>('/api/marketplace/buy', {
        method: 'POST',
        body: JSON.stringify({ itemId: item.id }),
      });
      onPurchased(res.credits);
      onRefreshMarketplace();
      const msg = `Unlocked "${item.title}"! Equip it in the 3D Avatar Lab.`;
      setNotice(msg);
      pushToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Purchase failed.';
      setNotice(msg);
      pushToast(msg, 'error');
    } finally {
      setBuyingId(null);
    }
  }

  async function handleCreateItem(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setCreating(true);
    setNotice('');
    try {
      await apiRequest('/api/marketplace/create', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          item_type: newType,
          asset_key: newAssetKey,
          price: newPrice,
          color_hex: newColor,
        }),
      });
      setNewTitle('');
      setNewDesc('');
      onRefreshMarketplace();
      setTab('browse');
      const msg = 'Custom item published to the Marketplace! You earn 80% royalties on every sale.';
      setNotice(msg);
      pushToast(msg, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to publish item.';
      setNotice(msg);
      pushToast(msg, 'error');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Header & Economy KPI Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#120E24] p-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">
            Avatar Marketplace &amp; Creator Economy
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Server-verified Nexus Credits (NX) · 80% creator royalty split on every community item sale.
          </p>
        </div>

        <div className="flex items-center gap-6 shrink-0">
          <div>
            <p className="text-[11px] text-slate-400">Your Balance</p>
            <p className="flex items-center gap-1.5 font-mono text-lg font-bold text-amber-400 tabular-nums">
              <Coins className="h-4 w-4" />
              {user ? `${user.credits.toLocaleString()} NX` : '—'}
            </p>
          </div>
          {user && (
            <div>
              <p className="text-[11px] text-slate-400">Creator Earnings</p>
              <p className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                {user.creator_earnings.toLocaleString()} NX
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 rounded-lg bg-[#120E24] p-1 border border-white/10">
          <button
            type="button"
            onClick={() => setTab('browse')}
            className={`flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold ${
              tab === 'browse' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>Catalog</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('create')}
            className={`flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold ${
              tab === 'create' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5" />
            <span>Publish Item</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold ${
              tab === 'ledger' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            <span>Transactions</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('bridge')}
            className={`flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold ${
              tab === 'bridge' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>Firebase &amp; Bridge</span>
          </button>
        </div>

        {tab === 'browse' && (
          <div className="flex items-center gap-1 overflow-x-auto">
            {(['all', 'hair', 'outfit', 'accessory', 'game_pass'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize whitespace-nowrap ${
                  filter === f
                    ? 'bg-[#1A1436] text-white border border-white/15'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {f === 'game_pass' ? 'Game Passes' : f}
              </button>
            ))}
          </div>
        )}
      </div>

      {notice && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          {notice}
        </div>
      )}

      {tab === 'browse' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#120E24] p-4 transition-all hover:-translate-y-0.5 hover:border-cyan-500/35"
            >
              <div>
                <div
                  className="h-32 rounded-lg border border-white/5 flex items-center justify-center mb-3"
                  style={{
                    background: `radial-gradient(circle at 50% 35%, ${item.color_hex}33, #090717 80%)`,
                  }}
                >
                  <div
                    className="h-12 w-12 rounded-xl border border-white/20"
                    style={{ backgroundColor: item.color_hex }}
                  />
                </div>
                <p className="text-[11px] text-slate-400">
                  {item.item_type.replace('_', ' ')} · By {item.creator_name} · {item.sales_count} sold
                </p>
                <h3 className="mt-1 font-display text-base font-bold text-white">
                  {item.title}
                </h3>
                <p className="mt-1 text-xs text-slate-400 line-clamp-2">
                  {item.description}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between pt-3 border-t border-white/5">
                <span className="font-mono text-sm font-bold text-amber-400 tabular-nums">
                  {item.price} NX
                </span>
                {item.owned ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    Owned
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={buyingId === item.id}
                    onClick={() => handleBuy(item)}
                    className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                  >
                    {buyingId === item.id ? 'Buying...' : 'Purchase'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'create' && (
        <form
          onSubmit={handleCreateItem}
          className="max-w-xl rounded-xl border border-white/10 bg-[#120E24] p-6 space-y-4"
        >
          <h2 className="font-display text-lg font-bold text-white">
            Create &amp; List Community Item
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Item Title</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={48}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Solar Jet Wings"
              className="w-full rounded-lg border border-white/10 bg-[#090717] px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Description</label>
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Describe your avatar gear or pass perk..."
              className="w-full rounded-lg border border-white/10 bg-[#090717] px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Category</label>
              <select
                value={newType}
                onChange={(e) => {
                  const val = e.target.value as typeof newType;
                  setNewType(val);
                  if (val === 'hair') setNewAssetKey('visor');
                  else if (val === 'outfit') setNewAssetKey('cyber');
                  else if (val === 'accessory') setNewAssetKey('wings');
                  else setNewAssetKey('pass_custom');
                }}
                className="w-full rounded-lg border border-white/10 bg-[#090717] p-2 text-xs text-white"
              >
                <option value="accessory">Accessory</option>
                <option value="hair">Headgear / Hair</option>
                <option value="outfit">Outfit</option>
                <option value="game_pass">Game Pass</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">3D Asset Model</label>
              <select
                value={newAssetKey}
                onChange={(e) => setNewAssetKey(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#090717] p-2 text-xs text-white"
              >
                <option value="wings">Glider Wings</option>
                <option value="jetpack">Ion Jetpack</option>
                <option value="cape">Mantle Cape</option>
                <option value="halo">Solar Halo</option>
                <option value="visor">Cyber Visor</option>
                <option value="crown">Sovereign Crown</option>
                <option value="cyber">Exo-Suit</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Price (NX)</label>
              <input
                type="number"
                min={25}
                max={2500}
                value={newPrice}
                onChange={(e) => setNewPrice(Number(e.target.value) || 100)}
                className="w-full rounded-lg border border-white/10 bg-[#090717] px-3 py-2 text-sm text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Accent Color</label>
              <input
                type="color"
                value={newColor}
                onChange={(e) => setNewColor(e.target.value)}
                className="h-10 w-full rounded border border-white/10 bg-[#090717] cursor-pointer"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-lg bg-cyan-500 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-400"
          >
            {creating ? 'Publishing...' : user ? 'Publish Item to Marketplace' : 'Sign In to Publish'}
          </button>
        </form>
      )}

      {tab === 'ledger' && (
        <div className="rounded-xl border border-white/10 bg-[#120E24] overflow-hidden">
          {!user ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-300 mb-3">Sign in to inspect your Nexus Credit ledger.</p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
              >
                Sign In
              </button>
            </div>
          ) : transactions.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">No transactions recorded yet.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-[#090717] text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Description</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-4 py-3 text-slate-200">{tx.description}</td>
                    <td className="px-4 py-3 text-slate-400 capitalize">{tx.tx_type.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-slate-400 font-mono">
                      {new Date(tx.created_at).toLocaleDateString()}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-bold tabular-nums ${
                        tx.amount >= 0 ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} NX
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'bridge' && (
        <FirebaseBridgePanel
          user={user}
          onRequireAuth={onRequireAuth}
          onCreditsUpdated={onPurchased}
          onUserUpdated={onUserUpdated}
        />
      )}
    </div>
  );
}
