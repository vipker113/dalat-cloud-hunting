/**
 * Computes the packed world data files. Used only by tools/asset-pipeline/bakeWorldData.ts and tests.
 */
import { buildCloudTextureData } from '../environment/cloudTextureBuild';
import { packTree } from './colliderTree';
import { buildGrassMapData } from './grassMapBuild';
import { packChannels, type Channel, type ChannelArray } from './packedChannels';
import { buildColliderGeometries, buildTerrainGeometry } from './terrainBuild';
import { TERRAIN_STRIDE, TERRAIN_TRIANGLE_COUNT, TERRAIN_VERTEX_COUNT } from './terrainGrid';
import { COLLIDER_ORIGIN, COLOR_SCALE, HEIGHT_SCALE } from './worldPacking';

const COLLIDER_LEAF_SIZE = 12;
const MAP_WIDTH = 256;

function split(
  out: Record<string, Channel>,
  prefix: string,
  data: ChannelArray,
  size: number,
  width: number
): void {
  for (let c = 0; c < size; c++) {
    const channel = data.filter((_, i) => i % size === c) as ChannelArray;
    out[prefix + c] = { data: channel, width };
  }
}

export function bakeWorldVisual(): Uint8Array {
  const terrain = buildTerrainGeometry();
  const position = terrain.getAttribute('position');
  const channels: Record<string, Channel> = {
    heights: {
      data: Uint32Array.from({ length: position.count }, (_, i) =>
        Math.round(position.getY(i) * HEIGHT_SCALE)
      ),
      width: TERRAIN_STRIDE,
    },
  };
  const colors = Uint16Array.from(terrain.getAttribute('color').array, (v) =>
    Math.round(Math.sqrt(Math.min(1, Math.max(0, v))) * COLOR_SCALE)
  );
  const weights = Uint8Array.from(terrain.getAttribute('aSurfaceWeights').array, (v) =>
    Math.round(v * 255)
  );
  const { cloudTerrain, cloudAtlas } = buildCloudTextureData();
  split(channels, 'color', colors, 3, TERRAIN_STRIDE);
  split(channels, 'weight', weights, 4, TERRAIN_STRIDE);
  split(channels, 'grass', buildGrassMapData(), 4, MAP_WIDTH);
  split(channels, 'cloudTerrain', cloudTerrain, 4, MAP_WIDTH);
  split(channels, 'cloudAtlas', cloudAtlas, 4, MAP_WIDTH);
  return packChannels(channels);
}

export function bakeWorldCollider(): Uint8Array {
  const { obstacles, walkable } = buildColliderGeometries(buildTerrainGeometry());
  const position = walkable.getAttribute('position');
  const index = walkable.getIndex()!.array;
  const extraVertices = position.count - TERRAIN_VERTEX_COUNT;
  const obstacleTriangles = obstacles.getIndex()!.count / 3;
  const deckTriangles = index.length / 3 - TERRAIN_TRIANGLE_COUNT - obstacleTriangles;

  const axis = (get: (i: number) => number): Channel => ({
    data: Uint32Array.from({ length: extraVertices }, (_, i) =>
      Math.round((get(TERRAIN_VERTEX_COUNT + i) + COLLIDER_ORIGIN) * HEIGHT_SCALE)
    ),
  });
  const walkableTree = packTree(walkable, COLLIDER_LEAF_SIZE);
  const obstacleTree = packTree(obstacles, COLLIDER_LEAF_SIZE);
  return packChannels({
    position0: axis((i) => position.getX(i)),
    position1: axis((i) => position.getY(i)),
    position2: axis((i) => position.getZ(i)),
    index: {
      data: Uint32Array.from(index.slice(TERRAIN_TRIANGLE_COUNT * 3), (v) => v - TERRAIN_VERTEX_COUNT),
    },
    deckCounts: {
      data: Uint32Array.of(extraVertices - obstacles.getAttribute('position').count, deckTriangles),
    },
    walkableOrder: { data: walkableTree.order },
    walkableNodes: { data: walkableTree.nodes },
    obstacleOrder: { data: obstacleTree.order },
    obstacleNodes: { data: obstacleTree.nodes },
  });
}
