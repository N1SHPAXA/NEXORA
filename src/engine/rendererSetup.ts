import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export interface SkyDomeUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uZenith: THREE.IUniform<THREE.Color>;
  uHorizon: THREE.IUniform<THREE.Color>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uMoonDir: THREE.IUniform<THREE.Vector3>;
  uTime: THREE.IUniform<number>;
  uCloudCover: THREE.IUniform<number>;
  uStarVisibility: THREE.IUniform<number>;
  uStormDarkness: THREE.IUniform<number>;
}

export interface PostProcessState {
  motionBlur: number;
  vignette: number;
  dofAmount: number;
  targetExposure: number;
  bloomStrength: number;
}

export interface NexusRendererContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  isSoftwareGl: boolean;
  keyLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  skyDome: THREE.Mesh;
  skyUniforms: SkyDomeUniforms;
  envTexture: THREE.Texture;
  setQuality: (mode: 'auto' | 'high' | 'performance') => void;
  setSize: (width: number, height: number, camera: THREE.PerspectiveCamera) => void;
  renderFrame: (camera: THREE.Camera, fx?: Partial<PostProcessState>, dt?: number) => void;
  afterDraw: (cb: () => void) => number;
  dispose: () => void;
}

const CinematicPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.28 },
    uMotionBlur: { value: 0.0 },
    uDofAmount: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uMotionBlur;
    uniform float uDofAmount;
    uniform vec2 uResolution;
    varying vec2 vUv;

    void main() {
      vec2 center = vec2(0.5, 0.5);
      vec2 dir = vUv - center;
      float dist = length(dir);

      vec4 col = texture2D(tDiffuse, vUv);

      // Speed-based radial motion blur + edge DOF tilt
      float blurAmount = uMotionBlur * dist * 0.014 + uDofAmount * smoothstep(0.22, 0.72, dist) * 0.0045;
      if (blurAmount > 0.0002) {
        vec2 stepVec = normalize(dir + vec2(0.0001)) * blurAmount;
        vec4 acc = col;
        acc += texture2D(tDiffuse, vUv - stepVec * 0.5);
        acc += texture2D(tDiffuse, vUv - stepVec);
        acc += texture2D(tDiffuse, vUv + stepVec * 0.5);
        col = acc * 0.25;
      }

      // Subtle cinematic vignette & micro-contrast
      float vig = smoothstep(0.95, 0.25, dist * (0.9 + uVignette * 0.5));
      col.rgb *= mix(1.0 - uVignette * 0.45, 1.0, vig);

      gl_FragColor = col;
    }
  `,
};

function createAtmosphericSkyDome(
  skyColorHex: string,
  fogColorHex: string
): { mesh: THREE.Mesh; uniforms: SkyDomeUniforms } {
  const zenith = new THREE.Color(skyColorHex).multiplyScalar(0.8);
  const horizon = new THREE.Color(fogColorHex).lerp(new THREE.Color('#38BDF8'), 0.16);

  const uniforms: SkyDomeUniforms = {
    uZenith: { value: zenith },
    uHorizon: { value: horizon },
    uSunColor: { value: new THREE.Color('#FDE68A') },
    uSunDir: { value: new THREE.Vector3(0.55, 0.52, 0.45).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.55, -0.52, -0.45).normalize() },
    uTime: { value: 0 },
    uCloudCover: { value: 0.38 },
    uStarVisibility: { value: 0.2 },
    uStormDarkness: { value: 0.0 },
  };

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform float uTime;
      uniform float uCloudCover;
      uniform float uStarVisibility;
      uniform float uStormDarkness;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise(p);
          p *= 2.05;
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);
        float skyCurve = pow(elev, 0.52);

        // Rayleigh base gradient
        vec3 sky = mix(uHorizon, uZenith, skyCurve);

        // Mie forward scattering around sun + solar disc
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float sunDisc = smoothstep(0.9982, 0.9994, sunDot);
        sky += uSunColor * pow(sunDot, 12.0) * 0.24 * (1.0 - uStormDarkness * 0.7);
        sky += uSunColor * pow(sunDot, 72.0) * 0.55 * (1.0 - uStormDarkness * 0.85);
        sky += uSunColor * sunDisc * 2.2 * (1.0 - uStormDarkness * 0.9);

        // Moon glow & disc
        float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
        float moonDisc = smoothstep(0.9988, 0.9995, moonDot);
        sky += vec3(0.65, 0.78, 1.0) * pow(moonDot, 48.0) * 0.25 * uStarVisibility;
        sky += vec3(0.9, 0.95, 1.0) * moonDisc * 1.15 * uStarVisibility * (1.0 - uCloudCover * 0.7);

        // Crisp twinkling night stars
        if (uStarVisibility > 0.02 && dir.y > 0.04) {
          vec2 starUv = dir.xz / (dir.y + 0.35) * 38.0;
          float s = hash21(floor(starUv));
          float twinkle = 0.7 + 0.3 * sin(uTime * 2.5 + s * 40.0);
          float star = step(0.992, s) * twinkle * smoothstep(0.04, 0.28, dir.y);
          sky += vec3(0.85, 0.92, 1.0) * star * uStarVisibility * (1.0 - uCloudCover * 0.85);
        }

        // Volumetric-feel drifting FBM cloud layer
        if (dir.y > 0.015 && uCloudCover > 0.02) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.65 + vec2(uTime * 0.015, uTime * 0.008);
          float c = fbm(cloudUv);
          float density = smoothstep(1.0 - uCloudCover * 0.78, 0.92, c) * smoothstep(0.015, 0.22, dir.y);
          vec3 cloudBright = mix(vec3(0.85, 0.9, 0.98), uSunColor * 1.1, pow(sunDot, 4.0) * 0.6);
          vec3 cloudDark = mix(uHorizon * 0.55, vec3(0.12, 0.16, 0.22), uStormDarkness);
          vec3 cloudCol = mix(cloudDark, cloudBright, clamp(0.35 + dir.y * 0.65 - uStormDarkness * 0.45, 0.08, 1.0));
          sky = mix(sky, cloudCol, density * 0.82);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(320, 28, 18), mat);
  mesh.renderOrder = -1;
  return { mesh, uniforms };
}

export function createNexusRenderer(
  container: HTMLElement,
  options?: { skyColor?: string; fogColor?: string; fogDensity?: number }
): NexusRendererContext {
  const isSoftwareGl = detectSoftwareWebGL();
  const width = Math.max(container.clientWidth, 320);
  const height = Math.max(container.clientHeight, 240);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const skyHex = options?.skyColor || '#0F172A';
  const fogHex = options?.fogColor || skyHex;
  scene.background = new THREE.Color(skyHex);
  if ((options?.fogDensity ?? 0.008) > 0) {
    scene.fog = new THREE.FogExp2(
      new THREE.Color(fogHex).getHex(),
      options?.fogDensity ?? 0.008
    );
  }

  const { mesh: skyDome, uniforms: skyUniforms } = createAtmosphericSkyDome(skyHex, fogHex);
  scene.add(skyDome);

  // Studio Environment Map (PMREM RoomEnvironment) on every device for PBR metals/glass
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;
  roomEnv.dispose();
  pmremGenerator.dispose();

  // Balanced 3-point atmospheric lighting rig
  const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.8);
  hemiLight.position.set(0, 60, 0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.52);
  keyLight.position.set(32, 46, 26);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 175;
  const d = 62;
  keyLight.shadow.camera.left = -d;
  keyLight.shadow.camera.right = d;
  keyLight.shadow.camera.top = d;
  keyLight.shadow.camera.bottom = -d;
  keyLight.shadow.bias = -0.00045;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
  rimLight.position.set(-28, 22, -34);
  scene.add(rimLight);

  // HDR Post-Processing Composer (Hardware GPU only; bypassed cleanly on software WebGL)
  let composer: EffectComposer | null = null;
  let renderPass: RenderPass | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let cinemaPass: ShaderPass | null = null;
  let postProcessingActive = !isSoftwareGl;

  if (!isSoftwareGl) {
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    composer = new EffectComposer(renderer, rt);
    renderPass = new RenderPass(scene, new THREE.PerspectiveCamera());
    composer.addPass(renderPass);

    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.floor(width * 0.5), Math.floor(height * 0.5)),
      0.34,
      0.42,
      0.88
    );
    composer.addPass(bloomPass);

    cinemaPass = new ShaderPass(CinematicPostShader);
    cinemaPass.material.uniforms.uResolution.value.set(width, height);
    composer.addPass(cinemaPass);

    composer.addPass(new OutputPass());
  }

  function setQuality(mode: 'auto' | 'high' | 'performance') {
    if (mode === 'performance') {
      renderer.setPixelRatio(1);
      renderer.shadowMap.enabled = false;
      keyLight.castShadow = false;
      postProcessingActive = false;
    } else if (mode === 'high') {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      keyLight.castShadow = !isSoftwareGl;
      postProcessingActive = !isSoftwareGl;
    } else {
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      keyLight.castShadow = !isSoftwareGl;
      postProcessingActive = !isSoftwareGl;
    }
    renderer.shadowMap.needsUpdate = true;
  }

  function setSize(nw: number, nh: number, camera: THREE.PerspectiveCamera) {
    camera.aspect = nw / nh;
    camera.updateProjectionMatrix();
    renderer.setSize(nw, nh);
    if (composer) {
      composer.setSize(nw, nh);
    }
    if (bloomPass) {
      bloomPass.resolution.set(Math.floor(nw * 0.5), Math.floor(nh * 0.5));
    }
    if (cinemaPass) {
      cinemaPass.material.uniforms.uResolution.value.set(nw, nh);
    }
  }

  function renderFrame(
    camera: THREE.Camera,
    fx?: Partial<PostProcessState>,
    dt = 0.016
  ) {
    // Smooth eye/exposure adaptation
    if (fx?.targetExposure !== undefined) {
      const expDamp = 1 - Math.exp(-3.5 * dt);
      renderer.toneMappingExposure += (fx.targetExposure - renderer.toneMappingExposure) * expDamp;
    }

    if (postProcessingActive && composer && renderPass) {
      renderPass.camera = camera;
      if (bloomPass && fx?.bloomStrength !== undefined) {
        bloomPass.strength = fx.bloomStrength;
      }
      if (cinemaPass) {
        if (fx?.vignette !== undefined) cinemaPass.material.uniforms.uVignette.value = fx.vignette;
        if (fx?.motionBlur !== undefined) cinemaPass.material.uniforms.uMotionBlur.value = fx.motionBlur;
        if (fx?.dofAmount !== undefined) cinemaPass.material.uniforms.uDofAmount.value = fx.dofAmount;
      }
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  function afterDraw(cb: () => void): number {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      return window.setTimeout(cb, 80);
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    let timerId = 0;
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        timerId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        timerId = window.setTimeout(cb, 80);
      }
    };
    timerId = window.setTimeout(poll, 5);
    return timerId;
  }

  function dispose() {
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    composer?.dispose();
    envRT.dispose();
    renderer.dispose();
  }

  return {
    renderer,
    scene,
    isSoftwareGl,
    keyLight,
    hemiLight,
    rimLight,
    skyDome,
    skyUniforms,
    envTexture: envRT.texture,
    setQuality,
    setSize,
    renderFrame,
    afterDraw,
    dispose,
  };
}
