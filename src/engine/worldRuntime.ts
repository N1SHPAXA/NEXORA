import * as THREE from 'three';
import type {
  AvatarConfig,
  CameraMode,
  GameRecord,
  RemotePlayerState,
  StudioObject,
  WorldEventState,
  WorldMemoryData,
} from '../types';
import { createNexusRenderer } from './rendererSetup';
import {
  createGroundPbrSet,
  createWaterNormalMap,
  createFootprintTexture,
} from './proceduralTextures';
import {
  buildAvatarMesh,
  animateAvatar,
  setAvatarFirstPersonMode,
  type RiggedAvatar,
} from './avatarBuilder';
import { buildStudioObjectMesh } from './studioObjectBuilder';
import { nexusSfx } from './soundEffects';
import {
  WeatherAndTimeController,
  type WeatherMode,
} from './weatherAndTimeSystem';
import { LivingWorldController } from './livingWorldBuilder';

export interface WorldHudState {
  hp: number;
  score: number;
  timerSec: number;
  speedKmh: number;
  lap: number;
  maxLaps: number;
  tycoonCash: number;
  backpack: number;
  backpackMax: number;
  objectiveText: string;
  victory: boolean;
  timeOfDay: number;
  weather: WeatherMode;
  interactivePrompt: string | null;
  cameraMode: CameraMode;
  fov: number;
  isIndoor: boolean;
  isDrivingCruiser: boolean;
  isSitting: boolean;
  rainMistIntensity: number;
  activeEvent: WorldEventState | null;
}

interface ColliderBox {
  id: string;
  type: StudioObject['type'];
  physics: StudioObject['physics'];
  center: THREE.Vector3;
  half: THREE.Vector3;
  basePos: THREE.Vector3;
  mesh: THREE.Object3D;
}

interface TycoonPad {
  id: string;
  title: string;
  cost: number;
  income: number;
  pos: THREE.Vector3;
  purchased: boolean;
  padMesh: THREE.Mesh;
  structureGroup: THREE.Group;
}

interface CollectibleNode {
  id: string;
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  collectedAt: number;
  value: number;
}

interface RemoteAvatarEntity {
  state: RemotePlayerState;
  rig: RiggedAvatar;
  labelSprite: THREE.Sprite;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentRotY: number;
  targetRotY: number;
}

function makeNameplateSprite(name: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(9, 11, 16, 0.82)';
  ctx.beginPath();
  ctx.roundRect(16, 12, 224, 40, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 22px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 18), 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.2, 0.55, 1);
  sprite.position.y = 2.55;
  return sprite;
}

function buildCompositeRaceCar(colorHex: string): {
  group: THREE.Group;
  wheels: THREE.Mesh[];
  headlightMat: THREE.MeshStandardMaterial;
} {
  const car = new THREE.Group();
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: colorHex,
    metalness: 0.82,
    roughness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#0F172A',
    metalness: 0.85,
    roughness: 0.25,
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: '#06B6D4',
    emissive: '#06B6D4',
    emissiveIntensity: 1.1,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#FEF9C3',
    emissive: '#FEF08A',
    emissiveIntensity: 0.8,
  });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.44, 3.7), bodyMat);
  chassis.position.y = 0.45;
  chassis.castShadow = true;
  car.add(chassis);

  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.1, 0.4), trimMat);
  splitter.position.set(0, 0.24, 1.78);
  car.add(splitter);

  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(1.26, 0.38, 1.65),
    new THREE.MeshPhysicalMaterial({ color: '#1E293B', metalness: 0.25, roughness: 0.08, clearcoat: 1 })
  );
  canopy.position.set(0, 0.82, -0.1);
  car.add(canopy);

  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.45), trimMat);
  spoiler.position.set(0, 0.96, -1.65);
  car.add(spoiler);

  const headL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.08), headlightMat);
  headL.position.set(-0.56, 0.48, 1.86);
  const headR = headL.clone();
  headR.position.x = 0.56;
  car.add(headL, headR);

  const tailStrip = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.12, 0.08), glowMat);
  tailStrip.position.set(0, 0.52, -1.86);
  car.add(tailStrip);

  const wheels: THREE.Mesh[] = [];
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelCoords: [number, number, number][] = [
    [-0.94, 0.36, 1.18],
    [0.94, 0.36, 1.18],
    [-0.94, 0.36, -1.18],
    [0.94, 0.36, -1.18],
  ];
  for (const [wx, wy, wz] of wheelCoords) {
    const w = new THREE.Mesh(wheelGeo, trimMat);
    w.position.set(wx, wy, wz);
    w.castShadow = true;
    car.add(w);
    wheels.push(w);
  }

  return { group: car, wheels, headlightMat };
}

export class NexusWorldRuntime {
  private container: HTMLElement;
  private game: GameRecord;
  private localAvatarConfig: AvatarConfig;
  private ctx: ReturnType<typeof createNexusRenderer>;
  private camera: THREE.PerspectiveCamera;
  private localRig: RiggedAvatar;
  private raceCar: {
    group: THREE.Group;
    wheels: THREE.Mesh[];
    headlightMat: THREE.MeshStandardMaterial;
  } | null = null;
  private weatherCtrl!: WeatherAndTimeController;
  private livingWorld!: LivingWorldController;
  private groundMaterial: THREE.MeshStandardMaterial | null = null;
  private waterNormalMap: THREE.DataTexture | null = null;

