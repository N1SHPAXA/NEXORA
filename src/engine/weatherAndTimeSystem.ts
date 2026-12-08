import * as THREE from 'three';
import type { NexusRendererContext } from './rendererSetup';
import { nexusSfx } from './soundEffects';

export type WeatherMode =
  | 'clear'
  | 'overcast'
  | 'fog'
  | 'rain'
  | 'heavy_rain'
  | 'thunderstorm'
  | 'snow';

export interface EnvironmentState {
  timeOfDay: number; // 0..24 hours
  weather: WeatherMode;
  wetness: number; // 0..1 surface wetness & puddles
  nightFactor: number; // 0..1 darkness factor for street/window lights
  windStrength: number; // 0..1
  tractionMultiplier: number; // 1.0 dry, <1.0 wet asphalt
  targetExposure: number;
  lightningFlash: number;
  rainMistIntensity: number; // 0..1 window/lens mist during storms
}

const WEATHER_ORDER: WeatherMode[] = [
  'clear',
  'overcast',
  'rain',
  'thunderstorm',
  'fog',
  'clear',
];

export class WeatherAndTimeController {
  private ctx: NexusRendererContext;
  private groundMaterial: THREE.MeshStandardMaterial | null = null;
  private puddleMeshes: THREE.Mesh[] = [];
  private splashMesh: THREE.InstancedMesh | null = null;
  private splashStates: Array<{ x: number; z: number; age: number; maxAge: number }> = [];
  private precipPoints: THREE.Points | null = null;
  private precipVelocities: Float32Array;
  private precipCount: number;
  private autoTimeCycle = true;
  private autoWeatherCycle = true;
  private timeSpeed = 0.08; // ~1 full day every 5 minutes real-time
  private weatherTimer = 0;
  private lightningCooldown = 6;
  private baseFogDensity: number;
  private baseGroundRoughness = 0.85;
  private isSnowMode = false;

  public state: EnvironmentState;

  // Reusable color & transform helpers (Zero GC)
  private _zenithDay = new THREE.Color('#1D4ED8');
  private _zenithDusk = new THREE.Color('#1E1B4B');
  private _zenithNight = new THREE.Color('#050812');
  private _horizonDay = new THREE.Color('#7DD3FC');
  private _horizonDusk = new THREE.Color('#F97316');
  private _horizonNight = new THREE.Color('#0F172A');
  private _stormTint = new THREE.Color('#334155');
  private _sunDay = new THREE.Color('#FFFBEB');
  private _sunDusk = new THREE.Color('#FB923C');
  private _moonCol = new THREE.Color('#93C5FD');
  private _tmpZenith = new THREE.Color();
  private _tmpHorizon = new THREE.Color();
  private _tmpSun = new THREE.Color();
  private _splashDummy = new THREE.Object3D();

