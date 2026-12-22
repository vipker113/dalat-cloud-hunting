import { WORLD_CONSTANTS } from '@dalat/protocol';
import * as THREE from 'three';
import { getDeterministicPinesAndLanterns } from '../world/worldScatterDeterministic';

const SIZE = 1024;
const HALF = WORLD_CONSTANTS.HALF_SIZE;
const TEXEL = (HALF * 2) / SIZE;
/** The bulb hangs this far from the post */
const LANTERN_ARM = 0.46;
const LANTERN_REACH = 8.5;

export interface LampPosition {
  x: number;
  y: number;
  z: number;
}

let lamps: LampPosition[] | null = null;

/** Bulb positions of all trail lanterns */
export function getLanternLamps(): LampPosition[] {
  lamps ??= getDeterministicPinesAndLanterns().lanterns.map(({ x, y, z, yaw }) => ({
    x: x + Math.cos(yaw) * LANTERN_ARM,
    y: y + 2.3,
    z: z - Math.sin(yaw) * LANTERN_ARM,
  }));
  return lamps;
}

/** Other light on the ground: x, z, reach in meters, strength */
const FIXED_GLOW: ReadonlyArray<[number, number, number, number]> = [
  // Tiệm Cà Phê Mơ Sương: windows and string lights
  [-38, 37, 17, 0.75],
  [-34, 30, 15, 0.6],
  [-47, 32, 13, 0.45],
];

let cached: THREE.DataTexture | null = null;

/** Top view of the world: how much lamp light falls on each spot of ground */
export function getLampMap(): THREE.DataTexture {
  if (cached) return cached;
  const light = new Float32Array(SIZE * SIZE);
  const add = (cx: number, cz: number, reach: number, strength: number) => {
    const x0 = Math.max(0, Math.floor((cx - reach + HALF) / TEXEL));
    const x1 = Math.min(SIZE - 1, Math.ceil((cx + reach + HALF) / TEXEL));
    const z0 = Math.max(0, Math.floor((cz - reach + HALF) / TEXEL));
    const z1 = Math.min(SIZE - 1, Math.ceil((cz + reach + HALF) / TEXEL));
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const d = Math.hypot((ix + 0.5) * TEXEL - HALF - cx, (iz + 0.5) * TEXEL - HALF - cz) / reach;
        if (d >= 1) continue;
        const edge = (1 - d * d) ** 2;
        light[iz * SIZE + ix] += (strength * edge) / (1 + 6 * d * d);
      }
    }
  };
  for (const { x, z } of getLanternLamps()) add(x, z, LANTERN_REACH, 1);
  for (const [x, z, reach, strength] of FIXED_GLOW) add(x, z, reach, strength);

  const data = new Uint8Array(light.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, Math.round(light[i] * 255));
  cached = new THREE.DataTexture(data, SIZE, SIZE, THREE.RedFormat);
  cached.magFilter = THREE.LinearFilter;
  cached.minFilter = THREE.LinearMipmapLinearFilter;
  cached.generateMipmaps = true;
  cached.needsUpdate = true;
  return cached;
}

/** Needs `uniform sampler2D uLampMap` and `uniform float uLampGlow` */
export const LAMP_GLSL = /* glsl */ `
  vec3 lampLight(vec2 worldXZ) {
    float lamp = texture2D(uLampMap, (worldXZ + ${HALF.toFixed(1)}) / ${(HALF * 2).toFixed(1)}).r;
    return vec3(1.0, 0.56, 0.22) * lamp * uLampGlow * 1.7;
  }
`;
