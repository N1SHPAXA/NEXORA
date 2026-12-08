import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Save, RotateCcw, Lock, Check } from 'lucide-react';
import { createNexusRenderer } from '../engine/rendererSetup';
import { buildAvatarMesh, animateAvatar, type RiggedAvatar } from '../engine/avatarBuilder';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import type {
  AccessoryType,
  AvatarConfig,
  HairStyle,
  MarketplaceItem,
  ShirtStyle,
  UserProfile,
} from '../types';

interface Props {
  user: UserProfile | null;
  marketplaceItems: MarketplaceItem[];
  onRequireAuth: () => void;
  onAvatarSaved: (cfg: AvatarConfig) => void;
  onNavigateMarketplace: () => void;
}

const SKIN_TONES = ['#F5D0B5', '#E8B89A', '#C68642', '#8D5524', '#4A2C1D'];
const COLORS = ['#0EA5E9', '#06B6D4', '#F59E0B', '#EF4444', '#10B981', '#1E293B', '#F8FAFC', '#6366F1'];

const HAIR_OPTIONS: Array<{ id: HairStyle; label: string; free: boolean }> = [
  { id: 'spiky', label: 'Spiky', free: true },
  { id: 'bob', label: 'Sleek Bob', free: true },
  { id: 'mohawk', label: 'Mohawk', free: true },
  { id: 'ponytail', label: 'Ponytail', free: true },
  { id: 'visor', label: 'Cyber Visor', free: false },
  { id: 'crown', label: 'Solar Crown', free: false },
];

const SHIRT_OPTIONS: Array<{ id: ShirtStyle; label: string; free: boolean }> = [
  { id: 'tactical', label: 'Tactical Vest', free: true },
  { id: 'hoodie', label: 'Street Hoodie', free: true },
  { id: 'racing', label: 'Circuit Suit', free: true },
  { id: 'explorer', label: 'Explorer Jacket', free: true },
  { id: 'cyber', label: 'Quantum Exo', free: false },
];

const ACCESSORY_OPTIONS: Array<{ id: AccessoryType; label: string; free: boolean }> = [
  { id: 'none', label: 'None', free: true },
  { id: 'backpack', label: 'Field Pack', free: true },
  { id: 'jetpack', label: 'Ion Jetpack', free: false },
  { id: 'wings', label: 'Glider Wings', free: false },
  { id: 'cape', label: 'Vanguard Cape', free: false },
  { id: 'halo', label: 'Solar Halo', free: false },
];

