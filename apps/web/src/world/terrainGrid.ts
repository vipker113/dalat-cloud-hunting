import { WORLD_CONSTANTS } from '@dalat/protocol';

export const TERRAIN_SEGMENTS = 256;
export const TERRAIN_STRIDE = TERRAIN_SEGMENTS + 1;
export const TERRAIN_VERTEX_COUNT = TERRAIN_STRIDE * TERRAIN_STRIDE;
export const TERRAIN_TRIANGLE_COUNT = TERRAIN_SEGMENTS * TERRAIN_SEGMENTS * 2;
export const WORLD_SPAN = WORLD_CONSTANTS.HALF_SIZE * 2; // 900m [-450, 450]

const CELL = WORLD_SPAN / TERRAIN_SEGMENTS;

/** World X or Z of a terrain grid column or row */
export function gridCoord(i: number): number {
  return i * CELL - WORLD_CONSTANTS.HALF_SIZE;
}

/** Writes the 3 vertex ids of terrain triangle `t`, in the order THREE.PlaneGeometry emits them */
export function writeGridTriangle(t: number, out: Uint32Array | Uint16Array, offset: number): void {
  const cell = t >> 1;
  const a = Math.floor(cell / TERRAIN_SEGMENTS) * TERRAIN_STRIDE + (cell % TERRAIN_SEGMENTS);
  const b = a + TERRAIN_STRIDE;
  if (t & 1) {
    out[offset] = b;
    out[offset + 1] = b + 1;
  } else {
    out[offset] = a;
    out[offset + 1] = b;
  }
  out[offset + 2] = a + 1;
}

/** Same result as BufferGeometry.computeVertexNormals() on the grid, without building an index */
export function computeGridNormals(heights: Float32Array): Float32Array {
  const normals = new Float32Array(TERRAIN_VERTEX_COUNT * 3);
  for (let iz = 0; iz < TERRAIN_SEGMENTS; iz++) {
    for (let ix = 0; ix < TERRAIN_SEGMENTS; ix++) {
      const a = iz * TERRAIN_STRIDE + ix;
      const b = a + TERRAIN_STRIDE;
      const c = b + 1;
      const d = a + 1;
      const ha = heights[a];
      const hb = heights[b];
      const hc = heights[c];
      const hd = heights[d];
      // Face normals of (a, b, d) and (b, c, d); y is constant because every cell is square
      const x1 = ha - hd;
      const z1 = ha - hb;
      const x2 = hb - hc;
      const z2 = hd - hc;
      normals[a * 3] += x1;
      normals[a * 3 + 1] += CELL;
      normals[a * 3 + 2] += z1;
      normals[c * 3] += x2;
      normals[c * 3 + 1] += CELL;
      normals[c * 3 + 2] += z2;
      normals[b * 3] += x1 + x2;
      normals[b * 3 + 1] += CELL * 2;
      normals[b * 3 + 2] += z1 + z2;
      normals[d * 3] += x1 + x2;
      normals[d * 3 + 1] += CELL * 2;
      normals[d * 3 + 2] += z1 + z2;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const inv = 1 / Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    normals[i] *= inv;
    normals[i + 1] *= inv;
    normals[i + 2] *= inv;
  }
  return normals;
}
