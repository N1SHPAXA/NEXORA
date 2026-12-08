import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
  Move,
  RotateCw,
  Maximize2,
  Plus,
  Trash2,
  Copy,
  Play,
  UploadCloud,
  Save,
  FolderOpen,
} from 'lucide-react';
import { createNexusRenderer } from '../engine/rendererSetup';
import { createGroundTexture } from '../engine/proceduralTextures';
import { buildStudioObjectMesh } from '../engine/studioObjectBuilder';
import { apiRequest } from '../services/api';
import { ConfirmDialog } from './ConfirmDialog';
import { useToast } from './ToastContext';
import type {
  GameCategory,
  GameRecord,
  StudioMaterialType,
  StudioObject,
  StudioObjectType,
  StudioPhysicsType,
  UserProfile,
  WorldSceneConfig,
} from '../types';

interface Props {
  user: UserProfile | null;
  onRequireAuth: () => void;
  onTestPlay: (draftGame: GameRecord) => void;
  onPublished: (game: GameRecord) => void;
}

const CATEGORIES: GameCategory[] = [
  'Open World',
  'Obby',
  'Racing',
  'Survival',
  'Simulator',
  'Battle Arena',
  'Roleplay',
  'Tycoon',
];

const PALETTE_ITEMS: Array<{
  type: StudioObjectType;
  label: string;
  defaultScale: [number, number, number];
  defaultColor: string;
  defaultMat: StudioMaterialType;
  defaultPhys: StudioPhysicsType;
}> = [
  { type: 'platform', label: 'Platform', defaultScale: [6, 0.8, 6], defaultColor: '#334155', defaultMat: 'metallic', defaultPhys: 'solid' },
  { type: 'ramp', label: 'Ramp', defaultScale: [4, 2.5, 6], defaultColor: '#64748B', defaultMat: 'metallic', defaultPhys: 'solid' },
  { type: 'cube', label: 'Block', defaultScale: [3, 3, 3], defaultColor: '#475569', defaultMat: 'matte', defaultPhys: 'solid' },
  { type: 'building', label: 'Building', defaultScale: [6, 7, 6], defaultColor: '#1E293B', defaultMat: 'metallic', defaultPhys: 'solid' },
  { type: 'pillar', label: 'Pillar', defaultScale: [2, 6, 2], defaultColor: '#475569', defaultMat: 'metallic', defaultPhys: 'solid' },
  { type: 'tree', label: 'Pine Tree', defaultScale: [1.2, 1.2, 1.2], defaultColor: '#166534', defaultMat: 'matte', defaultPhys: 'solid' },
  { type: 'crystal', label: 'Crystal', defaultScale: [1.2, 1.8, 1.2], defaultColor: '#06B6D4', defaultMat: 'neon', defaultPhys: 'passthrough' },
  { type: 'moving_platform', label: 'Moving Bridge', defaultScale: [4, 0.7, 3.5], defaultColor: '#F59E0B', defaultMat: 'metallic', defaultPhys: 'moving' },
  { type: 'hazard', label: 'Laser Hazard', defaultScale: [4.5, 0.4, 0.4], defaultColor: '#EF4444', defaultMat: 'neon', defaultPhys: 'hazard' },
  { type: 'checkpoint', label: 'Checkpoint', defaultScale: [4, 0.6, 4], defaultColor: '#10B981', defaultMat: 'neon', defaultPhys: 'solid' },
  { type: 'goal', label: 'Finish Portal', defaultScale: [6, 1, 6], defaultColor: '#F59E0B', defaultMat: 'neon', defaultPhys: 'solid' },
  { type: 'lamp', label: 'Street Lamp', defaultScale: [1, 1, 1], defaultColor: '#FDE68A', defaultMat: 'neon', defaultPhys: 'solid' },
];

