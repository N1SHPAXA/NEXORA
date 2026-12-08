import * as THREE from 'three';
import type { AvatarConfig } from '../types';
import {
  createShirtTexture,
  createContactShadowTexture,
  createFabricNormalMap,
} from './proceduralTextures';

export interface RiggedAvatar {
  group: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  accessoryGroup: THREE.Group;
  leftEyePupil: THREE.Mesh;
  rightEyePupil: THREE.Mesh;
  leftEyelid: THREE.Mesh;
  rightEyelid: THREE.Mesh;
  browL: THREE.Mesh;
  browR: THREE.Mesh;
  mouth: THREE.Mesh;
  clothMesh: THREE.Object3D | null;
  hairDynamicMesh: THREE.Object3D | null;
  blinkSeed: number;
  dispose: () => void;
}

export function buildAvatarMesh(
  config: AvatarConfig,
  maxAnisotropy = 4
): RiggedAvatar {
  const root = new THREE.Group();
  const textures: THREE.Texture[] = [];

  const fabricNormal = createFabricNormalMap(26);
  textures.push(fabricNormal);

  // Realistic skin shading with soft sheen & micro-roughness
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: config.skinTone,
    roughness: 0.52,
    metalness: 0.02,
    sheen: 0.28,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color('#FCA5A5'),
    clearcoat: 0.06,
    clearcoatRoughness: 0.7,
  });

  const shirtTex = createShirtTexture(config.shirtStyle, config.torsoColor, maxAnisotropy);
  textures.push(shirtTex);
  const torsoMat = new THREE.MeshPhysicalMaterial({
    map: shirtTex,
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: config.shirtStyle === 'cyber' ? 0.32 : 0.62,
    metalness: config.shirtStyle === 'cyber' ? 0.55 : 0.08,
    sheen: config.shirtStyle === 'hoodie' ? 0.45 : 0.15,
    sheenRoughness: 0.8,
  });

  const sleeveMat = new THREE.MeshStandardMaterial({
    color: config.torsoColor,
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.6,
    metalness: config.shirtStyle === 'cyber' ? 0.45 : 0.1,
  });

  const legsMat = new THREE.MeshStandardMaterial({
    color: config.legsColor,
    normalMap: fabricNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughness: 0.74,
    metalness: 0.06,
  });

  const shoeMat = new THREE.MeshStandardMaterial({
    color: config.shoeColor,
    roughness: 0.32,
    metalness: 0.28,
  });

  const hairMat = new THREE.MeshPhysicalMaterial({
    color: config.hairColor,
    roughness: config.hairStyle === 'crown' ? 0.18 : 0.38,
    metalness: config.hairStyle === 'crown' || config.hairStyle === 'visor' ? 0.82 : 0.12,
    clearcoat: config.hairStyle === 'crown' ? 0.9 : 0.25,
    clearcoatRoughness: 0.35,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: '#06B6D4',
    emissive: '#06B6D4',
    emissiveIntensity: 0.85,
    roughness: 0.2,
    metalness: 0.65,
  });

  // Grounded contact shadow disc at y=0.02
  const shadowTex = createContactShadowTexture();
  textures.push(shadowTex);
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.36, 1.36),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.68,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.02;
  root.add(shadowPlane);

  // Articulated Legs (pivot at hip y = 0.78)
  function createLeg(xOffset: number): THREE.Group {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOffset, 0.78, 0);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.135, 0.32, 6, 12), legsMat);
    thigh.position.y = -0.24;
    thigh.castShadow = true;
    legPivot.add(thigh);

    const kneePad = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.12, 0.26),
      new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.4, metalness: 0.4 })
    );
    kneePad.position.set(0, -0.38, 0.03);
    legPivot.add(kneePad);

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.22, 6, 12), legsMat);
    calf.position.y = -0.52;
    calf.castShadow = true;
    legPivot.add(calf);

    // Sculpted Boot with sole & toe cap
    const bootUpper = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.34), shoeMat);
    bootUpper.position.set(0, -0.69, 0.04);
    bootUpper.castShadow = true;
    const bootSole = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.05, 0.37),
      new THREE.MeshStandardMaterial({ color: '#090D16', roughness: 0.85, metalness: 0.1 })
    );
    bootSole.position.set(0, -0.755, 0.04);
    legPivot.add(bootUpper, bootSole);

    return legPivot;
  }

  const leftLeg = createLeg(-0.17);
  const rightLeg = createLeg(0.17);
  root.add(leftLeg, rightLeg);

  // Upper Body / Torso Group (for subtle breathing & sprint lean)
  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.78;
  root.add(torsoGroup);

  // Pelvis
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.18, 6, 12), legsMat);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.scale.set(0.65, 1.0, 0.68);
  pelvis.position.y = 0.05;
  pelvis.castShadow = true;
  torsoGroup.add(pelvis);

  // Sculpted Chest & Ribcage
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.72, 0.34), torsoMat);
  chest.position.y = 0.42;
  chest.castShadow = true;
  torsoGroup.add(chest);

  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.045, 8, 18),
    sleeveMat
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.77, 0);
  torsoGroup.add(collar);

  // Tactical Belt & Metallic Buckle
  const belt = new THREE.Mesh(
    new THREE.BoxGeometry(0.67, 0.1, 0.37),
    new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.35, metalness: 0.65 })
  );
  belt.position.y = 0.1;
  const buckle = new THREE.Mesh(
    new THREE.BoxGeometry(0.15, 0.11, 0.04),
    new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.2, metalness: 0.9 })
  );
  buckle.position.set(0, 0.1, 0.19);
  torsoGroup.add(belt, buckle);

  // Articulated Arms with Shoulder Pauldrons & Sculpted Hands
  function createArm(xOffset: number): THREE.Group {
    const armPivot = new THREE.Group();
    armPivot.position.set(xOffset, 0.71, 0);

    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), sleeveMat);
    shoulder.castShadow = true;
    armPivot.add(shoulder);

    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.28, 6, 10), sleeveMat);
    upperArm.position.y = -0.2;
    upperArm.castShadow = true;
    armPivot.add(upperArm);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.22, 6, 10), skinMat);
    forearm.position.y = -0.44;
    forearm.castShadow = true;
    armPivot.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 10), skinMat);
    hand.scale.set(0.95, 1.15, 0.75);
    hand.position.y = -0.59;
    hand.castShadow = true;
    armPivot.add(hand);

    return armPivot;
  }

  const leftArm = createArm(-0.44);
  const rightArm = createArm(0.44);
  torsoGroup.add(leftArm, rightArm);

  // Neck & Sculpted AAA Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.8, 0);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.115, 0.16, 12), skinMat);
  neck.position.y = 0.06;
  headGroup.add(neck);

  // Sculpted Cranium + Jawline
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.26, 20, 18), skinMat);
  cranium.scale.set(0.94, 1.08, 0.98);
  cranium.position.y = 0.34;
  cranium.castShadow = true;
  headGroup.add(cranium);

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.28), skinMat);
  jaw.position.set(0, 0.19, 0.05);
  headGroup.add(jaw);

  // Ears
  const earGeo = new THREE.SphereGeometry(0.055, 8, 8);
  const leftEar = new THREE.Mesh(earGeo, skinMat);
  leftEar.scale.set(0.5, 1.15, 0.75);
  leftEar.position.set(-0.245, 0.33, 0);
  const rightEar = new THREE.Mesh(earGeo, skinMat);
  rightEar.scale.set(0.5, 1.15, 0.75);
  rightEar.position.set(0.245, 0.33, 0);
  headGroup.add(leftEar, rightEar);

  // Nose bridge
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.09, 6), skinMat);
  nose.rotation.x = Math.PI * 0.42;
  nose.position.set(0, 0.31, 0.255);
  headGroup.add(nose);

  // Detailed Multi-Layer Eyes (Sclera + Iris/Pupil + Specular Catchlight + Eyelids for blinking)
  const scleraMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.15 });
  const pupilMat = new THREE.MeshPhysicalMaterial({
    color: '#0F172A',
    roughness: 0.05,
    clearcoat: 1.0,
  });
  const irisMat = new THREE.MeshStandardMaterial({
    color: '#0284C7',
    roughness: 0.25,
  });

  function buildEye(x: number): { pupil: THREE.Mesh; eyelid: THREE.Mesh } {
    const socket = new THREE.Group();
    socket.position.set(x, 0.36, 0.22);

    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), scleraMat);
    sclera.scale.set(1.05, 0.92, 0.55);
    socket.add(sclera);

    const iris = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.015, 12), irisMat);
    iris.rotation.x = Math.PI / 2;
    iris.position.set(0, 0, 0.022);
    socket.add(iris);

    const pupil = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.018, 10), pupilMat);
    pupil.rotation.x = Math.PI / 2;
    pupil.position.set(0, 0, 0.024);
    socket.add(pupil);

    const eyelid = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), skinMat);
    eyelid.scale.set(1.12, 1.0, 0.65);
    eyelid.position.set(0, 0.01, 0.005);
    eyelid.rotation.x = -0.85; // open by default
    socket.add(eyelid);

    headGroup.add(socket);
    return { pupil, eyelid };
  }

  const eyeL = buildEye(-0.088);
  const eyeR = buildEye(0.088);

  // Expressive Eyebrows & Subtle Mouth
  const browMat = new THREE.MeshStandardMaterial({ color: config.hairColor, roughness: 0.65 });
  const browL = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.022, 0.03), browMat);
  browL.position.set(-0.09, 0.43, 0.235);
  browL.rotation.z = 0.06;
  const browR = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.022, 0.03), browMat);
  browR.position.set(0.09, 0.43, 0.235);
  browR.rotation.z = -0.06;
  const mouth = new THREE.Mesh(
    new THREE.BoxGeometry(0.09, 0.016, 0.02),
    new THREE.MeshStandardMaterial({ color: '#7C2D12', roughness: 0.7 })
  );
  mouth.position.set(0, 0.21, 0.22);
  headGroup.add(browL, browR, mouth);

  // Sculpted Hairstyles with Multi-Strand Volume
  let hairDynamicMesh: THREE.Object3D | null = null;
  if (config.hairStyle === 'spiky') {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.275, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    cap.position.y = 0.36;
    cap.rotation.x = -0.15;
    headGroup.add(cap);
    for (let i = -2; i <= 2; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 6), hairMat);
      spike.position.set(i * 0.085, 0.58 - Math.abs(i) * 0.03, 0.05);
      spike.rotation.x = 0.25;
      spike.rotation.z = -i * 0.18;
      headGroup.add(spike);
    }
  } else if (config.hairStyle === 'bob') {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.285, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.65),
      hairMat
    );
    cap.position.y = 0.36;
    const curtainL = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 8), hairMat);
    curtainL.position.set(-0.22, 0.28, -0.04);
    const curtainR = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 8), hairMat);
    curtainR.position.set(0.22, 0.28, -0.04);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.3, 0.14), hairMat);
    back.position.set(0, 0.26, -0.2);
    headGroup.add(cap, curtainL, curtainR, back);
  } else if (config.hairStyle === 'mohawk') {
    for (let i = 0; i < 6; i++) {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.22, 5), hairMat);
      fin.position.set(0, 0.59 - i * 0.025, 0.14 - i * 0.075);
      fin.rotation.x = -i * 0.2;
      headGroup.add(fin);
    }
  } else if (config.hairStyle === 'visor') {
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), hairMat);
    helm.position.set(0, 0.36, 0);
    const visorStrip = new THREE.Mesh(new THREE.CylinderGeometry(0.265, 0.265, 0.1, 18, 1, true, -0.9, 1.8), accentMat);
    visorStrip.position.set(0, 0.36, 0.01);
    headGroup.add(helm, visorStrip);
  } else if (config.hairStyle === 'ponytail') {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.275, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    cap.position.y = 0.36;
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.42, -0.25);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.08, -0.14),
      new THREE.Vector3(0, -0.28, -0.18),
    ]);
    const tail = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.06, 8, false), hairMat);
    tailPivot.add(tail);
    headGroup.add(cap, tailPivot);
    hairDynamicMesh = tailPivot;
  } else if (config.hairStyle === 'crown') {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.24, 0.12, 8), hairMat);
    ring.position.y = 0.56;
    headGroup.add(ring);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 4), hairMat);
      tip.position.set(Math.cos(ang) * 0.22, 0.67, Math.sin(ang) * 0.22);
      headGroup.add(tip);
    }
  }

  torsoGroup.add(headGroup);

  // Back & Aura Accessories
  const accessoryGroup = new THREE.Group();
  accessoryGroup.position.set(0, 0.45, -0.22);
  let clothMesh: THREE.Object3D | null = null;

  if (config.accessory === 'backpack') {
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.48, 0.2),
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.52, metalness: 0.25 })
    );
    pack.castShadow = true;
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.22), accentMat);
    strap.position.y = 0.12;
    accessoryGroup.add(pack, strap);
  } else if (config.accessory === 'jetpack') {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.44, 0.2),
      new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.24, metalness: 0.88 })
    );
    const tL = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.105, 0.42, 12), accentMat);
    tL.position.set(-0.15, -0.05, -0.08);
    const tR = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.105, 0.42, 12), accentMat);
    tR.position.set(0.15, -0.05, -0.08);
    accessoryGroup.add(body, tL, tR);
  } else if (config.accessory === 'wings') {
    const wingMat = new THREE.MeshPhysicalMaterial({
      color: '#38BDF8',
      roughness: 0.16,
      metalness: 0.72,
      clearcoat: 1.0,
      emissive: '#0284C7',
      emissiveIntensity: 0.35,
    });
    const wingPivot = new THREE.Group();
    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.42, 0.05), wingMat);
    leftWing.position.set(-0.55, 0.18, -0.08);
    leftWing.rotation.z = 0.35;
    leftWing.rotation.y = 0.25;
    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.42, 0.05), wingMat);
    rightWing.position.set(0.55, 0.18, -0.08);
    rightWing.rotation.z = -0.35;
    rightWing.rotation.y = -0.25;
    wingPivot.add(leftWing, rightWing);
    accessoryGroup.add(wingPivot);
    clothMesh = wingPivot;
  } else if (config.accessory === 'cape') {
    const capePivot = new THREE.Group();
    capePivot.position.set(0, 0.26, 0.02);
    const cape = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.94, 0.035),
      new THREE.MeshPhysicalMaterial({
        color: '#DC2626',
        normalMap: fabricNormal,
        roughness: 0.78,
        sheen: 0.5,
      })
    );
    cape.position.set(0, -0.47, -0.03);
    capePivot.add(cape);
    accessoryGroup.add(capePivot);
    clothMesh = capePivot;
  } else if (config.accessory === 'halo') {
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.032, 10, 28),
      new THREE.MeshStandardMaterial({
        color: '#F59E0B',
        emissive: '#F59E0B',
        emissiveIntensity: 0.95,
        roughness: 0.15,
        metalness: 0.9,
      })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 1.05, 0.22);
    accessoryGroup.add(halo);
  }

  torsoGroup.add(accessoryGroup);

  return {
    group: root,
    torsoGroup,
    headGroup,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    accessoryGroup,
    leftEyePupil: eyeL.pupil,
    rightEyePupil: eyeR.pupil,
    leftEyelid: eyeL.eyelid,
    rightEyelid: eyeR.eyelid,
    browL,
    browR,
    mouth,
    clothMesh,
    hairDynamicMesh,
    blinkSeed: Math.random() * 10,
    dispose: () => {
      textures.forEach((t) => t.dispose());
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    },
  };
}

