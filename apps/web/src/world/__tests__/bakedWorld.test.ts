import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { sampleGroundHeight } from '@dalat/protocol';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { buildCloudTextureData } from '../../environment/cloudTextureBuild';
import { buildGrassMapData } from '../grassMapBuild';
import { packChannels, unpackChannels } from '../packedChannels';
import { buildColliderGeometries, buildTerrainGeometry } from '../terrainBuild';
import { gridCoord, TERRAIN_STRIDE } from '../terrainGrid';
import { createWorldColliders } from '../worldColliders';
import { decodeWorldCollider, decodeWorldVisual } from '../worldPacking';

const HINT = 'baked files are stale: run `bun tools/asset-pipeline/bakeWorldData.ts`';
const load = (file: string) =>
  unpackChannels(new Uint8Array(gunzipSync(readFileSync(join(import.meta.dir, '../baked', file)))));

const visual = decodeWorldVisual(load('world-visual.bin'));
const terrain = buildTerrainGeometry();

function maxError(a: ArrayLike<number>, b: ArrayLike<number>, scale = 1): number {
  expect(a.length).toBe(b.length);
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] * scale - b[i]));
  return worst;
}

describe('packed channels', () => {
  test('round-trip keeps every value, including wrap-around', () => {
    const rand = (n: number, max: number) => Array.from({ length: n }, () => Math.floor(Math.random() * max));
    const input = {
      a: { data: Uint8Array.from(rand(60, 256)), width: 10 },
      b: { data: Uint16Array.from([0, 65535, 0, ...rand(57, 65536)]), width: 12 },
      c: { data: Uint32Array.from([4294967295, 0, 4294967295, ...rand(50, 4294967296)]) },
    };
    const out = unpackChannels(packChannels(input));
    for (const key of ['a', 'b', 'c'] as const) expect([...out[key]]).toEqual([...input[key].data]);
  });
});

describe('baked world data', () => {
  test('heights match the ground function the server uses', () => {
    let worst = 0;
    for (let i = 0; i < visual.heights.length; i++) {
      const x = gridCoord(i % TERRAIN_STRIDE);
      const z = gridCoord(Math.floor(i / TERRAIN_STRIDE));
      worst = Math.max(worst, Math.abs(visual.heights[i] - sampleGroundHeight(x, z)));
    }
    expect(worst, HINT).toBeLessThan(0.001);
  });

  test('normals, colors and splat weights match the builder', () => {
    expect(maxError(visual.normals, terrain.getAttribute('normal').array), HINT).toBeLessThan(0.001);
    expect(maxError(visual.colors, terrain.getAttribute('color').array), HINT).toBeLessThan(0.001);
    expect(maxError(visual.weights, terrain.getAttribute('aSurfaceWeights').array, 1 / 255), HINT).toBeLessThan(0.0025);
  });

  test('grass and cloud textures match the builders', () => {
    const { cloudTerrain, cloudAtlas } = buildCloudTextureData();
    // One step tolerance: Math.sin may round differently on other CPUs
    expect(maxError(visual.grassMap, buildGrassMapData()), HINT).toBeLessThanOrEqual(1);
    expect(maxError(visual.cloudTerrain, cloudTerrain), HINT).toBeLessThanOrEqual(1);
    expect(maxError(visual.cloudAtlas, cloudAtlas), HINT).toBeLessThanOrEqual(1);
  });

  test('colliders answer raycasts like a freshly built BVH', () => {
    const baked = createWorldColliders(visual.heights, decodeWorldCollider(load('world-collider.bin')));
    const fresh = buildColliderGeometries(terrain);
    const pairs = [
      [baked.bvh, new MeshBVH(fresh.walkable, { targetLeafSize: 12 })],
      [baked.obstacleBvh, new MeshBVH(fresh.obstacles, { targetLeafSize: 12 })],
    ] as const;
    const ray = new THREE.Ray();
    let hits = 0;
    let disagreements = 0;
    for (const [a, b] of pairs) {
      for (let i = 0; i < 6000; i++) {
        const spread = i % 2 ? 100 : 440;
        const x = (Math.random() * 2 - 1) * spread;
        const z = (Math.random() * 2 - 1) * spread;
        const angle = Math.random() * Math.PI * 2;
        const level = i % 3 !== 0;
        ray.origin.set(x, level ? sampleGroundHeight(x, z) + 0.6 : 300, z);
        ray.direction.set(level ? Math.cos(angle) : 0, level ? 0 : -1, level ? Math.sin(angle) : 0);
        const da = a.raycastFirst(ray, THREE.DoubleSide)?.distance ?? -1;
        const db = b.raycastFirst(ray, THREE.DoubleSide)?.distance ?? -1;
        if (db >= 0) hits++;
        if (Math.abs(da - db) > 0.05) disagreements++;
      }
    }
    expect(hits).toBeGreaterThan(3000);
    // Rays grazing an edge may fall on either side after rounding positions to 1 mm
    expect(disagreements, HINT).toBeLessThan(12);
  });
});
