/**
 * Offline grass map builder, used only by tools/asset-pipeline/bakeWorldData.ts and tests.
 * Do not import from runtime code: the browser loads the baked result through worldData.ts.
 */
import * as THREE from 'three';
import {
  distanceToTrail,
  fbm2D,
  getSurfaceType,
  sampleGroundHeight,
  WORLD_CONSTANTS,
} from '@dalat/protocol';

const GRASS_MAP_RES = 256;
const WORLD_HALF = WORLD_CONSTANTS.HALF_SIZE; // 450m
const WORLD_SPAN = WORLD_HALF * 2; // 900m

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gaussian2D(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

/**
 * Prebakes a 256x256 HalfFloat DataTexture encoding:
 * - R: Exact float ground height `h` in meters (monotonic hardware LinearFilter — zero 8-bit carry-wrap floating grass!)
 * - G: Grass growth density mask (0 on wooden decks, trails, campfire pit & steep cliffs)
 * - B: Hõm Cỏ Tuyết / Cỏ Hồng magical pink-grass mask
 * - A: 1.0
 */
export function buildGrassMapData(): Uint16Array {
  const data = new Uint16Array(GRASS_MAP_RES * GRASS_MAP_RES * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;

  for (let iy = 0; iy < GRASS_MAP_RES; iy++) {
    const v = (iy + 0.5) / GRASS_MAP_RES;
    const wz = -WORLD_HALF + v * WORLD_SPAN;

    for (let ix = 0; ix < GRASS_MAP_RES; ix++) {
      const u = (ix + 0.5) / GRASS_MAP_RES;
      const wx = -WORLD_HALF + u * WORLD_SPAN;
      const idx = (iy * GRASS_MAP_RES + ix) * 4;

      const h = sampleGroundHeight(wx, wz);

      // Estimate local slope so cliffs don't sprout vertical grass
      const gx = (sampleGroundHeight(wx + 1.2, wz) - sampleGroundHeight(wx - 1.2, wz)) / 2.4;
      const gz = (sampleGroundHeight(wx, wz + 1.2) - sampleGroundHeight(wx, wz - 1.2)) / 2.4;
      const slope = Math.hypot(gx, gz);

      const dTrail = distanceToTrail(wx, wz);
      const trailClear = smoothstep(2.05, 3.18, dTrail);
      const altitudeMask = smoothstep(66.0, 84.0, h);
      const slopeMask = 1.0 - smoothstep(0.82, 1.30, slope);

      // Keep Cafe Mơ Sương veranda, Campfire ring, Cầu Gỗ bridge & Gác Chè 1927 platform 100% clear!
      const inCafePad =
        wx >= -53.2 && wx <= -22.8 && wz >= 18.4 && wz <= 41.6 ? 0.0 : 1.0;
      const inCauGoPad =
        wx >= 49.2 && wx <= 99.2 && Math.abs(wz - -75.0) <= 3.15 ? 0.0 : 1.0;
      const nearCampfire = smoothstep(2.6, 4.4, Math.hypot(wx - -53.0, wz - 24.0));
      const nearGacChe = smoothstep(3.0, 4.8, Math.hypot(wx - -21.0, wz - -181.0));
      const surf = getSurfaceType(wx, wz);
      const deckClear = surf === 'wood_deck' ? 0.0 : 1.0;
      // Shorter trimmed grass between tea hedge rows
      const teaTrim = surf === 'tea_terrace' ? 0.52 : 1.0;

      const clumping = 0.68 + 0.32 * fbm2D(wx * 0.08, wz * 0.08, 2);
      const density = clamp(
        trailClear *
          altitudeMask *
          slopeMask *
          inCafePad *
          inCauGoPad *
          nearCampfire *
          nearGacChe *
          deckClear *
          teaTrim *
          clumping,
        0,
        1
      );

      const pinkGauss = gaussian2D(wx, wz, -12, -175, 42, 38);
      const pinkMask =
        surf === 'pink_grass_meadow'
          ? clamp((pinkGauss - 0.22) * 1.85, 0.45, 1.0)
          : smoothstep(0.28, 0.48, pinkGauss);

      data[idx] = toHalf(h);
      data[idx + 1] = toHalf(density);
      data[idx + 2] = toHalf(clamp(pinkMask, 0, 1));
      data[idx + 3] = toHalf(1.0);
    }
  }

  return data;
}