  private colliders: ColliderBox[] = [];
  private solidMeshes: THREE.Object3D[] = [];
  private collectibles: CollectibleNode[] = [];
  private tycoonPads: TycoonPad[] = [];
  private remotePlayers = new Map<string, RemoteAvatarEntity>();
  private projectiles: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; life: number }> = [];
  private oreBlocks: Array<{ mesh: THREE.Mesh; t: number }> = [];
  private ambientParticles: THREE.Points | null = null;
  private waterPlane: THREE.Mesh | null = null;
  private footprintTex: THREE.CanvasTexture | null = null;
  private footprintGeo: THREE.PlaneGeometry | null = null;
  private footprintPool: Array<{ mesh: THREE.Mesh; life: number }> = [];
  private footprintCursor = 0;
  private dustGeo: THREE.SphereGeometry | null = null;
  private dustPool: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; life: number; maxLife: number }> = [];
  private wakeGeo: THREE.RingGeometry | null = null;
  private wakePool: Array<{ mesh: THREE.Mesh; life: number; maxLife: number }> = [];
  private wakeCooldown = 0;

  private keys: Record<string, boolean> = {};
  private camYaw = 0;
  private camPitch = 0.34;
  private camSensitivity = 0.006;
  private currentCamDist = 8.2;
  private cameraMode: CameraMode = 'third_person';
  private baseFov = 60;
  private isDraggingCam = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private paused = false;
  private cinemaMode = false;

  private playerPos = new THREE.Vector3(0, 1.5, 0);
  private playerVel = new THREE.Vector3(0, 0, 0);
  private playerRotY = Math.PI;
  private prevPlayerRotY = Math.PI;
  private prevHorizSpeed = 0;
  private stopSettleImpulse = 0;
  private stridePhase = 0;
  private lastStrideSign = 0;
  private grounded = false;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private checkpointPos = new THREE.Vector3(0, 1.5, 0);
  private localEmote: 'none' | 'wave' = 'none';
  private emoteUntil = 0;
  private isSitting = false;
  private sittingYaw = 0;
  private isDrivingCruiser = false;
  private cruiserSpeed = 0;

  // Server-synchronized World Events & Persistent Memory
  private activeEvent: WorldEventState | null = null;
  private eventMeshes = new Map<string, THREE.Group>();
  private discoveredIds = new Set<string>();
  private interactStates: Record<string, boolean> = {};
  private eventsCompleted = 0;

  private hud: WorldHudState;
  private onHudUpdate: (hud: WorldHudState) => void;
  private onMoveEmit: (pos: [number, number, number], rotY: number, anim: string, respawn?: boolean) => void;
  private onMilestoneReach: (scoreDelta: number, timeMs: number | null, tycoonCash: number, claimReward: boolean) => void;
  private onFireWeapon: (origin: [number, number, number], dir: [number, number, number]) => void;
  private onRespawnNotice?: (reason: string) => void;
  private onWorldInteract?: (propId: string, state: boolean) => void;
  private onWorldEventClaim?: (eventId: string, nodeId: string) => void;
  private onMemorySave?: (memory: WorldMemoryData) => void;

  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;
  private lastEmitTime = 0;
  private tycoonTick = 0;
  private raceWaypoint = 0;
  private carSpeed = 0;
  private drillPower = 1;
  private boostUntil = 0;

  // Reusable math helpers (Zero GC inside render loop)
  private _camTarget = new THREE.Vector3();
  private _desiredCamPos = new THREE.Vector3();
  private _camRayDir = new THREE.Vector3();
  private _camRaycaster = new THREE.Raycaster();
  private _forward = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _moveDir = new THREE.Vector3();
  private _fpEyePos = new THREE.Vector3();

  constructor(params: {
    container: HTMLElement;
    game: GameRecord;
    avatarConfig: AvatarConfig;
    onHudUpdate: (hud: WorldHudState) => void;
    onMoveEmit: (pos: [number, number, number], rotY: number, anim: string, respawn?: boolean) => void;
    onMilestoneReach: (scoreDelta: number, timeMs: number | null, tycoonCash: number, claimReward: boolean) => void;
    onFireWeapon: (origin: [number, number, number], dir: [number, number, number]) => void;
    onRespawnNotice?: (reason: string) => void;
    onWorldInteract?: (propId: string, state: boolean) => void;
    onWorldEventClaim?: (eventId: string, nodeId: string) => void;
    onMemorySave?: (memory: WorldMemoryData) => void;
  }) {
    this.container = params.container;
    this.game = params.game;
    this.localAvatarConfig = params.avatarConfig;
    this.onHudUpdate = params.onHudUpdate;
    this.onMoveEmit = params.onMoveEmit;
    this.onMilestoneReach = params.onMilestoneReach;
    this.onFireWeapon = params.onFireWeapon;
    this.onRespawnNotice = params.onRespawnNotice;
    this.onWorldInteract = params.onWorldInteract;
    this.onWorldEventClaim = params.onWorldEventClaim;
    this.onMemorySave = params.onMemorySave;

    const cfg = this.game.scene_config;
    this.ctx = createNexusRenderer(this.container, {
      skyColor: cfg.skyColor,
      fogColor: cfg.fogColor,
      fogDensity: cfg.fogDensity,
    });

    const w = Math.max(this.container.clientWidth, 320);
    const h = Math.max(this.container.clientHeight, 240);
    this.camera = new THREE.PerspectiveCamera(this.baseFov, w / h, 0.1, 520);

    const sp = cfg.spawnPoint || [0, 1.5, 0];
    this.playerPos.set(sp[0], sp[1], sp[2]);
    this.checkpointPos.copy(this.playerPos);

    const initialHour =
      cfg.mode === 'Roleplay' || cfg.mode === 'Open World'
        ? 16.8
        : cfg.mode === 'Racing'
          ? 18.2
          : cfg.mode === 'Survival'
            ? 19.6
            : 14.5;
    const initialWeather: WeatherMode =
      cfg.mode === 'Survival' ? 'overcast' : 'clear';

    this.hud = {
      hp: 100,
      score: 0,
      timerSec: 0,
      speedKmh: 0,
      lap: 1,
      maxLaps: 3,
      tycoonCash: 100,
      backpack: 0,
      backpackMax: 10,
      objectiveText: this.getInitialObjective(),
      victory: false,
      timeOfDay: initialHour,
      weather: initialWeather,
      interactivePrompt: null,
      cameraMode: this.cameraMode,
      fov: this.baseFov,
      isIndoor: false,
      isDrivingCruiser: false,
      isSitting: false,
      rainMistIntensity: 0,
      activeEvent: null,
    };

    this.buildEnvironment();
    this.livingWorld = new LivingWorldController(
      this.ctx.scene,
      cfg.mode,
      cfg.groundType,
      this.ctx.isSoftwareGl
    );
    this.solidMeshes.push(...this.livingWorld.extraSolidMeshes);

    this.weatherCtrl = new WeatherAndTimeController(
      this.ctx,
      initialHour,
      initialWeather,
      cfg.fogDensity,
      this.groundMaterial
    );

    this.buildEnvironmentalEffects();
    this.localRig = buildAvatarMesh(
      this.localAvatarConfig,
      this.ctx.renderer.capabilities.getMaxAnisotropy()
    );
    this.localRig.group.position.copy(this.playerPos);
    this.ctx.scene.add(this.localRig.group);

    if (cfg.mode === 'Racing') {
      this.raceCar = buildCompositeRaceCar(this.localAvatarConfig.torsoColor || '#06B6D4');
      this.raceCar.group.position.copy(this.playerPos);
      this.ctx.scene.add(this.raceCar.group);
      this.localRig.group.visible = false;
    }

    if (!this.ctx.isSoftwareGl) {
      this.ctx.renderer.compile(this.ctx.scene, this.camera);
    }

    this.bindEvents();
    this.onHudUpdate({ ...this.hud });
    this.loop();
  }

  public setPaused(val: boolean) {
    this.paused = val;
    if (!val) {
      this.clock.getDelta();
    }
  }

  public setCameraSensitivity(val: number) {
    this.camSensitivity = THREE.MathUtils.clamp(val, 0.002, 0.015);
  }

  public setCameraMode(mode: CameraMode, save = true) {
    this.cameraMode = mode;
    this.hud.cameraMode = mode;
    const isFp = mode === 'first_person' && !this.isDrivingCruiser && this.game.scene_config.mode !== 'Racing';
    setAvatarFirstPersonMode(this.localRig, isFp);
    if (mode === 'high_angle') {
      this.camPitch = Math.max(this.camPitch, 0.88);
    } else if (mode === 'third_person' && this.camPitch > 0.85) {
      this.camPitch = 0.34;
    }
    this.onHudUpdate({ ...this.hud });
    if (save) this.emitMemorySnapshot();
  }

  public cycleCameraMode() {
    const order: CameraMode[] = [
      'third_person',
      'over_shoulder',
      'first_person',
      'cinematic',
      'high_angle',
    ];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.setCameraMode(next, true);
    const labelMap: Record<CameraMode, string> = {
      third_person: 'Third-Person Follow',
      over_shoulder: 'Over-Shoulder Focus',
      first_person: 'First-Person Perspective',
      cinematic: 'Cinematic Framing',
      high_angle: 'High-Angle Aerial View',
    };
    this.onRespawnNotice?.(`Camera: ${labelMap[next]}`);
  }

  public setFov(fov: number, save = true) {
    this.baseFov = THREE.MathUtils.clamp(fov, 50, 95);
    this.hud.fov = this.baseFov;
    this.onHudUpdate({ ...this.hud });
    if (save) this.emitMemorySnapshot();
  }

  public setQualityMode(mode: 'auto' | 'high' | 'performance', save = true) {
    this.ctx.setQuality(mode);
    if (this.ambientParticles) {
      this.ambientParticles.visible = mode !== 'performance';
    }
    if (save) this.emitMemorySnapshot({ quality: mode });
  }

  public setTimeOfDay(hour: number) {
    this.weatherCtrl.setTimeOfDay(hour, true);
    this.hud.timeOfDay = hour;
    this.onHudUpdate({ ...this.hud });
  }

  public setAutoTimeCycle(enabled: boolean) {
    this.weatherCtrl.setAutoTimeCycle(enabled);
  }

  public setWeatherMode(mode: WeatherMode) {
    this.weatherCtrl.setWeather(mode, true);
    this.hud.weather = mode;
    this.onHudUpdate({ ...this.hud });
    this.emitMemorySnapshot({ preferredWeather: mode });
  }

  public syncServerAtmosphere(weather: WeatherMode, hour: number, timeLocked: boolean) {
    this.weatherCtrl.syncServerAtmosphere(weather, hour, timeLocked);
    this.hud.weather = weather;
    this.hud.timeOfDay = hour;
    this.onHudUpdate({ ...this.hud });
  }

  public applySyncedInteractState(propId: string, state: boolean) {
    this.interactStates[propId] = state;
    this.livingWorld.applyInteractionState(propId, state);
  }

  public setWorldEvent(event: WorldEventState | null) {
    this.activeEvent = event;
    this.hud.activeEvent = event;
    this.rebuildEventBeacons();
    if (event) {
      nexusSfx.playEventChime();
      this.hud.objectiveText = `World Event: ${event.title} (+${event.rewardCredits} NX/node)`;
    }
    this.onHudUpdate({ ...this.hud });
  }

  public markEventNodeClaimed(
    eventId: string,
    nodeId: string,
    claimedBy: string,
    claimedByName: string
  ) {
    if (!this.activeEvent || this.activeEvent.id !== eventId) return;
    const node = this.activeEvent.nodes.find((n) => n.id === nodeId);
    if (node) {
      node.claimedBy = claimedBy;
      node.claimedByName = claimedByName;
    }
    const mesh = this.eventMeshes.get(nodeId);
    if (mesh) {
      mesh.visible = false;
    }
    this.hud.activeEvent = { ...this.activeEvent, nodes: [...this.activeEvent.nodes] };
    this.onHudUpdate({ ...this.hud });
  }

  public applyWorldMemory(mem: WorldMemoryData) {
    if (Array.isArray(mem.discoveredIds)) {
      mem.discoveredIds.forEach((id) => this.discoveredIds.add(id));
    }
    if (mem.interactStates) {
      for (const [k, v] of Object.entries(mem.interactStates)) {
        this.interactStates[k] = Boolean(v);
        this.livingWorld.applyInteractionState(k, Boolean(v));
      }
    }
    if (typeof mem.eventsCompleted === 'number') {
      this.eventsCompleted = mem.eventsCompleted;
    }
    if (mem.cameraMode) {
      this.setCameraMode(mem.cameraMode, false);
    }
    if (typeof mem.fov === 'number') {
      this.setFov(mem.fov, false);
    }
    if (mem.quality) {
      this.setQualityMode(mem.quality, false);
    }
    this.onHudUpdate({ ...this.hud });
  }

  private emitMemorySnapshot(extra?: Partial<WorldMemoryData>) {
    this.onMemorySave?.({
      discoveredIds: Array.from(this.discoveredIds),
      interactStates: { ...this.interactStates },
      eventsCompleted: this.eventsCompleted,
      cameraMode: this.cameraMode,
      fov: this.baseFov,
      preferredWeather: extra?.preferredWeather ?? this.hud.weather,
      quality: extra?.quality,
    });
  }

  public setCinemaMode(enabled: boolean) {
    this.cinemaMode = enabled;
    if (enabled) {
      this.setCameraMode('cinematic', false);
    } else if (this.cameraMode === 'cinematic') {
      this.setCameraMode('third_person', false);
    }
  }

  private getInitialObjective(): string {
    switch (this.game.scene_config.mode) {
      case 'Obby':
        return 'Reach the Summit Victory Portal without falling';
      case 'Racing':
        return 'Complete 3 laps around Horizon Circuit (WASD + Space drift)';
      case 'Survival':
        return 'Harvest Crystals & Timber · Tend the Campfire against storm cold';
      case 'Simulator':
        return 'Mine Quantum Crystals and sell at the blue Refinery Pad';
      case 'Battle Arena':
        return 'Click or press F to fire plasma bolts at rivals & drones';
      case 'Tycoon':
        return 'Step onto glowing build pads to expand your Fusion Factory';
      case 'Roleplay':
        return 'Explore Crescent Harbor · Walk inside the Lounge or press E near props';
      default:
        return 'Explore the living world, enter pavilions, and collect Aether Shards';
    }
  }

  private buildEnvironment() {
    const cfg = this.game.scene_config;
    const maxAniso = this.ctx.renderer.capabilities.getMaxAnisotropy();

    if (cfg.groundType !== 'sky_void') {
      const pbr = createGroundPbrSet(cfg.groundType, maxAniso);
      const groundGeo = new THREE.PlaneGeometry(260, 260);
      const groundMat = new THREE.MeshStandardMaterial({
        map: pbr.map,
        normalMap: pbr.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.roughnessMap,
        roughness: cfg.groundType === 'asphalt' ? 0.62 : 0.86,
        metalness: cfg.groundType === 'grid' ? 0.3 : 0.05,
      });
      const ground = new THREE.Mesh(groundGeo, groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      this.ctx.scene.add(ground);
      this.groundMaterial = groundMat;
    }

    if (cfg.mode === 'Roleplay' || cfg.mode === 'Open World') {
      const waterY = cfg.mode === 'Open World' ? -4.5 : -0.18;
      this.waterNormalMap = createWaterNormalMap();
      const waterGeo = new THREE.PlaneGeometry(280, 280, 16, 16);
      const waterMat = new THREE.MeshPhysicalMaterial({
        color: cfg.mode === 'Open World' ? '#0C4A6E' : '#0369A1',
        normalMap: this.waterNormalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.08,
        metalness: 0.38,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        transparent: true,
        opacity: 0.82,
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.rotation.x = -Math.PI / 2;
      water.position.y = waterY;
      water.receiveShadow = true;
      this.ctx.scene.add(water);
      this.waterPlane = water;
    }

    for (const obj of cfg.objects) {
      const mesh = buildStudioObjectMesh(obj);
      this.ctx.scene.add(mesh);

      const half = new THREE.Vector3(
        obj.scale[0] * 0.5,
        obj.scale[1] * 0.5,
        obj.scale[2] * 0.5
      );
      if (obj.type === 'tree') half.set(0.6, 2.5, 0.6);
      if (obj.type === 'crystal') half.set(0.9, 1.4, 0.9);

      if (obj.physics === 'solid') {
        this.solidMeshes.push(mesh);
      }

      if (
        obj.type === 'crystal' &&
        (cfg.mode === 'Open World' || cfg.mode === 'Survival' || cfg.mode === 'Simulator')
      ) {
        this.collectibles.push({
          id: obj.id,
          mesh,
          pos: new THREE.Vector3(obj.position[0], obj.position[1], obj.position[2]),
          collectedAt: 0,
          value: cfg.mode === 'Simulator' ? 4 : 25,
        });
      }

      this.colliders.push({
        id: obj.id,
        type: obj.type,
        physics: obj.physics,
        center: new THREE.Vector3(obj.position[0], obj.position[1], obj.position[2]),
        half,
        basePos: new THREE.Vector3(obj.position[0], obj.position[1], obj.position[2]),
        mesh,
      });
    }

    if (cfg.mode === 'Racing') {
      this.buildRaceTrack();
    } else if (cfg.mode === 'Survival') {
      this.buildCampfire();
    } else if (cfg.mode === 'Tycoon') {
      this.buildTycoonPads();
    } else if (cfg.mode === 'Battle Arena') {
      this.buildArenaTargets();
    }
  }

  private buildEnvironmentalEffects() {
    const count = this.ctx.isSoftwareGl ? 60 : 220;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 90;
      positions[i * 3 + 1] = Math.random() * 24 + 1;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mode = this.game.scene_config.mode;
    const color =
      mode === 'Survival'
        ? '#F59E0B'
        : mode === 'Battle Arena'
          ? '#EF4444'
          : '#38BDF8';

    const mat = new THREE.PointsMaterial({
      color,
      size: 0.2,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });

    const points = new THREE.Points(geo, mat);
    this.ctx.scene.add(points);
    this.ambientParticles = points;

    // Grounded Footprint Decal Pool
    if (this.game.scene_config.groundType !== 'sky_void') {
      this.footprintTex = createFootprintTexture();
      this.footprintGeo = new THREE.PlaneGeometry(0.24, 0.44);
      this.footprintGeo.rotateX(-Math.PI / 2);
      const count = this.ctx.isSoftwareGl ? 14 : 28;
      for (let i = 0; i < count; i++) {
        const fMat = new THREE.MeshBasicMaterial({
          map: this.footprintTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const fMesh = new THREE.Mesh(this.footprintGeo, fMat);
        fMesh.visible = false;
        this.ctx.scene.add(fMesh);
        this.footprintPool.push({ mesh: fMesh, life: 0 });
      }
    }

    // Dust / Landing Splash Particle Pool
    this.dustGeo = new THREE.SphereGeometry(0.14, 6, 6);
    const dustCount = this.ctx.isSoftwareGl ? 10 : 18;
    for (let i = 0; i < dustCount; i++) {
      const dMat = new THREE.MeshBasicMaterial({
        color: '#CBD5E1',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const dMesh = new THREE.Mesh(this.dustGeo, dMat);
      dMesh.visible = false;
      this.ctx.scene.add(dMesh);
      this.dustPool.push({ mesh: dMesh, vel: new THREE.Vector3(), life: 0, maxLife: 0.45 });
    }

    // Water Wake Ripple Pool
    if (this.waterPlane) {
      this.wakeGeo = new THREE.RingGeometry(0.32, 0.44, 18);
      this.wakeGeo.rotateX(-Math.PI / 2);
      for (let i = 0; i < 8; i++) {
        const wMat = new THREE.MeshBasicMaterial({
          color: '#E0F2FE',
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const wMesh = new THREE.Mesh(this.wakeGeo, wMat);
        wMesh.visible = false;
        this.ctx.scene.add(wMesh);
        this.wakePool.push({ mesh: wMesh, life: 0, maxLife: 0.9 });
      }
    }
  }

  private buildRaceTrack() {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.sin(a) * 26, 0.04, Math.cos(a) * 38));
    }
    const curve = new THREE.CatmullRomCurve3(points, true);
    const tubeGeo = new THREE.TubeGeometry(curve, 96, 4.8, 4, true);
    tubeGeo.scale(1, 0.04, 1);
    const roadMat = new THREE.MeshStandardMaterial({
      color: '#272E3B',
      roughness: 0.55,
      metalness: 0.18,
    });
    const road = new THREE.Mesh(tubeGeo, roadMat);
    road.position.y = 0.05;
    road.receiveShadow = true;
    this.ctx.scene.add(road);

    const boostCoords: [number, number][] = [
      [26, 0],
      [-26, 0],
      [0, -38],
    ];
    for (const [bx, bz] of boostCoords) {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 0.12, 4.5),
        new THREE.MeshStandardMaterial({
          color: '#06B6D4',
          emissive: '#06B6D4',
          emissiveIntensity: 0.95,
        })
      );
      pad.position.set(bx, 0.14, bz);
      this.ctx.scene.add(pad);
      this.collectibles.push({
        id: `boost_${bx}_${bz}`,
        mesh: pad,
        pos: new THREE.Vector3(bx, 0.5, bz),
        collectedAt: 0,
        value: 0,
      });
    }
  }

  private buildCampfire() {
    const fireGroup = new THREE.Group();
    const stones = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.22, 6, 10),
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.9 })
    );
    stones.rotation.x = Math.PI / 2;
    stones.position.y = 0.15;
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.6, 1.5, 6),
      new THREE.MeshStandardMaterial({
        color: '#F59E0B',
        emissive: '#F97316',
        emissiveIntensity: 1.35,
      })
    );
    flame.position.y = 0.8;
    const light = new THREE.PointLight(0xf97316, 4.5, 26);
    light.position.y = 1.8;
    fireGroup.add(stones, flame, light);
    this.ctx.scene.add(fireGroup);
  }

  private buildTycoonPads() {
    const padConfigs = [
      { id: 'pad_extractor', title: 'Ore Extractor ($80)', cost: 80, income: 18, pos: new THREE.Vector3(-7, 0.25, 4) },
      { id: 'pad_conveyor', title: 'Conveyor Line ($160)', cost: 160, income: 35, pos: new THREE.Vector3(0, 0.25, 0) },
      { id: 'pad_solar', title: 'Solar Array ($280)', cost: 280, income: 60, pos: new THREE.Vector3(7, 0.25, 4) },
      { id: 'pad_reactor', title: 'Fusion Reactor ($450)', cost: 450, income: 120, pos: new THREE.Vector3(0, 0.25, -5) },
    ];

    for (const p of padConfigs) {
      const padMesh = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 0.2, 3.2),
        new THREE.MeshStandardMaterial({
          color: '#0EA5E9',
          emissive: '#0EA5E9',
          emissiveIntensity: 0.65,
          roughness: 0.25,
        })
      );
      padMesh.position.copy(p.pos);
      this.ctx.scene.add(padMesh);

      const structureGroup = new THREE.Group();
      structureGroup.position.set(p.pos.x, 0.25, p.pos.z - 2.6);
      structureGroup.visible = false;

      const base = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 2.2, 2.6),
        new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.78, roughness: 0.24 })
      );
      base.position.y = 1.1;
      base.castShadow = true;
      const core = new THREE.Mesh(
        new THREE.CylinderGeometry(0.65, 0.85, 2.8, 12),
        new THREE.MeshStandardMaterial({
          color: '#06B6D4',
          emissive: '#06B6D4',
          emissiveIntensity: 0.85,
        })
      );
      core.position.y = 2.0;
      structureGroup.add(base, core);
      this.ctx.scene.add(structureGroup);

      this.tycoonPads.push({
        id: p.id,
        title: p.title,
        cost: p.cost,
        income: p.income,
        pos: p.pos,
        purchased: false,
        padMesh,
        structureGroup,
      });
    }
  }

  private buildArenaTargets() {
    const coords: [number, number, number][] = [
      [-10, 2.4, -10],
      [10, 2.4, -10],
      [0, 5.8, 0],
    ];
    coords.forEach(([x, y, z], idx) => {
      const drone = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.8, 0),
        new THREE.MeshStandardMaterial({
          color: '#EF4444',
          emissive: '#EF4444',
          emissiveIntensity: 0.8,
          metalness: 0.65,
          roughness: 0.2,
        })
      );
      drone.position.set(x, y, z);
      this.ctx.scene.add(drone);
      this.collectibles.push({
        id: `drone_${idx}`,
        mesh: drone,
        pos: new THREE.Vector3(x, y, z),
        collectedAt: 0,
        value: 50,
      });
    });
  }

  private bindEvents() {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('resize', this.handleResize);
    const dom = this.ctx.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('webglcontextlost', this.handleContextLost);
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
  };

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 320);
    const h = Math.max(this.container.clientHeight, 240);
    this.ctx.setSize(w, h, this.camera);
  };

  private rebuildEventBeacons() {
    for (const grp of this.eventMeshes.values()) {
      this.ctx.scene.remove(grp);
    }
    this.eventMeshes.clear();
    if (!this.activeEvent) return;

    const crystalMat = new THREE.MeshStandardMaterial({
      color: '#22D3EE',
      emissive: '#06B6D4',
      emissiveIntensity: 1.2,
      roughness: 0.15,
      metalness: 0.5,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });

    for (const node of this.activeEvent.nodes) {
      if (node.claimedBy) continue;
      const g = new THREE.Group();
      g.position.set(node.pos[0], node.pos[1], node.pos[2]);
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), crystalMat);
      shard.scale.set(0.85, 1.45, 0.85);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.35, 18, 8), beamMat);
      beam.position.y = 8;
      g.add(shard, beam);
      this.ctx.scene.add(g);
      this.eventMeshes.set(node.id, g);
    }
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
    this.keys[e.code] = true;
    if (e.code === 'Space') {
      this.jumpBufferTimer = 0.14;
    }
    if (!this.paused) {
      if (e.code === 'Digit1') {
        this.localEmote = 'wave';
        this.emoteUntil = performance.now() + 1800;
      }
      if (e.code === 'KeyF' && this.game.scene_config.mode === 'Battle Arena') {
        this.firePlasma();
      }
      if (e.code === 'KeyE') {
        this.tryInteractNearestProp();
      }
      if (e.code === 'KeyV') {
        this.cycleCameraMode();
      }
    }
  };

  private tryInteractNearestProp() {
    const now = performance.now();

    if (this.isDrivingCruiser) {
      this.isDrivingCruiser = false;
      this.cruiserSpeed = 0;
      this.hud.isDrivingCruiser = false;
      this.localRig.group.visible = true;
      setAvatarFirstPersonMode(this.localRig, this.cameraMode === 'first_person');
      this.playerPos.x += Math.cos(this.livingWorld.cruiserRotY) * 1.9;
      this.playerPos.y = 0.25;
      nexusSfx.playDoorCreak(false);
      this.onRespawnNotice?.('Exited Harbor Cruiser');
      return;
    }

    if (this.isSitting) {
      this.isSitting = false;
      this.hud.isSitting = false;
      this.playerPos.y = 0.2;
      nexusSfx.playInteract();
      return;
    }

    // Check World Event Nodes first
    if (this.activeEvent) {
      for (const node of this.activeEvent.nodes) {
        if (node.claimedBy) continue;
        const d = Math.hypot(this.playerPos.x - node.pos[0], this.playerPos.z - node.pos[2]);
        if (d < 4.5) {
          this.onWorldEventClaim?.(this.activeEvent.id, node.id);
          nexusSfx.playCollect();
          return;
        }
      }
    }

    let closest: (typeof this.livingWorld.interactiveProps)[number] | null = null;
    let bestDist = 4.6;
    for (const prop of this.livingWorld.interactiveProps) {
      const d = this.playerPos.distanceTo(prop.position);
      if (d < bestDist) {
        bestDist = d;
        closest = prop;
      }
    }

    if (!closest) return;

    if (closest.kind === 'door') {
      const next = !closest.state;
      this.applySyncedInteractState(closest.id, next);
      this.onWorldInteract?.(closest.id, next);
      nexusSfx.playDoorCreak(next);
      this.emitMemorySnapshot();
      return;
    }

    if (closest.kind === 'switch') {
      const next = !closest.state;
      this.applySyncedInteractState(closest.id, next);
      this.onWorldInteract?.(closest.id, next);
      nexusSfx.playSwitchClick(next);
      this.emitMemorySnapshot();
      return;
    }

    if (closest.kind === 'elevator') {
      const next = !closest.state;
      this.applySyncedInteractState(closest.id, next);
      this.onWorldInteract?.(closest.id, next);
      nexusSfx.playElevatorHum();
      this.onRespawnNotice?.(next ? 'Ascending to Rooftop Observation Deck' : 'Descending to Ground Plaza');
      this.emitMemorySnapshot();
      return;
    }

    if (closest.kind === 'seat') {
      this.isSitting = true;
      this.hud.isSitting = true;
      this.playerPos.set(closest.position.x, 0.05, closest.position.z);
      this.playerVel.set(0, 0, 0);
      this.sittingYaw = closest.seatYaw ?? 0;
      this.playerRotY = this.sittingYaw;
      nexusSfx.playInteract();
      return;
    }

    if (closest.kind === 'vehicle') {
      this.isDrivingCruiser = true;
      this.hud.isDrivingCruiser = true;
      this.isSitting = false;
      this.hud.isSitting = false;
      this.localRig.group.visible = false;
      nexusSfx.playDoorCreak(true);
      this.onRespawnNotice?.('Driving Harbor Cruiser · WASD Drive · Space Brake · E Exit');
      return;
    }

    if (closest.kind === 'npc' && closest.dialogueLines && closest.dialogueLines.length > 0) {
      const lineIdx = Math.floor((now / 4000) % closest.dialogueLines.length);
      const line = closest.dialogueLines[lineIdx];
      this.hud.objectiveText = line;
      nexusSfx.playNpcGreet();
      if (!this.discoveredIds.has(closest.id)) {
        this.discoveredIds.add(closest.id);
        this.hud.score += closest.rewardScore;
        this.emitMemorySnapshot();
      }
      return;
    }

    if (now - closest.usedAt > 10000) {
      closest.usedAt = now;
      this.hud.score += closest.rewardScore;
      nexusSfx.playInteract();
      if (!this.discoveredIds.has(closest.id)) {
        this.discoveredIds.add(closest.id);
        this.emitMemorySnapshot();
      }
      this.hud.objectiveText = `Interacted with ${closest.label} (+${closest.rewardScore} pts)`;
      this.onMilestoneReach(closest.rewardScore, null, 0, true);
    }
  }

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys[e.code] = false;
  };

  private handlePointerDown = (e: PointerEvent) => {
    if (this.paused) return;
    this.isDraggingCam = true;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    if (e.button === 0 && this.game.scene_config.mode === 'Battle Arena') {
      this.firePlasma();
    }
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.isDraggingCam || this.paused) return;
    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.camYaw -= dx * this.camSensitivity;
    const minPitch = this.cameraMode === 'first_person' ? -1.05 : -0.25;
    const maxPitch = this.cameraMode === 'first_person' ? 1.05 : 1.28;
    this.camPitch = THREE.MathUtils.clamp(
      this.camPitch + dy * (this.camSensitivity * 0.85),
      minPitch,
      maxPitch
    );
  };

  private handlePointerUp = () => {
    this.isDraggingCam = false;
  };

  public triggerEmoteWave() {
    this.localEmote = 'wave';
    this.emoteUntil = performance.now() + 1800;
  }

  public firePlasma() {
    const dir = new THREE.Vector3(Math.sin(this.playerRotY), 0, Math.cos(this.playerRotY)).normalize();
    const origin = new THREE.Vector3(this.playerPos.x, this.playerPos.y + 1.15, this.playerPos.z);
    nexusSfx.playLaser();
    this.spawnProjectile(origin, dir, '#06B6D4');
    this.onFireWeapon(
      [origin.x, origin.y, origin.z],
      [dir.x, dir.y, dir.z]
    );
  }

  public spawnRemoteProjectile(origin: [number, number, number], direction: [number, number, number]) {
    this.spawnProjectile(
      new THREE.Vector3(origin[0], origin[1], origin[2]),
      new THREE.Vector3(direction[0], direction[1], direction[2]),
      '#EF4444'
    );
  }

  private spawnProjectile(origin: THREE.Vector3, dir: THREE.Vector3, colorHex: string) {
    const bolt = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 8, 8),
      new THREE.MeshBasicMaterial({ color: colorHex })
    );
    bolt.position.copy(origin);
    this.ctx.scene.add(bolt);
    this.projectiles.push({ mesh: bolt, vel: dir.clone().multiplyScalar(36), life: 1.4 });
  }

  public syncRemotePlayers(players: RemotePlayerState[]) {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.id);
      const existing = this.remotePlayers.get(p.id);
      if (existing) {
        existing.state = p;
        existing.targetPos.set(p.position[0], p.position[1], p.position[2]);
        existing.targetRotY = p.rotationY;
      } else {
        const rig = buildAvatarMesh(
          p.avatar_config,
          this.ctx.renderer.capabilities.getMaxAnisotropy()
        );
        const label = makeNameplateSprite(p.username);
        rig.group.add(label);
        rig.group.position.set(p.position[0], p.position[1], p.position[2]);
        this.ctx.scene.add(rig.group);
        this.remotePlayers.set(p.id, {
          state: p,
          rig,
          labelSprite: label,
          currentPos: new THREE.Vector3(p.position[0], p.position[1], p.position[2]),
          targetPos: new THREE.Vector3(p.position[0], p.position[1], p.position[2]),
          currentRotY: p.rotationY,
          targetRotY: p.rotationY,
        });
      }
    }

    for (const [id, ent] of this.remotePlayers.entries()) {
      if (!seen.has(id)) {
        this.ctx.scene.remove(ent.rig.group);
        ent.rig.dispose();
        this.remotePlayers.delete(id);
      }
    }
  }

  public applyAuthoritativePosition(pos: [number, number, number]) {
    this.playerPos.set(pos[0], pos[1], pos[2]);
    this.playerVel.set(0, 0, 0);
  }

  public applyLocalDamage(newHp: number) {
    this.hud.hp = newHp;
    this.onHudUpdate({ ...this.hud });
  }

  private loop = () => {
    if (this.disposed) return;

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    if (!this.paused) {
      this.weatherCtrl.update(dt, elapsed, this.playerPos);
      this.livingWorld.update(
        dt,
        elapsed,
        this.weatherCtrl.state.nightFactor,
        this.weatherCtrl.state.windStrength,
        this.playerPos
      );
      this.updateDynamicWorld(elapsed, dt);
      this.updateSurfaceVfx(dt);

      if (this.game.scene_config.mode === 'Racing') {
        this.updateRacingPhysics(dt);
      } else if (this.isDrivingCruiser) {
        this.updateCruiserDrivingPhysics(dt);
      } else {
        this.updateCharacterPhysics(elapsed, dt);
      }
      this.updateProjectiles(dt);
      this.updateRemotePlayers(elapsed, dt);

      // Update Indoor/Outdoor Acoustics & Non-Repetitive Environmental Soundscape
      const isIndoor = this.livingWorld.isPointIndoor(this.playerPos);
      this.hud.isIndoor = isIndoor;
      this.hud.rainMistIntensity = isIndoor ? 0 : this.weatherCtrl.state.rainMistIntensity;
      nexusSfx.setIndoorAcoustic(isIndoor);
      nexusSfx.tickAmbience(dt, {
        isNight: this.weatherCtrl.state.nightFactor > 0.5,
        isRaining:
          this.weatherCtrl.state.weather === 'rain' ||
          this.weatherCtrl.state.weather === 'heavy_rain' ||
          this.weatherCtrl.state.weather === 'thunderstorm',
        windStrength: this.weatherCtrl.state.windStrength,
        playerPos: this.playerPos,
        playerYaw: this.playerRotY,
        fountainPos:
          this.game.scene_config.mode === 'Roleplay' ||
          this.game.scene_config.mode === 'Open World'
            ? this.livingWorld.fountainPos
            : undefined,
      });

      // Update interactive prop proximity prompt & auto-collect event beacons
      const now = performance.now();
      let prompt: string | null = null;

      if (this.isDrivingCruiser) {
        prompt = 'Press E to exit Harbor Cruiser';
      } else if (this.isSitting) {
        prompt = 'Press E or move to stand up';
      } else {
        if (this.activeEvent) {
          for (const node of this.activeEvent.nodes) {
            if (node.claimedBy) continue;
            const d = Math.hypot(this.playerPos.x - node.pos[0], this.playerPos.z - node.pos[2]);
            if (d < 2.8) {
              this.onWorldEventClaim?.(this.activeEvent.id, node.id);
              nexusSfx.playCollect();
            } else if (d < 5.5) {
              prompt = `Press E to stabilize ${this.activeEvent.title} Shard (+${this.activeEvent.rewardCredits} NX)`;
            }
          }
        }

        if (!prompt) {
          let bestDist = 4.6;
          for (const prop of this.livingWorld.interactiveProps) {
            const d = this.playerPos.distanceTo(prop.position);
            if (d < bestDist && (prop.rewardScore === 0 || prop.kind === 'npc' || now - prop.usedAt > 10000)) {
              bestDist = d;
              prompt = prop.actionText;
            }
          }
        }
      }

      this.hud.interactivePrompt = prompt;
      this.hud.timeOfDay = this.weatherCtrl.state.timeOfDay;
      this.hud.weather = this.weatherCtrl.state.weather;

      if (!this.hud.victory) {
        this.hud.timerSec += dt;
      }

      if (now - this.lastEmitTime > 65) {
        this.lastEmitTime = now;
        const anim = this.getCurrentAnimState();
        this.onMoveEmit(
          [
            Number(this.playerPos.x.toFixed(2)),
            Number(this.playerPos.y.toFixed(2)),
            Number(this.playerPos.z.toFixed(2)),
          ],
          Number(this.playerRotY.toFixed(2)),
          anim
        );
        this.onHudUpdate({ ...this.hud });
      }
    }

    this.updateCamera(dt);

    const speedRatio =
      this.game.scene_config.mode === 'Racing'
        ? Math.min(1, Math.abs(this.carSpeed) / 36)
        : this.isDrivingCruiser
          ? Math.min(1, Math.abs(this.cruiserSpeed) / 28)
          : Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / 16);

    const targetFov = THREE.MathUtils.clamp(
      this.baseFov + speedRatio * 11,
      48,
      102
    );
    if (Math.abs(this.camera.fov - targetFov) > 0.08) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-7 * dt));
      this.camera.updateProjectionMatrix();
    }

    this.ctx.renderFrame(
      this.camera,
      {
        motionBlur: speedRatio > 0.55 ? (speedRatio - 0.55) * 1.4 : 0,
        vignette: this.cinemaMode || this.cameraMode === 'cinematic' ? 0.5 : 0.24,
        dofAmount: this.cinemaMode || this.cameraMode === 'cinematic' ? 1.0 : 0.0,
        targetExposure: this.weatherCtrl.state.targetExposure,
        bloomStrength: 0.28 + this.weatherCtrl.state.nightFactor * 0.22,
      },
      dt
    );

    if (this.ctx.isSoftwareGl) {
      this.frameId = this.ctx.afterDraw(this.loop);
    } else {
      this.frameId = requestAnimationFrame(this.loop);
    }
  };

  private getCurrentAnimState(): 'idle' | 'walk' | 'run' | 'jump' | 'wave' {
    if (performance.now() < this.emoteUntil && this.localEmote === 'wave') return 'wave';
    if (!this.grounded && this.game.scene_config.mode !== 'Racing' && !this.isSitting) return 'jump';
    const horiz = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (horiz > 7.5) return 'run';
    if (horiz > 0.45) return 'walk';
    return 'idle';
  }

  private updateDynamicWorld(elapsed: number, dt: number) {
    if (this.ambientParticles && this.ambientParticles.visible) {
      this.ambientParticles.rotation.y = elapsed * (0.025 + this.weatherCtrl.state.windStrength * 0.04);
    }
    if (this.waterPlane && this.waterNormalMap) {
      this.waterNormalMap.offset.x = (elapsed * 0.02) % 1;
      this.waterNormalMap.offset.y = (elapsed * 0.015) % 1;
      this.waterPlane.position.y += Math.sin(elapsed * 1.4) * 0.0005;
    }

    for (const [nodeId, grp] of this.eventMeshes.entries()) {
      if (grp.visible) {
        grp.rotation.y = elapsed * 2.2;
        grp.children[0].position.y = Math.sin(elapsed * 3.0 + nodeId.length) * 0.28;
      }
    }

    for (const col of this.colliders) {
      if (col.physics === 'moving' || col.type === 'moving_platform') {
        const offsetX = Math.sin(elapsed * 1.4 + col.basePos.z) * 4.5;
        col.center.x = col.basePos.x + offsetX;
        col.mesh.position.x = col.center.x;
      } else if (col.type === 'hazard') {
        col.mesh.rotation.y = elapsed * 2.1;
      } else if (col.type === 'crystal') {
        col.mesh.rotation.y = elapsed * 1.2;
      }
    }

    const now = performance.now();
    for (const item of this.collectibles) {
      if (item.collectedAt > 0 && now - item.collectedAt > 6000) {
        item.collectedAt = 0;
        item.mesh.visible = true;
      }
      if (item.mesh.visible && item.id.startsWith('drone_')) {
        item.mesh.position.x = item.pos.x + Math.sin(elapsed * 1.8 + item.pos.z) * 3.5;
        item.mesh.rotation.y = elapsed * 2.5;
      }
    }

    if (this.game.scene_config.mode === 'Tycoon') {
      this.tycoonTick += dt;
      if (this.tycoonTick >= 1.5) {
        this.tycoonTick = 0;
        let incomePerTick = 12;
        for (const pad of this.tycoonPads) {
          if (pad.purchased) incomePerTick += pad.income;
        }
        this.hud.tycoonCash += incomePerTick;
        this.hud.score = this.hud.tycoonCash;
        if (this.oreBlocks.length < 10) {
          const ore = new THREE.Mesh(
            new THREE.BoxGeometry(0.55, 0.55, 0.55),
            new THREE.MeshStandardMaterial({
              color: '#06B6D4',
              emissive: '#06B6D4',
              emissiveIntensity: 0.85,
            })
          );
          ore.position.set(0, 0.8, 4);
          this.ctx.scene.add(ore);
          this.oreBlocks.push({ mesh: ore, t: 0 });
        }
      }
      for (let i = this.oreBlocks.length - 1; i >= 0; i--) {
        const b = this.oreBlocks[i];
        b.t += dt * 0.4;
        b.mesh.position.z = 4 - b.t * 14;
        if (b.t >= 1) {
          this.ctx.scene.remove(b.mesh);
          b.mesh.geometry.dispose();
          (b.mesh.material as THREE.Material).dispose();
          this.oreBlocks.splice(i, 1);
        }
      }
    }
  }

  private spawnFootprint(side: number) {
    if (this.footprintPool.length === 0) return;
    const cfg = this.game.scene_config;
    const isSoftSurface = cfg.groundType === 'grass' || cfg.groundType === 'sand';
    const isWet = this.weatherCtrl.state.wetness > 0.35;
    if (!isSoftSurface && !isWet) return;

    const slot = this.footprintPool[this.footprintCursor];
    this.footprintCursor = (this.footprintCursor + 1) % this.footprintPool.length;
    const latX = Math.cos(this.playerRotY) * 0.16 * side;
    const latZ = -Math.sin(this.playerRotY) * 0.16 * side;

    slot.mesh.position.set(this.playerPos.x + latX, 0.028, this.playerPos.z + latZ);
    slot.mesh.rotation.y = this.playerRotY;
    slot.mesh.visible = true;
    slot.life = 7.5;
    const mat = slot.mesh.material as THREE.MeshBasicMaterial;
    mat.opacity = isSoftSurface ? 0.52 : 0.36;
  }

  private spawnDustBurst(count: number, pos: THREE.Vector3, isWaterSplash = false) {
    let spawned = 0;
    for (const p of this.dustPool) {
      if (p.life <= 0) {
        p.life = 0.35 + Math.random() * 0.25;
        p.maxLife = p.life;
        p.mesh.position.set(
          pos.x + (Math.random() - 0.5) * 0.45,
          pos.y + 0.12,
          pos.z + (Math.random() - 0.5) * 0.45
        );
        p.vel.set(
          (Math.random() - 0.5) * 2.4,
          1.2 + Math.random() * 1.6,
          (Math.random() - 0.5) * 2.4
        );
        p.mesh.scale.setScalar(0.6 + Math.random() * 0.7);
        (p.mesh.material as THREE.MeshBasicMaterial).color.set(
          isWaterSplash ? '#BAE6FD' : '#CBD5E1'
        );
        p.mesh.visible = true;
        spawned++;
        if (spawned >= count) break;
      }
    }
  }

  private spawnWaterWake(x: number, y: number, z: number) {
    for (const w of this.wakePool) {
      if (w.life <= 0) {
        w.life = 0.85;
        w.maxLife = 0.85;
        w.mesh.position.set(x, y + 0.04, z);
        w.mesh.scale.setScalar(0.5);
        w.mesh.visible = true;
        break;
      }
    }
  }

  private updateSurfaceVfx(dt: number) {
    for (const fp of this.footprintPool) {
      if (fp.life > 0) {
        fp.life -= dt;
        if (fp.life <= 0) {
          fp.mesh.visible = false;
        } else {
          (fp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.52, fp.life * 0.08);
        }
      }
    }

    for (const p of this.dustPool) {
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) {
          p.mesh.visible = false;
        } else {
          p.mesh.position.addScaledVector(p.vel, dt);
          p.vel.y -= 3.2 * dt;
          const t = 1 - p.life / p.maxLife;
          p.mesh.scale.setScalar(0.7 + t * 1.1);
          (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.45;
        }
      }
    }

    for (const w of this.wakePool) {
      if (w.life > 0) {
        w.life -= dt;
        if (w.life <= 0) {
          w.mesh.visible = false;
        } else {
          const t = 1 - w.life / w.maxLife;
          w.mesh.scale.setScalar(0.6 + t * 2.4);
          (w.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.48;
        }
      }
    }
  }

  private updateRacingPhysics(dt: number) {
    const throttle =
      (this.keys['KeyW'] || this.keys['ArrowUp'] ? 1 : 0) -
      (this.keys['KeyS'] || this.keys['ArrowDown'] ? 1 : 0);
    const steer =
      (this.keys['KeyA'] || this.keys['ArrowLeft'] ? 1 : 0) -
      (this.keys['KeyD'] || this.keys['ArrowRight'] ? 1 : 0);

    const grip = this.weatherCtrl.state.tractionMultiplier;
    const maxSpeed = performance.now() < this.boostUntil ? 42 : 29;
    if (throttle !== 0) {
      this.carSpeed += throttle * (22 * grip) * dt;
    } else {
      this.carSpeed *= Math.exp(-2.2 * dt);
    }
    if (this.keys['Space']) {
      this.carSpeed *= Math.exp(-4.5 * grip * dt);
    }
    this.carSpeed = THREE.MathUtils.clamp(this.carSpeed, -10, maxSpeed);

    if (Math.abs(this.carSpeed) > 0.5) {
      this.playerRotY += steer * (2.2 * (0.85 + grip * 0.15)) * dt * Math.sign(this.carSpeed);
    }

    this.playerVel.x = Math.sin(this.playerRotY) * this.carSpeed;
    this.playerVel.z = Math.cos(this.playerRotY) * this.carSpeed;
    this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x + this.playerVel.x * dt, -90, 90);
    this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z + this.playerVel.z * dt, -90, 90);
    this.playerPos.y = 0.25;

    if (this.raceCar) {
      this.raceCar.group.position.copy(this.playerPos);
      this.raceCar.group.rotation.y = this.playerRotY;
      this.raceCar.headlightMat.emissiveIntensity = THREE.MathUtils.lerp(
        0.5,
        2.5,
        this.weatherCtrl.state.nightFactor
      );
      for (const w of this.raceCar.wheels) {
        w.rotation.x += this.carSpeed * dt * 1.4;
      }
    }

    this.hud.speedKmh = Math.round(Math.abs(this.carSpeed) * 5.2);

    for (const item of this.collectibles) {
      if (item.collectedAt === 0 && this.playerPos.distanceTo(item.pos) < 3.5) {
        item.collectedAt = performance.now();
        this.boostUntil = performance.now() + 2400;
        nexusSfx.playCollect();
      }
    }

    if (this.raceWaypoint === 0 && this.playerPos.z < -30) {
      this.raceWaypoint = 1;
      nexusSfx.playCheckpoint();
      this.hud.objectiveText = 'Halfway! Return south to the Finish Gantry';
    } else if (this.raceWaypoint === 1 && this.playerPos.z > 30 && Math.abs(this.playerPos.x) < 12) {
      this.raceWaypoint = 0;
      this.hud.score += 100;
      if (this.hud.lap >= this.hud.maxLaps) {
        this.hud.victory = true;
        nexusSfx.playVictory();
        this.hud.objectiveText = `Race Finished in ${this.hud.timerSec.toFixed(1)}s!`;
        this.onMilestoneReach(200, Math.round(this.hud.timerSec * 1000), 0, true);
      } else {
        this.hud.lap += 1;
        nexusSfx.playCheckpoint();
        this.hud.objectiveText = `Lap ${this.hud.lap}/${this.hud.maxLaps} — Push for the apex!`;
        this.onMilestoneReach(100, null, 0, true);
      }
    }
  }

  private updateCruiserDrivingPhysics(dt: number) {
    const throttle =
      (this.keys['KeyW'] || this.keys['ArrowUp'] ? 1 : 0) -
      (this.keys['KeyS'] || this.keys['ArrowDown'] ? 1 : 0);
    const steer =
      (this.keys['KeyA'] || this.keys['ArrowLeft'] ? 1 : 0) -
      (this.keys['KeyD'] || this.keys['ArrowRight'] ? 1 : 0);
    const grip = this.weatherCtrl.state.tractionMultiplier;

    if (throttle !== 0) {
      this.cruiserSpeed += throttle * (18 * grip) * dt;
    } else {
      this.cruiserSpeed *= Math.exp(-3.0 * dt);
    }
    if (this.keys['Space']) {
      this.cruiserSpeed *= Math.exp(-6.0 * dt);
    }
    this.cruiserSpeed = THREE.MathUtils.clamp(this.cruiserSpeed, -9, 24);

    if (Math.abs(this.cruiserSpeed) > 0.35) {
      this.livingWorld.cruiserRotY += steer * 2.3 * dt * Math.sign(this.cruiserSpeed);
    }

    const vx = Math.sin(this.livingWorld.cruiserRotY) * this.cruiserSpeed;
    const vz = Math.cos(this.livingWorld.cruiserRotY) * this.cruiserSpeed;
    this.livingWorld.cruiserPos.x = THREE.MathUtils.clamp(this.livingWorld.cruiserPos.x + vx * dt, -92, 92);
    this.livingWorld.cruiserPos.z = THREE.MathUtils.clamp(this.livingWorld.cruiserPos.z + vz * dt, -92, 92);
    this.livingWorld.cruiserPos.y = 0.22;

    if (this.livingWorld.cruiserGroup) {
      this.livingWorld.cruiserGroup.position.copy(this.livingWorld.cruiserPos);
      this.livingWorld.cruiserGroup.rotation.y = this.livingWorld.cruiserRotY;
      for (const w of this.livingWorld.cruiserWheels) {
        w.rotation.x += this.cruiserSpeed * dt * 1.4;
      }
    }
    if (this.livingWorld.cruiserHeadlights) {
      this.livingWorld.cruiserHeadlights.emissiveIntensity = THREE.MathUtils.lerp(
        0.4,
        2.5,
        this.weatherCtrl.state.nightFactor
      );
    }

    const cruiserProp = this.livingWorld.interactiveProps.find((p) => p.id === 'prop_parked_cruiser');
    if (cruiserProp) cruiserProp.position.copy(this.livingWorld.cruiserPos);

    this.playerPos.copy(this.livingWorld.cruiserPos);
    this.playerRotY = this.livingWorld.cruiserRotY;
    this.playerVel.set(vx, 0, vz);
    this.hud.speedKmh = Math.round(Math.abs(this.cruiserSpeed) * 4.5);
  }

  private updateCharacterPhysics(elapsed: number, dt: number) {
    const cfg = this.game.scene_config;
    const isSprinting = this.keys['ShiftLeft'] || this.keys['ShiftRight'];
    const speed = cfg.moveSpeed * (isSprinting ? 1.45 : 1.0);

    let inForward = 0;
    let inRight = 0;
    if (this.keys['KeyW'] || this.keys['ArrowUp']) inForward += 1;
    if (this.keys['KeyS'] || this.keys['ArrowDown']) inForward -= 1;
    if (this.keys['KeyD'] || this.keys['ArrowRight']) inRight += 1;
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) inRight -= 1;

    if (this.isSitting) {
      if (inForward !== 0 || inRight !== 0 || this.keys['Space']) {
        this.isSitting = false;
        this.hud.isSitting = false;
      } else {
        this.localRig.group.position.copy(this.playerPos);
        this.localRig.group.rotation.y = this.sittingYaw;
        animateAvatar(this.localRig, 'sit', elapsed, dt, {
          windStrength: this.weatherCtrl.state.windStrength,
          lookYaw: 0,
          lookPitch: 0,
          expression: 'happy',
        });
        return;
      }
    }

    this._forward.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
    this._right.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).normalize();
    this._moveDir.set(0, 0, 0);
    this._moveDir.addScaledVector(this._forward, inForward);
    this._moveDir.addScaledVector(this._right, inRight);

    const wasGrounded = this.grounded;
    const preLandVelY = this.playerVel.y;

    // Smooth Acceleration & Natural Deceleration
    const accelRate = this.grounded ? 36 : 15;
    const decelRate = this.grounded ? 12 : 4;
    if (this._moveDir.lengthSq() > 0.001) {
      this._moveDir.normalize();
      const targetVx = this._moveDir.x * speed;
      const targetVz = this._moveDir.z * speed;
      const blend = 1 - Math.exp(-accelRate * dt);
      this.playerVel.x += (targetVx - this.playerVel.x) * blend;
      this.playerVel.z += (targetVz - this.playerVel.z) * blend;

      const targetRot =
        this.cameraMode === 'first_person'
          ? this.camYaw + Math.PI
          : Math.atan2(this._moveDir.x, this._moveDir.z);
      let diff = targetRot - this.playerRotY;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.playerRotY += diff * (1 - Math.exp(-13 * dt));
    } else {
      const friction = Math.exp(-decelRate * dt);
      this.playerVel.x *= friction;
      this.playerVel.z *= friction;
      if (this.cameraMode === 'first_person') {
        const targetRot = this.camYaw + Math.PI;
        let diff = targetRot - this.playerRotY;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.playerRotY += diff * (1 - Math.exp(-16 * dt));
      }
    }

    if (this.grounded) {
      this.coyoteTimer = 0.12;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    if ((this.jumpBufferTimer > 0 || this.keys['Space']) && this.coyoteTimer > 0) {
      this.playerVel.y = cfg.jumpForce;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      nexusSfx.playJump();
    }

    this.playerVel.y -= cfg.gravity * dt;

    let nextX = THREE.MathUtils.clamp(this.playerPos.x + this.playerVel.x * dt, -110, 110);
    let nextZ = THREE.MathUtils.clamp(this.playerPos.z + this.playerVel.z * dt, -110, 110);
    let nextY = this.playerPos.y + this.playerVel.y * dt;

    this.grounded = false;
    if (cfg.groundType !== 'sky_void' && nextY <= 0) {
      nextY = 0;
      this.playerVel.y = 0;
      this.grounded = true;
    }

    const playerRadius = 0.42;
    const playerHeight = 1.85;

    // Resolve Dynamic Walkable Platforms (Rooftop Lift) & Static Structural Colliders
    for (const dyn of this.livingWorld.dynamicPlatforms) {
      const dx = nextX - dyn.center.x;
      const dz = nextZ - dyn.center.z;
      if (Math.abs(dx) < dyn.half.x + playerRadius && Math.abs(dz) < dyn.half.z + playerRadius) {
        const topY = dyn.center.y + dyn.half.y;
        if (this.playerPos.y >= topY - 0.65 && nextY <= topY + 0.15 && this.playerVel.y <= 0.5) {
          nextY = topY;
          this.playerVel.y = 0;
          this.grounded = true;
        }
      }
    }

    for (const st of this.livingWorld.staticColliders) {
      const dx = nextX - st.center.x;
      const dz = nextZ - st.center.z;
      const ox = st.half.x + playerRadius - Math.abs(dx);
      const oz = st.half.z + playerRadius - Math.abs(dz);
      if (ox > 0 && oz > 0) {
        const topY = st.center.y + st.half.y;
        const botY = st.center.y - st.half.y;
        if (this.playerPos.y >= topY - 0.55 && nextY <= topY && this.playerVel.y <= 0.5) {
          nextY = topY;
          this.playerVel.y = 0;
          this.grounded = true;
        } else if (nextY < topY - 0.1 && nextY + playerHeight > botY) {
          if (ox < oz) nextX += dx >= 0 ? ox : -ox;
          else nextZ += dz >= 0 ? oz : -oz;
        }
      }
    }

    for (const col of this.colliders) {
      const dx = nextX - col.center.x;
      const dz = nextZ - col.center.z;
      const overlapX = col.half.x + playerRadius - Math.abs(dx);
      const overlapZ = col.half.z + playerRadius - Math.abs(dz);

      if (overlapX > 0 && overlapZ > 0) {
        const topY = col.center.y + col.half.y;
        const botY = col.center.y - col.half.y;

        if (col.physics === 'hazard' || col.type === 'hazard') {
          if (nextY < topY + 0.3 && nextY + playerHeight > botY) {
            this.respawnPlayer('Hit hazard beam — returned to checkpoint.');
            return;
          }
          continue;
        }

        if (col.physics === 'passthrough') continue;

        if (col.type === 'ramp') {
          const t = THREE.MathUtils.clamp((dz + col.half.z) / (col.half.z * 2), 0, 1);
          const rampY = botY + t * col.half.y * 2;
          if (nextY <= rampY + 0.4 && nextY >= botY - 0.5) {
            nextY = rampY;
            this.playerVel.y = 0;
            this.grounded = true;
          }
          continue;
        }

        if (this.playerPos.y >= topY - 0.45 && nextY <= topY && this.playerVel.y <= 0.5) {
          nextY = topY;
          this.playerVel.y = 0;
          this.grounded = true;

          if (col.physics === 'moving' || col.type === 'moving_platform') {
            const deltaCarry = Math.cos(elapsed * 1.4 + col.basePos.z) * 4.5 * 1.4 * dt;
            nextX += deltaCarry;
          }

          if (col.type === 'checkpoint') {
            const prevCp = this.checkpointPos.clone();
            this.checkpointPos.set(col.center.x, topY + 0.5, col.center.z);
            if (prevCp.distanceTo(this.checkpointPos) > 1) {
              nexusSfx.playCheckpoint();
            }
            this.hud.objectiveText = 'Checkpoint reached! Continue toward the Summit Portal';
          } else if (col.type === 'goal' && !this.hud.victory) {
            this.hud.victory = true;
            this.hud.score += 250;
            nexusSfx.playVictory();
            this.hud.objectiveText = `Course Completed in ${this.hud.timerSec.toFixed(1)}s! (+25 NX)`;
            this.onMilestoneReach(250, Math.round(this.hud.timerSec * 1000), 0, true);
          }
        }
      }
    }

    this.playerPos.set(nextX, nextY, nextZ);

    if (this.playerPos.y < -14) {
      this.respawnPlayer('Fell out of bounds — returned to checkpoint.');
      return;
    }

    for (const item of this.collectibles) {
      if (item.collectedAt === 0 && !item.id.startsWith('drone_')) {
        if (this.playerPos.distanceTo(item.pos) < 2.2) {
          if (cfg.mode === 'Simulator' && this.hud.backpack >= this.hud.backpackMax) {
            this.hud.objectiveText = 'Backpack full! Step onto the blue Refinery Pad to sell';
            continue;
          }
          item.collectedAt = performance.now();
          item.mesh.visible = false;
          nexusSfx.playCollect();
          if (cfg.mode === 'Simulator') {
            this.hud.backpack = Math.min(this.hud.backpackMax, this.hud.backpack + this.drillPower);
            this.hud.objectiveText = `Mined Quantum Ore (${this.hud.backpack}/${this.hud.backpackMax})`;
          } else {
            this.hud.score += item.value;
            this.onMilestoneReach(item.value, null, 0, true);
          }
        }
      }
    }

    if (cfg.mode === 'Simulator' && this.hud.backpack > 0) {
      if (Math.hypot(this.playerPos.x - 0, this.playerPos.z - 10) < 4.2) {
        const earned = this.hud.backpack * 15;
        this.hud.score += earned;
        this.hud.backpack = 0;
        this.hud.backpackMax += 4;
        this.drillPower += 1;
        nexusSfx.playCheckpoint();
        this.hud.objectiveText = `Refined +${earned} Quantum Score! Pack upgraded to ${this.hud.backpackMax}`;
        this.onMilestoneReach(earned, null, 0, true);
      }
    }

    if (cfg.mode === 'Survival') {
      const distFire = Math.hypot(this.playerPos.x, this.playerPos.z);
      const stormChill = 1.0 + this.weatherCtrl.state.wetness * 1.4 + this.weatherCtrl.state.nightFactor * 0.6;
      if (distFire < 4.5) {
        this.hud.hp = Math.min(100, this.hud.hp + 16 * dt);
      } else {
        this.hud.hp = Math.max(10, this.hud.hp - 1.15 * stormChill * dt);
      }
    }

    if (cfg.mode === 'Tycoon') {
      for (const pad of this.tycoonPads) {
        if (!pad.purchased && this.playerPos.distanceTo(pad.pos) < 2.1) {
          if (this.hud.tycoonCash >= pad.cost) {
            this.hud.tycoonCash -= pad.cost;
            pad.purchased = true;
            pad.structureGroup.visible = true;
            (pad.padMesh.material as THREE.MeshStandardMaterial).color.set('#10B981');
            (pad.padMesh.material as THREE.MeshStandardMaterial).emissive.set('#10B981');
            nexusSfx.playCheckpoint();
            this.hud.objectiveText = `Built ${pad.title.split('(')[0].trim()}! (+$${pad.income}/tick)`;
            this.onMilestoneReach(100, null, this.hud.tycoonCash, true);
          } else {
            this.hud.objectiveText = `Need $${pad.cost} Tycoon Cash for ${pad.title.split('(')[0].trim()}`;
          }
        }
      }
    }

    const horizSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    const surfaceMat = this.livingWorld.getSurfaceMaterialAt(this.playerPos, cfg.groundType);

    // Landing impact dust / water splash & footsteps synced directly to velocity-driven stride phase
    if (!wasGrounded && this.grounded && preLandVelY < -3.5) {
      const nearWater =
        this.waterPlane !== null && Math.abs(this.playerPos.y - this.waterPlane.position.y) < 0.7;
      this.spawnDustBurst(5, this.playerPos, nearWater);
      if (nearWater) {
        nexusSfx.playWaterSplash();
      } else {
        nexusSfx.playFootstep(this.weatherCtrl.state.wetness > 0.4 && !this.hud.isIndoor, surfaceMat);
      }
    }

    if (this.grounded && horizSpeed > 0.65) {
      this.stridePhase += horizSpeed * 1.38 * dt;
      const strideSign = Math.sin(this.stridePhase) >= 0 ? 1 : -1;
      if (strideSign !== this.lastStrideSign) {
        this.lastStrideSign = strideSign;
        const nearWater =
          this.waterPlane !== null && Math.abs(this.playerPos.y - this.waterPlane.position.y) < 0.65;
        if (nearWater) {
          nexusSfx.playWaterSplash();
        } else {
          nexusSfx.playFootstep(this.weatherCtrl.state.wetness > 0.4 && !this.hud.isIndoor, surfaceMat);
        }
        if (this.playerPos.y < 0.08) {
          this.spawnFootprint(strideSign);
          if (isSprinting && (surfaceMat === 'grass' || surfaceMat === 'sand')) {
            this.spawnDustBurst(2, this.playerPos, false);
          }
        }
      }
    }

    if (this.waterPlane && horizSpeed > 1.0) {
      const waterDistY = Math.abs(this.playerPos.y - this.waterPlane.position.y);
      this.wakeCooldown -= dt;
      if (waterDistY < 0.8 && this.wakeCooldown <= 0) {
        this.wakeCooldown = 0.24;
        this.spawnWaterWake(this.playerPos.x, this.waterPlane.position.y, this.playerPos.z);
      }
    }

    // Natural Stopping Weight-Shift, Turn Banking & Head Tracking
    if (this.prevHorizSpeed > 2.4 && horizSpeed <= 1.2 && this.grounded) {
      this.stopSettleImpulse = 1.0;
    }
    this.stopSettleImpulse *= Math.exp(-6.0 * dt);
    this.prevHorizSpeed = horizSpeed;

    let rotDelta = this.playerRotY - this.prevPlayerRotY;
    while (rotDelta > Math.PI) rotDelta -= Math.PI * 2;
    while (rotDelta < -Math.PI) rotDelta += Math.PI * 2;
    const turnRate = dt > 0.0001 ? rotDelta / dt : 0;
    this.prevPlayerRotY = this.playerRotY;

    let lookYaw = THREE.MathUtils.clamp(turnRate * 0.12, -0.45, 0.45);
    let lookPitch = 0;
    let bestFocusDist = 10.5;
    let focusPoint: THREE.Vector3 | null = null;
    for (const prop of this.livingWorld.interactiveProps) {
      const d = this.playerPos.distanceTo(prop.position);
      if (d < bestFocusDist) {
        bestFocusDist = d;
        focusPoint = prop.position;
      }
    }
    for (const ent of this.remotePlayers.values()) {
      const d = this.playerPos.distanceTo(ent.currentPos);
      if (d < bestFocusDist) {
        bestFocusDist = d;
        focusPoint = ent.currentPos;
      }
    }
    if (focusPoint) {
      const worldYaw = Math.atan2(
        focusPoint.x - this.playerPos.x,
        focusPoint.z - this.playerPos.z
      );
      let rel = worldYaw - this.playerRotY;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      if (Math.abs(rel) < 1.35) {
        lookYaw = THREE.MathUtils.clamp(rel, -0.75, 0.75);
        lookPitch = THREE.MathUtils.clamp(
          ((this.playerPos.y + 1.5) - (focusPoint.y + 1.2)) / Math.max(2, bestFocusDist),
          -0.25,
          0.25
        );
      }
    }

    const animState = this.getCurrentAnimState();
    const expression =
      animState === 'wave' || this.hud.victory
        ? 'happy'
        : this.weatherCtrl.state.rainMistIntensity > 0.45 && !this.hud.isIndoor
          ? 'bracing'
          : isSprinting
            ? 'focused'
            : 'neutral';

    this.localRig.group.position.copy(this.playerPos);
    this.localRig.group.rotation.y = this.playerRotY;
    animateAvatar(
      this.localRig,
      animState,
      elapsed,
      dt,
      {
        windStrength: this.weatherCtrl.state.windStrength,
        lookYaw,
        lookPitch,
        turnRate,
        stopSettle: this.stopSettleImpulse,
        horizSpeed,
        stridePhase: this.stridePhase,
        expression,
      }
    );
  }

  private respawnPlayer(reason: string) {
    nexusSfx.playRespawn();
    this.playerPos.copy(this.checkpointPos);
    this.playerVel.set(0, 0, 0);
    this.onRespawnNotice?.(reason);
    this.onMoveEmit(
      [this.playerPos.x, this.playerPos.y, this.playerPos.z],
      this.playerRotY,
      'idle',
      true
    );
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.mesh.position.addScaledVector(p.vel, dt);

      for (const item of this.collectibles) {
        if (item.id.startsWith('drone_') && item.collectedAt === 0) {
          if (p.mesh.position.distanceTo(item.mesh.position) < 1.25) {
            item.collectedAt = performance.now();
            item.mesh.visible = false;
            this.hud.score += item.value;
            nexusSfx.playCollect();
            this.hud.objectiveText = `Target Drone destroyed! (+${item.value} pts)`;
            this.onMilestoneReach(item.value, null, 0, true);
            p.life = 0;
          }
        }
      }

      if (p.life <= 0) {
        this.ctx.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }
  }

  private updateRemotePlayers(elapsed: number, dt: number) {
    const damp = 1 - Math.exp(-12 * dt);
    for (const ent of this.remotePlayers.values()) {
      ent.currentPos.lerp(ent.targetPos, damp);
      ent.currentRotY += (ent.targetRotY - ent.currentRotY) * damp;
      ent.rig.group.position.copy(ent.currentPos);
      ent.rig.group.rotation.y = ent.currentRotY;
      animateAvatar(
        ent.rig,
        ent.state.animState || 'idle',
        elapsed,
        dt,
        this.weatherCtrl.state.windStrength
      );
    }
  }

  private updateCamera(dt: number) {
    const inVehicle = this.game.scene_config.mode === 'Racing' || this.isDrivingCruiser;

    if (this.cameraMode === 'first_person' && !inVehicle) {
      this._fpEyePos.set(
        this.playerPos.x,
        this.playerPos.y + (this.isSitting ? 1.15 : 1.58),
        this.playerPos.z
      );
      this.camera.position.lerp(this._fpEyePos, 1 - Math.exp(-24 * dt));
      const lookX = this._fpEyePos.x - Math.sin(this.camYaw) * Math.cos(this.camPitch) * 6;
      const lookY = this._fpEyePos.y - Math.sin(this.camPitch) * 6;
      const lookZ = this._fpEyePos.z - Math.cos(this.camYaw) * Math.cos(this.camPitch) * 6;
      this._camTarget.set(lookX, lookY, lookZ);
      this.camera.lookAt(this._camTarget);
      return;
    }

    const maxDist = inVehicle
      ? 10.2
      : this.cameraMode === 'high_angle'
        ? 17.5
        : this.cameraMode === 'over_shoulder'
          ? 3.85
          : this.cameraMode === 'cinematic' || this.cinemaMode
            ? 5.6
            : 8.2;

    const targetY =
      this.playerPos.y +
      (inVehicle ? 1.45 : this.cameraMode === 'over_shoulder' ? 1.56 : 1.48);

    if (inVehicle && !this.isDraggingCam) {
      const targetYaw = this.playerRotY + Math.PI;
      let diff = targetYaw - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * (1 - Math.exp(-4.5 * dt));
    }

    const horizUnit = Math.cos(this.camPitch);
    const vertUnit = Math.sin(this.camPitch);

    const shoulderOffsetX =
      this.cameraMode === 'over_shoulder' && !inVehicle
        ? Math.cos(this.camYaw) * 0.72
        : 0;
    const shoulderOffsetZ =
      this.cameraMode === 'over_shoulder' && !inVehicle
        ? -Math.sin(this.camYaw) * 0.72
        : 0;

    this._camTarget.set(
      this.playerPos.x + shoulderOffsetX,
      targetY,
      this.playerPos.z + shoulderOffsetZ
    );
    this._camRayDir
      .set(
        Math.sin(this.camYaw) * horizUnit,
        vertUnit,
        Math.cos(this.camYaw) * horizUnit
      )
      .normalize();

    let desiredDist = maxDist;
    if (this.solidMeshes.length > 0) {
      this._camRaycaster.set(this._camTarget, this._camRayDir);
      this._camRaycaster.far = maxDist;
      const hits = this._camRaycaster.intersectObjects(this.solidMeshes, true);
      if (hits.length > 0 && hits[0].distance > 1.2) {
        desiredDist = Math.min(maxDist, hits[0].distance - 0.55);
      }
    }

    this.currentCamDist += (desiredDist - this.currentCamDist) * (1 - Math.exp(-14 * dt));

    this._desiredCamPos.copy(this._camTarget).addScaledVector(this._camRayDir, this.currentCamDist);
    if (this.game.scene_config.groundType !== 'sky_void' && this._desiredCamPos.y < 0.65) {
      this._desiredCamPos.y = 0.65;
    }

    const camDamp = 1 - Math.exp(-13 * dt);
    this.camera.position.lerp(this._desiredCamPos, camDamp);
    this.camera.lookAt(this._camTarget);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('resize', this.handleResize);
    this.ctx.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.ctx.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);

    this.weatherCtrl.dispose();
    this.localRig.dispose();
    this.footprintTex?.dispose();
    this.footprintGeo?.dispose();
    for (const fp of this.footprintPool) {
      (fp.mesh.material as THREE.Material).dispose();
    }
    this.dustGeo?.dispose();
    for (const d of this.dustPool) {
      (d.mesh.material as THREE.Material).dispose();
    }
    this.wakeGeo?.dispose();
    for (const w of this.wakePool) {
      (w.mesh.material as THREE.Material).dispose();
    }
    for (const ent of this.remotePlayers.values()) {
      ent.rig.dispose();
    }
    this.ctx.dispose();
  }
}