export type AvatarExpression = 'neutral' | 'happy' | 'focused' | 'bracing';

export interface AvatarAnimOptions {
  windStrength?: number;
  lookYaw?: number;
  lookPitch?: number;
  turnRate?: number;
  stopSettle?: number;
  horizSpeed?: number;
  stridePhase?: number;
  expression?: AvatarExpression;
}

export function setAvatarFirstPersonMode(avatar: RiggedAvatar, isFirstPerson: boolean) {
  avatar.headGroup.visible = !isFirstPerson;
  avatar.accessoryGroup.visible = !isFirstPerson;
}

export function animateAvatar(
  avatar: RiggedAvatar,
  state: 'idle' | 'walk' | 'run' | 'jump' | 'wave' | 'sit',
  time: number,
  dt: number,
  options: number | AvatarAnimOptions = 0.2
) {
  const opts: AvatarAnimOptions =
    typeof options === 'number' ? { windStrength: options } : options;
  const windStrength = opts.windStrength ?? 0.2;
  const lookYaw = THREE.MathUtils.clamp(opts.lookYaw ?? 0, -0.78, 0.78);
  const lookPitch = THREE.MathUtils.clamp(opts.lookPitch ?? 0, -0.35, 0.35);
  const turnRate = opts.turnRate ?? 0;
  const stopSettle = THREE.MathUtils.clamp(opts.stopSettle ?? 0, 0, 1);
  const horizSpeed = opts.horizSpeed;
  const stridePhase = opts.stridePhase;
  const expression = opts.expression ?? (state === 'run' ? 'focused' : state === 'wave' ? 'happy' : 'neutral');

  const damp = 1 - Math.exp(-14 * dt);
  const headDamp = 1 - Math.exp(-9.5 * dt);
  const eyeDamp = 1 - Math.exp(-20 * dt);

  let targetLArmX = 0;
  let targetRArmX = 0;
  let targetRArmZ = 0;
  let targetLLegX = 0;
  let targetRLegX = 0;
  let targetLegY = 0.78;
  let targetHeadY = lookYaw + Math.sin(time * 1.1 + avatar.blinkSeed) * 0.04;
  let targetHeadX = lookPitch;
  let targetTorsoPitch = 0;
  let targetTorsoRoll = THREE.MathUtils.clamp(-turnRate * 0.045, -0.16, 0.16);
  let targetTorsoBob = 0.78;
  let clothPitch = 0.1 + windStrength * 0.15 + Math.sin(time * 3.5) * 0.04;

  if (state === 'idle') {
    const settleArm = stopSettle * 0.16;
    const fidgetCycle = (time + avatar.blinkSeed) % 11.0;
    const isCheckingWrist = fidgetCycle > 8.6 && fidgetCycle < 10.4;
    const isRainBrace = windStrength > 0.65;

    targetLArmX = Math.sin(time * 2) * 0.05 + settleArm + (isRainBrace ? -0.25 : 0);
    targetRArmX = isCheckingWrist
      ? -0.82
      : -Math.sin(time * 2) * 0.05 - settleArm * 0.8 + (isRainBrace ? -0.25 : 0);
    targetRArmZ = isCheckingWrist ? 0.28 : 0;
    targetTorsoPitch = stopSettle * 0.085 + (isRainBrace ? 0.05 : 0);
    targetTorsoBob = 0.78 + Math.sin(time * 2.4) * 0.014 - stopSettle * 0.052;
    targetTorsoRoll *= 0.25;
    if (isCheckingWrist) {
      targetHeadX = Math.max(targetHeadX, 0.18);
      targetHeadY = -0.18;
    }
  } else if (state === 'sit') {
    targetLLegX = -1.42;
    targetRLegX = -1.42;
    targetLegY = 0.54;
    targetTorsoBob = 0.54 + Math.sin(time * 2.0) * 0.01;
    targetLArmX = -0.45 + Math.sin(time * 1.3) * 0.03;
    targetRArmX = -0.45 - Math.sin(time * 1.3) * 0.03;
    targetTorsoPitch = -0.05;
    targetTorsoRoll = 0;
  } else if (state === 'walk' || state === 'run') {
    const isRun = state === 'run';
    const phase = stridePhase !== undefined ? stridePhase : time * (isRun ? 13.5 : 8.5);
    const speedFactor =
      horizSpeed !== undefined
        ? THREE.MathUtils.clamp(horizSpeed / (isRun ? 11.5 : 6.5), 0.35, 1.15)
        : 1.0;
    const amp = (isRun ? 1.02 : 0.64) * speedFactor;
    const swing = Math.sin(phase) * amp;
    targetLLegX = swing;
    targetRLegX = -swing;
    targetLArmX = -swing * (isRun ? 1.0 : 0.82);
    targetRArmX = swing * (isRun ? 1.0 : 0.82);
    targetTorsoPitch = (isRun ? 0.14 : 0.05) * speedFactor;
    targetTorsoBob = 0.78 + Math.abs(Math.sin(phase)) * (isRun ? 0.052 : 0.03);
    clothPitch = (isRun ? 0.56 : 0.28) + Math.sin(phase) * 0.1 + windStrength * 0.18;
  } else if (state === 'jump') {
    targetLArmX = -2.35;
    targetRArmX = -2.35;
    targetLLegX = 0.45;
    targetRLegX = -0.35;
    targetTorsoPitch = -0.06;
    targetHeadX = lookPitch - 0.08;
    clothPitch = 0.65 + Math.sin(time * 10) * 0.1;
  } else if (state === 'wave') {
    targetRArmX = -2.65;
    targetRArmZ = Math.sin(time * 10) * 0.35 - 0.3;
    targetHeadY = lookYaw !== 0 ? lookYaw : 0.16;
  }

  avatar.leftArm.rotation.x += (targetLArmX - avatar.leftArm.rotation.x) * damp;
  avatar.rightArm.rotation.x += (targetRArmX - avatar.rightArm.rotation.x) * damp;
  avatar.rightArm.rotation.z += (targetRArmZ - avatar.rightArm.rotation.z) * damp;
  avatar.leftLeg.rotation.x += (targetLLegX - avatar.leftLeg.rotation.x) * damp;
  avatar.rightLeg.rotation.x += (targetRLegX - avatar.rightLeg.rotation.x) * damp;
  avatar.leftLeg.position.y += (targetLegY - avatar.leftLeg.position.y) * damp;
  avatar.rightLeg.position.y += (targetLegY - avatar.rightLeg.position.y) * damp;
  avatar.headGroup.rotation.y += (targetHeadY - avatar.headGroup.rotation.y) * headDamp;
  avatar.headGroup.rotation.x += (targetHeadX - avatar.headGroup.rotation.x) * headDamp;
  avatar.torsoGroup.rotation.x += (targetTorsoPitch - avatar.torsoGroup.rotation.x) * damp;
  avatar.torsoGroup.rotation.z += (targetTorsoRoll - avatar.torsoGroup.rotation.z) * damp;
  avatar.torsoGroup.position.y += (targetTorsoBob - avatar.torsoGroup.position.y) * damp;

  // Facial Expression Transitions (eyebrows & mouth subtle sculpting)
  let targetBrowTilt = 0.06;
  let targetBrowY = 0.43;
  let targetMouthScaleX = 1.0;
  let targetMouthScaleY = 1.0;
  if (expression === 'happy') {
    targetBrowTilt = -0.08;
    targetBrowY = 0.445;
    targetMouthScaleX = 1.32;
    targetMouthScaleY = 1.35;
  } else if (expression === 'focused') {
    targetBrowTilt = 0.2;
    targetBrowY = 0.422;
    targetMouthScaleX = 0.88;
  } else if (expression === 'bracing') {
    targetBrowTilt = 0.18;
    targetBrowY = 0.42;
    targetMouthScaleX = 0.78;
    targetMouthScaleY = 1.2;
  }
  avatar.browL.rotation.z += (targetBrowTilt - avatar.browL.rotation.z) * eyeDamp;
  avatar.browR.rotation.z += (-targetBrowTilt - avatar.browR.rotation.z) * eyeDamp;
  avatar.browL.position.y += (targetBrowY - avatar.browL.position.y) * eyeDamp;
  avatar.browR.position.y += (targetBrowY - avatar.browR.position.y) * eyeDamp;
  avatar.mouth.scale.x += (targetMouthScaleX - avatar.mouth.scale.x) * eyeDamp;
  avatar.mouth.scale.y += (targetMouthScaleY - avatar.mouth.scale.y) * eyeDamp;

  // Natural Periodic Blinking & Eye Gaze Leading Head Orientation
  const blinkCycle = (time + avatar.blinkSeed) % 4.2;
  const isBlinking = blinkCycle > 4.02;
  const targetLidRot = isBlinking ? 0.18 : -0.92;
  avatar.leftEyelid.rotation.x += (targetLidRot - avatar.leftEyelid.rotation.x) * 0.45;
  avatar.rightEyelid.rotation.x += (targetLidRot - avatar.rightEyelid.rotation.x) * 0.45;

  const targetGazeX = THREE.MathUtils.clamp(
    lookYaw * 0.024 + Math.sin(time * 0.7 + avatar.blinkSeed) * 0.005,
    -0.015,
    0.015
  );
  const targetGazeY = THREE.MathUtils.clamp(-lookPitch * 0.02, -0.01, 0.01);
  avatar.leftEyePupil.position.x += (targetGazeX - avatar.leftEyePupil.position.x) * eyeDamp;
  avatar.rightEyePupil.position.x += (targetGazeX - avatar.rightEyePupil.position.x) * eyeDamp;
  avatar.leftEyePupil.position.y += (targetGazeY - avatar.leftEyePupil.position.y) * eyeDamp;
  avatar.rightEyePupil.position.y += (targetGazeY - avatar.rightEyePupil.position.y) * eyeDamp;

  // Secondary Clothing / Ponytail Motion
  if (avatar.clothMesh) {
    avatar.clothMesh.rotation.x += (clothPitch - avatar.clothMesh.rotation.x) * damp;
  }
  if (avatar.hairDynamicMesh) {
    const hairSwing = clothPitch * 0.6;
    avatar.hairDynamicMesh.rotation.x += (hairSwing - avatar.hairDynamicMesh.rotation.x) * damp;
  }
}
