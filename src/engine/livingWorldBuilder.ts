import * as THREE from 'three';
import type { GameCategory } from '../types';
import {
  createBuildingFacadeTexture,
  createSidewalkTexture,
  createStreetSignTexture,
} from './proceduralTextures';

export interface InteractiveWorldProp {
  id: string;
  label: string;
  position: THREE.Vector3;
  actionText: string;
  rewardScore: number;
  usedAt: number;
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

interface PedestrianActor {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  axis: 'x' | 'z';
  baseX: number;
  baseZ: number;
  span: number;
  speed: number;
  phase: number;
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
    // Blade A
    -0.08, 0, 0,
     0.08, 0, 0,
     0.03, 0.52, 0.02,
    -0.08, 0, 0,
     0.03, 0.52, 0.02,
    -0.04, 0.48, -0.02,
    // Blade B rotated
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

export class LivingWorldController {
  private scene: THREE.Scene;
  private root = new THREE.Group();
  private nightWindowMats: THREE.MeshStandardMaterial[] = [];
  private streetLampBulbMats: THREE.MeshStandardMaterial[] = [];
  private interiorLights: THREE.PointLight[] = [];
  private traffic: TrafficVehicle[] = [];
  private pedestrians: PedestrianActor[] = [];
  private birds: SkyBird[] = [];
  private waterBuoys: WaterBuoy[] = [];
  private fountainDrops: THREE.Points | null = null;
  private foliageMat: THREE.MeshStandardMaterial | null = null;
  private windUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.22 },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
  };
  public interactiveProps: InteractiveWorldProp[] = [];
  public extraSolidMeshes: THREE.Object3D[] = [];

