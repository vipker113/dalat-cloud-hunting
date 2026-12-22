import * as THREE from 'three';

const SIZE = 128;

function hash(x: number, y: number, seed: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth noise that repeats every `cells` cells */
function tileableNoise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const x1 = (ix + 1) % cells;
  const y1 = (iy + 1) % cells;
  const top = hash(ix, iy, seed) * (1 - fx) + hash(x1, iy, seed) * fx;
  const bottom = hash(ix, y1, seed) * (1 - fx) + hash(x1, y1, seed) * fx;
  return top * (1 - fy) + bottom * fy;
}

let cached: THREE.DataTexture | null = null;

/**
 * Cloudy noise in red and, with another pattern, green; fine grain in blue. Reading it replaces dozens of
 * calculations per pixel in the ground and grass shaders.
 */
export function getNoiseTexture(): THREE.DataTexture {
  if (cached) return cached;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const o = (y * SIZE + x) * 4;
      for (let c = 0; c < 2; c++) {
        const sum =
          0.54 * tileableNoise(u, v, 4, c * 10) +
          0.3 * tileableNoise(u, v, 9, c * 10 + 1) +
          0.16 * tileableNoise(u, v, 19, c * 10 + 2);
        data[o + c] = Math.round(sum * 255);
      }
      data[o + 2] = Math.round(tileableNoise(u, v, 32, 31) * 255);
      data[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  cached = texture;
  return texture;
}

/** Needs `uniform sampler2D uNoiseTex` and `uniform float uTime` */
export const NOISE_GLSL = /* glsl */ `
  float cloudyNoise(vec2 p) { return texture2D(uNoiseTex, p * 0.25).r; }
  float cloudyNoiseB(vec2 p) { return texture2D(uNoiseTex, p * 0.25).g; }
  float grainNoise(vec2 p) { return texture2D(uNoiseTex, p * 0.03125).b; }
  /** 0 under a passing cloud, 1 in the sun; the same everywhere it is used */
  float passingSun(vec2 worldXZ) {
    return smoothstep(0.38, 0.6, cloudyNoise(worldXZ * 0.0105 + vec2(uTime * 0.014, -uTime * 0.007)));
  }
`;
