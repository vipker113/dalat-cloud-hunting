import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/**
 * Stores a MeshBVH as triangle order + tree shape only. Node bounds make up most of a serialized BVH but
 * follow from the triangles, so they are recomputed with refit() while loading.
 */
export interface PackedTree {
  /** Source triangle id for every slot of the reordered index */
  order: Uint32Array;
  /** Nodes in depth-first order: split axis (0-2) for inner nodes, LEAF | triangle count for leaves */
  nodes: Uint8Array;
}

const LEAF = 0x80;
const NODE_BYTES = 32;
const NODE_U32 = NODE_BYTES / 4;
const LEAF_FLAG = 0xffff;

export function packTree(geometry: THREE.BufferGeometry, targetLeafSize: number): PackedTree {
  const work = new THREE.BufferGeometry();
  work.setAttribute('position', geometry.getAttribute('position'));
  const source = geometry.getIndex()!.array;
  work.setIndex(new THREE.BufferAttribute(new Uint32Array(source), 1));

  const triangleIds = new Map<string, number[]>();
  for (let t = source.length / 3 - 1; t >= 0; t--) {
    const key = `${source[t * 3]},${source[t * 3 + 1]},${source[t * 3 + 2]}`;
    const ids = triangleIds.get(key);
    if (ids) ids.push(t);
    else triangleIds.set(key, [t]);
  }

  const { roots, index } = MeshBVH.serialize(new MeshBVH(work, { targetLeafSize })) as unknown as {
    roots: ArrayBuffer[];
    index: Uint32Array;
  };
  if (roots.length !== 1) throw new Error('Expected a single BVH root');

  const order = new Uint32Array(index.length / 3);
  for (let slot = 0; slot < order.length; slot++) {
    const key = `${index[slot * 3]},${index[slot * 3 + 1]},${index[slot * 3 + 2]}`;
    order[slot] = triangleIds.get(key)!.pop()!;
  }

  const u32 = new Uint32Array(roots[0]);
  const u16 = new Uint16Array(roots[0]);
  const nodes = new Uint8Array(roots[0].byteLength / NODE_BYTES);
  let nextSlot = 0;
  for (let n = 0; n < nodes.length; n++) {
    if (u16[n * 16 + 15] !== LEAF_FLAG) {
      nodes[n] = u32[n * NODE_U32 + 7];
      continue;
    }
    const count = u16[n * 16 + 14];
    if (count >= LEAF || u32[n * NODE_U32 + 6] !== nextSlot) throw new Error('Unexpected BVH layout');
    nodes[n] = LEAF | count;
    order.subarray(nextSlot, nextSlot + count).sort();
    nextSlot += count;
  }
  return { order, nodes };
}

/** `geometry` must already hold the index in `order` */
export function unpackTree(geometry: THREE.BufferGeometry, nodes: Uint8Array): MeshBVH {
  const root = new ArrayBuffer(nodes.length * NODE_BYTES);
  const u32 = new Uint32Array(root);
  const u16 = new Uint16Array(root);
  // Inner nodes still waiting for their right child
  const pending: number[] = [];
  let slot = 0;
  for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n];
    if (node < LEAF) {
      u32[n * NODE_U32 + 7] = node;
      pending.push(n);
      continue;
    }
    const count = node & ~LEAF;
    u32[n * NODE_U32 + 6] = slot;
    u16[n * 16 + 14] = count;
    u16[n * 16 + 15] = LEAF_FLAG;
    slot += count;
    // A finished left subtree means the next node is the right child of the nearest pending parent
    const parent = pending.pop();
    if (parent !== undefined) u32[parent * NODE_U32 + 6] = n + 1 - parent;
  }

  const bvh = MeshBVH.deserialize(
    { version: 1, roots: [root], index: geometry.getIndex()!.array, indirectBuffer: null } as never,
    geometry,
    { setIndex: false }
  );
  bvh.refit();
  return bvh;
}
