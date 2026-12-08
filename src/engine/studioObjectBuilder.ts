import * as THREE from 'three';
import type { StudioObject } from '../types';
import { createBuildingFacadeTexture } from './proceduralTextures';

export function createMaterialForStudioObject(obj: StudioObject): THREE.Material {
  const baseColor = new THREE.Color(obj.color || '#334155');
  if (obj.material === 'neon') {
    return new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: baseColor,
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.35,
    });
  }
  if (obj.material === 'metallic') {
    return new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: 0.26,
      metalness: 0.82,
    });
  }
  if (obj.material === 'glass') {
    return new THREE.MeshPhysicalMaterial({
      color: baseColor,
      roughness: 0.08,
      metalness: 0.12,
      transparent: true,
      opacity: 0.52,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
  }
  return new THREE.MeshStandardMaterial({
    color: baseColor,
    roughness: 0.72,
    metalness: 0.08,
  });
}

export function buildStudioObjectMesh(obj: StudioObject): THREE.Group {
  const group = new THREE.Group();
  group.position.set(obj.position[0], obj.position[1], obj.position[2]);
  group.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
  group.userData.studioId = obj.id;
  group.userData.studioObj = obj;

  const mat = createMaterialForStudioObject(obj);

  if (obj.type === 'tree') {
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.42, 2.4, 8),
      new THREE.MeshStandardMaterial({ color: '#4E3422', roughness: 0.9 })
    );
    trunk.position.y = 1.2;
    trunk.castShadow = true;
    const crown1 = new THREE.Mesh(new THREE.ConeGeometry(1.65, 2.6, 8), mat);
    crown1.position.y = 2.8;
    crown1.castShadow = true;
    const crown2 = new THREE.Mesh(new THREE.ConeGeometry(1.25, 2.2, 8), mat);
    crown2.position.y = 4.1;
    crown2.castShadow = true;
    const crown3 = new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.5, 8), mat);
    crown3.position.y = 5.2;
    crown3.castShadow = true;
    group.add(trunk, crown1, crown2, crown3);
    group.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    return group;
  }

  if (obj.type === 'crystal') {
    const shard1 = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), mat);
    shard1.scale.set(0.8, 1.55, 0.8);
    shard1.position.y = 1.05;
    shard1.castShadow = true;
    const shard2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), mat);
    shard2.position.set(0.45, 0.55, 0.2);
    shard2.rotation.z = -0.4;
    const shard3 = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), mat);
    shard3.position.set(-0.42, 0.4, -0.25);
    shard3.rotation.z = 0.45;
    group.add(shard1, shard2, shard3);
    group.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    return group;
  }

  if (obj.type === 'lamp') {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.28, 0.4, 10),
      new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.85, roughness: 0.25 })
    );
    base.position.y = 0.2;
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.13, 3.8, 10),
      new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.85, roughness: 0.28 })
    );
    post.position.y = 2.0;
    post.castShadow = true;
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.12, 0.14),
      new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.85, roughness: 0.28 })
    );
    arm.position.set(0.45, 3.85, 0);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 12), mat);
    bulb.position.set(0.85, 3.7, 0);
    group.add(base, post, arm, bulb);
    group.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    return group;
  }

  if (obj.type === 'ramp') {
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(0.5, 0.5);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
    geo.translate(0, 0, -0.5);
    geo.rotateY(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return group;
  }

  if (obj.type === 'pillar') {
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(1.25, 0.12, 1.25),
      new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.75, roughness: 0.3 })
    );
    plinth.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    plinth.position.y = -obj.scale[1] * 0.44;
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.54, 1, 16), mat);
    mesh.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(plinth, mesh);
    return group;
  }

  if (obj.type === 'building') {
    const facade = createBuildingFacadeTexture(obj.color || '#1E293B', true);
    const buildingMat =
      obj.material === 'glass'
        ? new THREE.MeshPhysicalMaterial({
            color: obj.color || '#0EA5E9',
            map: facade.map,
            emissive: '#FFFFFF',
            emissiveMap: facade.emissiveMap,
            emissiveIntensity: 0.45,
            roughness: 0.12,
            metalness: 0.45,
            clearcoat: 1.0,
          })
        : new THREE.MeshStandardMaterial({
            color: '#FFFFFF',
            map: facade.map,
            emissive: '#FFFFFF',
            emissiveMap: facade.emissiveMap,
            emissiveIntensity: 0.35,
            roughness: 0.48,
            metalness: 0.3,
          });
    buildingMat.userData.isFacadeNight = true;

    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), buildingMat);
    body.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    body.castShadow = true;
    body.receiveShadow = true;

    const roofParapet = new THREE.Mesh(
      new THREE.BoxGeometry(1.03, 0.08, 1.03),
      new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.8, roughness: 0.25 })
    );
    roofParapet.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    roofParapet.position.y = obj.scale[1] * 0.48;

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(1.04, 0.04, 1.04),
      new THREE.MeshStandardMaterial({
        color: '#0EA5E9',
        emissive: '#0EA5E9',
        emissiveIntensity: 0.65,
        roughness: 0.25,
      })
    );
    trim.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    trim.position.y = obj.scale[1] * 0.41;

    group.add(body, roofParapet, trim);
    return group;
  }

  if (obj.type === 'goal') {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(obj.scale[0], Math.min(obj.scale[1], 1), obj.scale[2]),
      mat
    );
    base.receiveShadow = true;
    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(Math.min(obj.scale[0], 4) * 0.55, 0.18, 12, 32),
      new THREE.MeshStandardMaterial({
        color: '#F59E0B',
        emissive: '#F59E0B',
        emissiveIntensity: 0.95,
        roughness: 0.2,
      })
    );
    arch.position.y = 2.4;
    group.add(base, arch);
    return group;
  }

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  if (obj.type === 'checkpoint') {
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 2.2, 12),
      new THREE.MeshStandardMaterial({
        color: '#10B981',
        emissive: '#10B981',
        emissiveIntensity: 0.9,
      })
    );
    beacon.position.y = obj.scale[1] * 0.5 + 1.1;
    group.add(beacon);
  }

  return group;
}
