import type * as THREE from 'three';

/**
 * Drawing stays off behind the loading veil until ScenePreparation has compiled every shader, so the first
 * visible frame does not freeze the page. Frame callbacks still run meanwhile.
 */
export const renderGate = {
  open: false,
  /** Full-screen materials of the post-processing chain, for precompiling: those drawn off-screen... */
  listPostMaterials: (): THREE.Material[] => [],
  /** ...and those drawn to the canvas */
  listCanvasMaterials: (): THREE.Material[] => [],
};