export function AvatarStudioView({
  user,
  marketplaceItems,
  onRequireAuth,
  onAvatarSaved,
  onNavigateMarketplace,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const rigRef = useRef<RiggedAvatar | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const animRef = useRef<'idle' | 'walk' | 'run' | 'jump' | 'wave'>('idle');

  const [config, setConfig] = useState<AvatarConfig>(
    user?.avatar_config || {
      skinTone: '#E8B89A',
      hairStyle: 'spiky',
      hairColor: '#1E293B',
      torsoColor: '#0EA5E9',
      shirtStyle: 'tactical',
      legsColor: '#1E293B',
      shoeColor: '#F8FAFC',
      accessory: 'none',
    }
  );
  const [animState, setAnimState] = useState<'idle' | 'walk' | 'run' | 'jump' | 'wave'>('idle');
  const [activeTab, setActiveTab] = useState<'body' | 'hair' | 'outfit' | 'accessory'>('body');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const { pushToast } = useToast();

  useEffect(() => {
    if (user?.avatar_config) {
      setConfig(user.avatar_config);
    }
  }, [user?.id]);

  useEffect(() => {
    animRef.current = animState;
  }, [animState]);

  const ownedKeys = new Set(
    marketplaceItems.filter((i) => i.owned).map((i) => i.asset_key)
  );

  // Initialize Three.js Studio Viewport
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const ctx = createNexusRenderer(el, {
      skyColor: '#0D1119',
      fogColor: '#0D1119',
      fogDensity: 0.025,
    });
    sceneRef.current = ctx.scene;
    rendererRef.current = ctx.renderer;

    const w = Math.max(el.clientWidth, 320);
    const h = Math.max(el.clientHeight, 320);
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
    camera.position.set(0, 1.8, 4.2);

    const controls = new OrbitControls(camera, ctx.renderer.domElement);
    controls.target.set(0, 1.1, 0);
    controls.enableDamping = !ctx.isSoftwareGl;
    controls.minDistance = 2.4;
    controls.maxDistance = 7;
    controls.maxPolarAngle = Math.PI * 0.55;
    controls.update();

    // Studio Pedestal
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.3, 1.5, 0.24, 32),
      new THREE.MeshStandardMaterial({
        color: '#1A1436',
        metalness: 0.65,
        roughness: 0.28,
      })
    );
    pedestal.position.y = -0.12;
    pedestal.receiveShadow = true;
    ctx.scene.add(pedestal);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.32, 0.025, 8, 48),
      new THREE.MeshStandardMaterial({
        color: '#06B6D4',
        emissive: '#06B6D4',
        emissiveIntensity: 0.9,
      })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.01;
    ctx.scene.add(ring);

    const rig = buildAvatarMesh(config, ctx.renderer.capabilities.getMaxAnisotropy());
    rigRef.current = rig;
    ctx.scene.add(rig.group);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const onResize = () => {
      if (disposed || !el) return;
      const nw = Math.max(el.clientWidth, 320);
      const nh = Math.max(el.clientHeight, 320);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      ctx.renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', onResize);

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      controls.update();
      if (rigRef.current) {
        animateAvatar(rigRef.current, animRef.current, clock.elapsedTime, dt);
      }
      ctx.renderer.render(ctx.scene, camera);
      if (ctx.isSoftwareGl) {
        frameId = ctx.afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      rigRef.current?.dispose();
      ctx.dispose();
    };
  }, []);

  // Rebuild avatar mesh whenever customization changes
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    if (!scene || !renderer) return;

    if (rigRef.current) {
      scene.remove(rigRef.current.group);
      rigRef.current.dispose();
    }
    const nextRig = buildAvatarMesh(
      config,
      renderer.capabilities.getMaxAnisotropy()
    );
    rigRef.current = nextRig;
    scene.add(nextRig.group);
  }, [config]);

  async function handleSave() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      const res = await apiRequest<{ avatar_config: AvatarConfig }>('/api/avatar', {
        method: 'PUT',
        body: JSON.stringify({ avatar_config: config }),
      });
      onAvatarSaved(res.avatar_config);
      setNotice('Avatar saved to your NEXUS profile.');
      pushToast('3D Avatar saved to your profile.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save avatar.';
      setNotice(msg);
      pushToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="animate-panel-enter grid grid-cols-1 lg:grid-cols-12 gap-6 h-full min-h-[640px]">
      {/* 3D Studio Viewport */}
      <div className="lg:col-span-7 relative rounded-xl border border-white/10 bg-[#0D1119] overflow-hidden min-h-[420px]">
        <div ref={mountRef} className="w-full h-full min-h-[420px]" />

        <div className="absolute top-4 left-4 pointer-events-none">
          <h2 className="font-display text-lg font-bold text-white">3D Avatar Lab</h2>
          <p className="text-xs text-slate-400">Drag to orbit · Scroll to zoom</p>
        </div>

        {/* Bottom Animation Preview Dock */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-lg border border-white/10 bg-[#090717]/90 p-1">
          {(['idle', 'walk', 'run', 'jump', 'wave'] as const).map((anim) => (
            <button
              key={anim}
              type="button"
              onClick={() => setAnimState(anim)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize whitespace-nowrap transition-colors ${
                animState === anim
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              {anim}
            </button>
          ))}
        </div>
      </div>

      {/* Customization Inspector */}
      <div className="lg:col-span-5 flex flex-col rounded-xl border border-white/10 bg-[#120E24] p-5">
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div>
            <h3 className="font-display text-lg font-bold text-white">Customize Character</h3>
            <p className="text-xs text-slate-400">
              Synced live across all multiplayer worlds
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfig({
                skinTone: '#E8B89A',
                hairStyle: 'spiky',
                hairColor: '#1E293B',
                torsoColor: '#0EA5E9',
                shirtStyle: 'tactical',
                legsColor: '#1E293B',
                shoeColor: '#F8FAFC',
                accessory: 'none',
              });
              pushToast('Avatar reset to default preset.', 'info');
            }}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>

        {/* Category Tabs */}
        <div className="mt-4 grid grid-cols-4 gap-1 rounded-lg bg-[#090717] p-1 border border-white/5">
          {(['body', 'hair', 'outfit', 'accessory'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`py-2 rounded-md text-xs font-semibold capitalize transition-colors ${
                activeTab === tab
                  ? 'bg-[#1A1436] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="mt-5 flex-1 space-y-5 overflow-y-auto pr-1">
          {activeTab === 'body' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Skin Tone
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {SKIN_TONES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Skin tone ${hex}`}
                      onClick={() => setConfig({ ...config, skinTone: hex })}
                      className={`h-9 w-9 rounded-lg border-2 transition-transform ${
                        config.skinTone === hex
                          ? 'border-cyan-400 scale-105'
                          : 'border-white/10'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Legs Color
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setConfig({ ...config, legsColor: hex })}
                      className={`h-8 w-8 rounded-lg border-2 ${
                        config.legsColor === hex ? 'border-cyan-400' : 'border-white/10'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Footwear Accent
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setConfig({ ...config, shoeColor: hex })}
                      className={`h-8 w-8 rounded-lg border-2 ${
                        config.shoeColor === hex ? 'border-cyan-400' : 'border-white/10'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'hair' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Hairstyle &amp; Headgear
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {HAIR_OPTIONS.map((opt) => {
                    const unlocked = opt.free || ownedKeys.has(opt.id);
                    const selected = config.hairStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          if (!unlocked) {
                            onNavigateMarketplace();
                            return;
                          }
                          setConfig({ ...config, hairStyle: opt.id });
                        }}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-cyan-500 bg-cyan-500/15 text-white'
                            : 'border-white/10 bg-[#090717] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {!unlocked ? (
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                        ) : selected ? (
                          <Check className="h-3.5 w-3.5 text-cyan-400" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Hair Color
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setConfig({ ...config, hairColor: hex })}
                      className={`h-8 w-8 rounded-lg border-2 ${
                        config.hairColor === hex ? 'border-cyan-400' : 'border-white/10'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'outfit' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Outfit Chassis
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {SHIRT_OPTIONS.map((opt) => {
                    const unlocked = opt.free || ownedKeys.has(opt.id);
                    const selected = config.shirtStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          if (!unlocked) {
                            onNavigateMarketplace();
                            return;
                          }
                          setConfig({ ...config, shirtStyle: opt.id });
                        }}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-cyan-500 bg-cyan-500/15 text-white'
                            : 'border-white/10 bg-[#090717] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {!unlocked ? (
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                        ) : selected ? (
                          <Check className="h-3.5 w-3.5 text-cyan-400" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  Torso Color
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setConfig({ ...config, torsoColor: hex })}
                      className={`h-8 w-8 rounded-lg border-2 ${
                        config.torsoColor === hex ? 'border-cyan-400' : 'border-white/10'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'accessory' && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Back &amp; Aura Gear
              </label>
              <div className="grid grid-cols-2 gap-2">
                {ACCESSORY_OPTIONS.map((opt) => {
                  const unlocked = opt.free || ownedKeys.has(opt.id);
                  const selected = config.accessory === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        if (!unlocked) {
                          onNavigateMarketplace();
                          return;
                        }
                        setConfig({ ...config, accessory: opt.id });
                      }}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-cyan-500 bg-cyan-500/15 text-white'
                          : 'border-white/10 bg-[#090717] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {!unlocked ? (
                        <Lock className="h-3.5 w-3.5 text-amber-400" />
                      ) : selected ? (
                        <Check className="h-3.5 w-3.5 text-cyan-400" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 border-t border-white/10 pt-4 space-y-2">
          {notice && (
            <p className="text-xs text-cyan-300">{notice}</p>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving Avatar...' : user ? 'Save Avatar' : 'Sign In to Save Avatar'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
