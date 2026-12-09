import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Hammer,
  Pencil,
  Play,
  Plus,
  Rocket,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { deletePublishedGameFromFirestore, publishGameToFirestore } from '../services/firebaseBridge';
import { CustomBlueprintGame } from '../games/CustomBlueprintGame';
import { GameThumbnail } from './GameThumbnail';
import { useToast } from './ToastContext';
import type {
  BlueprintBgStyle,
  BlueprintObstacle,
  BlueprintSpecialRule,
  CustomGameBlueprint,
  CustomGameTemplate,
  GameCategory,
  GameRecord,
  UserProfile,
} from '../types';

interface Props {
  user: UserProfile | null;
  myGames: GameRecord[];
  onOpenAuth: () => void;
  onGamesChanged: () => void;
  onBalanceUpdate: (credits: number) => void;
  onPlayGame: (game: GameRecord) => void;
}

const PUBLISH_COST = 500;

const TEMPLATES: { id: CustomGameTemplate; name: string; desc: string; defaultCat: GameCategory }[] = [
  {
    id: 'dodge_arena',
    name: 'Core Collector Arena',
    desc: 'Collect energy cores while dodging patrolling enemies & barriers.',
    defaultCat: 'Action',
  },
  {
    id: 'brick_breaker',
    name: 'Neon Brick Breaker',
    desc: 'Control a deflector paddle to shatter brick formations.',
    defaultCat: 'Arcade',
  },
  {
    id: 'sky_runner',
    name: 'Sky Gate Runner',
    desc: 'Tap to fly through moving aerial gates and reach the target score.',
    defaultCat: 'Arcade',
  },
  {
    id: 'space_wave',
    name: 'Interceptor Wave',
    desc: 'Pilot an auto-firing starfighter against incoming enemy squads.',
    defaultCat: 'Action',
  },
];

const CATEGORIES: GameCategory[] = [
  'Arcade',
  'Action',
  'Puzzle',
  'Racing & Driving',
  'Sports',
  'Strategy',
];

const BG_STYLES: { id: BlueprintBgStyle; label: string; swatch: string }[] = [
  { id: 'midnight', label: 'Midnight', swatch: '#1e1b4b' },
  { id: 'slate', label: 'Carbon', swatch: '#334155' },
  { id: 'forest', label: 'Emerald', swatch: '#065f46' },
  { id: 'sunset', label: 'Sunset', swatch: '#9a3412' },
  { id: 'ocean', label: 'Deep Ocean', swatch: '#0369a1' },
];

const SPECIAL_RULES: { id: BlueprintSpecialRule; label: string }[] = [
  { id: 'standard', label: 'Standard Rules' },
  { id: 'turbo', label: 'Turbo Speed (+38%)' },
  { id: 'shield_start', label: '5s Opening Shield' },
  { id: 'double_points', label: '2x Score Multiplier' },
];

const DEFAULT_BLUEPRINT: CustomGameBlueprint = {
  template: 'dodge_arena',
  themeColor: '#22d3ee',
  accentColor: '#f59e0b',
  bgStyle: 'midnight',
  playerSpeed: 6,
  difficulty: 'medium',
  enemyCount: 4,
  enemySpeed: 5,
  targetScore: 300,
  lives: 3,
  obstacles: [
    { x: 25, y: 25, w: 12, h: 12 },
    { x: 65, y: 55, w: 12, h: 12 },
  ],
  specialRule: 'standard',
};

