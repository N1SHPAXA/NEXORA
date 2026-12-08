import * as THREE from 'three';

export interface GroundPbrSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

/**
 * Generates a tileable tangent-space normal map and roughness map from a scalar height buffer.
 */
function buildNormalAndRoughnessFromHeight(
  height: Float32Array,
  size: number,
  strength: number,
  baseRoughness: number,
  roughnessVariance: number
): { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture } {
  const normData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = height[y * size + xm];
      const hR = height[y * size + xp];
      const hD = height[ym * size + x];
      const hU = height[yp * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      normData[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      normData[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      normData[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      normData[idx + 3] = 255;

      const hVal = height[y * size + x];
      const r = THREE.MathUtils.clamp(
        baseRoughness + (0.5 - hVal) * roughnessVariance,
        0.08,
        0.98
      );
      const rByte = Math.round(r * 255);
      roughData[idx] = rByte;
      roughData[idx + 1] = rByte;
      roughData[idx + 2] = rByte;
      roughData[idx + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;

  const a = hash2D(x0, y0);
  const b = hash2D(x1, y0);
  const c = hash2D(x0, y1);
  const d = hash2D(x1, y1);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function createGroundPbrSet(
  type: 'grass' | 'asphalt' | 'grid' | 'sand' | 'sky_void',
  maxAnisotropy: number
): GroundPbrSet {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const height = new Float32Array(size * size);

  if (type === 'grass') {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n1 = valueNoise((x / size) * 8, (y / size) * 8, 8);
        const n2 = valueNoise((x / size) * 24, (y / size) * 24, 24);
        const n3 = valueNoise((x / size) * 64, (y / size) * 64, 64);
        const h = n1 * 0.45 + n2 * 0.35 + n3 * 0.2;
        height[y * size + x] = h;

        const idx = (y * size + x) * 4;
        const dryPatch = n1 > 0.68 ? (n1 - 0.68) * 1.4 : 0;
        img.data[idx] = Math.round(28 + h * 34 + dryPatch * 42);
        img.data[idx + 1] = Math.round(62 + h * 58 + dryPatch * 14);
        img.data[idx + 2] = Math.round(32 + h * 24);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else if (type === 'asphalt') {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const coarse = valueNoise((x / size) * 16, (y / size) * 16, 16);
        const aggregate = hash2D(x * 1.7, y * 2.3);
        const h = coarse * 0.45 + aggregate * 0.55;
        height[y * size + x] = h;

        const idx = (y * size + x) * 4;
        const lum = 22 + h * 26;
        img.data[idx] = Math.round(lum * 0.96);
        img.data[idx + 1] = Math.round(lum * 1.0);
        img.data[idx + 2] = Math.round(lum * 1.12);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Subtle expansion joints & road aggregate markings
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.38)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1, 1, size - 2, size - 2);
  } else if (type === 'sand') {
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const ripple = Math.sin((x / size) * Math.PI * 16 + valueNoise((x / size) * 6, (y / size) * 6, 6) * 4) * 0.5 + 0.5;
        const grain = hash2D(x, y) * 0.35;
        const h = ripple * 0.65 + grain;
        height[y * size + x] = h;

        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round(78 + h * 44);
        img.data[idx + 1] = Math.round(64 + h * 36);
        img.data[idx + 2] = Math.round(46 + h * 26);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else {
    // Architectural obsidian panel grid
    ctx.fillStyle = '#101521';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const bevelX = Math.min(x % 64, 64 - (x % 64));
        const bevelY = Math.min(y % 64, 64 - (y % 64));
        const edge = Math.min(bevelX, bevelY) < 3 ? 0.15 : 0.72 + hash2D(x, y) * 0.08;
        height[y * size + x] = edge;
      }
    }
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.22)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= size; p += 64) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, size, size);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(28, 28);
  map.anisotropy = Math.min(maxAnisotropy, 16);

  const { normalMap, roughnessMap } = buildNormalAndRoughnessFromHeight(
    height,
    size,
    type === 'asphalt' ? 3.2 : type === 'grid' ? 4.0 : 2.6,
    type === 'asphalt' ? 0.62 : type === 'grid' ? 0.36 : 0.84,
    0.34
  );

  normalMap.repeat.set(28, 28);
  normalMap.anisotropy = Math.min(maxAnisotropy, 8);
  roughnessMap.repeat.set(28, 28);

  return { map, normalMap, roughnessMap };
}

export function createGroundTexture(
  type: 'grass' | 'asphalt' | 'grid' | 'sand' | 'sky_void',
  maxAnisotropy: number
): THREE.CanvasTexture {
  return createGroundPbrSet(type, maxAnisotropy).map;
}

export function createWaterNormalMap(): THREE.DataTexture {
  const size = 256;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const w1 = Math.sin(u * 3 + Math.cos(v * 2) * 1.4) * 0.5;
      const w2 = Math.cos(v * 5 - Math.sin(u * 4) * 1.1) * 0.35;
      const w3 = valueNoise((x / size) * 12, (y / size) * 12, 12) * 0.4;
      height[y * size + x] = (w1 + w2 + w3) * 0.35 + 0.5;
    }
  }
  const { normalMap } = buildNormalAndRoughnessFromHeight(height, size, 2.4, 0.1, 0.05);
  normalMap.repeat.set(16, 16);
  return normalMap;
}

