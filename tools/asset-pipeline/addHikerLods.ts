/**
 * Adds two simplified versions of every hiker body mesh to the hiker models. They are extra triangle lists over the
 * same vertices, stored as nodes named "<mesh>_LOD1" and "<mesh>_LOD2", so they add only a few kilobytes and move
 * with the same skeleton. Safe to run again: existing LOD nodes are replaced.
 *   bun tools/asset-pipeline/addHikerLods.ts
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const MODEL_DIR = join(import.meta.dir, '../../apps/web/public/assets/models');
const FILES = ['hiker_f_adventurer.glb', 'hiker_f_casual.glb', 'hiker_m_jacket.glb', 'hiker_m_sweater.glb'];
/** Share of triangles to keep and the largest allowed deviation, relative to the mesh size */
const LEVELS = [
  { ratio: 0.34, error: 0.012 },
  { ratio: 0.1, error: 0.045 },
];
const NORMAL_WEIGHT = 0.4;

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
MeshoptSimplifier.useExperimentalFeatures = true;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});

function toFloats(primitive: Primitive, semantic: string): Float32Array {
  const accessor = primitive.getAttribute(semantic)!;
  const out = new Float32Array(accessor.getCount() * 3);
  const element: number[] = [];
  for (let i = 0; i < accessor.getCount(); i++) out.set(accessor.getElement(i, element).slice(0, 3), i * 3);
  return out;
}

function simplify(primitive: Primitive, ratio: number, error: number): Uint32Array {
  const indices = new Uint32Array(primitive.getIndices()!.getArray()!);
  const target = Math.floor((indices.length * ratio) / 3) * 3;
  const [simplified] = MeshoptSimplifier.simplifyWithAttributes(
    indices,
    toFloats(primitive, 'POSITION'),
    3,
    toFloats(primitive, 'NORMAL'),
    3,
    [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT],
    null,
    target,
    error,
    // Neighbouring garments are separate meshes; moving their open edges would open gaps
    ['LockBorder']
  );
  return simplified;
}

for (const file of FILES) {
  const path = join(MODEL_DIR, file);
  const before = statSync(path).size;
  const doc = await io.read(path);
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  for (const node of root.listNodes()) if (/_LOD\d$/.test(node.getName())) node.dispose();
  await doc.transform(prune({ keepAttributes: true, keepLeaves: true, keepSolidTextures: true }));

  const triangles = [0, 0, 0];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || !node.getSkin()) continue;
    for (const primitive of mesh.listPrimitives()) triangles[0] += primitive.getIndices()!.getCount() / 3;
    LEVELS.forEach(({ ratio, error }, level) => {
      const name = `${node.getName()}_LOD${level + 1}`;
      const lodMesh = doc.createMesh(name);
      for (const primitive of mesh.listPrimitives()) {
        const indices = simplify(primitive, ratio, error);
        triangles[level + 1] += indices.length / 3;
        const accessor = doc
          .createAccessor()
          .setType('SCALAR')
          .setArray(new Uint16Array(indices))
          .setBuffer(buffer);
        lodMesh.addPrimitive(
          doc.createPrimitive().setIndices(accessor).setAttribute('POSITION', primitive.getAttribute('POSITION'))
        );
      }
      root.listScenes()[0].addChild(doc.createNode(name).setMesh(lodMesh));
    });
  }

  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
    method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
  });
  await io.write(path, doc);
  const after = statSync(path).size;
  console.log(
    `[HikerLods] ${file}: ${triangles.join(' / ')} triangles, ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`
  );
}