export function GameCreatorView({
  user,
  myGames,
  onOpenAuth,
  onGamesChanged,
  onBalanceUpdate,
  onPlayGame,
}: Props) {
  const { pushToast } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingPublished, setEditingPublished] = useState(false);

  const [title, setTitle] = useState('Orbit Dodger');
  const [description, setDescription] = useState(
    'Collect glowing energy cores across the arena while dodging patrolling bots.'
  );
  const [instructions, setInstructions] = useState('');
  const [category, setCategory] = useState<GameCategory>('Arcade');
  const [blueprint, setBlueprint] = useState<CustomGameBlueprint>(DEFAULT_BLUEPRINT);

  const [activeTab, setActiveTab] = useState<'editor' | 'preview'>('editor');
  const [savingDraft, setSavingDraft] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const publishLockRef = useRef(false);

  const thumbnailUrl = useMemo(
    () => `custom:${blueprint.bgStyle}:${blueprint.template}`,
    [blueprint.bgStyle, blueprint.template]
  );

  function resetToNew() {
    setEditingId(null);
    setEditingPublished(false);
    setTitle('Orbit Dodger');
    setDescription('Collect glowing energy cores across the arena while dodging patrolling bots.');
    setInstructions('');
    setCategory('Arcade');
    setBlueprint(DEFAULT_BLUEPRINT);
    setActiveTab('editor');
  }

  function loadGameIntoEditor(g: GameRecord) {
    setEditingId(g.id);
    setEditingPublished(g.is_published);
    setTitle(g.title);
    setDescription(g.description);
    setInstructions(g.instructions || '');
    setCategory(g.category);
    if (g.blueprint) {
      setBlueprint(g.blueprint);
    }
    setActiveTab('editor');
    pushToast(`Loaded "${g.title}" into the creator`, 'info');
  }

  function toggleGridObstacle(gx: number, gy: number) {
    const xPct = 8 + gx * 14;
    const yPct = 10 + gy * 16;
    const existingIdx = blueprint.obstacles.findIndex(
      (o) => Math.abs(o.x - xPct) < 8 && Math.abs(o.y - yPct) < 8
    );
    let nextObs: BlueprintObstacle[];
    if (existingIdx >= 0) {
      nextObs = blueprint.obstacles.filter((_, i) => i !== existingIdx);
    } else {
      if (blueprint.obstacles.length >= 16) {
        pushToast('Maximum 16 obstacles per arena.', 'info');
        return;
      }
      nextObs = [...blueprint.obstacles, { x: xPct, y: yPct, w: 11, h: 12 }];
    }
    setBlueprint((prev) => ({ ...prev, obstacles: nextObs }));
  }

  async function handleSaveDraft() {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (title.trim().length < 3) {
      pushToast('Game title must be at least 3 characters.', 'error');
      return;
    }
    setSavingDraft(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        category,
        thumbnail_url: thumbnailUrl,
        blueprint,
      };
      if (editingId) {
        const res = await apiRequest<{ game: GameRecord }>(`/api/creator/drafts/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (editingPublished && res.game) {
          void publishGameToFirestore(res.game);
        }
        pushToast(editingPublished ? 'Published game updated (0 NEX).' : 'Draft saved (0 NEX).', 'success');
      } else {
        const res = await apiRequest<{ game: GameRecord }>('/api/creator/drafts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setEditingId(res.game.id);
        setEditingPublished(false);
        pushToast('Draft saved to My Games (0 NEX).', 'success');
      }
      onGamesChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to save draft', 'error');
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleDeleteDraft(id: string) {
    try {
      await apiRequest(`/api/creator/drafts/${id}`, { method: 'DELETE' });
      void deletePublishedGameFromFirestore(id);
      if (editingId === id) resetToNew();
      onGamesChanged();
      pushToast('Game removed.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not delete game', 'error');
    }
  }

  function openPublishConfirmation() {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (title.trim().length < 3) {
      pushToast('Please enter a game title (at least 3 characters) before publishing.', 'error');
      return;
    }
    const freshKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `pub_${crypto.randomUUID().replace(/-/g, '')}`
        : `pub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    setIdempotencyKey(freshKey);
    setConfirmOpen(true);
  }

  async function confirmAndPublish() {
    if (publishLockRef.current || !user) return;
    if (user.credits < PUBLISH_COST) {
      pushToast(`Insufficient NEX. You need ${PUBLISH_COST} NEX to publish.`, 'error');
      return;
    }

    publishLockRef.current = true;
    setPublishing(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        duplicate: boolean;
        game: GameRecord;
        credits: number;
        deducted: number;
      }>('/api/creator/publish', {
        method: 'POST',
        body: JSON.stringify({
          gameId: editingId && !editingPublished ? editingId : undefined,
          title: title.trim(),
          description: description.trim(),
          instructions: instructions.trim(),
          category,
          thumbnail_url: thumbnailUrl,
          blueprint,
          idempotencyKey,
        }),
      });

      onBalanceUpdate(res.credits);
      void publishGameToFirestore(res.game);
      onGamesChanged();
      setConfirmOpen(false);
      setEditingId(res.game.id);
      setEditingPublished(true);
      pushToast(
        res.duplicate
          ? 'Already published! No duplicate NEX deducted.'
          : `Published "${res.game.title}"! 500 NEX deducted. Remaining: ${res.credits} NEX.`,
        'success'
      );
      onPlayGame(res.game);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Publication failed. No NEX was deducted.',
        'error'
      );
    } finally {
      setPublishing(false);
      publishLockRef.current = false;
    }
  }

  const userBalance = user?.credits ?? 0;
  const remainingAfterPublish = userBalance - PUBLISH_COST;

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#121827] p-5">
        <div>
          <div className="flex items-center gap-2 text-cyan-400 text-xs font-semibold uppercase tracking-wider">
            <Hammer className="h-4 w-4" />
            <span>NEXUS Game Creator</span>
          </div>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-white">
            Build &amp; Publish Your Arcade Game
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Configure mechanics, place arena obstacles, test live in Preview, save unlimited drafts free, and publish to NEXUS Arcade for{' '}
            <span className="font-mono font-bold text-amber-300">500 NEX</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={resetToNew}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200"
          >
            <Plus className="h-4 w-4" />
            New Game
          </button>
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'editor' ? 'preview' : 'editor')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-4 py-2 text-xs font-semibold text-cyan-200"
          >
            <Eye className="h-4 w-4" />
            {activeTab === 'editor' ? 'Test in Live Preview' : 'Back to Settings'}
          </button>
        </div>
      </div>

      {activeTab === 'preview' ? (
        <div className="rounded-2xl border border-white/10 bg-[#0B0F1A] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Sandbox Preview · {title || 'Untitled Game'}
              </h2>
              <p className="text-xs text-slate-400">
                Testing locally before publishing. No NEX is spent in preview mode.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={savingDraft}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-900 hover:bg-slate-800 px-4 py-2 text-xs font-semibold text-white"
              >
                <Save className="h-4 w-4" />
                Save Draft (0 NEX)
              </button>
              {!editingPublished && (
                <button
                  type="button"
                  onClick={openPublishConfirmation}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2 text-xs font-bold text-slate-950"
                >
                  <Rocket className="h-4 w-4" />
                  Publish (500 NEX)
                </button>
              )}
            </div>
          </div>
          <CustomBlueprintGame blueprint={blueprint} title={title} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left & Center: Configuration */}
          <div className="lg:col-span-2 space-y-5">
            {/* Template Selection */}
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-white">1. Choose Arcade Engine</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {TEMPLATES.map((tpl) => {
                  const selected = blueprint.template === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setBlueprint((prev) => ({ ...prev, template: tpl.id }));
                        setCategory(tpl.defaultCat);
                      }}
                      className={`rounded-xl border p-3.5 text-left transition-colors ${
                        selected
                          ? 'border-cyan-400 bg-cyan-500/10'
                          : 'border-white/10 bg-slate-900/60 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-bold text-white">{tpl.name}</span>
                        {selected && <Check className="h-4 w-4 text-cyan-400" />}
                      </div>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">{tpl.desc}</p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Game Identity */}
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-white">2. Title, Details &amp; Cover Art</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Game Title</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="My Awesome Arcade Game"
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as GameCategory)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Short Description</label>
                <textarea
                  rows={2}
                  maxLength={360}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Instructions (Optional — auto-generated if left blank)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Describe win conditions or tips for players..."
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Arena Backdrop</label>
                  <div className="flex flex-wrap gap-1.5">
                    {BG_STYLES.map((bg) => (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => setBlueprint((p) => ({ ...p, bgStyle: bg.id }))}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium flex items-center gap-1.5 ${
                          blueprint.bgStyle === bg.id
                            ? 'border-cyan-400 bg-cyan-500/15 text-white'
                            : 'border-white/10 bg-slate-900 text-slate-400'
                        }`}
                      >
                        <span
                          className="h-3 w-3 rounded-full border border-white/20"
                          style={{ backgroundColor: bg.swatch }}
                        />
                        {bg.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Player Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={blueprint.themeColor}
                      onChange={(e) => setBlueprint((p) => ({ ...p, themeColor: e.target.value }))}
                      className="h-9 w-12 rounded-lg bg-slate-950 border border-white/10 cursor-pointer"
                    />
                    <span className="font-mono text-xs text-slate-300">{blueprint.themeColor}</span>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Accent Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={blueprint.accentColor}
                      onChange={(e) => setBlueprint((p) => ({ ...p, accentColor: e.target.value }))}
                      className="h-9 w-12 rounded-lg bg-slate-950 border border-white/10 cursor-pointer"
                    />
                    <span className="font-mono text-xs text-slate-300">{blueprint.accentColor}</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Gameplay Tuning + Obstacle Grid */}
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-white">3. Gameplay Settings &amp; Obstacles</h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Difficulty</label>
                  <select
                    value={blueprint.difficulty}
                    onChange={(e) =>
                      setBlueprint((p) => ({
                        ...p,
                        difficulty: e.target.value as CustomGameBlueprint['difficulty'],
                      }))
                    }
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Special Modifier</label>
                  <select
                    value={blueprint.specialRule}
                    onChange={(e) =>
                      setBlueprint((p) => ({
                        ...p,
                        specialRule: e.target.value as BlueprintSpecialRule,
                      }))
                    }
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    {SPECIAL_RULES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Lives ({blueprint.lives})
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    value={blueprint.lives}
                    onChange={(e) => setBlueprint((p) => ({ ...p, lives: Number(e.target.value) }))}
                    className="w-full accent-cyan-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Player Speed ({blueprint.playerSpeed})
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={blueprint.playerSpeed}
                    onChange={(e) =>
                      setBlueprint((p) => ({ ...p, playerSpeed: Number(e.target.value) }))
                    }
                    className="w-full accent-cyan-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Hazards ({blueprint.enemyCount})
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={12}
                    value={blueprint.enemyCount}
                    onChange={(e) =>
                      setBlueprint((p) => ({ ...p, enemyCount: Number(e.target.value) }))
                    }
                    className="w-full accent-cyan-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Hazard Speed ({blueprint.enemySpeed})
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={blueprint.enemySpeed}
                    onChange={(e) =>
                      setBlueprint((p) => ({ ...p, enemySpeed: Number(e.target.value) }))
                    }
                    className="w-full accent-cyan-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Target Score ({blueprint.targetScore})
                  </label>
                  <input
                    type="range"
                    min={100}
                    max={1500}
                    step={50}
                    value={blueprint.targetScore}
                    onChange={(e) =>
                      setBlueprint((p) => ({ ...p, targetScore: Number(e.target.value) }))
                    }
                    className="w-full accent-cyan-400"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-300">
                    Arena Barrier Layout (click cells to toggle blocks)
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {blueprint.obstacles.length}/16 blocks
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5 rounded-xl bg-slate-950 p-2.5 border border-white/10">
                  {Array.from({ length: 24 }, (_, idx) => {
                    const gx = idx % 6;
                    const gy = Math.floor(idx / 6);
                    const xPct = 8 + gx * 14;
                    const yPct = 10 + gy * 16;
                    const active = blueprint.obstacles.some(
                      (o) => Math.abs(o.x - xPct) < 8 && Math.abs(o.y - yPct) < 8
                    );
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => toggleGridObstacle(gx, gy)}
                        className={`h-8 rounded-md border text-[11px] font-mono transition-colors ${
                          active
                            ? 'border-amber-400 bg-amber-400/25 text-amber-200 font-bold'
                            : 'border-white/5 bg-slate-900/70 text-slate-600 hover:border-white/20'
                        }`}
                      >
                        {active ? 'WALL' : '·'}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Live Cover + Publish Panel + My Drafts */}
          <div className="space-y-5">
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-white">Cover Preview &amp; Publish</h2>
              <div className="aspect-[4/3] w-full overflow-hidden rounded-xl border border-white/10">
                <GameThumbnail
                  thumbnailUrl={thumbnailUrl}
                  title={title || 'Untitled'}
                  blueprint={blueprint}
                  className="h-full w-full"
                />
              </div>

              <div className="rounded-xl border border-white/10 bg-slate-950 p-3.5 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Your NEX Balance</span>
                  <span className="font-mono font-bold text-white tabular-nums">
                    {user ? `${userBalance.toLocaleString()} NEX` : 'Sign in required'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Publish Fee (One-time)</span>
                  <span className="font-mono font-bold text-amber-300 tabular-nums">500 NEX</span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-2">
                  <span className="text-slate-400">Save Draft / Preview</span>
                  <span className="font-mono font-semibold text-emerald-400">FREE (0 NEX)</span>
                </div>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => setActiveTab('preview')}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-4 py-2.5 text-sm font-semibold text-cyan-200"
                >
                  <Play className="h-4 w-4" />
                  Test Game in Preview
                </button>

                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={savingDraft}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-slate-900 hover:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {savingDraft
                    ? 'Saving...'
                    : editingPublished
                      ? 'Update Published Game (0 NEX)'
                      : 'Save Draft (0 NEX)'}
                </button>

                {!editingPublished && (
                  <button
                    type="button"
                    onClick={openPublishConfirmation}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-3 text-sm font-bold text-slate-950"
                  >
                    <Rocket className="h-4 w-4" />
                    Publish to NEXUS (500 NEX)
                  </button>
                )}
              </div>
            </section>

            {/* User's Saved Drafts & Created Games */}
            <section className="rounded-2xl border border-white/10 bg-[#121827] p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-white">Your Created Games &amp; Drafts</h2>
              {!user ? (
                <p className="text-xs text-slate-400">
                  Sign in to save drafts and publish games to NEXUS Arcade.
                </p>
              ) : myGames.length === 0 ? (
                <p className="text-xs text-slate-400">No drafts or published games yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {myGames.map((g) => (
                    <div
                      key={g.id}
                      className="rounded-xl border border-white/10 bg-slate-950 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{g.title}</div>
                        <div className="text-[11px] text-slate-400">
                          {g.is_published ? 'Published' : 'Draft'} · {g.plays_count} plays
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => loadGameIntoEditor(g)}
                          aria-label={`Edit ${g.title}`}
                          className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {g.is_published && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const url = `${window.location.origin}/play/${g.slug}`;
                                try {
                                  await navigator.clipboard.writeText(url);
                                  pushToast(`Copied live game link: /play/${g.slug}`, 'success');
                                } catch {
                                  pushToast(`Live URL: ${url}`, 'info');
                                }
                              }}
                              aria-label={`Copy link for ${g.title}`}
                              title="Copy live game URL"
                              className="rounded-lg p-2 text-emerald-300 hover:bg-emerald-500/15"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onPlayGame(g)}
                              aria-label={`Play ${g.title}`}
                              className="rounded-lg p-2 text-cyan-300 hover:bg-cyan-500/15"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteDraft(g.id)}
                          aria-label={`Delete ${g.title}`}
                          className="rounded-lg p-2 text-rose-400 hover:bg-rose-500/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 500 NEX Spend Confirmation Modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !publishing) setConfirmOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="animate-modal-enter w-full max-w-md rounded-2xl border border-white/15 bg-[#121827] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  Confirm Game Publication
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Review your NEX balance before publishing to the public arcade.
                </p>
              </div>
              <button
                type="button"
                disabled={publishing}
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-xl border border-white/10 bg-slate-950 p-4 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">Game Title</span>
                <span className="font-semibold text-white">{title.trim()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Category</span>
                <span className="text-slate-200">{category}</span>
              </div>
              <div className="flex justify-between border-t border-white/10 pt-2.5">
                <span className="text-slate-400">Current Balance</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {userBalance.toLocaleString()} NEX
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Publishing Fee</span>
                <span className="font-mono font-bold text-amber-300 tabular-nums">-500 NEX</span>
              </div>
              <div className="flex justify-between border-t border-white/10 pt-2.5">
                <span className="text-slate-300 font-medium">Remaining Balance</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    remainingAfterPublish >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {remainingAfterPublish.toLocaleString()} NEX
                </span>
              </div>
            </div>

            {remainingAfterPublish < 0 && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  You need at least <strong>500 NEX</strong> to publish. Save your game as a free draft for now, and claim daily bonuses or earn score rewards in your NEX Wallet.
                </span>
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed">
              500 NEX is deducted only after your game is successfully created and published. If anything fails, zero NEX is charged.
            </p>

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={publishing}
                onClick={() => setConfirmOpen(false)}
                className="flex-1 rounded-xl border border-white/15 bg-slate-900 hover:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishing || remainingAfterPublish < 0}
                onClick={confirmAndPublish}
                className="flex-1 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 px-4 py-2.5 text-sm font-bold text-slate-950"
              >
                {publishing ? 'Publishing...' : 'Spend 500 NEX & Publish'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