export function createFabricNormalMap(scale = 24): THREE.DataTexture {
  const size = 128;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const weave = Math.sin((x / size) * Math.PI * scale) * Math.cos((y / size) * Math.PI * scale);
      height[y * size + x] = 0.5 + weave * 0.25 + hash2D(x, y) * 0.1;
    }
  }
  const { normalMap } = buildNormalAndRoughnessFromHeight(height, size, 1.8, 0.65, 0.15);
  normalMap.repeat.set(3, 3);
  return normalMap;
}

export function createBuildingFacadeTexture(
  baseHex: string,
  litMask = true
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const aCtx = albedoCanvas.getContext('2d')!;

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = w;
  emissiveCanvas.height = h;
  const eCtx = emissiveCanvas.getContext('2d')!;

  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, w, h);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  // Concrete panel seams & organic weathering streaks
  aCtx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < h; y += 32) {
    aCtx.fillRect(0, y, w, 3);
  }
  for (let x = 0; x < w; x += 32) {
    aCtx.fillRect(x, 0, 3, h);
  }
  for (let s = 0; s < 42; s++) {
    const sx = (s * 43) % w;
    const sw = 3 + (s % 5);
    const sh = 24 + (s % 7) * 14;
    const sy = (s * 89) % (h - sh);
    aCtx.fillStyle = 'rgba(10, 14, 22, 0.14)';
    aCtx.fillRect(sx, sy, sw, sh);
  }
  // Subtle ground-level dampness / urban grime gradient
  const grime = aCtx.createLinearGradient(0, h * 0.78, 0, h);
  grime.addColorStop(0, 'rgba(0,0,0,0)');
  grime.addColorStop(1, 'rgba(8,10,16,0.45)');
  aCtx.fillStyle = grime;
  aCtx.fillRect(0, h * 0.78, w, h * 0.22);

  // Window panes with varied interior blinds & reflections
  const cols = 6;
  const rows = 12;
  const padX = 12;
  const padY = 14;
  const cellW = (w - padX * 2) / cols;
  const cellH = (h - padY * 2) / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = padX + c * cellW + 4;
      const wy = padY + r * cellH + 5;
      const ww = cellW - 8;
      const wh = cellH - 10;

      // Dark reflective glass frame + diagonal sky reflection sheen
      aCtx.fillStyle = '#0B1220';
      aCtx.fillRect(wx, wy, ww, wh);
      aCtx.fillStyle = 'rgba(148, 163, 184, 0.18)';
      aCtx.fillRect(wx + 2, wy + 2, ww * 0.45, wh - 4);
      // Partial venetian blinds on select windows
      if (hash2D(c * 3, r * 5) > 0.55) {
        aCtx.fillStyle = 'rgba(203, 213, 225, 0.14)';
        aCtx.fillRect(wx + 2, wy + 2, ww - 4, wh * 0.42);
      }

      if (litMask && hash2D(c + r * 7, r * 13) > 0.38) {
        const warm = hash2D(r, c) > 0.35;
        eCtx.fillStyle = warm ? '#FDE68A' : '#7DD3FC';
        eCtx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;

  return { map, emissiveMap };
}

