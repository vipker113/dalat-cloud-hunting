import * as THREE from 'three';

/** Copy with plain float attributes, which can be transformed and merged without losing precision */
export function dequantizeGeometryToFloat32(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const dst = new THREE.BufferGeometry();
  if (src.index) {
    dst.setIndex(src.index.clone());
  }
  for (const name of ['position', 'normal', 'uv', 'color']) {
    const attr = src.getAttribute(name);
    if (!attr) continue;
    const itemSize = attr.itemSize;
    const arr = new Float32Array(attr.count * itemSize);
    for (let i = 0; i < attr.count; i++) {
      arr[i * itemSize] = attr.getX(i);
      if (itemSize >= 2) arr[i * itemSize + 1] = attr.getY(i);
      if (itemSize >= 3) arr[i * itemSize + 2] = attr.getZ(i);
      if (itemSize >= 4) arr[i * itemSize + 3] = attr.getW(i);
    }
    dst.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  return dst;
}

/** First mesh whose name starts with `nodePrefix`, with its node transform applied to the geometry */
export function extractWorldBakedMesh(
  root: THREE.Group,
  nodePrefix: string
): { geo: THREE.BufferGeometry; mat: THREE.Material } | null {
  root.updateMatrixWorld(true);
  let found: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!found && (obj as THREE.Mesh).isMesh && obj.name.startsWith(nodePrefix)) {
      found = obj as THREE.Mesh;
    }
  });
  if (!found) return null;
  const mesh = found as THREE.Mesh;
  const geo = dequantizeGeometryToFloat32(mesh.geometry);
  geo.applyMatrix4(mesh.matrixWorld);
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const mat = Array.isArray(mesh.material) ? mesh.material[0].clone() : mesh.material.clone();
  return { geo, mat };
}
