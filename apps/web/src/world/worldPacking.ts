import type { ChannelArray } from './packedChannels';
import { computeGridNormals, TERRAIN_VERTEX_COUNT } from './terrainGrid';

/** Heights and collider positions are stored as integers in 1/1024 m steps */
export const HEIGHT_SCALE = 1024;
export const COLLIDER_ORIGIN = 512;
/** Colors are stored as square roots in 10 bits, which keeps dark tones precise */
export const COLOR_SCALE = 1023;

export interface WorldVisual {
  heights: Float32Array;
  normals: Float32Array;
  /** Linear RGB, 0..1 */
  colors: Float32Array;
  /** Trail, pink grass, tea, dew; 0..255 */
  weights: Uint8Array;
  grassMap: Uint16Array;
  cloudTerrain: Uint16Array;
  cloudAtlas: Uint8Array;
}

export interface WorldCollider {
  /** Deck vertices followed by obstacle vertices; terrain vertices come from the height grid */
  positions: Float32Array;
  /** Triangles of `positions`: decks, then obstacles */
  index: Uint32Array;
  /** Number of leading vertices / triangles in the arrays above that belong to walkable decks */
  deckVertices: number;
  deckTriangles: number;
  walkableOrder: Uint32Array;
  walkableNodes: Uint8Array;
  obstacleOrder: Uint32Array;
  obstacleNodes: Uint8Array;
}

export function decodeWorldVisual(raw: Record<string, ChannelArray>): WorldVisual {
  const heights = new Float32Array(TERRAIN_VERTEX_COUNT);
  for (let i = 0; i < heights.length; i++) heights[i] = raw.heights[i] / HEIGHT_SCALE;
  return {
    heights,
    normals: computeGridNormals(heights),
    colors: decodeColors(raw),
    weights: interleave(raw, 'weight', 4, new Uint8Array(TERRAIN_VERTEX_COUNT * 4)),
    grassMap: interleave(raw, 'grass', 4, new Uint16Array(raw.grass0.length * 4)),
    cloudTerrain: interleave(raw, 'cloudTerrain', 4, new Uint16Array(raw.cloudTerrain0.length * 4)),
    cloudAtlas: interleave(raw, 'cloudAtlas', 4, new Uint8Array(raw.cloudAtlas0.length * 4)),
  };
}

function decodeColors(raw: Record<string, ChannelArray>): Float32Array {
  const out = new Float32Array(TERRAIN_VERTEX_COUNT * 3);
  for (let c = 0; c < 3; c++) {
    const src = raw[`color${c}`];
    for (let i = 0; i < src.length; i++) out[i * 3 + c] = (src[i] / COLOR_SCALE) ** 2;
  }
  return out;
}

export function decodeWorldCollider(raw: Record<string, ChannelArray>): WorldCollider {
  const count = raw.position0.length;
  const positions = new Float32Array(count * 3);
  for (let axis = 0; axis < 3; axis++) {
    const src = raw[`position${axis}`];
    for (let i = 0; i < count; i++) positions[i * 3 + axis] = src[i] / HEIGHT_SCALE - COLLIDER_ORIGIN;
  }
  return {
    positions,
    index: raw.index as Uint32Array,
    deckVertices: raw.deckCounts[0],
    deckTriangles: raw.deckCounts[1],
    walkableOrder: raw.walkableOrder as Uint32Array,
    walkableNodes: raw.walkableNodes as Uint8Array,
    obstacleOrder: raw.obstacleOrder as Uint32Array,
    obstacleNodes: raw.obstacleNodes as Uint8Array,
  };
}

function interleave<T extends ChannelArray>(
  raw: Record<string, ChannelArray>,
  prefix: string,
  size: number,
  out: T
): T {
  for (let c = 0; c < size; c++) {
    const src = raw[prefix + c];
    for (let i = 0; i < src.length; i++) out[i * size + c] = src[i];
  }
  return out;
}
