import * as THREE from 'three';
import { acceleratedRaycast, type MeshBVH } from 'three-mesh-bvh';
import { unpackTree } from './colliderTree';
import {
  gridCoord,
  TERRAIN_STRIDE,
  TERRAIN_TRIANGLE_COUNT,
  TERRAIN_VERTEX_COUNT,
  writeGridTriangle,
} from './terrainGrid';
import type { WorldCollider } from './worldPacking';

export interface WorldColliderMeshes {
  colliderMesh: THREE.Mesh;
  bvh: MeshBVH;
  obstacleMesh: THREE.Mesh;
  obstacleBvh: MeshBVH;
}

function makeColliderMesh(
  name: string,
  positions: Float32Array,
  index: Uint32Array,
  nodes: Uint8Array
): { mesh: THREE.Mesh; bvh: MeshBVH } {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const bvh = unpackTree(geometry, nodes);
  (geometry as unknown as { boundsTree: MeshBVH }).boundsTree = bvh;

  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ visible: false }));
  mesh.name = name;
  mesh.visible = false;
  mesh.raycast = acceleratedRaycast;
  mesh.updateMatrixWorld(true);
  return { mesh, bvh };
}

export function createWorldColliders(heights: Float32Array, data: WorldCollider): WorldColliderMeshes {
  const { positions: extra, index: extraIndex, deckVertices, deckTriangles } = data;

  const obstacleIndex = new Uint32Array(data.obstacleOrder.length * 3);
  data.obstacleOrder.forEach((tri, slot) => {
    const src = (deckTriangles + tri) * 3;
    for (let k = 0; k < 3; k++) obstacleIndex[slot * 3 + k] = extraIndex[src + k] - deckVertices;
  });
  const obstacle = makeColliderMesh(
    'DaLatWorldObstacleCollider',
    extra.slice(deckVertices * 3),
    obstacleIndex,
    data.obstacleNodes
  );

  const positions = new Float32Array(TERRAIN_VERTEX_COUNT * 3 + extra.length);
  for (let i = 0; i < TERRAIN_VERTEX_COUNT; i++) {
    positions[i * 3] = gridCoord(i % TERRAIN_STRIDE);
    positions[i * 3 + 1] = heights[i];
    positions[i * 3 + 2] = gridCoord(Math.floor(i / TERRAIN_STRIDE));
  }
  positions.set(extra, TERRAIN_VERTEX_COUNT * 3);

  const index = new Uint32Array(data.walkableOrder.length * 3);
  data.walkableOrder.forEach((tri, slot) => {
    if (tri < TERRAIN_TRIANGLE_COUNT) {
      writeGridTriangle(tri, index, slot * 3);
      return;
    }
    const src = (tri - TERRAIN_TRIANGLE_COUNT) * 3;
    for (let k = 0; k < 3; k++) index[slot * 3 + k] = extraIndex[src + k] + TERRAIN_VERTEX_COUNT;
  });
  const walkable = makeColliderMesh('DaLatWorldWalkableCollider', positions, index, data.walkableNodes);

  return {
    colliderMesh: walkable.mesh,
    bvh: walkable.bvh,
    obstacleMesh: obstacle.mesh,
    obstacleBvh: obstacle.bvh,
  };
}