const INITIAL_SCENE: WorldSceneConfig = {
  mode: 'Obby',
  skyColor: '#0F172A',
  fogColor: '#0F172A',
  fogDensity: 0.009,
  groundType: 'grid',
  gravity: 25,
  moveSpeed: 9.5,
  jumpForce: 12,
  spawnPoint: [0, 1.5, 6],
  rules: { maxPlayers: 20, winCondition: 'reach_goal', hazardDamage: 100 },
  objects: [
    { id: 'st_1', type: 'platform', name: 'Start Deck', position: [0, 0.4, 6], rotation: [0, 0, 0], scale: [7, 0.8, 7], color: '#1E293B', material: 'metallic', physics: 'solid' },
    { id: 'st_2', type: 'platform', name: 'Jump Pad 1', position: [0, 1.4, -2], rotation: [0, 0, 0], scale: [4, 0.8, 4], color: '#0EA5E9', material: 'matte', physics: 'solid' },
    { id: 'st_3', type: 'moving_platform', name: 'Moving Bridge', position: [0, 2.2, -10], rotation: [0, 0, 0], scale: [4, 0.7, 3.5], color: '#F59E0B', material: 'metallic', physics: 'moving' },
    { id: 'st_4', type: 'goal', name: 'Victory Portal', position: [0, 3.0, -18], rotation: [0, 0, 0], scale: [6, 1, 6], color: '#F59E0B', material: 'neon', physics: 'solid' },
  ],
};