  constructor(
    scene: THREE.Scene,
    mode: GameCategory,
    groundType: string,
    isSoftwareGl: boolean
  ) {
    this.scene = scene;
    this.scene.add(this.root);

    // Collect any studio building facade materials already in the scene so night lights control them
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
      }
    }

    if (mode === 'Roleplay' || mode === 'Open World' || mode === 'Racing') {
      this.buildUrbanInfrastructure(mode, isSoftwareGl);
      this.buildEnterableInteriorLounge(mode);
      this.buildParkDetailsAndWaterBuoys(mode);
      this.buildTrafficVehicles();
      this.buildPedestrians();
    } else if (mode === 'Survival' || mode === 'Simulator') {
      this.buildOutpostAndBridge();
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
      const ang = (i / count) * Math.PI * 2;
      const dist = 104 + (i % 3) * 14;
      const h = 18 + ((i * 19) % 24);
      const r = 14 + ((i * 11) % 10);

      const mGroup = new THREE.Group();
      mGroup.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);

      const mainCone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mountainMat);
      mainCone.position.y = h * 0.5 - 1;
      const shoulder = new THREE.Mesh(
        new THREE.ConeGeometry(r * 0.65, h * 0.72, 6),
        peakMat
      );
      shoulder.position.set(r * 0.35, h * 0.36 - 1, r * 0.25);
      mGroup.add(mainCone, shoulder);
      this.root.add(mGroup);
    }
  }

  private applyWindShader(mat: THREE.MeshStandardMaterial, heightOffset: number, amplitude: number) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.windUniforms.uTime;
      shader.uniforms.uWindStrength = this.windUniforms.uWindStrength;
      shader.vertexShader = `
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
          float sway = sin(uTime * (1.8 + uWindStrength * 2.2) + instSeed) * (0.04 + uWindStrength * ${amplitude.toFixed(2)});
          float gust = cos(uTime * 1.1 + instSeed * 1.7) * uWindStrength * ${(amplitude * 0.45).toFixed(2)};
          transformed.x += sway * hFactor;
          transformed.z += gust * hFactor;
        `
      );
    };
  }

  private buildReactiveGrass(mode: GameCategory, isSoftwareGl: boolean) {
    const grassCount = isSoftwareGl ? 160 : 540;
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
      shader.vertexShader = `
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
          float windPhase = uTime * (2.2 + uWindStrength * 2.4) + worldBase.x * 0.35 + worldBase.y * 0.41;
          transformed.x += sin(windPhase) * (0.05 + uWindStrength * 0.14) * tip;
          transformed.z += cos(windPhase * 0.8) * (0.03 + uWindStrength * 0.09) * tip;

          vec2 toPlayer = worldBase - uPlayerPos.xz;
          float pDist = length(toPlayer);
          if (pDist < 2.25 && pDist > 0.001) {
            float push = (1.0 - pDist / 2.25) * 0.45 * tip;
            vec2 pushDir = toPlayer / pDist;
            transformed.x += pushDir.x * push;
            transformed.z += pushDir.y * push;
            transformed.y -= push * 0.32;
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
      const rad = 11 + ((seed * 29) % 44);
      const gx = Math.cos(ang) * rad;
      const gz = Math.sin(ang) * rad;
      // Avoid paving inside avenue ring or lounge floor
      if (Math.abs(Math.abs(gx) - 38) < 5.2 || Math.abs(Math.abs(gz) - 38) < 5.2) continue;
      if (Math.abs(gx + 18) < 6 && Math.abs(gz - 18) < 5) continue;

      dummy.position.set(gx, 0, gz);
      dummy.rotation.y = (seed * 1.1) % (Math.PI * 2);
      const sc = 0.8 + (seed % 5) * 0.16;
      dummy.scale.set(sc, sc * (0.85 + (seed % 3) * 0.2), sc);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placed, dummy.matrix);

      tint.setHSL(0.34 + (seed % 4) * 0.015, 0.48, 0.26 + (seed % 3) * 0.06);
      grassMesh.setColorAt(placed, tint);
      placed++;
    }
    grassMesh.computeBoundingSphere();
    this.root.add(grassMesh);
  }

  private buildInstancedForestAndRocks(mode: GameCategory, isSoftwareGl: boolean) {
    const treeCount = isSoftwareGl ? 36 : 78;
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
    const rockCount = isSoftwareGl ? 24 : 48;
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < treeCount; i++) {
      const ang = (i / treeCount) * Math.PI * 2 + (i % 5) * 0.09;
      const rad = 52 + ((i * 17) % 34);
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const sc = 0.85 + ((i * 7) % 10) * 0.045;

      dummy.position.set(x, 0, z);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);

      color.setHSL(0.36 + (i % 4) * 0.015, 0.48, 0.22 + (i % 3) * 0.05);
      crowns.setColorAt(i, color);
    }

    for (let i = 0; i < rockCount; i++) {
      const ang = (i / rockCount) * Math.PI * 2;
      const rad = 46 + ((i * 13) % 42);
      dummy.position.set(Math.cos(ang) * rad, 0.4, Math.sin(ang) * rad);
      dummy.rotation.set(i * 0.5, i * 1.1, 0);
      dummy.scale.set(1.1 + (i % 3) * 0.4, 0.7 + (i % 2) * 0.35, 1.0 + (i % 4) * 0.3);
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
    }

    trunks.computeBoundingSphere();
    crowns.computeBoundingSphere();
    rocks.computeBoundingSphere();
    this.root.add(trunks, crowns, rocks);
  }

  private buildUrbanInfrastructure(mode: GameCategory, isSoftwareGl: boolean) {
    // Boulevard Road Ring & Crosswalks around radius ~38-44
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
    const stripeMat = new THREE.MeshStandardMaterial({
      color: '#F59E0B',
      roughness: 0.5,
    });
    const crosswalkMat = new THREE.MeshStandardMaterial({
      color: '#E2E8F0',
      roughness: 0.55,
    });

    if (mode !== 'Racing') {
      // North/South & East/West outer city avenue ring at +/- 38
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

        // Raised sidewalk curbs with paver grid texture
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

        // Center dashed markings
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

        // Crosswalk stripes near intersections
        for (let cw = -2.2; cw <= 2.2; cw += 0.9) {
          const bar = new THREE.Mesh(
            new THREE.BoxGeometry(isHoriz ? 1.8 : 0.48, 0.07, isHoriz ? 0.48 : 1.8),
            crosswalkMat
          );
          bar.position.set(isHoriz ? -12 : rx + cw, 0.045, isHoriz ? rz + cw : 12);
          this.root.add(bar);
        }
      }

      // Directional Street Signs at main intersections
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

    // Perimeter Urban Towers (Skyline Architecture with Night Window Illumination)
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

    // Streetlights along the avenue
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

    // Place a sleek open-front NEXUS Harbor Pavilion / Cafe Interior at (-18, 0, 18)
    const lounge = new THREE.Group();
    lounge.position.set(-18, 0, 18);

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.35, metalness: 0.4 })
    );
    floor.position.y = 0.11;
    floor.receiveShadow = true;

    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(10.6, 0.35, 8.6),
      new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.3, metalness: 0.75 })
    );
    roof.position.y = 4.4;
    roof.castShadow = true;

    const wallMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#38BDF8',
      roughness: 0.08,
      metalness: 0.15,
      transparent: true,
      opacity: 0.32,
      clearcoat: 1.0,
    });

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 0.3), wallMat);
    backWall.position.set(0, 2.2, -3.85);
    const leftGlass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.2, 7.6), glassMat);
    leftGlass.position.set(-4.85, 2.2, 0);
    const rightGlass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.2, 7.6), glassMat);
    rightGlass.position.set(4.85, 2.2, 0);

    // Architectural Entrance Canopy, Framed Glass Double Doors & Brass Handles
    const frameMat = new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.8, roughness: 0.25 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.92, roughness: 0.18 });
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.2, 1.5), frameMat);
    canopy.position.set(0, 3.65, 4.4);
    const canopyGlow = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, 0.06, 0.14),
      new THREE.MeshStandardMaterial({ color: '#38BDF8', emissive: '#38BDF8', emissiveIntensity: 1.1 })
    );
    canopyGlow.position.set(0, 3.55, 5.05);

    const doorPanelL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.1, 0.08), glassMat);
    doorPanelL.position.set(-2.35, 1.65, 3.85);
    const doorPanelR = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.1, 0.08), glassMat);
    doorPanelR.position.set(2.35, 1.65, 3.85);
    const handleL = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 8), brassMat);
    handleL.position.set(-1.92, 1.45, 3.92);
    const handleR = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 8), brassMat);
    handleR.position.set(1.92, 1.45, 3.92);
    const doormat = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.04, 1.1),
      new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.95 })
    );
    doormat.position.set(0, 0.23, 3.6);

    // Interior furniture: Counter, 3 Barstools, Lounge Tables & Chairs, Potted Plant, Wall Art, Pendants
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 1.05, 1.2),
      new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.3, metalness: 0.5 })
    );
    counter.position.set(0, 0.7, -2.1);

    const terminalScreen = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.9, 0.12),
      new THREE.MeshStandardMaterial({
        color: '#06B6D4',
        emissive: '#06B6D4',
        emissiveIntensity: 0.9,
      })
    );
    terminalScreen.position.set(0, 1.75, -2.2);

    const woodMat = new THREE.MeshStandardMaterial({ color: '#92400E', roughness: 0.65 });
    for (let s = -1; s <= 1; s++) {
      const stoolStem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.68, 8), frameMat);
      stoolStem.position.set(s * 1.45, 0.56, -1.05);
      const stoolSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.09, 12), woodMat);
      stoolSeat.position.set(s * 1.45, 0.92, -1.05);
      lounge.add(stoolStem, stoolSeat);
    }

    for (const tx of [-3.1, 3.1]) {
      const tLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.18, 0.78, 8), frameMat);
      tLeg.position.set(tx, 0.6, 1.3);
      const tTop = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.08, 16), woodMat);
      tTop.position.set(tx, 1.0, 1.3);
      const chair = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.55, 0.5), frameMat);
      chair.position.set(tx + (tx < 0 ? -0.9 : 0.9), 0.5, 1.3);
      lounge.add(tLeg, tTop, chair);
    }

    // Potted corner plant & glowing wall art frame
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.55, 10), woodMat);
    pot.position.set(-4.1, 0.5, -3.0);
    const ficus = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.55, 0),
      new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.8 })
    );
    ficus.position.set(-4.1, 1.15, -3.0);
    const wallArtFrame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.3, 0.08), frameMat);
    wallArtFrame.position.set(2.9, 2.6, -3.65);
    const wallArtCanvas = new THREE.Mesh(
      new THREE.BoxGeometry(1.95, 1.05, 0.09),
      new THREE.MeshStandardMaterial({ color: '#F59E0B', emissive: '#D97706', emissiveIntensity: 0.45 })
    );
    wallArtCanvas.position.set(2.9, 2.6, -3.63);

    const interiorLight = new THREE.PointLight(0xfde68a, 2.4, 14);
    interiorLight.position.set(0, 3.6, 0);
    this.interiorLights.push(interiorLight);

    lounge.add(
      floor,
      roof,
      backWall,
      leftGlass,
      rightGlass,
      canopy,
      canopyGlow,
      doorPanelL,
      doorPanelR,
      handleL,
      handleR,
      doormat,
      counter,
      terminalScreen,
      pot,
      ficus,
      wallArtFrame,
      wallArtCanvas,
      interiorLight
    );
    this.root.add(lounge);
    this.extraSolidMeshes.push(backWall, roof);

    this.interactiveProps.push({
      id: 'prop_lounge_terminal',
      label: 'NEXUS Lounge Terminal',
      position: new THREE.Vector3(-18, 1.5, 18),
      actionText: 'Press E to check in at NEXUS Lounge (+50 pts)',
      rewardScore: 50,
      usedAt: 0,
    });

    // Central Plaza Interactive Fountain at (18, 0, 18)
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
      label: 'Aether Plaza Fountain',
      position: new THREE.Vector3(18, 1.5, 18),
      actionText: 'Press E to activate Aether Fountain (+35 pts)',
      rewardScore: 35,
      usedAt: 0,
    });
  }

  private buildParkDetailsAndWaterBuoys(mode: GameCategory) {
    if (mode === 'Racing') return;

    // Street Micro-Props: Park Benches, Bollards, Fire Hydrants, Waste Bins
    const woodMat = new THREE.MeshStandardMaterial({ color: '#92400E', roughness: 0.72 });
    const metalMat = new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.78, roughness: 0.28 });
    const redMat = new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.42, metalness: 0.25 });

    const benchCoords: Array<[number, number, number]> = [
      [12, 18, 0],
      [24, 18, Math.PI],
      [-9, 25, Math.PI / 2],
      [18, -14, 0],
    ];
    for (const [bx, bz, rot] of benchCoords) {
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
    }

    // Safety Bollards & Waste Bins along avenue corners
    const bollardCoords: Array<[number, number]> = [
      [-10, 33], [-8, 33], [8, 33], [10, 33], [-10, -33], [10, -33],
    ];
    for (const [x, z] of bollardCoords) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.85, 10), metalMat);
      bollard.position.set(x, 0.42, z);
      this.root.add(bollard);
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

    // Deciduous Park Trees & Flowering Shrubs with wind sway
    const decMat = new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.78 });
    this.applyWindShader(decMat, 2.2, 0.1);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5C3A21', roughness: 0.9 });
    const treeCoords: Array<[number, number]> = [
      [25, 25], [10, 26], [-26, 26], [24, -22], [-25, -20],
    ];
    for (const [tx, tz] of treeCoords) {
      const tGroup = new THREE.Group();
      tGroup.position.set(tx, 0, tz);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 2.6, 8), trunkMat);
      trunk.position.y = 1.3;
      const lobe1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.45, 1), decMat);
      lobe1.position.set(0, 3.4, 0);
      const lobe2 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 1), decMat);
      lobe2.position.set(0.75, 3.0, 0.45);
      const lobe3 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), decMat);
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

    // Bobbing Harbor Buoys reacting on the water surface
    const waterBaseY = mode === 'Open World' ? -4.5 : -0.18;
    const buoyCoords: Array<[number, number]> = [
      [58, 56], [-58, 58], [62, -55],
    ];
    buoyCoords.forEach(([bx, bz], idx) => {
      const buoy = new THREE.Group();
      buoy.position.set(bx, waterBaseY, bz);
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

      buoy.add(hull, mast, beacon, rippleRing);
      this.root.add(buoy);
      this.waterBuoys.push({ group: buoy, baseY: waterBaseY, phase: idx * 2.1, rippleRing });
    });
  }

  private buildOutpostAndBridge() {
    // Timber & Stone Bridge spanning across (0, 0, -24)
    const bridge = new THREE.Group();
    bridge.position.set(0, 0, -24);
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.4, 5),
      new THREE.MeshStandardMaterial({ color: '#78350F', roughness: 0.85 })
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

  private buildPedestrians() {
    const jacketPalette = ['#06B6D4', '#F97316', '#A855F7', '#10B981', '#E2E8F0', '#F43F5E'];
    const configs: Array<{ axis: 'x' | 'z'; x: number; z: number; span: number }> = [
      { axis: 'x', x: 0, z: 32, span: 18 },
      { axis: 'x', x: 0, z: -32, span: 16 },
      { axis: 'z', x: 32, z: 0, span: 18 },
      { axis: 'z', x: -32, z: 0, span: 16 },
      { axis: 'x', x: -12, z: 14, span: 10 },
      { axis: 'z', x: 14, z: 10, span: 10 },
    ];

    configs.forEach((c, idx) => {
      const p = new THREE.Group();
      const torsoMat = new THREE.MeshStandardMaterial({
        color: jacketPalette[idx % jacketPalette.length],
        roughness: 0.65,
      });
      const skinMat = new THREE.MeshStandardMaterial({ color: '#E8B89A', roughness: 0.6 });
      const legMat = new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.75 });

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.68, 0.28), torsoMat);
      torso.position.y = 1.08;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), skinMat);
      head.position.y = 1.66;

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

      p.add(torso, head, leftLeg, rightLeg, leftArm, rightArm);
      this.root.add(p);
      this.pedestrians.push({
        group: p,
        leftLeg,
        rightLeg,
        leftArm,
        rightArm,
        axis: c.axis,
        baseX: c.x,
        baseZ: c.z,
        span: c.span,
        speed: 0.38 + (idx % 3) * 0.08,
        phase: idx * 1.4,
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

  public update(
    dt: number,
    elapsed: number,
    nightFactor: number,
    windStrength: number,
    playerPos?: THREE.Vector3
  ) {
    this.windUniforms.uTime.value = elapsed;
    this.windUniforms.uWindStrength.value = windStrength;
    if (playerPos) {
      this.windUniforms.uPlayerPos.value.copy(playerPos);
    }

    // Update Night Illumination on City Windows, Streetlights & Interior Lamps
    const windowGlow = THREE.MathUtils.lerp(0.08, 1.25, nightFactor);
    for (const m of this.nightWindowMats) {
      m.emissiveIntensity = windowGlow;
    }
    const bulbGlow = THREE.MathUtils.lerp(0.15, 1.45, nightFactor);
    for (const m of this.streetLampBulbMats) {
      m.emissiveIntensity = bulbGlow;
    }
    for (const l of this.interiorLights) {
      l.intensity = THREE.MathUtils.lerp(1.4, 4.2, nightFactor);
    }

    // Bobbing Water Buoys & Expanding Wake Rings
    for (const buoy of this.waterBuoys) {
      const wave = Math.sin(elapsed * 1.6 + buoy.phase);
      buoy.group.position.y = buoy.baseY + wave * (0.14 + windStrength * 0.12);
      buoy.group.rotation.z = Math.cos(elapsed * 1.3 + buoy.phase) * (0.08 + windStrength * 0.07);
      buoy.group.rotation.x = Math.sin(elapsed * 1.1 + buoy.phase) * 0.06;
      const rPulse = ((elapsed * 0.65 + buoy.phase) % 1);
      const rScale = 0.85 + rPulse * 1.35;
      buoy.rippleRing.scale.set(rScale, rScale, 1);
      (buoy.rippleRing.material as THREE.MeshBasicMaterial).opacity = (1 - rPulse) * 0.4;
    }

    // Update Autonomous Street Traffic
    for (const car of this.traffic) {
      car.progress += car.speed * dt;
      // Rounded square boulevard loop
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

    // Update Ambient Strolling Citizens
    for (const ped of this.pedestrians) {
      const t = elapsed * ped.speed + ped.phase;
      const offset = Math.sin(t) * ped.span;
      const dir = Math.cos(t) >= 0 ? 1 : -1;
      if (ped.axis === 'x') {
        ped.group.position.set(ped.baseX + offset, 0, ped.baseZ);
        ped.group.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        ped.group.position.set(ped.baseX, 0, ped.baseZ + offset);
        ped.group.rotation.y = dir > 0 ? 0 : Math.PI;
      }
      const stride = Math.sin(elapsed * 6.5 + ped.phase) * 0.55;
      ped.leftLeg.rotation.x = stride;
      ped.rightLeg.rotation.x = -stride;
      ped.leftArm.rotation.x = -stride * 0.7;
      ped.rightArm.rotation.x = stride * 0.7;
    }

    // Update Sky Birds with subtle wind drift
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

    // Update Fountain Water Spray
    if (this.fountainDrops) {
      const pos = this.fountainDrops.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] += dt * 1.8;
        if (arr[i + 1] > 3.2) {
          arr[i + 1] = 0.9;
        }
      }
      pos.needsUpdate = true;
    }
  }
}
