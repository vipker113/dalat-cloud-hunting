/**
 * Offline cloud texture builders, used only by tools/asset-pipeline/bakeWorldData.ts and tests.
 * Do not import from runtime code: the browser loads the baked result through worldData.ts.
 */
import * as THREE from 'three';
import { sampleGroundHeight, sampleWalkableHeight, WORLD_CONSTANTS } from '@dalat/protocol';

const TERRAIN_RES = 256;
const ATLAS_RES = 256;
const WORLD_HALF = WORLD_CONSTANTS.HALF_SIZE; // 450m
const WORLD_SPAN = WORLD_HALF * 2; // 900m

const GREENHOUSE_CLUSTERS: ReadonlyArray<{
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  weight: number;
}> = [
  // Eastern Basin (below Cầu Gỗ Săn Mây & Đồi Chè Cầu Đất)
  { cx: 175, cz: 35, rx: 44, rz: 36, weight: 0.95 },
  { cx: 235, cz: 92, rx: 58, rz: 48, weight: 1.0 },
  { cx: 295, cz: 55, rx: 52, rz: 44, weight: 0.92 },
  { cx: 345, cz: 118, rx: 46, rz: 52, weight: 0.88 },
  { cx: 205, cz: 158, rx: 54, rz: 42, weight: 0.94 },
  { cx: 278, cz: 178, rx: 60, rz: 46, weight: 1.0 },
  { cx: 342, cz: 196, rx: 44, rz: 36, weight: 0.82 },
  { cx: 162, cz: -12, rx: 36, rz: 30, weight: 0.76 },
  { cx: 268, cz: -18, rx: 42, rz: 32, weight: 0.8 },
  // Southern / SE Thái Phiên Greenhouse Vista (directly below Đài Ngắm Thung Lũng Đèn [17.2, 112, 128.5])
  { cx: 18, cz: 205, rx: 48, rz: 42, weight: 0.96 },
  { cx: 78, cz: 198, rx: 58, rz: 46, weight: 1.0 },
  { cx: 142, cz: 214, rx: 62, rz: 48, weight: 1.0 },
  { cx: 42, cz: 268, rx: 56, rz: 48, weight: 0.98 },
  { cx: 118, cz: 278, rx: 64, rz: 52, weight: 1.0 },
  { cx: 192, cz: 286, rx: 60, rz: 50, weight: 0.98 },
  { cx: 92, cz: 332, rx: 58, rz: 44, weight: 0.92 },
  { cx: 172, cz: 336, rx: 56, rz: 44, weight: 0.9 },
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepJS(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerpJS(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash2DPeriodic(ix: number, iy: number, period: number, salt: number): [number, number] {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const s1 = Math.sin(px * 127.1 + py * 311.7 + salt * 74.7) * 43758.5453123;
  const s2 = Math.sin(px * 269.5 + py * 183.3 + salt * 19.3) * 43758.5453123;
  return [s1 - Math.floor(s1), s2 - Math.floor(s2)];
}

/**
 * Seamless tileable 2D Gradient Perlin noise in [0, 1].
 */
function perlinPeriodic(u: number, v: number, cells: number, salt: number): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = quintic(fx);
  const uy = quintic(fy);

  const gradDot = (gx: number, gy: number, dx: number, dy: number): number => {
    const [h1] = hash2DPeriodic(gx, gy, cells, salt);
    const ang = h1 * Math.PI * 2;
    return Math.cos(ang) * dx + Math.sin(ang) * dy;
  };

  const n00 = gradDot(ix, iy, fx, fy);
  const n10 = gradDot(ix + 1, iy, fx - 1, fy);
  const n01 = gradDot(ix, iy + 1, fx, fy - 1);
  const n11 = gradDot(ix + 1, iy + 1, fx - 1, fy - 1);

  const nx0 = lerpJS(n00, n10, ux);
  const nx1 = lerpJS(n01, n11, ux);
  return clamp01(lerpJS(nx0, nx1, uy) * 0.72 + 0.5);
}

function perlinFbmPeriodic(u: number, v: number, baseCells: number, octaves: number, salt: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseCells;
  for (let i = 0; i < octaves; i++) {
    sum += amp * perlinPeriodic(u, v, freq, salt + i * 13.7);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return clamp01(sum / Math.max(1e-5, norm));
}

/**
 * Seamless tileable inverted Worley cellular domes (1 - F1) with soft hemispherical profile.
 */
function worleyDomePeriodic(u: number, v: number, cells: number, salt: number): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  let d1 = 8.0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [jx, jy] = hash2DPeriodic(ix + dx, iy + dy, cells, salt);
      const rx = dx + 0.08 + jx * 0.84 - fx;
      const ry = dy + 0.08 + jy * 0.84 - fy;
      const dist = Math.hypot(rx, ry);
      if (dist < d1) d1 = dist;
    }
  }
  const normR = clamp01(d1 / 0.92);
  return Math.sqrt(Math.max(0, 1.0 - normR * normR * 0.94));
}

function remap01(val: number, lo: number, hi: number): number {
  return clamp01((val - lo) / Math.max(1e-4, hi - lo));
}