export function CreationStudioView({
  user,
  onRequireAuth,
  onTestPlay,
  onPublished,
}: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const transformRef = useRef<TransformControls | null>(null);
  const meshMapRef = useRef<Map<string, THREE.Group>>(new Map());
  const groundMeshRef = useRef<THREE.Mesh | null>(null);
  const spawnMarkerRef = useRef<THREE.Mesh | null>(null);

  const [projectId, setProjectId] = useState<string | null>(null);
  const [title, setTitle] = useState('Untitled Sky Course');
  const [description, setDescription] = useState('Custom 3D experience built in NEXUS Studio.');
  const [sceneConfig, setSceneConfig] = useState<WorldSceneConfig>(INITIAL_SCENE);
  const [selectedId, setSelectedId] = useState<string | null>('st_2');
  const [gizmoMode, setGizmoMode] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const [leftTab, setLeftTab] = useState<'parts' | 'world' | 'projects'>('parts');
  const [myProjects, setMyProjects] = useState<GameRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const { pushToast } = useToast();

  const selectedObj = sceneConfig.objects.find((o) => o.id === selectedId) || null;
  const sceneConfigRef = useRef(sceneConfig);
  sceneConfigRef.current = sceneConfig;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  useEffect(() => {
    if (user) {
      apiRequest<{ games: GameRecord[] }>('/api/games?mine=true')
        .then((res) => setMyProjects(res.games))
        .catch(() => {});
    }
  }, [user?.id]);

  // Setup Three.js Editor Viewport
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const ctx = createNexusRenderer(el, {
      skyColor: sceneConfig.skyColor,
      fogColor: sceneConfig.fogColor,
      fogDensity: sceneConfig.fogDensity,
    });
    sceneRef.current = ctx.scene;
    rendererRef.current = ctx.renderer;

    const w = Math.max(el.clientWidth, 400);
    const h = Math.max(el.clientHeight, 360);
    const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 400);
    camera.position.set(16, 14, 20);

    const orbit = new OrbitControls(camera, ctx.renderer.domElement);
    orbit.enableDamping = !ctx.isSoftwareGl;
    orbit.target.set(0, 1, -4);
    orbit.update();

    const tControls = new TransformControls(camera, ctx.renderer.domElement);
    tControls.setSize(0.85);
    ctx.scene.add(tControls.getHelper());
    transformRef.current = tControls;

    tControls.addEventListener('dragging-changed', (e) => {
      orbit.enabled = !e.value;
      if (!e.value && selectedIdRef.current) {
        const mesh = meshMapRef.current.get(selectedIdRef.current);
        if (mesh) {
          setSceneConfig((prev) => ({
            ...prev,
            objects: prev.objects.map((o) =>
              o.id === selectedIdRef.current
                ? {
                    ...o,
                    position: [
                      Number(mesh.position.x.toFixed(2)),
                      Number(mesh.position.y.toFixed(2)),
                      Number(mesh.position.z.toFixed(2)),
                    ],
                    rotation: [
                      Number(mesh.rotation.x.toFixed(2)),
                      Number(mesh.rotation.y.toFixed(2)),
                      Number(mesh.rotation.z.toFixed(2)),
                    ],
                  }
                : o
            ),
          }));
        }
      }
    });

    // Spawn Marker
    const spawnMarker = new THREE.Mesh(
      new THREE.CylinderGeometry(0.6, 0.6, 0.18, 18),
      new THREE.MeshStandardMaterial({
        color: '#38BDF8',
        emissive: '#38BDF8',
        emissiveIntensity: 0.9,
      })
    );
    ctx.scene.add(spawnMarker);
    spawnMarkerRef.current = spawnMarker;

    // Click Raycaster for Object Selection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const rect = ctx.renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const candidates = Array.from(meshMapRef.current.values());
      const hits = raycaster.intersectObjects(candidates, true);
      if (hits.length > 0) {
        let cur: THREE.Object3D | null = hits[0].object;
        while (cur && !cur.userData.studioId) {
          cur = cur.parent;
        }
        if (cur?.userData.studioId) {
          setSelectedId(String(cur.userData.studioId));
        }
      }
    };

    ctx.renderer.domElement.addEventListener('pointerdown', onPointerDown);
    ctx.renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === 'g' || e.key === 'G') setGizmoMode('translate');
      if (e.key === 'r' || e.key === 'R') setGizmoMode('rotate');
      if (e.key === 's' || e.key === 'S') setGizmoMode('scale');
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIdRef.current) {
        e.preventDefault();
        setConfirmDeleteId(selectedIdRef.current);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    const onResize = () => {
      if (!el) return;
      const nw = Math.max(el.clientWidth, 400);
      const nh = Math.max(el.clientHeight, 360);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      ctx.renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', onResize);

    let frameId = 0;
    let disposed = false;
    const tick = () => {
      if (disposed) return;
      orbit.update();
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
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      ctx.renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      ctx.renderer.domElement.removeEventListener('pointerup', onPointerUp);
      tControls.dispose();
      orbit.dispose();
      ctx.dispose();
    };
  }, []);

  // Sync gizmo mode
  useEffect(() => {
    if (transformRef.current) {
      transformRef.current.setMode(gizmoMode);
    }
  }, [gizmoMode]);

  // Rebuild studio objects & ground when sceneConfig changes
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const tControls = transformRef.current;
    if (!scene || !renderer || !tControls) return;

    scene.background = new THREE.Color(sceneConfig.skyColor);
    scene.fog = new THREE.FogExp2(sceneConfig.fogColor, sceneConfig.fogDensity);

    // Update ground
    if (groundMeshRef.current) {
      scene.remove(groundMeshRef.current);
      groundMeshRef.current.geometry.dispose();
      (groundMeshRef.current.material as THREE.Material).dispose();
      groundMeshRef.current = null;
    }
    if (sceneConfig.groundType !== 'sky_void') {
      const tex = createGroundTexture(
        sceneConfig.groundType,
        renderer.capabilities.getMaxAnisotropy()
      );
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(200, 200),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);
      groundMeshRef.current = ground;
    }

    if (spawnMarkerRef.current) {
      spawnMarkerRef.current.position.set(
        sceneConfig.spawnPoint[0],
        Math.max(0.1, sceneConfig.spawnPoint[1] - 1.3),
        sceneConfig.spawnPoint[2]
      );
    }

    tControls.detach();
    for (const grp of meshMapRef.current.values()) {
      scene.remove(grp);
    }
    meshMapRef.current.clear();

    for (const obj of sceneConfig.objects) {
      const mesh = buildStudioObjectMesh(obj);
      scene.add(mesh);
      meshMapRef.current.set(obj.id, mesh);
    }

    if (selectedId && meshMapRef.current.has(selectedId)) {
      tControls.attach(meshMapRef.current.get(selectedId)!);
    }
  }, [sceneConfig, selectedId]);

  function addObject(item: (typeof PALETTE_ITEMS)[number]) {
    const id = `obj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const newObj: StudioObject = {
      id,
      type: item.type,
      name: `${item.label} ${sceneConfig.objects.length + 1}`,
      position: [
        Math.round((Math.random() - 0.5) * 6),
        Number((item.defaultScale[1] * 0.5 + 0.5).toFixed(1)),
        Math.round((Math.random() - 0.5) * 6) - 4,
      ],
      rotation: [0, 0, 0],
      scale: [...item.defaultScale],
      color: item.defaultColor,
      material: item.defaultMat,
      physics: item.defaultPhys,
    };
    setSceneConfig((prev) => ({
      ...prev,
      objects: [...prev.objects, newObj],
    }));
    setSelectedId(id);
  }

  function updateSelected(patch: Partial<StudioObject>) {
    if (!selectedId) return;
    setSceneConfig((prev) => ({
      ...prev,
      objects: prev.objects.map((o) => (o.id === selectedId ? { ...o, ...patch } : o)),
    }));
  }

  function duplicateSelected() {
    if (!selectedObj) return;
    const id = `obj_${Date.now().toString(36)}`;
    const copy: StudioObject = {
      ...selectedObj,
      id,
      name: `${selectedObj.name} Copy`,
      position: [selectedObj.position[0] + 2, selectedObj.position[1], selectedObj.position[2]],
    };
    setSceneConfig((prev) => ({ ...prev, objects: [...prev.objects, copy] }));
    setSelectedId(id);
    pushToast(`Duplicated "${selectedObj.name}".`, 'info');
  }

  function requestDeleteSelected() {
    if (!selectedId) return;
    setConfirmDeleteId(selectedId);
  }

  function confirmDeleteObject() {
    if (!confirmDeleteId) return;
    const target = sceneConfig.objects.find((o) => o.id === confirmDeleteId);
    setSceneConfig((prev) => ({
      ...prev,
      objects: prev.objects.filter((o) => o.id !== confirmDeleteId),
    }));
    if (selectedId === confirmDeleteId) setSelectedId(null);
    setConfirmDeleteId(null);
    pushToast(`Removed "${target?.name || 'object'}" from scene.`, 'info');
  }

  async function saveProject(publish: boolean) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSaving(true);
    setStatusMsg('');
    try {
      const payload = {
        title,
        description,
        scene_config: sceneConfig,
        is_published: publish,
      };
      const res = projectId
        ? await apiRequest<{ game: GameRecord }>(`/api/games/${projectId}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          })
        : await apiRequest<{ game: GameRecord }>('/api/games', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      setProjectId(res.game.id);
      const okMsg = publish ? 'Published live to NEXUS Discover!' : 'Draft saved.';
      setStatusMsg(okMsg);
      pushToast(okMsg, 'success');
      const mine = await apiRequest<{ games: GameRecord[] }>('/api/games?mine=true');
      setMyProjects(mine.games);
      if (publish) onPublished(res.game);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Save failed.';
      setStatusMsg(errMsg);
      pushToast(errMsg, 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleTestPlay() {
    const tempGame: GameRecord = {
      id: projectId || 'studio_preview',
      creator_id: user?.id || 'local',
      creator_name: user?.username || 'You',
      title,
      description,
      category: sceneConfig.mode,
      thumbnail_url: 'procedural:studio',
      scene_config: sceneConfig,
      plays_count: 0,
      likes_count: 0,
      active_players: 1,
      server_count: 1,
      is_published: false,
      featured_rank: 99,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    onTestPlay(tempGame);
  }

  return (
    <div className="animate-panel-enter flex flex-col gap-4 h-[calc(100vh-110px)] min-h-[640px]">
      {/* Studio Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#11151E] px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            aria-label="World Title"
            className="rounded-lg border border-white/10 bg-[#090B10] px-3 py-1.5 font-display text-sm font-bold text-white focus:border-cyan-500 focus:outline-none w-52"
          />
          <select
            value={sceneConfig.mode}
            onChange={(e) =>
              setSceneConfig({
                ...sceneConfig,
                mode: e.target.value as GameCategory,
              })
            }
            aria-label="World Genre"
            className="rounded-lg border border-white/10 bg-[#090B10] px-3 py-1.5 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <div className="flex items-center rounded-lg border border-white/10 bg-[#090B10] p-0.5">
            <button
              type="button"
              onClick={() => setGizmoMode('translate')}
              title="Move (G)"
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                gizmoMode === 'translate'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Move className="h-3.5 w-3.5" />
              <span>Move</span>
            </button>
            <button
              type="button"
              onClick={() => setGizmoMode('rotate')}
              title="Rotate (R)"
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                gizmoMode === 'rotate'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Rotate</span>
            </button>
            <button
              type="button"
              onClick={() => setGizmoMode('scale')}
              title="Scale (S)"
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                gizmoMode === 'scale'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Scale</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {statusMsg && (
            <span className="text-xs text-cyan-300 mr-2">{statusMsg}</span>
          )}
          <button
            type="button"
            onClick={handleTestPlay}
            className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#171C28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10 transition-colors"
          >
            <Play className="h-3.5 w-3.5 text-emerald-400" />
            <span>Test Play</span>
          </button>
          <button
            type="button"
            onClick={() => saveProject(false)}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#171C28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10 transition-colors"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save Draft</span>
          </button>
          <button
            type="button"
            onClick={() => saveProject(true)}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            <span>Publish World</span>
          </button>
        </div>
      </div>

      {/* Main 3-Column Studio Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0">
        {/* Left Palette & World Rules */}
        <div className="lg:col-span-3 flex flex-col rounded-xl border border-white/10 bg-[#11151E] overflow-hidden">
          <div className="grid grid-cols-3 border-b border-white/10 bg-[#090B10] p-1">
            {(['parts', 'world', 'projects'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setLeftTab(t)}
                className={`py-2 rounded-md text-xs font-semibold capitalize ${
                  leftTab === t ? 'bg-[#171C28] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {leftTab === 'parts' && (
              <>
                <p className="text-xs text-slate-400">
                  Click any 3D prefab to insert into the scene:
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {PALETTE_ITEMS.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => addObject(item)}
                      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-2.5 py-2 text-left text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:bg-[#171C28] transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
                <div className="pt-2 border-t border-white/10">
                  <p className="text-xs font-semibold text-slate-300 mb-2">
                    Scene Hierarchy ({sceneConfig.objects.length})
                  </p>
                  <div className="space-y-1 max-h-52 overflow-y-auto">
                    {sceneConfig.objects.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setSelectedId(o.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs truncate ${
                          selectedId === o.id
                            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                            : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                        }`}
                      >
                        {o.name}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {leftTab === 'world' && (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Description</label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Terrain Preset</label>
                  <select
                    value={sceneConfig.groundType}
                    onChange={(e) =>
                      setSceneConfig({
                        ...sceneConfig,
                        groundType: e.target.value as WorldSceneConfig['groundType'],
                      })
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white"
                  >
                    <option value="grid">Obsidian Studio Grid</option>
                    <option value="grass">Emerald Grassland</option>
                    <option value="asphalt">Circuit Asphalt</option>
                    <option value="sand">Desert Canyon</option>
                    <option value="sky_void">Floating Sky Void</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">Sky Color</label>
                    <input
                      type="color"
                      value={sceneConfig.skyColor}
                      onChange={(e) =>
                        setSceneConfig({
                          ...sceneConfig,
                          skyColor: e.target.value,
                          fogColor: e.target.value,
                        })
                      }
                      className="h-9 w-full rounded border border-white/10 bg-[#090B10] cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">Max Players</label>
                    <input
                      type="number"
                      min={2}
                      max={40}
                      value={sceneConfig.rules.maxPlayers}
                      onChange={(e) =>
                        setSceneConfig({
                          ...sceneConfig,
                          rules: {
                            ...sceneConfig.rules,
                            maxPlayers: Number(e.target.value) || 20,
                          },
                        })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">Gravity</label>
                    <input
                      type="number"
                      min={5}
                      max={50}
                      value={sceneConfig.gravity}
                      onChange={(e) =>
                        setSceneConfig({ ...sceneConfig, gravity: Number(e.target.value) || 24 })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">Jump Force</label>
                    <input
                      type="number"
                      min={4}
                      max={30}
                      value={sceneConfig.jumpForce}
                      onChange={(e) =>
                        setSceneConfig({ ...sceneConfig, jumpForce: Number(e.target.value) || 12 })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {leftTab === 'projects' && (
              <div className="space-y-2">
                {!user ? (
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="w-full rounded-lg bg-cyan-500 py-2 text-xs font-semibold text-slate-950"
                  >
                    Sign In to Load Projects
                  </button>
                ) : myProjects.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No saved worlds yet. Click Save Draft or Publish World above.
                  </p>
                ) : (
                  myProjects.map((proj) => (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => {
                        setProjectId(proj.id);
                        setTitle(proj.title);
                        setDescription(proj.description);
                        setSceneConfig(proj.scene_config);
                        setSelectedId(proj.scene_config.objects[0]?.id || null);
                        pushToast(`Loaded "${proj.title}".`, 'info');
                      }}
                      className="w-full flex items-center justify-between rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 text-left hover:border-cyan-500/50"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{proj.title}</p>
                        <p className="text-[11px] text-slate-400">
                          {proj.category} · {proj.is_published ? 'Published' : 'Draft'}
                        </p>
                      </div>
                      <FolderOpen className="h-4 w-4 text-cyan-400 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Center 3D Viewport */}
        <div className="lg:col-span-6 relative rounded-xl border border-white/10 bg-[#0D1119] overflow-hidden min-h-[380px]">
          <div ref={viewportRef} className="w-full h-full min-h-[380px]" />
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg border border-white/10 bg-[#090B10]/90 px-3 py-1.5 text-[11px] text-slate-300 pointer-events-none whitespace-nowrap">
            Click object to select · G Move · R Rotate · S Scale · Orbit with mouse
          </div>
        </div>

        {/* Right Object Inspector */}
        <div className="lg:col-span-3 rounded-xl border border-white/10 bg-[#11151E] p-4 overflow-y-auto">
          <h3 className="font-display text-sm font-bold text-white border-b border-white/10 pb-3">
            Object Inspector
          </h3>
          {!selectedObj ? (
            <p className="mt-4 text-xs text-slate-400">
              Select an object in the 3D viewport or hierarchy to edit its transform, material, and physics.
            </p>
          ) : (
            <div className="mt-4 space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1">Name</label>
                <input
                  type="text"
                  value={selectedObj.name}
                  onChange={(e) => updateSelected({ name: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] px-2.5 py-1.5 text-white"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Position (X, Y, Z)</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[0, 1, 2].map((idx) => (
                    <input
                      key={idx}
                      type="number"
                      step={0.5}
                      value={selectedObj.position[idx]}
                      onChange={(e) => {
                        const next = [...selectedObj.position] as [number, number, number];
                        next[idx] = Number(e.target.value) || 0;
                        updateSelected({ position: next });
                      }}
                      className="rounded border border-white/10 bg-[#090B10] px-2 py-1.5 text-white font-mono"
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Scale (W, H, D)</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[0, 1, 2].map((idx) => (
                    <input
                      key={idx}
                      type="number"
                      step={0.5}
                      min={0.2}
                      value={selectedObj.scale[idx]}
                      onChange={(e) => {
                        const next = [...selectedObj.scale] as [number, number, number];
                        next[idx] = Math.max(0.2, Number(e.target.value) || 1);
                        updateSelected({ scale: next });
                      }}
                      className="rounded border border-white/10 bg-[#090B10] px-2 py-1.5 text-white font-mono"
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Color</label>
                  <input
                    type="color"
                    value={selectedObj.color}
                    onChange={(e) => updateSelected({ color: e.target.value })}
                    className="h-9 w-full rounded border border-white/10 bg-[#090B10] cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Material</label>
                  <select
                    value={selectedObj.material}
                    onChange={(e) =>
                      updateSelected({ material: e.target.value as StudioMaterialType })
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white"
                  >
                    <option value="matte">Matte</option>
                    <option value="metallic">Metallic</option>
                    <option value="neon">Neon Glow</option>
                    <option value="glass">Glass</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Physics Behavior</label>
                <select
                  value={selectedObj.physics}
                  onChange={(e) =>
                    updateSelected({ physics: e.target.value as StudioPhysicsType })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#090B10] p-2 text-white"
                >
                  <option value="solid">Solid Collider</option>
                  <option value="moving">Moving Platform</option>
                  <option value="hazard">Hazard (Respawn)</option>
                  <option value="passthrough">Pass-through</option>
                </select>
              </div>

              <div className="flex gap-2 pt-2 border-t border-white/10">
                <button
                  type="button"
                  onClick={duplicateSelected}
                  className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] py-2 font-medium text-slate-200 hover:bg-white/5"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  onClick={requestDeleteSelected}
                  className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 py-2 font-medium text-red-300 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteId)}
        title="Delete Scene Object?"
        description={`Remove "${
          sceneConfig.objects.find((o) => o.id === confirmDeleteId)?.name || 'selected object'
        }" from this world?`}
        confirmLabel="Delete Object"
        destructive
        onConfirm={confirmDeleteObject}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
}