  constructor(
    ctx: NexusRendererContext,
    initialHour: number,
    initialWeather: WeatherMode,
    baseFogDensity: number,
    groundMaterial: THREE.MeshStandardMaterial | null
  ) {
    this.ctx = ctx;
    this.baseFogDensity = Math.max(baseFogDensity, 0.004);
    this.groundMaterial = groundMaterial;
    if (groundMaterial) {
      this.baseGroundRoughness = groundMaterial.roughness;
    }

    this.state = {
      timeOfDay: initialHour,
      weather: initialWeather,
      wetness: initialWeather.includes('rain') || initialWeather === 'thunderstorm' ? 0.85 : 0,
      nightFactor: 0,
      windStrength: 0.25,
      tractionMultiplier: 1.0,
      targetExposure: 1.12,
      lightningFlash: 0,
      rainMistIntensity: 0,
    };

    // Precipitation particle system (rain streaks or snow flakes)
    this.precipCount = ctx.isSoftwareGl ? 180 : 1200;
    const positions = new Float32Array(this.precipCount * 3);
    this.precipVelocities = new Float32Array(this.precipCount);
    for (let i = 0; i < this.precipCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 60;
      positions[i * 3 + 1] = Math.random() * 28;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 60;
      this.precipVelocities[i] = 16 + Math.random() * 10;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#BAE6FD',
      size: 0.22,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.precipPoints = new THREE.Points(geo, mat);
    this.precipPoints.frustumCulled = false;
    this.ctx.scene.add(this.precipPoints);

    // Spawn reflective ground puddles for rain accumulation
    if (groundMaterial) {
      const puddleMat = new THREE.MeshPhysicalMaterial({
        color: '#0F172A',
        roughness: 0.03,
        metalness: 0.45,
        clearcoat: 1.0,
        clearcoatRoughness: 0.02,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      const puddleCoords: [number, number, number][] = [
        [-6, 7, 2.4],
        [8, 12, 3.1],
        [-14, -4, 2.8],
        [15, -12, 3.6],
        [3, -18, 2.2],
        [-22, 16, 3.3],
      ];

      for (const [px, pz, rad] of puddleCoords) {
        const mesh = new THREE.Mesh(new THREE.CircleGeometry(rad, 18), puddleMat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(px, 0.025, pz);
        this.ctx.scene.add(mesh);
        this.puddleMeshes.push(mesh);
      }

      // Surface raindrop splash rings pool
      const splashCount = ctx.isSoftwareGl ? 14 : 44;
      const splashGeo = new THREE.RingGeometry(0.08, 0.14, 12);
      splashGeo.rotateX(-Math.PI / 2);
      const splashMat = new THREE.MeshBasicMaterial({
        color: '#BAE6FD',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      this.splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, splashCount);
      this.splashMesh.frustumCulled = false;
      this.splashMesh.visible = false;
      for (let i = 0; i < splashCount; i++) {
        this.splashStates.push({
          x: (Math.random() - 0.5) * 32,
          z: (Math.random() - 0.5) * 32,
          age: Math.random() * 0.45,
          maxAge: 0.35 + Math.random() * 0.25,
        });
        this._splashDummy.position.set(0, -10, 0);
        this._splashDummy.scale.setScalar(0.01);
        this._splashDummy.updateMatrix();
        this.splashMesh.setMatrixAt(i, this._splashDummy.matrix);
      }
      this.splashMesh.instanceMatrix.needsUpdate = true;
      this.ctx.scene.add(this.splashMesh);
    }

    this.applyAtmosphere(0, new THREE.Vector3());
  }

  public setTimeOfDay(hour: number, lockAuto = true) {
    this.state.timeOfDay = ((hour % 24) + 24) % 24;
    if (lockAuto) this.autoTimeCycle = false;
  }

  public setAutoTimeCycle(enabled: boolean) {
    this.autoTimeCycle = enabled;
  }

  public syncServerAtmosphere(weather: WeatherMode, hour: number, timeLocked: boolean) {
    this.setWeather(weather, true);
    this.state.timeOfDay = ((hour % 24) + 24) % 24;
    this.autoTimeCycle = !timeLocked;
  }

  public setWeather(mode: WeatherMode, lockAuto = true) {
    this.state.weather = mode;
    if (lockAuto) this.autoWeatherCycle = false;
    this.isSnowMode = mode === 'snow';
    if (this.precipPoints) {
      const mat = this.precipPoints.material as THREE.PointsMaterial;
      mat.color.set(this.isSnowMode ? '#F8FAFC' : '#BAE6FD');
      mat.size = this.isSnowMode ? 0.34 : mode === 'heavy_rain' || mode === 'thunderstorm' ? 0.28 : 0.2;
    }
  }

  public update(dt: number, elapsed: number, focusPos: THREE.Vector3) {
    if (this.autoTimeCycle) {
      this.state.timeOfDay = (this.state.timeOfDay + this.timeSpeed * dt) % 24;
    }

    if (this.autoWeatherCycle) {
      this.weatherTimer += dt;
      if (this.weatherTimer > 48) {
        this.weatherTimer = 0;
        const idx = (WEATHER_ORDER.indexOf(this.state.weather) + 1) % WEATHER_ORDER.length;
        this.setWeather(WEATHER_ORDER[idx], false);
      }
    }

    this.applyAtmosphere(dt, focusPos, elapsed);
  }

  private applyAtmosphere(dt: number, focusPos: THREE.Vector3, elapsed = 0) {
    const h = this.state.timeOfDay;
    // Astronomical solar angle: 6h = sunrise (0 rad), 12h = zenith (PI/2), 18h = sunset (PI)
    const solarAngle = ((h - 6) / 24) * Math.PI * 2;
    const sunY = Math.sin(solarAngle);
    const sunX = Math.cos(solarAngle) * 0.85;
    const sunZ = 0.42;

    const sunDir = this.ctx.skyUniforms.uSunDir.value;
    sunDir.set(sunX, sunY, sunZ).normalize();
    this.ctx.skyUniforms.uMoonDir.value.copy(sunDir).negate();
    this.ctx.skyUniforms.uTime.value = elapsed;

    // Elevation curves
    const daylight = THREE.MathUtils.smoothstep(sunY, -0.15, 0.35);
    const duskFactor = Math.exp(-Math.pow((sunY - 0.04) / 0.16, 2));
    const nightFactor = 1 - daylight;
    this.state.nightFactor = nightFactor;

    const w = this.state.weather;
    const isRaining = w === 'rain' || w === 'heavy_rain' || w === 'thunderstorm';
    const isHeavy = w === 'heavy_rain' || w === 'thunderstorm';

    const targetWetness = isRaining ? (isHeavy ? 1.0 : 0.72) : w === 'overcast' ? 0.15 : 0.0;
    this.state.wetness += (targetWetness - this.state.wetness) * (1 - Math.exp((isRaining ? -0.35 : -0.12) * dt));
    this.state.tractionMultiplier = 1.0 - this.state.wetness * 0.24;

    const targetMist = isHeavy ? 0.75 : w === 'rain' ? 0.42 : w === 'fog' ? 0.32 : 0.0;
    this.state.rainMistIntensity += (targetMist - this.state.rainMistIntensity) * (1 - Math.exp(-1.8 * dt));

    const gustVariance =
      Math.sin(elapsed * 0.43) * 0.12 + Math.cos(elapsed * 1.17) * 0.07;
    const baseWind =
      w === 'thunderstorm' ? 0.88 : w === 'heavy_rain' ? 0.72 : w === 'rain' || w === 'snow' ? 0.48 : 0.22;
    const targetWind = THREE.MathUtils.clamp(baseWind + gustVariance, 0.08, 1.0);
    this.state.windStrength += (targetWind - this.state.windStrength) * (1 - Math.exp(-2 * dt));

    const stormDark =
      w === 'thunderstorm' ? 0.78 : w === 'heavy_rain' ? 0.62 : w === 'rain' ? 0.45 : w === 'overcast' ? 0.32 : 0.0;
    const cloudCover =
      w === 'clear' ? 0.28 : w === 'fog' ? 0.55 : w === 'overcast' ? 0.78 : 0.94;

    this.ctx.skyUniforms.uCloudCover.value = cloudCover;
    this.ctx.skyUniforms.uStormDarkness.value = stormDark;
    this.ctx.skyUniforms.uStarVisibility.value = THREE.MathUtils.clamp(nightFactor * 1.15, 0, 1);

    // Sky colors
    this._tmpZenith.copy(this._zenithNight).lerp(this._zenithDay, daylight);
    this._tmpZenith.lerp(this._zenithDusk, duskFactor * 0.65);
    this._tmpZenith.lerp(this._stormTint, stormDark * 0.55);

    this._tmpHorizon.copy(this._horizonNight).lerp(this._horizonDay, daylight);
    this._tmpHorizon.lerp(this._horizonDusk, duskFactor * 0.78);
    this._tmpHorizon.lerp(this._stormTint, stormDark * 0.65);

    this.ctx.skyUniforms.uZenith.value.copy(this._tmpZenith);
    this.ctx.skyUniforms.uHorizon.value.copy(this._tmpHorizon);

    // Sun / Moon directional key light
    this._tmpSun.copy(this._sunDay).lerp(this._sunDusk, duskFactor * 0.88);
    this.ctx.skyUniforms.uSunColor.value.copy(this._tmpSun);

    // Lightning flashes during thunderstorm with directional thunder audio
    if (w === 'thunderstorm') {
      this.lightningCooldown -= dt;
      if (this.lightningCooldown <= 0) {
        this.lightningCooldown = 5 + Math.random() * 9;
        this.state.lightningFlash = 1.0;
        nexusSfx.playThunder((Math.random() - 0.5) * 1.4);
      }
    }
    this.state.lightningFlash = Math.max(0, this.state.lightningFlash - dt * 3.4);

    if (sunY >= -0.05) {
      this.ctx.keyLight.position.copy(sunDir).multiplyScalar(65);
      this.ctx.keyLight.color.copy(this._tmpSun);
      this.ctx.keyLight.intensity =
        (0.45 + daylight * 1.35) * (1 - stormDark * 0.45) + this.state.lightningFlash * 3.2;
    } else {
      // Moon illumination at night
      const moonDir = this.ctx.skyUniforms.uMoonDir.value;
      this.ctx.keyLight.position.copy(moonDir).multiplyScalar(65);
      this.ctx.keyLight.color.copy(this._moonCol);
      this.ctx.keyLight.intensity = 0.58 + this.state.lightningFlash * 3.4;
    }

    // Hemisphere sky/ground contrast
    this.ctx.hemiLight.color.copy(this._tmpHorizon).lerp(new THREE.Color('#FFFFFF'), 0.25);
    this.ctx.hemiLight.groundColor.set(nightFactor > 0.5 ? '#0B1120' : '#1E293B');
    this.ctx.hemiLight.intensity = 0.48 + daylight * 0.5 + this.state.lightningFlash * 0.9;

    // Dynamic Fog density & horizon match
    if (this.ctx.scene.fog instanceof THREE.FogExp2) {
      this.ctx.scene.fog.color.copy(this._tmpHorizon);
      const weatherFogBoost =
        w === 'fog' ? 0.022 : w === 'heavy_rain' || w === 'thunderstorm' ? 0.012 : w === 'rain' ? 0.006 : 0;
      this.ctx.scene.fog.density = this.baseFogDensity + weatherFogBoost;
    }
    if (this.ctx.scene.background instanceof THREE.Color) {
      this.ctx.scene.background.copy(this._tmpHorizon);
    }

    // Wet Ground Roughness & Puddle Visibility
    if (this.groundMaterial) {
      this.groundMaterial.roughness = THREE.MathUtils.lerp(
        this.baseGroundRoughness,
        0.16,
        this.state.wetness
      );
      this.groundMaterial.metalness = THREE.MathUtils.lerp(0.05, 0.28, this.state.wetness);
    }
    if (this.puddleMeshes.length > 0) {
      const puddleMat = this.puddleMeshes[0].material as THREE.MeshPhysicalMaterial;
      puddleMat.opacity = this.state.wetness * 0.82;
    }

    // Precipitation particle fall
    if (this.precipPoints) {
      const mat = this.precipPoints.material as THREE.PointsMaterial;
      const targetOp =
        w === 'heavy_rain' || w === 'thunderstorm'
          ? 0.72
          : w === 'rain'
            ? 0.48
            : w === 'snow'
              ? 0.75
              : 0;
      mat.opacity += (targetOp - mat.opacity) * (1 - Math.exp(-3 * dt));

      if (mat.opacity > 0.02) {
        this.precipPoints.visible = true;
        const posAttr = this.precipPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const fallMul = this.isSnowMode ? 0.16 : isHeavy ? 1.45 : 1.0;
        const windX = this.state.windStrength * (this.isSnowMode ? 2.4 : 4.2);

        for (let i = 0; i < this.precipCount; i++) {
          const ix = i * 3;
          arr[ix] += windX * dt;
          arr[ix + 1] -= this.precipVelocities[i] * fallMul * dt;
          if (this.isSnowMode) {
            arr[ix + 2] += Math.sin(elapsed * 1.5 + i) * 0.6 * dt;
          }

          if (arr[ix + 1] < 0) {
            arr[ix] = focusPos.x + (Math.random() - 0.5) * 60;
            arr[ix + 1] = 24 + Math.random() * 8;
            arr[ix + 2] = focusPos.z + (Math.random() - 0.5) * 60;
          }
        }
        posAttr.needsUpdate = true;
      } else {
        this.precipPoints.visible = false;
      }
    }

    // Surface raindrop splash ripples
    if (this.splashMesh) {
      if (isRaining) {
        this.splashMesh.visible = true;
        const splashMat = this.splashMesh.material as THREE.MeshBasicMaterial;
        splashMat.opacity = isHeavy ? 0.52 : 0.34;
        const speedMul = isHeavy ? 1.45 : 1.0;
        for (let i = 0; i < this.splashStates.length; i++) {
          const sp = this.splashStates[i];
          sp.age += dt * speedMul;
          if (sp.age >= sp.maxAge) {
            sp.age = 0;
            sp.maxAge = 0.32 + Math.random() * 0.28;
            sp.x = focusPos.x + (Math.random() - 0.5) * 34;
            sp.z = focusPos.z + (Math.random() - 0.5) * 34;
          }
          const t = sp.age / sp.maxAge;
          const ringScale = 0.35 + t * (isHeavy ? 1.9 : 1.45);
          this._splashDummy.position.set(sp.x, 0.032, sp.z);
          this._splashDummy.scale.set(ringScale, 1, ringScale);
          this._splashDummy.updateMatrix();
          this.splashMesh.setMatrixAt(i, this._splashDummy.matrix);
        }
        this.splashMesh.instanceMatrix.needsUpdate = true;
      } else {
        this.splashMesh.visible = false;
      }
    }

    // Rain & wind audio ambience
    nexusSfx.setRainAmbience(isRaining ? (isHeavy ? 1.0 : 0.6) : 0, this.state.windStrength);

    // Dynamic Exposure Adaptation
    this.state.targetExposure =
      0.92 + daylight * 0.25 - stormDark * 0.12 + this.state.lightningFlash * 0.45;
  }

  public dispose() {
    nexusSfx.stopAmbience();
    if (this.precipPoints) {
      this.precipPoints.geometry.dispose();
      (this.precipPoints.material as THREE.Material).dispose();
    }
    if (this.splashMesh) {
      this.splashMesh.geometry.dispose();
      (this.splashMesh.material as THREE.Material).dispose();
    }
  }
}