export function createShirtTexture(
  style: string,
  baseColor: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle fabric micro-grain
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  for (let y = 0; y < 512; y += 4) {
    ctx.fillRect(0, y, 512, 1);
  }

  if (style === 'tactical') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
    ctx.fillRect(48, 60, 416, 140);
    ctx.fillRect(48, 236, 184, 120);
    ctx.fillRect(280, 236, 184, 120);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(54, 242, 172, 108);
    ctx.strokeRect(286, 242, 172, 108);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(216, 84, 80, 18);
  } else if (style === 'racing') {
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(216, 0, 28, 512);
    ctx.fillRect(268, 0, 28, 512);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(0, 360, 512, 36);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(156, 110, 200, 44);
  } else if (style === 'cyber') {
    ctx.fillStyle = '#090D16';
    ctx.fillRect(32, 32, 448, 448);
    ctx.strokeStyle = '#06B6D4';
    ctx.lineWidth = 10;
    ctx.strokeRect(64, 64, 384, 384);
    ctx.fillStyle = '#06B6D4';
    ctx.beginPath();
    ctx.arc(256, 220, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#E0F2FE';
    ctx.beginPath();
    ctx.arc(256, 220, 24, 0, Math.PI * 2);
    ctx.fill();
  } else if (style === 'hoodie') {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(92, 300, 328, 140);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 4;
    ctx.strokeRect(92, 300, 328, 140);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(208, 48, 12, 120);
    ctx.fillRect(292, 48, 12, 120);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, 200, 512, 48);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(236, 80, 40, 80);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0,0,0,0.58)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.24)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSidewalkTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#475569';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 64) {
    for (let x = 0; x < size; x += 64) {
      const shade = 64 + Math.round(hash2D(x, y) * 18);
      ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 18})`;
      ctx.fillRect(x + 2, y + 2, 60, 60);
    }
  }
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.38)';
  ctx.lineWidth = 3;
  for (let p = 0; p <= size; p += 64) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 2);
  return tex;
}

export function createStreetSignTexture(label: string, bgHex = '#065F46'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 5;
  ctx.strokeRect(5, 5, 246, 86);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 26px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 49);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFootprintTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 128);
  ctx.fillStyle = 'rgba(10, 14, 22, 0.52)';
  ctx.beginPath();
  ctx.ellipse(32, 42, 16, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(32, 96, 13, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createWoodPlankTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#5C3A21';
  ctx.fillRect(0, 0, size, size);

  const plankH = 32;
  for (let row = 0; row < size / plankH; row++) {
    const y = row * plankH;
    const tone = (row % 3) * 8 - 8;
    ctx.fillStyle = `rgb(${96 + tone}, ${60 + tone}, ${34 + Math.round(tone * 0.5)})`;
    ctx.fillRect(0, y + 1, size, plankH - 2);
    // Wood grain streaks
    ctx.fillStyle = 'rgba(30, 15, 5, 0.16)';
    for (let g = 0; g < 12; g++) {
      const gy = y + 4 + ((g * 7 + row * 3) % (plankH - 8));
      ctx.fillRect(0, gy, size, 1.5);
    }
    // Plank vertical joint
    const jointX = ((row * 97 + 40) % (size - 32)) + 16;
    ctx.fillStyle = 'rgba(15, 8, 4, 0.45)';
    ctx.fillRect(jointX, y, 2, plankH);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  return tex;
}

export function createStoneTileTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, size, size);

  const cell = 32;
  for (let y = 0; y < size; y += cell) {
    const stagger = ((y / cell) % 2) * (cell / 2);
    for (let x = -cell; x < size + cell; x += cell) {
      const shade = 58 + Math.round(hash2D(x + stagger, y) * 24);
      ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 18})`;
      ctx.fillRect(x + stagger + 2, y + 2, cell - 4, cell - 4);
    }
  }
  // Subtle weathered surface cracks
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(24, 48);
  ctx.lineTo(54, 62);
  ctx.lineTo(78, 56);
  ctx.moveTo(140, 150);
  ctx.lineTo(175, 184);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.anisotropy = Math.min(maxAnisotropy, 8);
  return tex;
}

export function createInteriorMuralTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 256, 144);
  grad.addColorStop(0, '#0F172A');
  grad.addColorStop(0.55, '#1E1B4B');
  grad.addColorStop(1, '#082F49');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 144);

  // Stargate ring & starlight accents
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(165, 72, 38, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#A855F7';
  ctx.beginPath();
  ctx.arc(68, 60, 22, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('NEXUS', 24, 122);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

