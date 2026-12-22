import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Hiker models carry two simplified triangle lists per body mesh (tools/asset-pipeline/addHikerLods.ts). All levels
 * are joined into one index buffer; which part is drawn is chosen per avatar right before each draw, so avatars
 * keep sharing geometry.
 */
interface IndexRange {
  start: number;
  count: number;
}
const lodRanges = new WeakMap<THREE.BufferGeometry, IndexRange[]>();
const LOD_NODE_RE = /^(.+)_LOD([12])$/;

/** 0 is the full model */
export type AvatarLodLevel = 0 | 1 | 2;

/** Shared by every mesh of one avatar */
export interface AvatarLodState {
  level: AvatarLodLevel;
}

/** Room for raised arms, jumps and riding poses around a standing hiker */
const HIKER_BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.9);

/** Call once per loaded model, after its geometry is final and before it is cloned */
export function joinLodIndices({ scene, parser }: GLTF): void {
  const nodeNames = new Map<number, string>();
  for (const node of parser.json.nodes as Array<{ name?: string; mesh?: number }>) {
    if (node.mesh !== undefined) nodeNames.set(node.mesh, node.name ?? '');
  }

  // Keyed by node name and primitive number: the loader renames meshes that consist of several primitives
  const originals = new Map<string, THREE.Mesh>();
  const simplified: Array<{ mesh: THREE.Mesh; key: string; level: number }> = [];
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const source = parser.associations.get(mesh);
    if (!mesh.isMesh || source?.meshes === undefined) return;
    const name = nodeNames.get(source.meshes) ?? '';
    const match = LOD_NODE_RE.exec(name);
    const key = `${match ? match[1] : name}#${source.primitives ?? 0}`;
    if (match) simplified.push({ mesh, key, level: Number(match[2]) });
    else originals.set(key, mesh);
    const skinned = object as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) skinned.boundingSphere = HIKER_BOUNDS.clone();
  });

  for (const [key, mesh] of originals) {
    const levels = simplified.filter((e) => e.key === key).sort((a, b) => a.level - b.level);
    const lists = [mesh.geometry.index, ...levels.map((e) => e.mesh.geometry.index)];
    if (levels.length === 0 || lists.some((index) => !index)) continue;

    const ranges: IndexRange[] = [];
    const joined = new Uint32Array(lists.reduce((sum, index) => sum + index!.count, 0));
    let start = 0;
    for (const index of lists) {
      joined.set(index!.array, start);
      ranges.push({ start, count: index!.count });
      start += index!.count;
    }
    const compact = mesh.geometry.attributes.position.count <= 65535;
    mesh.geometry.setIndex(new THREE.BufferAttribute(compact ? new Uint16Array(joined) : joined, 1));
    mesh.geometry.setDrawRange(ranges[0].start, ranges[0].count);
    lodRanges.set(mesh.geometry, ranges);
  }
  for (const { mesh } of simplified) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  }
}

function setLevel(geometry: THREE.BufferGeometry, level: number): void {
  const range = lodRanges.get(geometry)?.[level];
  if (range) geometry.setDrawRange(range.start, range.count);
}

/** Lets one cloned avatar switch detail through the returned state */
export function attachAvatarLod(root: THREE.Object3D): AvatarLodState {
  const state: AvatarLodState = { level: 0 };
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !lodRanges.has(mesh.geometry)) return;
    mesh.onBeforeRender = (_gl, _scene, _camera, geometry) => setLevel(geometry, state.level);
    // Nobody can tell the difference in a shadow
    mesh.onBeforeShadow = (_gl, _object, _camera, _shadowCamera, geometry) =>
      setLevel(geometry, Math.max(1, state.level));
  });
  return state;
}

/** Keeps the current level until the distance is clearly past the border, so avatars do not flicker between two */
export function pickAvatarLod(
  distance: number,
  isLightTier: boolean,
  current: AvatarLodLevel
): AvatarLodLevel {
  const near = isLightTier ? 4.5 : 9;
  const far = isLightTier ? 16 : 28;
  if (distance < near * (current === 0 ? 1.12 : 1)) return 0;
  return distance < far * (current <= 1 ? 1.12 : 1) ? 1 : 2;
}