/**
 * Prebakes:
 * 1) HalfFloat 256x256 Terrain + Walkable Deck + Orographic Lift + Valley Openness + 2,700K Greenhouse Map
 * 2) Seamless 256x256 4-Channel Volumetric Cloud Atlas
 */
export function buildCloudTextureData(): { cloudTerrain: Uint16Array; cloudAtlas: Uint8Array } {
  const terrainHalf = new Uint16Array(TERRAIN_RES * TERRAIN_RES * 4);
  const atlasBytes = new Uint8Array(ATLAS_RES * ATLAS_RES * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;

  for (let iy = 0; iy < TERRAIN_RES; iy++) {
    const v = (iy + 0.5) / TERRAIN_RES;
    const wz = -WORLD_HALF + v * WORLD_SPAN;

    for (let ix = 0; ix < TERRAIN_RES; ix++) {
      const u = (ix + 0.5) / TERRAIN_RES;
      const wx = -WORLD_HALF + u * WORLD_SPAN;
      const idx = (iy * TERRAIN_RES + ix) * 4;

      const groundH = sampleGroundHeight(wx, wz);
      const walkableH = sampleWalkableHeight(wx, wz);
      const h = Math.max(groundH, walkableH);
      const hUpwind = sampleGroundHeight(wx + 18, wz - 6);
      const hDownwind = sampleGroundHeight(wx - 18, wz + 6);
      const windwardSlope = clamp01((hDownwind - hUpwind + 4) / 30);
      const orographic = windwardSlope * smoothstepJS(32, 92, groundH) * (1 - smoothstepJS(98, 128, groundH));

      // Keep cloud-sea billows lush in valleys (< 92m) while depressing cleanly below scenic overlooks & veranda decks!
      const nearOverlook = smoothstepJS(36, 12, Math.hypot(wx - 18, wz - 128));
      const nearVeranda = smoothstepJS(42, 16, Math.hypot(wx - -36, wz - 30));
      const valleyOpen =
        (1 - smoothstepJS(80, 118, h)) * (1 - nearOverlook * 0.92) * (1 - nearVeranda * 0.95);

      let irradiance = 0;
      if (wx >= -48 && wx <= 420 && wz >= -85 && wz <= 368) {
        const valleyMask = 1 - smoothstepJS(48, 84, groundH);
        let clusterSum = 0;
        for (let c = 0; c < GREENHOUSE_CLUSTERS.length; c++) {
          const cl = GREENHOUSE_CLUSTERS[c];
          const dx = (wx - cl.cx) / cl.rx;
          const dz = (wz - cl.cz) / cl.rz;
          clusterSum += cl.weight * Math.exp(-(dx * dx + dz * dz));
        }
        const rowMod = 0.8 + 0.2 * Math.sin(wx * 0.2 + wz * 0.08) * Math.cos(wz * 0.18 - wx * 0.05);
        irradiance = clamp01(clusterSum * 0.88 * valleyMask * rowMod);
      }

      terrainHalf[idx] = toHalf(h);
      terrainHalf[idx + 1] = toHalf(orographic);
      terrainHalf[idx + 2] = toHalf(valleyOpen);
      terrainHalf[idx + 3] = toHalf(irradiance);
    }
  }

  for (let iy = 0; iy < ATLAS_RES; iy++) {
    const v = iy / ATLAS_RES;
    for (let ix = 0; ix < ATLAS_RES; ix++) {
      const u = ix / ATLAS_RES;
      const idx = (iy * ATLAS_RES + ix) * 4;

      const warpX = (perlinFbmPeriodic(u, v, 2, 3, 2.3) - 0.5) * 0.16;
      const warpY = (perlinFbmPeriodic(u + 0.37, v + 0.61, 2, 3, 8.9) - 0.5) * 0.16;
      const wu = (((u + warpX) % 1) + 1) % 1;
      const wv = (((v + warpY) % 1) + 1) % 1;

      const basePerlin = perlinFbmPeriodic(wu, wv, 3, 4, 1.7);
      const wLow =
        worleyDomePeriodic(wu, wv, 3, 3.1) * 0.56 +
        worleyDomePeriodic(wu, wv, 6, 7.7) * 0.30 +
        worleyDomePeriodic(wu, wv, 11, 13.3) * 0.14;

      const perlinWorley = remap01(basePerlin * 0.58 + wLow * 0.42, (1.0 - wLow) * 0.34, 0.95);

      const cauliflower = clamp01(
        worleyDomePeriodic(wu, wv, 4, 5.3) * 0.52 +
          worleyDomePeriodic(u, v, 8, 11.9) * 0.32 +
          worleyDomePeriodic(u, v, 14, 19.1) * 0.16
      );

      const wispyFbm = perlinFbmPeriodic(u, v, 4, 4, 29.4);
      const flowWarp = perlinFbmPeriodic(u, v, 2, 3, 43.1);

      atlasBytes[idx] = Math.round(perlinWorley * 255);
      atlasBytes[idx + 1] = Math.round(cauliflower * 255);
      atlasBytes[idx + 2] = Math.round(wispyFbm * 255);
      atlasBytes[idx + 3] = Math.round(flowWarp * 255);
    }
  }

  return { cloudTerrain: terrainHalf, cloudAtlas: atlasBytes };
}
