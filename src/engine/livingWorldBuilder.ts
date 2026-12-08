import * as THREE from 'three';
import type { GameCategory } from '../types';
import type { SurfaceMaterialType } from './soundEffects';
import {
  createBuildingFacadeTexture,
  createInteriorMuralTexture,
  createSidewalkTexture,
  createStoneTileTexture,
  createStreetSignTexture,
  createWoodPlankTexture,
} from './proceduralTextures';

export type InteractionKind =
  | 'terminal'
  | 'fountain'
  | 'door'
  | 'switch'
  | 'elevator'
  | 'seat'
  | 'vehicle'
  | 'npc'
  | 'discovery';

export interface InteractiveWorldProp {
  id: string;
  label: string;
  kind: InteractionKind;
  position: THREE.Vector3;
  actionText: string;
  rewardScore: number;
  usedAt: number;
  state: boolean;
  seatYaw?: number;
  dialogueLines?: string[];
}

export interface DynamicWalkablePlatform {
  id: string;
  center: THREE.Vector3;
  half: THREE.Vector3;
  mesh: THREE.Object3D;
}

interface TrafficVehicle {
  group: THREE.Group;
  headlightsMat: THREE.MeshStandardMaterial;
  taillightsMat: THREE.MeshStandardMaterial;
  progress: number;
  speed: number;
  radiusX: number;
  radiusZ: number;
}

interface IntelligentNpc {
  id: string;
  name: string;
  role: string;
  personality: 'friendly' | 'energetic' | 'observant' | 'calm';
  group: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  waypoints: THREE.Vector3[];
  nightWaypoints: THREE.Vector3[];
  waypointIndex: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotY: number;
  baseSpeed: number;
  stridePhase: number;
  pauseTimer: number;
  gestureTimer: number;
  seed: number;
}

interface SkyBird {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  radius: number;
  height: number;
  speed: number;
  phase: number;
}

interface WaterBuoy {
  group: THREE.Group;
  baseY: number;
  phase: number;
  rippleRing: THREE.Mesh;
}

function createCrossedGrassGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    -0.08, 0, 0,
     0.08, 0, 0,
     0.03, 0.52, 0.02,
    -0.08, 0, 0,
     0.03, 0.52, 0.02,
    -0.04, 0.48, -0.02,
    0, 0, -0.08,
    0, 0, 0.08,
    0.02, 0.5, 0.03,
    0, 0, -0.08,
    0.02, 0.5, 0.03,
    -0.02, 0.46, -0.04,
  ]);
  const normals = new Float32Array([
    0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1,
    0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1,
    1, 0.3, 0, 1, 0.3, 0, 1, 0.3, 0,
    1, 0.3, 0, 1, 0.3, 0, 1, 0.3, 0,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geo;
}

function seededRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

export class LivingWorldController {
  private scene: THREE.Scene;
  private root = new THREE.Group();
  private mode: GameCategory;
  private nightWindowMats: THREE.MeshStandardMaterial[] = [];
  private streetLampBulbMats: THREE.MeshStandardMaterial[] = [];
  private interiorLights: THREE.PointLight[] = [];
  private loungeLights: THREE.PointLight[] = [];
  private boathouseLights: THREE.PointLight[] = [];
  private loungeArtMat: THREE.MeshStandardMaterial | null = null;
  private traffic: TrafficVehicle[] = [];
  private npcs: IntelligentNpc[] = [];
  private birds: SkyBird[] = [];
  private waterBuoys: WaterBuoy[] = [];
  private fountainDrops: THREE.Points | null = null;
  private driftingLeaves: THREE.Points | null = null;
  private foliageMat: THREE.MeshStandardMaterial | null = null;

  // Dynamic doors & elevator mechanisms
  private doorPivots = new Map<
    string,
    { left: THREE.Group; right?: THREE.Group; openAngle: number; currentAngle: number }
  >();
  private elevatorCarriage: THREE.Group | null = null;
  private elevatorPlatform: DynamicWalkablePlatform | null = null;
  private elevatorTargetY = 0.25;
  private elevatorCurrentY = 0.25;

  // Parked Cruiser Vehicle in Open World / Roleplay
  public cruiserGroup: THREE.Group | null = null;
  public cruiserWheels: THREE.Mesh[] = [];
  public cruiserHeadlights: THREE.MeshStandardMaterial | null = null;
  public cruiserPos = new THREE.Vector3(8, 0.22, 29);
  public cruiserRotY = -Math.PI * 0.5;

  private frameCounter = 0;
  private windUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.22 },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
  };

  public interactiveProps: InteractiveWorldProp[] = [];
  public extraSolidMeshes: THREE.Object3D[] = [];
  public dynamicPlatforms: DynamicWalkablePlatform[] = [];
  public staticColliders: Array<{ center: THREE.Vector3; half: THREE.Vector3 }> = [];
  public readonly fountainPos = new THREE.Vector3(18, 0.8, 18);

  constructor(
    scene: THREE.Scene,
    mode: GameCategory,
    groundType: string,
    isSoftwareGl: boolean
  ) {
    this.scene = scene;
    this.mode = mode;
    this.scene.add(this.root);

    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        if (obj.material.userData?.isFacadeNight) {
          this.nightWindowMats.push(obj.material);
        }
      }
    });

    if (groundType !== 'sky_void') {
      this.buildMountainPerimeter();
      this.buildInstancedForestAndRocks(mode, isSoftwareGl);
      if (groundType === 'grass' || mode === 'Roleplay' || mode === 'Open World' || mode === 'Survival') {
        this.buildReactiveGrass(mode, isSoftwareGl);
        this.buildDriftingLeaves(isSoftwareGl);
      }
    }

    if (mode === 'Roleplay' || mode === 'Open World' || mode === 'Racing') {
      this.buildUrbanInfrastructure(mode, isSoftwareGl);
      this.buildEnterableInteriorLounge(mode);
      this.buildBoathouseAndStream(mode);
      this.buildParkDetailsAndWaterBuoys(mode);
      this.buildDrivableCruiser(mode);
      this.buildTrafficVehicles();
      this.buildIntelligentNpcs();
    } else if (mode === 'Survival' || mode === 'Simulator') {
      this.buildOutpostAndBridge();
      this.buildDriftingLeaves(isSoftwareGl);
    } else if (mode === 'Tycoon' || mode === 'Battle Arena') {
      this.buildPerimeterSkyline(isSoftwareGl);
    }

    this.buildSkyBirds(isSoftwareGl);
  }

  private buildMountainPerimeter() {
    const mountainMat = new THREE.MeshStandardMaterial({
      color: '#1E293B',
      roughness: 0.92,
      metalness: 0.06,
      flatShading: true,
    });
    const peakMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.88,
      metalness: 0.08,
      flatShading: true,
    });

    const count = 26;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + seededRand(i * 3.1) * 0.08;
      const dist = 104 + (i % 3) * 14 + seededRand(i * 7.7) * 6;
      const h = 18 + ((i * 19) % 24);
      const r = 14 + ((i * 11) % 10);

      const mGroup = new THREE.Group();
      mGroup.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);

      const mainCone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mountainMat);
      mainCone.position.y = h * 0.5 - 1;
      const shoulder = new THREE.Mesh(new THREE.ConeGeometry(r * 0.65, h * 0.72, 6), peakMat);
      shoulder.position.set(r * 0.35, h * 0.36 - 1, r * 0.25);
      mGroup.add(mainCone, shoulder);
      this.root.add(mGroup);
    }
  }

  private applyWindShader(mat: THREE.MeshStandardMaterial, heightOffset: number, amplitude: number) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.windUniforms.uTime;
      shader.uniforms.uWindStrength = this.windUniforms.uWindStrength;
      shader.vertexShader =
        `
        uniform float uTime;
        uniform float uWindStrength;
      ` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
          #include <begin_vertex>
          float instSeed = 0.0;
          #ifdef USE_INSTANCING
            instSeed = instanceMatrix[3][0] * 0.37 + instanceMatrix[3][2] * 0.53;
          #else
            instSeed = position.x * 0.37 + position.z * 0.53;
          #endif
          float hFactor = max(0.0, transformed.y - ${heightOffset.toFixed(2)});
          float sway = sin(uTime * (1.7 + uWindStrength * 2.1) + instSeed) * (0.04 + uWindStrength * ${amplitude.toFixed(2)});
          float gust = cos(uTime * 0.95 + instSeed * 1.7) * uWindStrength * ${(amplitude * 0.52).toFixed(2)};
          transformed.x += sway * hFactor;
          transformed.z += gust * hFactor;
        `
      );
    };
  }

  private buildDriftingLeaves(isSoftwareGl: boolean) {
    const count = isSoftwareGl ? 36 : 96;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (seededRand(i * 11.3) - 0.5) * 90;
      pos[i * 3 + 1] = 1.5 + seededRand(i * 17.9) * 11;
      pos[i * 3 + 2] = (seededRand(i * 23.7) - 0.5) * 90;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: this.mode === 'Survival' ? '#D97706' : '#86EFAC',
      size: 0.24,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.root.add(pts);
    this.driftingLeaves = pts;
  }

  private buildReactiveGrass(mode: GameCategory, isSoftwareGl: boolean) {
    const grassCount = isSoftwareGl ? 170 : 620;
    const grassGeo = createCrossedGrassGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      color: mode === 'Survival' ? '#3F6212' : '#228B4E',
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.windUniforms.uTime;
      shader.uniforms.uWindStrength = this.windUniforms.uWindStrength;
      shader.uniforms.uPlayerPos = this.windUniforms.uPlayerPos;
      shader.vertexShader =
        `
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uPlayerPos;
      ` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
          #include <begin_vertex>
          float tip = clamp(transformed.y / 0.52, 0.0, 1.0);
          vec2 worldBase = vec2(0.0);
          #ifdef USE_INSTANCING
            worldBase = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
          #endif
          float windPhase = uTime * (2.1 + uWindStrength * 2.4) + worldBase.x * 0.33 + worldBase.y * 0.43;
          transformed.x += sin(windPhase) * (0.05 + uWindStrength * 0.14) * tip;
          transformed.z += cos(windPhase * 0.8) * (0.03 + uWindStrength * 0.09) * tip;

          vec2 toPlayer = worldBase - uPlayerPos.xz;
          float pDist = length(toPlayer);
          if (pDist < 2.35 && pDist > 0.001) {
            float push = (1.0 - pDist / 2.35) * 0.48 * tip;
            vec2 pushDir = toPlayer / pDist;
            transformed.x += pushDir.x * push;
            transformed.z += pushDir.y * push;
            transformed.y -= push * 0.34;
          }
        `
      );
    };

    const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
    grassMesh.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    let placed = 0;
    let seed = 1;
    while (placed < grassCount) {
      seed++;
      const ang = ((seed * 137.5) % 360) * (Math.PI / 180);
      const rad = 11 + seededRand(seed * 2.9) * 44;
      const gx = Math.cos(ang) * rad;
      const gz = Math.sin(ang) * rad;
      if (Math.abs(Math.abs(gx) - 38) < 5.5 || Math.abs(Math.abs(gz) - 38) < 5.5) continue;
      if (Math.abs(gx + 18) < 7 && Math.abs(gz - 18) < 6) continue;
      if (Math.abs(gx - 18) < 7 && Math.abs(gz - 18) < 7) continue;
      if (Math.abs(gx - 22) < 6 && Math.abs(gz + 18) < 6) continue;

      dummy.position.set(gx, 0, gz);
      dummy.rotation.y = seededRand(seed * 5.3) * Math.PI * 2;
      const sc = 0.78 + seededRand(seed * 7.1) * 0.55;
      dummy.scale.set(sc, sc * (0.85 + seededRand(seed * 11.7) * 0.4), sc);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placed, dummy.matrix);

      tint.setHSL(0.33 + seededRand(seed * 3.7) * 0.05, 0.48, 0.25 + seededRand(seed * 9.3) * 0.14);
      grassMesh.setColorAt(placed, tint);
      placed++;
    }
    grassMesh.computeBoundingSphere();
    this.root.add(grassMesh);
  }

  private buildInstancedForestAndRocks(mode: GameCategory, isSoftwareGl: boolean) {
    const treeCount = isSoftwareGl ? 38 : 84;
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.38, 2.2, 7);
    trunkGeo.translate(0, 1.1, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#4B3222', roughness: 0.9 });

    const crownGeo = new THREE.ConeGeometry(1.55, 3.8, 7);
    crownGeo.translate(0, 3.6, 0);
    this.foliageMat = new THREE.MeshStandardMaterial({
      color: mode === 'Simulator' ? '#334155' : '#166534',
      roughness: 0.82,
      metalness: 0.05,
    });
    this.applyWindShader(this.foliageMat, 1.6, 0.09);

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const crowns = new THREE.InstancedMesh(crownGeo, this.foliageMat, treeCount);
    trunks.castShadow = !isSoftwareGl;
    crowns.castShadow = !isSoftwareGl;

    const rockGeo = new THREE.DodecahedronGeometry(1.1, 0);
    const rockMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.9,
      flatShading: true,
    });
    const rockCount = isSoftwareGl ? 24 : 52;
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < treeCount; i++) {
      const ang = (i / treeCount) * Math.PI * 2 + (seededRand(i * 4.3) - 0.5) * 0.24;
      const rad = 52 + seededRand(i * 8.9) * 34;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const sc = 0.82 + seededRand(i * 12.1) * 0.5;

      dummy.position.set(x, 0, z);
      dummy.rotation.set(0, seededRand(i * 6.7) * Math.PI * 2, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);

      color.setHSL(0.35 + seededRand(i * 5.9) * 0.05, 0.48, 0.22 + seededRand(i * 2.3) * 0.12);
      crowns.setColorAt(i, color);
    }

    for (let i = 0; i < rockCount; i++) {
      const ang = (i / rockCount) * Math.PI * 2 + seededRand(i * 3.7) * 0.2;
      const rad = 46 + seededRand(i * 13.3) * 40;
      dummy.position.set(Math.cos(ang) * rad, 0.4, Math.sin(ang) * rad);
      dummy.rotation.set(seededRand(i * 1.9), seededRand(i * 9.1) * Math.PI, 0);
      dummy.scale.set(
        1.0 + seededRand(i * 2.1) * 0.9,
        0.65 + seededRand(i * 4.7) * 0.55,
        0.95 + seededRand(i * 7.3) * 0.8
      );
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
    }

    trunks.computeBoundingSphere();
    crowns.computeBoundingSphere();
    rocks.computeBoundingSphere();
    this.root.add(trunks, crowns, rocks);
  }

  private buildUrbanInfrastructure(mode: GameCategory, isSoftwareGl: boolean) {
    const roadMat = new THREE.MeshStandardMaterial({
      color: '#1E2430',
      roughness: 0.65,
      metalness: 0.12,
    });
    const sidewalkTex = createSidewalkTexture();
    const sidewalkMat = new THREE.MeshStandardMaterial({
      color: '#CBD5E1',
      map: sidewalkTex,
      roughness: 0.86,
      metalness: 0.06,
    });
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#F59E0B', roughness: 0.5 });
    const crosswalkMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.55 });
    const grateMat = new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.85, roughness: 0.4 });

    if (mode !== 'Racing') {
      const segments: Array<[number, number, number, number]> = [
        [0, 38, 86, 7.5],
        [0, -38, 86, 7.5],
        [38, 0, 7.5, 86],
        [-38, 0, 7.5, 86],
      ];
      for (const [rx, rz, rw, rd] of segments) {
        const road = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.06, rd), roadMat);
        road.position.set(rx, 0.03, rz);
        road.receiveShadow = true;
        this.root.add(road);

        const curbOuter = new THREE.Mesh(
          new THREE.BoxGeometry(rw > rd ? rw : 1.8, 0.18, rd > rw ? rd : 1.8),
          sidewalkMat
        );
        curbOuter.position.set(
          rx + (rx > 0 ? 4.6 : rx < 0 ? -4.6 : 0),
          0.09,
          rz + (rz > 0 ? 4.6 : rz < 0 ? -4.6 : 0)
        );
        curbOuter.receiveShadow = true;
        this.root.add(curbOuter);

        const isHoriz = rw > rd;
        const dashes = 8;
        for (let d = -dashes; d <= dashes; d += 2) {
          const dash = new THREE.Mesh(
            new THREE.BoxGeometry(isHoriz ? 2.6 : 0.22, 0.07, isHoriz ? 0.22 : 2.6),
            stripeMat
          );
          dash.position.set(isHoriz ? d * 4 : rx, 0.045, isHoriz ? rz : d * 4);
          this.root.add(dash);
        }

        // Crosswalk stripes & road stop lines
        for (let cw = -2.2; cw <= 2.2; cw += 0.9) {
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(isHoriz ? 1.8 : 0.48, 0.07, isHoriz ? 0.48 : 1.8),
            crosswalkMat
          );
          bar.position.set(isHoriz ? -12 : rx + cw, 0.045, isHoriz ? rz + cw : 12);
          this.root.add(bar);
        }

        // Storm drain grates & manhole covers
        const drain = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.075, 0.55), grateMat);
        drain.position.set(isHoriz ? 16 : rx + 2.8, 0.045, isHoriz ? rz - 2.8 : -16);
        const manhole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.075, 14), grateMat);
        manhole.position.set(isHoriz ? -6 : rx - 0.8, 0.045, isHoriz ? rz + 0.8 : 6);
        this.root.add(drain, manhole);
      }

      const signs: Array<{ x: number; z: number; label: string; color: string; rotY: number }> = [
        { x: -12, z: 33.2, label: 'HARBOR PLAZA', color: '#065F46', rotY: 0 },
        { x: 12, z: -33.2, label: 'NORTH VIADUCT', color: '#1E3A8A', rotY: Math.PI },
        { x: 33.2, z: 12, label: 'AETHER PARK', color: '#065F46', rotY: -Math.PI / 2 },
        { x: -33.2, z: -12, label: 'CRESCENT AVE', color: '#7C2D12', rotY: Math.PI / 2 },
      ];
      const signPostMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.85, roughness: 0.25 });
      for (const s of signs) {
        const sg = new THREE.Group();
        sg.position.set(s.x, 0, s.z);
        sg.rotation.y = s.rotY;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 3.1, 8), signPostMat);
        post.position.y = 1.55;
        const board = new THREE.Mesh(
          new THREE.BoxGeometry(1.75, 0.62, 0.08),
          new THREE.MeshStandardMaterial({ map: createStreetSignTexture(s.label, s.color), roughness: 0.35 })
        );
        board.position.y = 2.85;
        sg.add(post, board);
        this.root.add(sg);
      }

      // Architectural Overpass Tunnel / Skybridge on the North Avenue
      const tunnelGroup = new THREE.Group();
      tunnelGroup.position.set(0, 0, -38);
      const pillarMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.7, roughness: 0.3 });
      const wallL = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6, 12), pillarMat);
      wallL.position.set(-7, 3, 0);
      const wallR = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6, 12), pillarMat);
      wallR.position.set(7, 3, 0);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(16.5, 1.2, 12.5), pillarMat);
      deck.position.set(0, 6.2, 0);
      const tunnelLight = new THREE.Mesh(
        new THREE.BoxGeometry(10, 0.18, 0.35),
        new THREE.MeshStandardMaterial({ color: '#38BDF8', emissive: '#38BDF8', emissiveIntensity: 1.0 })
      );
      tunnelLight.position.set(0, 5.5, 0);
      tunnelGroup.add(wallL, wallR, deck, tunnelLight);
      this.root.add(tunnelGroup);
    }

    // Perimeter Urban Towers
    const palette = ['#1E293B', '#273549', '#172554', '#312E81', '#1F2937'];
    const towerCoords: Array<[number, number, number, number, number]> = [
      [-48, -48, 10, 26, 10],
      [48, -48, 12, 34, 10],
      [-50, 46, 11, 22, 11],
      [49, 48, 10, 29, 10],
      [-49, -16, 8, 19, 10],
      [49, 18, 9, 24, 9],
      [-18, -50, 12, 28, 9],
      [20, -50, 10, 21, 9],
    ];

    towerCoords.forEach(([tx, tz, w, h, d], idx) => {
      const facade = createBuildingFacadeTexture(palette[idx % palette.length], true);
      const mat = new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        map: facade.map,
        emissive: '#FFFFFF',
        emissiveMap: facade.emissiveMap,
        emissiveIntensity: 0.25,
        roughness: 0.42,
        metalness: 0.38,
      });
      this.nightWindowMats.push(mat);

      const bGroup = new THREE.Group();
      bGroup.position.set(tx, 0, tz);

      const tower = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      tower.position.y = h * 0.5;
      tower.castShadow = !isSoftwareGl;
      tower.receiveShadow = true;

      const crown = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.72, 2.2, d * 0.72),
        new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.8, roughness: 0.28 })
      );
      crown.position.y = h + 1.1;

      const spire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.25, 6, 8),
        new THREE.MeshStandardMaterial({ color: '#94A3B8', metalness: 0.9, roughness: 0.2 })
      );
      spire.position.y = h + 5.2;

      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 8, 8),
        new THREE.MeshStandardMaterial({ color: '#06B6D4', emissive: '#06B6D4', emissiveIntensity: 1.2 })
      );
      beacon.position.y = h + 8.3;
      this.streetLampBulbMats.push(beacon.material as THREE.MeshStandardMaterial);

      bGroup.add(tower, crown, spire, beacon);
      this.root.add(bGroup);
      this.extraSolidMeshes.push(tower);
    });

    const postMat = new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.85, roughness: 0.25 });
    const lampPositions: [number, number][] = [
      [-22, 33],
      [0, 33],
      [22, 33],
      [-22, -33],
      [22, -33],
      [33, -18],
      [33, 18],
      [-33, -18],
      [-33, 18],
    ];

    for (const [lx, lz] of lampPositions) {
      const lamp = new THREE.Group();
      lamp.position.set(lx, 0, lz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 4.4, 8), postMat);
      pole.position.y = 2.2;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 0.12), postMat);
      arm.position.set(0.45, 4.35, 0);
      const bulbMat = new THREE.MeshStandardMaterial({
        color: '#FEF08A',
        emissive: '#FDE047',
        emissiveIntensity: 0.4,
        roughness: 0.2,
      });
      this.streetLampBulbMats.push(bulbMat);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), bulbMat);
      bulb.position.set(0.85, 4.2, 0);
      lamp.add(pole, arm, bulb);
      this.root.add(lamp);
    }
  }

  private buildEnterableInteriorLounge(mode: GameCategory) {
    if (mode === 'Racing') return;

    const woodTex = createWoodPlankTexture();
    const stoneTex = createStoneTileTexture();
    const muralTex = createInteriorMuralTexture();

    // NEXUS Harbor Pavilion & Rooftop Observation Terrace at (-18, 0, 18)
    const lounge = new THREE.Group();
    lounge.position.set(-18, 0, 18);

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10.4, 0.24, 8.4),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.45, metalness: 0.1 })
    );
    floor.position.y = 0.12;
    floor.receiveShadow = true;

    // Stepped Stone Entryway Threshold
    const step = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.14, 1.5),
      new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.72 })
    );
    step.position.set(0, 0.07, 4.8);
    step.receiveShadow = true;

    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(10.8, 0.35, 8.8),
      new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.35, metalness: 0.72 })
    );
    roof.position.y = 4.4;
    roof.castShadow = true;
    roof.receiveShadow = true;

    const wallMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.45, metalness: 0.35 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#38BDF8',
      roughness: 0.06,
      metalness: 0.15,
      transparent: true,
      opacity: 0.34,
      clearcoat: 1.0,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.8, roughness: 0.25 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.92, roughness: 0.18 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#92400E', roughness: 0.65 });

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(10.2, 4.2, 0.32), wallMat);
    backWall.position.set(0, 2.2, -3.95);
    const baseboard = new THREE.Mesh(new THREE.BoxGeometry(10.1, 0.22, 0.36), trimMat);
    baseboard.position.set(0, 0.34, -3.93);

    const leftGlass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.2, 7.8), glassMat);
    leftGlass.position.set(-4.95, 2.2, 0);
    const rightGlass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.2, 7.8), glassMat);
    rightGlass.position.set(4.95, 2.2, 0);

    // Front Side Glass Flanks around Central Double Door Opening
    const frontWallL = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.2, 0.22), glassMat);
    frontWallL.position.set(-3.3, 2.2, 3.95);
    const frontWallR = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.2, 0.22), glassMat);
    frontWallR.position.set(3.3, 2.2, 3.95);
    const transom = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.95, 0.24), frameMat);
    transom.position.set(0, 3.8, 3.95);

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.2, 1.6), frameMat);
    canopy.position.set(0, 3.68, 4.55);
    const canopyGlow = new THREE.Mesh(
      new THREE.BoxGeometry(4.0, 0.06, 0.14),
      new THREE.MeshStandardMaterial({ color: '#38BDF8', emissive: '#38BDF8', emissiveIntensity: 1.1 })
    );
    canopyGlow.position.set(0, 3.56, 5.28);

    // Hinged Swinging Double Doors with Lever Handles & Kickplates
    const doorPivotL = new THREE.Group();
    doorPivotL.position.set(-1.55, 0.24, 3.95);
    const doorLeafL = new THREE.Mesh(new THREE.BoxGeometry(1.5, 3.1, 0.08), glassMat);
    doorLeafL.position.set(0.75, 1.55, 0);
    const kickL = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.28, 0.1), frameMat);
    kickL.position.set(0.75, 0.15, 0);
    const handleL = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 8), brassMat);
    handleL.position.set(1.32, 1.32, 0.08);
    doorPivotL.add(doorLeafL, kickL, handleL);

    const doorPivotR = new THREE.Group();
    doorPivotR.position.set(1.55, 0.24, 3.95);
    const doorLeafR = new THREE.Mesh(new THREE.BoxGeometry(1.5, 3.1, 0.08), glassMat);
    doorLeafR.position.set(-0.75, 1.55, 0);
    const kickR = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.28, 0.1), frameMat);
    kickR.position.set(-0.75, 0.15, 0);
    const handleR = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 8), brassMat);
    handleR.position.set(-1.32, 1.32, 0.08);
    doorPivotR.add(doorLeafR, kickR, handleR);

    this.doorPivots.set('lounge_door', {
      left: doorPivotL,
      right: doorPivotR,
      openAngle: 1.45,
      currentAngle: 0,
    });

    const doormat = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 0.04, 1.15),
      new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.95 })
    );
    doormat.position.set(0, 0.25, 3.35);

    // Wall Light Switch Plate beside Entrance
    const switchPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.28, 0.08),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.35 })
    );
    switchPlate.position.set(-2.1, 1.45, 3.82);
    const switchLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.09),
      new THREE.MeshStandardMaterial({ color: '#22D3EE', emissive: '#22D3EE', emissiveIntensity: 1.2 })
    );
    switchLed.position.set(-2.1, 1.48, 3.82);

    // Woven Rug & Interior Furniture
    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(5.8, 0.03, 3.4),
      new THREE.MeshStandardMaterial({ color: '#312E81', roughness: 0.94 })
    );
    rug.position.set(0, 0.25, 0.6);

    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 1.05, 1.2),
      new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.3, metalness: 0.5 })
    );
    counter.position.set(0, 0.72, -2.15);

    // Espresso Machine & Ceramic Mugs on Counter
    const espressoBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.55, 0.45),
      new THREE.MeshStandardMaterial({ color: '#94A3B8', metalness: 0.85, roughness: 0.2 })
    );
    espressoBody.position.set(-1.6, 1.52, -2.15);
    const mugMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.25 });
    for (const mx of [-0.95, 1.2, 1.55]) {
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.16, 10), mugMat);
      mug.position.set(mx, 1.33, -1.9);
      lounge.add(mug);
    }

    const terminalScreen = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.9, 0.12),
      new THREE.MeshStandardMaterial({ color: '#06B6D4', emissive: '#06B6D4', emissiveIntensity: 0.9 })
    );
    terminalScreen.position.set(0, 1.75, -2.2);

    for (let s = -1; s <= 1; s++) {
      const stoolStem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.68, 8), frameMat);
      stoolStem.position.set(s * 1.45, 0.56, -1.05);
      const stoolSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.09, 12), woodMat);
      stoolSeat.position.set(s * 1.45, 0.92, -1.05);
      lounge.add(stoolStem, stoolSeat);
    }

    for (const tx of [-3.2, 3.2]) {
      const tLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.18, 0.78, 8), frameMat);
      tLeg.position.set(tx, 0.6, 1.25);
      const tTop = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.08, 16), woodMat);
      tTop.position.set(tx, 1.0, 1.25);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.14, 10), mugMat);
      cup.position.set(tx + 0.18, 1.11, 1.28);
      const chair = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.52, 0.55), frameMat);
      chair.position.set(tx + (tx < 0 ? -0.95 : 0.95), 0.5, 1.25);
      lounge.add(tLeg, tTop, cup, chair);
    }

    // Bookshelf with colorful spines & Framed NEXUS Cosmic Mural
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.4, 0.45), woodMat);
    shelf.position.set(-3.3, 1.42, -3.55);
    const bookColors = ['#0EA5E9', '#F59E0B', '#EF4444', '#10B981', '#A855F7'];
    for (let b = 0; b < 6; b++) {
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.44, 0.3),
        new THREE.MeshStandardMaterial({ color: bookColors[b % bookColors.length], roughness: 0.6 })
      );
      book.position.set(-3.85 + b * 0.22, 1.9, -3.5);
      lounge.add(book);
    }

    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.55, 10), woodMat);
    pot.position.set(-4.35, 0.5, 2.8);
    const ficus = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.55, 0),
      new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.8 })
    );
    ficus.position.set(-4.35, 1.15, 2.8);

    const wallArtFrame = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.4, 0.08), frameMat);
    wallArtFrame.position.set(2.9, 2.55, -3.75);
    this.loungeArtMat = new THREE.MeshStandardMaterial({
      map: muralTex,
      emissive: '#FFFFFF',
      emissiveMap: muralTex,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    });
    const wallArtCanvas = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.18, 0.09), this.loungeArtMat);
    wallArtCanvas.position.set(2.9, 2.55, -3.73);

    const interiorLight = new THREE.PointLight(0xfde68a, 2.8, 16);
    interiorLight.position.set(0, 3.6, 0);
    this.interiorLights.push(interiorLight);
    this.loungeLights.push(interiorLight);

    // Rooftop Observation Terrace Railings, Bistro Set & Telescope
    const railGlassMat = glassMat;
    const roofRailN = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.95, 0.08), railGlassMat);
    roofRailN.position.set(0, 5.05, -4.25);
    const roofRailS = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.95, 0.08), railGlassMat);
    roofRailS.position.set(0, 5.05, 4.25);
    const roofRailE = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.95, 8.4), railGlassMat);
    roofRailE.position.set(5.25, 5.05, 0);
    const roofTable = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.08, 14), woodMat);
    roofTable.position.set(2.2, 5.35, 0);
    const roofStem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.16, 0.78, 8), frameMat);
    roofStem.position.set(2.2, 4.95, 0);
    const scopeTripod = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.35, 1.1, 6), frameMat);
    scopeTripod.position.set(-2.5, 5.1, -2.5);
    const scopeTube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.14, 1.25, 10),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', metalness: 0.85, roughness: 0.2 })
    );
    scopeTube.rotation.x = 1.1;
    scopeTube.position.set(-2.5, 5.75, -2.7);

    // Side Elevator Platform beside Pavilion (-24.6, y, 18)
    const shaftBeamL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 5.6, 0.22), frameMat);
    shaftBeamL.position.set(-6.8, 2.8, -1.2);
    const shaftBeamR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 5.6, 0.22), frameMat);
    shaftBeamR.position.set(-6.8, 2.8, 1.2);

    const elevGroup = new THREE.Group();
    elevGroup.position.set(-24.4, 0.25, 18);
    const elevDeck = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.22, 2.6),
      new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.82, roughness: 0.26 })
    );
    const elevRim = new THREE.Mesh(
      new THREE.BoxGeometry(2.7, 0.08, 2.7),
      new THREE.MeshStandardMaterial({ color: '#06B6D4', emissive: '#06B6D4', emissiveIntensity: 0.8 })
    );
    elevRim.position.y = 0.08;
    elevGroup.add(elevDeck, elevRim);
    this.root.add(elevGroup);
    this.elevatorCarriage = elevGroup;

    const elevPlatform: DynamicWalkablePlatform = {
      id: 'pavilion_elevator',
      center: new THREE.Vector3(-24.4, 0.25, 18),
      half: new THREE.Vector3(1.35, 0.2, 1.35),
      mesh: elevGroup,
    };
    this.elevatorPlatform = elevPlatform;
    this.dynamicPlatforms.push(elevPlatform);

    // Static Rooftop walkable deck collider + Back Wall collider
    this.staticColliders.push(
      { center: new THREE.Vector3(-18, 4.4, 18), half: new THREE.Vector3(5.4, 0.25, 4.4) },
      { center: new THREE.Vector3(-18, 0.12, 18), half: new THREE.Vector3(5.2, 0.14, 4.2) },
      { center: new THREE.Vector3(-18, 2.2, 14.05), half: new THREE.Vector3(5.1, 2.1, 0.22) }
    );

    lounge.add(
      floor,
      step,
      roof,
      backWall,
      baseboard,
      leftGlass,
      rightGlass,
      frontWallL,
      frontWallR,
      transom,
      canopy,
      canopyGlow,
      doorPivotL,
      doorPivotR,
      doormat,
      switchPlate,
      switchLed,
      rug,
      counter,
      espressoBody,
      terminalScreen,
      shelf,
      pot,
      ficus,
      wallArtFrame,
      wallArtCanvas,
      interiorLight,
      roofRailN,
      roofRailS,
      roofRailE,
      roofTable,
      roofStem,
      scopeTripod,
      scopeTube,
      shaftBeamL,
      shaftBeamR
    );
    this.root.add(lounge);
    this.extraSolidMeshes.push(backWall, roof);

    this.interactiveProps.push(
      {
        id: 'lounge_door',
        kind: 'door',
        label: 'Pavilion Double Doors',
        position: new THREE.Vector3(-18, 1.2, 22.1),
        actionText: 'Press E to open/close Pavilion Doors',
        rewardScore: 0,
        usedAt: 0,
        state: false,
      },
      {
        id: 'lounge_lights',
        kind: 'switch',
        label: 'Pavilion Lighting Switch',
        position: new THREE.Vector3(-20.1, 1.4, 21.4),
        actionText: 'Press E to toggle Pavilion Lights',
        rewardScore: 0,
        usedAt: 0,
        state: true,
      },
      {
        id: 'prop_lounge_terminal',
        kind: 'terminal',
        label: 'NEXUS Lounge Terminal',
        position: new THREE.Vector3(-18, 1.4, 16.5),
        actionText: 'Press E to check in at NEXUS Lounge (+50 pts)',
        rewardScore: 50,
        usedAt: 0,
        state: false,
      },
      {
        id: 'lounge_seat',
        kind: 'seat',
        label: 'Harbor Café Seat',
        position: new THREE.Vector3(-22.15, 0.6, 19.25),
        actionText: 'Press E to sit at Café Table',
        rewardScore: 0,
        usedAt: 0,
        state: false,
        seatYaw: Math.PI / 2,
      },
      {
        id: 'pavilion_elevator',
        kind: 'elevator',
        label: 'Rooftop Terrace Lift',
        position: new THREE.Vector3(-24.4, 1.2, 18),
        actionText: 'Press E to ride Rooftop Lift',
        rewardScore: 15,
        usedAt: 0,
        state: false,
      }
    );

    // Central Plaza Cobblestone Courtyard & Interactive Fountain at (18, 0, 18)
    const plazaFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.5, 0.08, 24),
      new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.72 })
    );
    plazaFloor.position.set(18, 0.04, 18);
    plazaFloor.receiveShadow = true;
    this.root.add(plazaFloor);

    const fountain = new THREE.Group();
    fountain.position.set(18, 0, 18);
    const basin = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.6, 0.65, 20),
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.5, metalness: 0.25 })
    );
    basin.position.y = 0.32;
    const waterPool = new THREE.Mesh(
      new THREE.CylinderGeometry(2.8, 2.8, 0.52, 20),
      new THREE.MeshPhysicalMaterial({
        color: '#0284C7',
        roughness: 0.08,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.85,
      })
    );
    waterPool.position.y = 0.42;
    const spire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.75, 2.1, 12),
      new THREE.MeshStandardMaterial({ color: '#0EA5E9', emissive: '#0EA5E9', emissiveIntensity: 0.35 })
    );
    spire.position.y = 1.25;

    const dropCount = 48;
    const dropPos = new Float32Array(dropCount * 3);
    for (let i = 0; i < dropCount; i++) {
      const a = (i / dropCount) * Math.PI * 2;
      const r = (i % 4) * 0.45 + 0.3;
      dropPos[i * 3] = Math.cos(a) * r;
      dropPos[i * 3 + 1] = 1.2 + (i % 6) * 0.35;
      dropPos[i * 3 + 2] = Math.sin(a) * r;
    }
    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPos, 3));
    const drops = new THREE.Points(
      dropGeo,
      new THREE.PointsMaterial({ color: '#BAE6FD', size: 0.16, transparent: true, opacity: 0.85 })
    );
    this.fountainDrops = drops;

    fountain.add(basin, waterPool, spire, drops);
    this.root.add(fountain);

    this.interactiveProps.push({
      id: 'prop_plaza_fountain',
      kind: 'fountain',
      label: 'Aether Plaza Fountain',
      position: new THREE.Vector3(18, 1.5, 18),
      actionText: 'Press E to activate Aether Fountain (+35 pts)',
      rewardScore: 35,
      usedAt: 0,
      state: false,
    });
  }

  private buildBoathouseAndStream(mode: GameCategory) {
    if (mode === 'Racing') return;

    const woodTex = createWoodPlankTexture();
    const stoneTex = createStoneTileTexture();

    // Flowing Park Stream & Arched Stone Footbridge along Z = -20
    const stream = new THREE.Mesh(
      new THREE.BoxGeometry(58, 0.08, 4.2),
      new THREE.MeshPhysicalMaterial({
        color: '#0284C7',
        roughness: 0.08,
        clearcoat: 1.0,
        transparent: true,
        opacity: 0.78,
      })
    );
    stream.position.set(0, 0.04, -22);
    this.root.add(stream);

    const bridge = new THREE.Group();
    bridge.position.set(0, 0, -22);
    const bridgeDeck = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.3, 6.2),
      new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.75 })
    );
    bridgeDeck.position.y = 0.45;
    bridgeDeck.receiveShadow = true;
    const railL = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.85, 6.2),
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.8 })
    );
    railL.position.set(-2.05, 0.95, 0);
    const railR = railL.clone();
    railR.position.x = 2.05;
    bridge.add(bridgeDeck, railL, railR);
    this.root.add(bridge);
    this.staticColliders.push({
      center: new THREE.Vector3(0, 0.45, -22),
      half: new THREE.Vector3(2.2, 0.2, 3.1),
    });

    // Waterfront Boathouse & Explorer Cabin at (22, 0, -14)
    const cabin = new THREE.Group();
    cabin.position.set(22, 0, -14);
    const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.55 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.9, roughness: 0.2 });

    const deckFloor = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.22, 6.4), woodMat);
    deckFloor.position.y = 0.11;
    deckFloor.receiveShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.2, 4), trimMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 4.6;
    const bWall = new THREE.Mesh(new THREE.BoxGeometry(7.0, 3.6, 0.25), woodMat);
    bWall.position.set(0, 1.9, -3.0);
    const lWall = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.6, 6.0), woodMat);
    lWall.position.set(-3.4, 1.9, 0);
    const rWall = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.6, 6.0), woodMat);
    rWall.position.set(3.4, 1.9, 0);

    // Hinged Timber Door
    const bDoorPivot = new THREE.Group();
    bDoorPivot.position.set(-0.75, 0.22, 3.0);
    const bDoorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.6, 0.1), woodMat);
    bDoorLeaf.position.set(0.75, 1.3, 0);
    const bKnob = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), brassMat);
    bKnob.position.set(1.32, 1.15, 0.08);
    bDoorPivot.add(bDoorLeaf, bKnob);
    this.doorPivots.set('boathouse_door', {
      left: bDoorPivot,
      openAngle: -1.45,
      currentAngle: 0,
    });

    const frontFlankL = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.6, 0.22), woodMat);
    frontFlankL.position.set(-2.1, 1.9, 3.0);
    const frontFlankR = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.6, 0.22), woodMat);
    frontFlankR.position.set(2.1, 1.9, 3.0);

    // Map table & lantern inside Boathouse
    const mapTable = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.85, 1.3), woodMat);
    mapTable.position.set(0, 0.65, -0.8);
    const lanternBulb = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 0.26, 8),
      new THREE.MeshStandardMaterial({ color: '#FDE047', emissive: '#F59E0B', emissiveIntensity: 1.0 })
    );
    lanternBulb.position.set(0.65, 1.22, -0.8);
    const cabinLight = new THREE.PointLight(0xfbbf24, 2.4, 13);
    cabinLight.position.set(0, 3.0, 0);
    this.interiorLights.push(cabinLight);
    this.boathouseLights.push(cabinLight);

    cabin.add(
      deckFloor,
      roof,
      bWall,
      lWall,
      rWall,
      frontFlankL,
      frontFlankR,
      bDoorPivot,
      mapTable,
      lanternBulb,
      cabinLight
    );
    this.root.add(cabin);
    this.staticColliders.push(
      { center: new THREE.Vector3(22, 1.9, -17.0), half: new THREE.Vector3(3.5, 1.8, 0.2) },
      { center: new THREE.Vector3(18.6, 1.9, -14.0), half: new THREE.Vector3(0.2, 1.8, 3.0) },
      { center: new THREE.Vector3(25.4, 1.9, -14.0), half: new THREE.Vector3(0.2, 1.8, 3.0) }
    );

    this.interactiveProps.push(
      {
        id: 'boathouse_door',
        kind: 'door',
        label: 'Boathouse Door',
        position: new THREE.Vector3(22, 1.2, -10.9),
        actionText: 'Press E to open/close Boathouse Door',
        rewardScore: 0,
        usedAt: 0,
        state: false,
      },
      {
        id: 'boathouse_lamp',
        kind: 'switch',
        label: 'Boathouse Lantern',
        position: new THREE.Vector3(22.65, 1.2, -14.8),
        actionText: 'Press E to toggle Boathouse Lantern',
        rewardScore: 0,
        usedAt: 0,
        state: true,
      },
      {
        id: 'discovery_boathouse_chart',
        kind: 'discovery',
        label: 'Harbor Navigation Chart',
        position: new THREE.Vector3(22, 1.2, -14.8),
        actionText: 'Press E to inspect Harbor Navigation Chart (+45 pts)',
        rewardScore: 45,
        usedAt: 0,
        state: false,
      }
    );
  }

  private buildDrivableCruiser(mode: GameCategory) {
    if (mode !== 'Open World' && mode !== 'Roleplay') return;
    const car = new THREE.Group();
    car.position.copy(this.cruiserPos);
    car.rotation.y = this.cruiserRotY;

    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: '#0EA5E9',
      metalness: 0.78,
      roughness: 0.18,
      clearcoat: 1.0,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.85, roughness: 0.28 });
    const headMat = new THREE.MeshStandardMaterial({
      color: '#FEF9C3',
      emissive: '#FEF08A',
      emissiveIntensity: 0.7,
    });
    this.cruiserHeadlights = headMat;

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.48, 3.6), bodyMat);
    chassis.position.y = 0.45;
    chassis.castShadow = true;
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.36, 0.44, 1.65),
      new THREE.MeshPhysicalMaterial({ color: '#1E293B', roughness: 0.1, clearcoat: 1.0 })
    );
    cabin.position.set(0, 0.86, -0.15);
    const headL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.08), headMat);
    headL.position.set(-0.56, 0.48, 1.82);
    const headR = headL.clone();
    headR.position.x = 0.56;
    car.add(chassis, cabin, headL, headR);

    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const coords: [number, number, number][] = [
      [-0.92, 0.34, 1.15],
      [0.92, 0.34, 1.15],
      [-0.92, 0.34, -1.15],
      [0.92, 0.34, -1.15],
    ];
    for (const [wx, wy, wz] of coords) {
      const w = new THREE.Mesh(wheelGeo, trimMat);
      w.position.set(wx, wy, wz);
      car.add(w);
      this.cruiserWheels.push(w);
    }

    this.root.add(car);
    this.cruiserGroup = car;
    this.interactiveProps.push({
      id: 'prop_parked_cruiser',
      kind: 'vehicle',
      label: 'Harbor Cruiser',
      position: this.cruiserPos.clone(),
      actionText: 'Press E to drive Harbor Cruiser',
      rewardScore: 0,
      usedAt: 0,
      state: false,
    });
  }

  private buildParkDetailsAndWaterBuoys(mode: GameCategory) {
    if (mode === 'Racing') return;

    const woodMat = new THREE.MeshStandardMaterial({ color: '#92400E', roughness: 0.72 });
    const metalMat = new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.78, roughness: 0.28 });
    const redMat = new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.42, metalness: 0.25 });

    const benchCoords: Array<[number, number, number]> = [
      [12, 18, 0],
      [24, 18, Math.PI],
      [-9, 25, Math.PI / 2],
      [18, -14, 0],
    ];
    benchCoords.forEach(([bx, bz, rot], idx) => {
      const bench = new THREE.Group();
      bench.position.set(bx, 0, bz);
      bench.rotation.y = rot;
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.65), woodMat);
      seat.position.y = 0.48;
      const backrest = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 0.1), woodMat);
      backrest.position.set(0, 0.78, -0.28);
      backrest.rotation.x = -0.14;
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.48, 0.6), metalMat);
      legL.position.set(-0.85, 0.24, 0);
      const legR = legL.clone();
      legR.position.x = 0.85;
      bench.add(seat, backrest, legL, legR);
      this.root.add(bench);

      if (idx === 0) {
        this.interactiveProps.push({
          id: 'park_bench_plaza',
          kind: 'seat',
          label: 'Plaza Park Bench',
          position: new THREE.Vector3(bx, 0.5, bz),
          actionText: 'Press E to sit on Plaza Bench',
          rewardScore: 0,
          usedAt: 0,
          state: false,
          seatYaw: rot,
        });
      }
    });

    // Bollards & Recycling Receptacles
    const bollardCoords: Array<[number, number]> = [
      [-10, 33], [-8, 33], [8, 33], [10, 33], [-10, -33], [10, -33],
    ];
    for (const [x, z] of bollardCoords) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.85, 10), metalMat);
      bollard.position.set(x, 0.42, z);
      this.root.add(bollard);
    }

    const binCoords: Array<[number, number]> = [[-13, 24], [14.5, 22], [29, 32]];
    for (const [tx, tz] of binCoords) {
      const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.82, 10), metalMat);
      bin.position.set(tx, 0.41, tz);
      const lid = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.26, 0.12, 10),
        new THREE.MeshStandardMaterial({ color: '#059669', roughness: 0.45 })
      );
      lid.position.set(tx, 0.86, tz);
      this.root.add(bin, lid);
    }

    const hydrantCoords: Array<[number, number]> = [[28, 33.4], [-28, -33.4]];
    for (const [hx, hz] of hydrantCoords) {
      const hyd = new THREE.Group();
      hyd.position.set(hx, 0, hz);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.72, 10), redMat);
      body.position.y = 0.36;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), redMat);
      cap.position.y = 0.74;
      hyd.add(body, cap);
      this.root.add(hyd);
    }

    // Varied Deciduous & Cherry-Blossom Park Trees
    const decMat = new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.78 });
    this.applyWindShader(decMat, 2.2, 0.1);
    const blossomCanopyMat = new THREE.MeshStandardMaterial({ color: '#EC4899', roughness: 0.75 });
    this.applyWindShader(blossomCanopyMat, 2.2, 0.1);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5C3A21', roughness: 0.9 });
    const treeCoords: Array<[number, number, boolean]> = [
      [25, 25, false],
      [10, 26, true],
      [-26, 26, false],
      [24, -24, true],
      [-25, -18, false],
    ];
    for (const [tx, tz, isBlossom] of treeCoords) {
      const tGroup = new THREE.Group();
      tGroup.position.set(tx, 0, tz);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 2.6, 8), trunkMat);
      trunk.position.y = 1.3;
      const cMat = isBlossom ? blossomCanopyMat : decMat;
      const lobe1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.45, 1), cMat);
      lobe1.position.set(0, 3.4, 0);
      const lobe2 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 1), cMat);
      lobe2.position.set(0.75, 3.0, 0.45);
      const lobe3 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), cMat);
      lobe3.position.set(-0.7, 3.1, -0.4);
      tGroup.add(trunk, lobe1, lobe2, lobe3);
      this.root.add(tGroup);
    }

    const shrubMat = new THREE.MeshStandardMaterial({ color: '#16A34A', roughness: 0.85 });
    this.applyWindShader(shrubMat, 0.1, 0.08);
    const blossomMat = new THREE.MeshStandardMaterial({ color: '#F472B6', roughness: 0.6 });
    const shrubCoords: Array<[number, number]> = [
      [-11, 22], [-25, 22], [13, 14], [23, 22], [-15, 13],
    ];
    for (const [sx, sz] of shrubCoords) {
      const bush = new THREE.Group();
      bush.position.set(sx, 0, sz);
      const base = new THREE.Mesh(new THREE.DodecahedronGeometry(0.65, 1), shrubMat);
      base.scale.set(1.2, 0.78, 1.1);
      base.position.y = 0.42;
      const flower1 = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), blossomMat);
      flower1.position.set(0.25, 0.72, 0.25);
      const flower2 = flower1.clone();
      flower2.position.set(-0.3, 0.65, -0.15);
      bush.add(base, flower1, flower2);
      this.root.add(bush);
    }

    // Bobbing Harbor Buoys & Floating Timber Crates reacting on water surface
    const waterBaseY = mode === 'Open World' ? -4.5 : -0.18;
    const buoyCoords: Array<[number, number, boolean]> = [
      [58, 56, false],
      [-58, 58, false],
      [62, -55, false],
      [48, -48, true],
      [-48, 52, true],
    ];
    buoyCoords.forEach(([bx, bz, isCrate], idx) => {
      const buoy = new THREE.Group();
      buoy.position.set(bx, waterBaseY, bz);

      if (isCrate) {
        const crate = new THREE.Mesh(
          new THREE.BoxGeometry(1.15, 0.75, 1.15),
          new THREE.MeshStandardMaterial({ color: '#92400E', roughness: 0.82 })
        );
        crate.position.y = 0.15;
        buoy.add(crate);
      } else {
        const hull = new THREE.Mesh(
          new THREE.CylinderGeometry(0.6, 0.85, 0.75, 12),
          new THREE.MeshStandardMaterial({ color: '#EA580C', roughness: 0.45 })
        );
        hull.position.y = 0.25;
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.3, 8), metalMat);
        mast.position.y = 1.05;
        const beaconMat = new THREE.MeshStandardMaterial({
          color: '#FBBF24',
          emissive: '#F59E0B',
          emissiveIntensity: 1.0,
        });
        this.streetLampBulbMats.push(beaconMat);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), beaconMat);
        beacon.position.y = 1.75;
        buoy.add(hull, mast, beacon);
      }

      const rippleRing = new THREE.Mesh(
        new THREE.RingGeometry(0.95, 1.25, 20),
        new THREE.MeshBasicMaterial({
          color: '#BAE6FD',
          transparent: true,
          opacity: 0.35,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      rippleRing.rotation.x = -Math.PI / 2;
      rippleRing.position.y = 0.08;
      buoy.add(rippleRing);

      this.root.add(buoy);
      this.waterBuoys.push({ group: buoy, baseY: waterBaseY, phase: idx * 2.1, rippleRing });
    });
  }

  private buildOutpostAndBridge() {
    const bridge = new THREE.Group();
    bridge.position.set(0, 0, -24);
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.4, 5),
      new THREE.MeshStandardMaterial({ map: createWoodPlankTexture(), roughness: 0.85 })
    );
    deck.position.y = 0.55;
    const railL = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.9, 0.2),
      new THREE.MeshStandardMaterial({ color: '#451A03', roughness: 0.85 })
    );
    railL.position.set(0, 1.0, 2.4);
    const railR = railL.clone();
    railR.position.z = -2.4;
    bridge.add(deck, railL, railR);
    this.root.add(bridge);
  }

  private buildPerimeterSkyline(isSoftwareGl: boolean) {
    const mat = new THREE.MeshStandardMaterial({
      color: '#1E293B',
      roughness: 0.45,
      metalness: 0.65,
    });
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const dist = 62;
      const h = 14 + (i % 4) * 7;
      const b = new THREE.Mesh(new THREE.BoxGeometry(9, h, 9), mat);
      b.position.set(Math.cos(ang) * dist, h * 0.5, Math.sin(ang) * dist);
      b.castShadow = !isSoftwareGl;
      this.root.add(b);
    }
  }

  private buildTrafficVehicles() {
    const colors = ['#0EA5E9', '#F59E0B', '#EF4444', '#E2E8F0', '#10B981'];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: colors[i],
        metalness: 0.72,
        roughness: 0.2,
        clearcoat: 1.0,
      });
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.55, 3.8), bodyMat);
      chassis.position.y = 0.5;
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.48, 1.9),
        new THREE.MeshPhysicalMaterial({ color: '#0F172A', roughness: 0.1, clearcoat: 1.0 })
      );
      cabin.position.set(0, 0.95, -0.1);

      const headlightsMat = new THREE.MeshStandardMaterial({
        color: '#FEF9C3',
        emissive: '#FEF08A',
        emissiveIntensity: 0.4,
      });
      const headL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 0.1), headlightsMat);
      headL.position.set(-0.55, 0.52, 1.92);
      const headR = headL.clone();
      headR.position.x = 0.55;

      const taillightsMat = new THREE.MeshStandardMaterial({
        color: '#EF4444',
        emissive: '#EF4444',
        emissiveIntensity: 0.6,
      });
      const tail = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.08), taillightsMat);
      tail.position.set(0, 0.56, -1.92);

      const wheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12);
      wheelGeo.rotateZ(Math.PI / 2);
      const wheelMat = new THREE.MeshStandardMaterial({ color: '#090D16', roughness: 0.8 });
      const wCoords: [number, number, number][] = [
        [-0.9, 0.35, 1.15],
        [0.9, 0.35, 1.15],
        [-0.9, 0.35, -1.15],
        [0.9, 0.35, -1.15],
      ];
      g.add(chassis, cabin, headL, headR, tail);
      for (const [wx, wy, wz] of wCoords) {
        const w = new THREE.Mesh(wheelGeo, wheelMat);
        w.position.set(wx, wy, wz);
        g.add(w);
      }

      this.root.add(g);
      this.traffic.push({
        group: g,
        headlightsMat,
        taillightsMat,
        progress: (i / 5) * Math.PI * 2,
        speed: 0.22 + (i % 2) * 0.05,
        radiusX: 38,
        radiusZ: 38,
      });
    }
  }

  private buildIntelligentNpcs() {
    const roster: Array<{
      id: string;
      name: string;
      role: string;
      personality: IntelligentNpc['personality'];
      jacket: string;
      hair: string;
      speed: number;
      waypoints: [number, number][];
      nightWaypoints: [number, number][];
      dialogue: string[];
    }> = [
      {
        id: 'npc_aria',
        name: 'Aria',
        role: 'Harbor Barista',
        personality: 'friendly',
        jacket: '#06B6D4',
        hair: '#F59E0B',
        speed: 2.3,
        waypoints: [
          [-16, 20.5],
          [-14, 24],
          [-19, 25],
          [-18, 21.5],
        ],
        nightWaypoints: [
          [-18, 19.5],
          [-16.5, 19],
          [-19.5, 19],
        ],
        dialogue: [
          'Aria: Welcome to Crescent Pavilion! The rooftop telescope has a great view tonight.',
          'Aria: Try the wall light switch near the entrance if you want cozy evening lighting.',
        ],
      },
      {
        id: 'npc_kael',
        name: 'Kael',
        role: 'Park Runner',
        personality: 'energetic',
        jacket: '#F97316',
        hair: '#1E293B',
        speed: 4.1,
        waypoints: [
          [11, 29],
          [28, 29],
          [28, 8],
          [10, 10],
        ],
        nightWaypoints: [
          [13, 21],
          [21, 22],
          [22, 14],
        ],
        dialogue: [
          'Kael: Doing laps around Aether Park! Watch the rain—it makes the plaza slick.',
          'Kael: Have you spotted the Harbor Cruiser parked down on the south avenue?',
        ],
      },
      {
        id: 'npc_nova',
        name: 'Nova',
        role: 'Plaza Artist',
        personality: 'observant',
        jacket: '#A855F7',
        hair: '#F472B6',
        speed: 2.1,
        waypoints: [
          [13, 18],
          [18, 12.5],
          [23, 18],
          [18, 23.5],
        ],
        nightWaypoints: [
          [14, 18],
          [18, 14],
          [-15, 22],
        ],
        dialogue: [
          'Nova: Notice how the fountain shimmer catches the sunset? Best lighting in the district.',
          'Nova: During World Events, energy shards drop right around this plaza!',
        ],
      },
      {
        id: 'npc_rowan',
        name: 'Rowan',
        role: 'Bridge Warden',
        personality: 'calm',
        jacket: '#10B981',
        hair: '#94A3B8',
        speed: 2.5,
        waypoints: [
          [-4, -18],
          [0, -26],
          [16, -16],
          [6, -15],
        ],
        nightWaypoints: [
          [19, -12],
          [22, -13],
          [14, -17],
        ],
        dialogue: [
          'Rowan: The stone footbridge holds steady even in a thunderstorm.',
          'Rowan: Check inside the Waterfront Boathouse if you want to read the Harbor Chart.',
        ],
      },
      {
        id: 'npc_vex',
        name: 'Vex',
        role: 'District Courier',
        personality: 'energetic',
        jacket: '#F43F5E',
        hair: '#0F172A',
        speed: 3.4,
        waypoints: [
          [-29, 28],
          [26, 28],
          [26, -28],
          [-29, -28],
        ],
        nightWaypoints: [
          [-26, 24],
          [-16, 26],
          [12, 26],
        ],
        dialogue: [
          'Vex: Express delivery through Crescent Avenue! Always check crosswalks.',
          'Vex: Press V anytime to cycle camera perspectives while exploring.',
        ],
      },
    ];

    roster.forEach((r, idx) => {
      const p = new THREE.Group();
      const torsoMat = new THREE.MeshStandardMaterial({ color: r.jacket, roughness: 0.62 });
      const skinMat = new THREE.MeshStandardMaterial({ color: '#E8B89A', roughness: 0.58 });
      const hairMat = new THREE.MeshStandardMaterial({ color: r.hair, roughness: 0.55 });
      const legMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.75 });

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.68, 0.28), torsoMat);
      torso.position.y = 1.08;
      torso.castShadow = true;

      const headGroup = new THREE.Group();
      headGroup.position.y = 1.64;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), skinMat);
      const hairCap = new THREE.Mesh(
        new THREE.SphereGeometry(0.235, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
        hairMat
      );
      hairCap.position.y = 0.03;
      const eyeGeo = new THREE.SphereGeometry(0.025, 6, 6);
      const eyeMat = new THREE.MeshBasicMaterial({ color: '#0F172A' });
      const eL = new THREE.Mesh(eyeGeo, eyeMat);
      eL.position.set(-0.07, 0.02, 0.2);
      const eR = new THREE.Mesh(eyeGeo, eyeMat);
      eR.position.set(0.07, 0.02, 0.2);
      headGroup.add(head, hairCap, eL, eR);

      const legGeo = new THREE.BoxGeometry(0.2, 0.68, 0.2);
      legGeo.translate(0, -0.34, 0);
      const leftLeg = new THREE.Mesh(legGeo, legMat);
      leftLeg.position.set(-0.14, 0.72, 0);
      const rightLeg = new THREE.Mesh(legGeo, legMat);
      rightLeg.position.set(0.14, 0.72, 0);

      const armGeo = new THREE.BoxGeometry(0.16, 0.56, 0.16);
      armGeo.translate(0, -0.26, 0);
      const leftArm = new THREE.Mesh(armGeo, torsoMat);
      leftArm.position.set(-0.36, 1.38, 0);
      const rightArm = new THREE.Mesh(armGeo, torsoMat);
      rightArm.position.set(0.36, 1.38, 0);

      p.add(torso, headGroup, leftLeg, rightLeg, leftArm, rightArm);
      const startPt = r.waypoints[0];
      const startVec = new THREE.Vector3(startPt[0], 0, startPt[1]);
      p.position.copy(startVec);
      this.root.add(p);

      this.npcs.push({
        id: r.id,
        name: r.name,
        role: r.role,
        personality: r.personality,
        group: p,
        headGroup,
        leftLeg,
        rightLeg,
        leftArm,
        rightArm,
        waypoints: r.waypoints.map(([x, z]) => new THREE.Vector3(x, 0, z)),
        nightWaypoints: r.nightWaypoints.map(([x, z]) => new THREE.Vector3(x, 0, z)),
        waypointIndex: 1 % r.waypoints.length,
        pos: startVec,
        vel: new THREE.Vector3(),
        rotY: 0,
        baseSpeed: r.speed,
        stridePhase: idx * 1.1,
        pauseTimer: 0,
        gestureTimer: 0,
        seed: idx * 2.7,
      });

      this.interactiveProps.push({
        id: `npc_talk_${r.id}`,
        kind: 'npc',
        label: `${r.name} (${r.role})`,
        position: startVec.clone().add(new THREE.Vector3(0, 1.2, 0)),
        actionText: `Press E to talk to ${r.name} (${r.role})`,
        rewardScore: 10,
        usedAt: 0,
        state: false,
        dialogueLines: r.dialogue,
      });
    });
  }

  private buildSkyBirds(isSoftwareGl: boolean) {
    const count = isSoftwareGl ? 6 : 14;
    const wingMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.6 });
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const leftWing = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.22), wingMat);
      leftWing.position.x = -0.3;
      const rightWing = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.22), wingMat);
      rightWing.position.x = 0.3;
      g.add(leftWing, rightWing);
      this.root.add(g);
      this.birds.push({
        group: g,
        leftWing,
        rightWing,
        radius: 22 + (i % 5) * 9,
        height: 18 + (i % 4) * 5,
        speed: 0.18 + (i % 3) * 0.05,
        phase: i * 0.85,
      });
    }
  }

  public applyInteractionState(propId: string, state: boolean) {
    const prop = this.interactiveProps.find((p) => p.id === propId);
    if (prop) prop.state = state;

    if (propId === 'lounge_lights') {
      for (const l of this.loungeLights) l.visible = state;
      if (this.loungeArtMat) this.loungeArtMat.emissiveIntensity = state ? 0.55 : 0.06;
    } else if (propId === 'boathouse_lamp') {
      for (const l of this.boathouseLights) l.visible = state;
    } else if (propId === 'pavilion_elevator') {
      this.elevatorTargetY = state ? 4.58 : 0.25;
    }
  }

  public isPointIndoor(pos: THREE.Vector3): boolean {
    // Pavilion interior (-23..-13, 0..4.5, 14..22)
    if (pos.x > -23 && pos.x < -13 && pos.z > 14 && pos.z < 22 && pos.y < 4.2) {
      return true;
    }
    // Boathouse interior (18.5..25.5, 0..3.8, -17..-11)
    if (pos.x > 18.5 && pos.x < 25.5 && pos.z > -17 && pos.z < -11 && pos.y < 3.8) {
      return true;
    }
    // North Viaduct tunnel
    if (pos.x > -7 && pos.x < 7 && pos.z > -44 && pos.z < -32 && pos.y < 6.0) {
      return true;
    }
    return false;
  }

  public getSurfaceMaterialAt(
    pos: THREE.Vector3,
    defaultGround: SurfaceMaterialType
  ): SurfaceMaterialType {
    if (pos.x > -23.5 && pos.x < -12.5 && pos.z > 13.5 && pos.z < 22.5 && pos.y < 0.8) {
      return 'wood';
    }
    if (pos.x > 18.2 && pos.x < 25.8 && pos.z > -17.5 && pos.z < -10.5 && pos.y < 0.8) {
      return 'wood';
    }
    if (Math.abs(pos.x + 24.4) < 1.5 && Math.abs(pos.z - 18) < 1.5) {
      return 'metal';
    }
    if (Math.abs(Math.abs(pos.x) - 38) < 4.0 || Math.abs(Math.abs(pos.z) - 38) < 4.0) {
      return 'asphalt';
    }
    return defaultGround;
  }

  public update(
    dt: number,
    elapsed: number,
    nightFactor: number,
    windStrength: number,
    playerPos?: THREE.Vector3
  ) {
    this.frameCounter++;
    this.windUniforms.uTime.value = elapsed;
    this.windUniforms.uWindStrength.value = windStrength;
    if (playerPos) {
      this.windUniforms.uPlayerPos.value.copy(playerPos);
    }

    // Update Night Illumination
    const windowGlow = THREE.MathUtils.lerp(0.08, 1.25, nightFactor);
    for (const m of this.nightWindowMats) m.emissiveIntensity = windowGlow;
    const bulbGlow = THREE.MathUtils.lerp(0.15, 1.45, nightFactor);
    for (const m of this.streetLampBulbMats) m.emissiveIntensity = bulbGlow;
    for (const l of this.interiorLights) {
      if (l.visible) l.intensity = THREE.MathUtils.lerp(1.8, 4.2, nightFactor);
    }

    // Smoothly animate Hinged Doors & Rooftop Elevator
    const doorDamp = 1 - Math.exp(-8.5 * dt);
    for (const d of this.doorPivots.entries()) {
      const prop = this.interactiveProps.find((p) => p.id === d[0]);
      const target = prop?.state ? d[1].openAngle : 0;
      d[1].currentAngle += (target - d[1].currentAngle) * doorDamp;
      d[1].left.rotation.y = d[1].currentAngle;
      if (d[1].right) d[1].right.rotation.y = -d[1].currentAngle;
    }

    if (this.elevatorCarriage && this.elevatorPlatform) {
      const diff = this.elevatorTargetY - this.elevatorCurrentY;
      if (Math.abs(diff) > 0.005) {
        const step = Math.sign(diff) * Math.min(Math.abs(diff), dt * 2.4);
        this.elevatorCurrentY += step;
        this.elevatorCarriage.position.y = this.elevatorCurrentY;
        this.elevatorPlatform.center.y = this.elevatorCurrentY;
      }
    }

    // Drifting Leaves in Wind
    if (this.driftingLeaves) {
      const posAttr = this.driftingLeaves.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const driftX = (0.7 + windStrength * 2.4) * dt;
      const fallY = (0.45 + windStrength * 0.25) * dt;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += driftX + Math.sin(elapsed * 1.4 + i) * 0.35 * dt;
        arr[i + 1] -= fallY;
        arr[i + 2] += Math.cos(elapsed * 1.1 + i) * 0.28 * dt;
        if (arr[i + 1] < 0.15) {
          arr[i] = (seededRand(i + elapsed * 0.01) - 0.5) * 85;
          arr[i + 1] = 9 + (i % 5);
          arr[i + 2] = (seededRand(i * 2.1 + elapsed * 0.01) - 0.5) * 85;
        }
      }
      posAttr.needsUpdate = true;
    }

    // Water Buoys & Floating Crates reacting to wind + nearby player splashes
    for (const buoy of this.waterBuoys) {
      const wave = Math.sin(elapsed * 1.6 + buoy.phase);
      let playerSplashBoost = 0;
      if (playerPos) {
        const dp = Math.hypot(playerPos.x - buoy.group.position.x, playerPos.z - buoy.group.position.z);
        if (dp < 6.0) {
          playerSplashBoost = (1 - dp / 6.0) * 0.18 * Math.sin(elapsed * 4.5);
        }
      }
      buoy.group.position.y = buoy.baseY + wave * (0.14 + windStrength * 0.12) + playerSplashBoost;
      buoy.group.rotation.z = Math.cos(elapsed * 1.3 + buoy.phase) * (0.08 + windStrength * 0.07);
      buoy.group.rotation.x = Math.sin(elapsed * 1.1 + buoy.phase) * 0.06;
      const rPulse = (elapsed * 0.65 + buoy.phase) % 1;
      const rScale = 0.85 + rPulse * 1.35;
      buoy.rippleRing.scale.set(rScale, rScale, 1);
      (buoy.rippleRing.material as THREE.MeshBasicMaterial).opacity = (1 - rPulse) * 0.4;
    }

    // Autonomous Street Traffic
    for (const car of this.traffic) {
      car.progress += car.speed * dt;
      const nx = Math.cos(car.progress);
      const nz = Math.sin(car.progress);
      const sqDen = Math.pow(Math.abs(nx), 4) + Math.pow(Math.abs(nz), 4);
      const scale = Math.pow(Math.max(0.001, sqDen), -0.25);
      const x = nx * scale * car.radiusX;
      const z = nz * scale * car.radiusZ;

      const prevX = car.group.position.x;
      const prevZ = car.group.position.z;
      car.group.position.set(x, 0.06, z);
      if (Math.hypot(x - prevX, z - prevZ) > 0.001) {
        car.group.rotation.y = Math.atan2(x - prevX, z - prevZ);
      }
      car.headlightsMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 2.2, nightFactor);
      car.taillightsMat.emissiveIntensity = THREE.MathUtils.lerp(0.6, 1.4, nightFactor);
    }

    // Intelligent Environmental NPCs (schedules, steering, obstacle avoidance, social pause)
    const isEvening = nightFactor > 0.45;
    for (const npc of this.npcs) {
      const distPlayer = playerPos ? npc.pos.distanceTo(playerPos) : 15;
      // Adaptive LOD: distant NPCs (>52m) step at reduced cadence
      if (distPlayer > 52 && this.frameCounter % 3 !== 0) continue;
      const effectiveDt = distPlayer > 52 ? dt * 3 : dt;

      const route = isEvening ? npc.nightWaypoints : npc.waypoints;
      const target = route[npc.waypointIndex % route.length];

      // Update talk prompt position dynamically with NPC
      const talkProp = this.interactiveProps.find((p) => p.id === `npc_talk_${npc.id}`);
      if (talkProp) {
        talkProp.position.set(npc.pos.x, 1.2, npc.pos.z);
      }

      if (npc.pauseTimer > 0) {
        npc.pauseTimer -= effectiveDt;
        npc.vel.multiplyScalar(Math.exp(-10 * effectiveDt));
      } else {
        const toTargetX = target.x - npc.pos.x;
        const toTargetZ = target.z - npc.pos.z;
        const distTarget = Math.hypot(toTargetX, toTargetZ);

        if (distTarget < 1.25) {
          npc.waypointIndex = (npc.waypointIndex + 1) % route.length;
          npc.pauseTimer = npc.personality === 'energetic' ? 0.8 : 2.2 + seededRand(elapsed + npc.seed) * 2.5;
          npc.gestureTimer = npc.pauseTimer * 0.7;
        } else {
          let steerX = toTargetX / distTarget;
          let steerZ = toTargetZ / distTarget;

          // Obstacle avoidance away from plaza fountain (18, 18) and player
          const fDx = npc.pos.x - 18;
          const fDz = npc.pos.z - 18;
          const fDist = Math.hypot(fDx, fDz);
          if (fDist < 5.2 && fDist > 0.01) {
            const push = (5.2 - fDist) * 0.9;
            steerX += (fDx / fDist) * push;
            steerZ += (fDz / fDist) * push;
          }
          if (playerPos && distPlayer < 2.4 && distPlayer > 0.05) {
            const pPush = (2.4 - distPlayer) * 1.1;
            steerX += ((npc.pos.x - playerPos.x) / distPlayer) * pPush;
            steerZ += ((npc.pos.z - playerPos.z) / distPlayer) * pPush;
          }
          // Social avoidance between NPCs
          for (const other of this.npcs) {
            if (other === npc) continue;
            const od = npc.pos.distanceTo(other.pos);
            if (od < 2.2 && od > 0.05) {
              steerX += ((npc.pos.x - other.pos.x) / od) * 0.85;
              steerZ += ((npc.pos.z - other.pos.z) / od) * 0.85;
            }
          }

          const sLen = Math.hypot(steerX, steerZ) || 1;
          const desiredSpd = npc.baseSpeed * (windStrength > 0.7 ? 1.15 : 1.0);
          const accel = 1 - Math.exp(-6.5 * effectiveDt);
          npc.vel.x += ((steerX / sLen) * desiredSpd - npc.vel.x) * accel;
          npc.vel.z += ((steerZ / sLen) * desiredSpd - npc.vel.z) * accel;
        }
      }

      npc.pos.x += npc.vel.x * effectiveDt;
      npc.pos.z += npc.vel.z * effectiveDt;
      npc.group.position.copy(npc.pos);

      const spd = Math.hypot(npc.vel.x, npc.vel.z);
      if (spd > 0.25) {
        const desiredRot = Math.atan2(npc.vel.x, npc.vel.z);
        let diff = desiredRot - npc.rotY;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        npc.rotY += diff * (1 - Math.exp(-8 * effectiveDt));
        npc.stridePhase += spd * 2.5 * effectiveDt;
        const swing = Math.sin(npc.stridePhase) * Math.min(0.65, spd * 0.22);
        npc.leftLeg.rotation.x = swing;
        npc.rightLeg.rotation.x = -swing;
        npc.leftArm.rotation.x = -swing * 0.75;
        npc.rightArm.rotation.x = swing * 0.75;
      } else {
        npc.leftLeg.rotation.x *= Math.exp(-10 * effectiveDt);
        npc.rightLeg.rotation.x *= Math.exp(-10 * effectiveDt);
        npc.leftArm.rotation.x *= Math.exp(-10 * effectiveDt);
        if (npc.gestureTimer > 0) {
          npc.gestureTimer -= effectiveDt;
          npc.rightArm.rotation.x = -0.75 + Math.sin(elapsed * 4 + npc.seed) * 0.2;
        } else {
          npc.rightArm.rotation.x *= Math.exp(-10 * effectiveDt);
        }
      }
      npc.group.rotation.y = npc.rotY;

      // Environmental Awareness: turn head toward local player when nearby
      let headYaw = Math.sin(elapsed * 0.9 + npc.seed) * 0.14;
      if (playerPos && distPlayer < 6.5) {
        const wYaw = Math.atan2(playerPos.x - npc.pos.x, playerPos.z - npc.pos.z);
        let rel = wYaw - npc.rotY;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        if (Math.abs(rel) < 1.35) {
          headYaw = THREE.MathUtils.clamp(rel, -0.72, 0.72);
        }
      }
      npc.headGroup.rotation.y += (headYaw - npc.headGroup.rotation.y) * (1 - Math.exp(-7 * effectiveDt));
    }

    // Update Sky Birds
    for (const b of this.birds) {
      const ang = elapsed * b.speed + b.phase;
      b.group.position.set(
        Math.cos(ang) * b.radius,
        b.height + Math.sin(elapsed * 1.2 + b.phase) * 1.4,
        Math.sin(ang) * b.radius
      );
      b.group.rotation.y = -ang;
      const flap = Math.sin(elapsed * (7.5 + windStrength * 2) + b.phase) * 0.55;
      b.leftWing.rotation.z = flap;
      b.rightWing.rotation.z = -flap;
    }

    // Fountain Water Spray
    if (this.fountainDrops) {
      const pos = this.fountainDrops.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] += dt * 1.8;
        if (arr[i + 1] > 3.2) arr[i + 1] = 0.9;
      }
      pos.needsUpdate = true;
    }
  }
}
