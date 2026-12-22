/**
 * Packs the textured scenery models for the web: the cafe and the bridge share one file so their identical timber
 * textures download once, and every texture is re-encoded as WebP. Requires `cwebp` (brew install webp).
 *   bun tools/asset-pipeline/packWebModels.ts [output file names, default: all]
 *
 * Sources live in assets_src/web_glb. When tools/*.py re-export one of them, copy the new file there and run this again.
 */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, mergeDocuments, prune, quantize, reorder, unpartition } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const SRC_DIR = join(import.meta.dir, '../../assets_src/web_glb');
const OUT_DIR = join(import.meta.dir, '../../apps/web/public/assets/models');

const COLOR_QUALITY = 66;
const NORMAL_QUALITY = 72;

const PACKS: Record<string, string[]> = {
  'hero_cafe_mo_suong_cau_go_bridge.glb': ['cafe_mo_suong.glb', 'cau_go_bridge.glb'],
  'ph_botanicals.glb': ['ph_botanicals.glb'],
  'ph_wooden_bench.glb': ['ph_wooden_bench.glb'],
  'campfire_stage.glb': ['campfire_stage.glb'],
  'dalat_pines.glb': ['dalat_pines.glb'],
};

/** Models whose positions may be rounded to a fraction of a millimeter */
const COMPACT_POSITIONS = new Set(['dalat_pines.glb']);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
});
const tmp = mkdtempSync(join(tmpdir(), 'dalat-pack-'));

function encodeWebp(image: Uint8Array, quality: number): Uint8Array {
  const input = join(tmp, 'in');
  const output = join(tmp, 'out.webp');
  writeFileSync(input, image);
  const run = Bun.spawnSync([
    'cwebp', '-quiet', '-m', '6', '-q', String(quality), '-alpha_q', '90', '-sharp_yuv', '-exact', input, '-o', output,
  ]);
  // -exact keeps leaf color under transparent pixels, otherwise mipmaps get dark edges
  if (!run.success) throw new Error(`cwebp failed: ${run.stderr.toString()}`);
  return new Uint8Array(readFileSync(output));
}

function compressTextures(doc: Document): void {
  const normalMaps = new Set(doc.getRoot().listMaterials().map((m) => m.getNormalTexture()));
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage()!;
    const encoded = encodeWebp(image, normalMaps.has(texture) ? NORMAL_QUALITY : COLOR_QUALITY);
    if (encoded.length >= image.length) continue;
    texture.setImage(encoded).setMimeType('image/webp');
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);
}

const requested = process.argv.slice(2);
for (const [outFile, sources] of Object.entries(PACKS)) {
  if (requested.length > 0 && !requested.includes(outFile)) continue;
  const doc = await io.read(join(SRC_DIR, sources[0]));
  for (const source of sources.slice(1)) mergeDocuments(doc, await io.read(join(SRC_DIR, source)));

  const [scene, ...otherScenes] = doc.getRoot().listScenes();
  for (const other of otherScenes) {
    for (const node of other.listChildren()) scene.addChild(node);
    other.dispose();
  }
  await doc.transform(dedup(), prune(), unpartition());
  compressTextures(doc);
  // Positions stay unquantized: HeroLandmarks.tsx reads them in meters to extend the bridge posts to the ground
  await doc.transform(
    reorder({ encoder: MeshoptEncoder }),
    quantize({ pattern: COMPACT_POSITIONS.has(outFile) ? /.*/ : /^(NORMAL|TANGENT)$/, quantizeNormal: 10 })
  );
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
    method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
  });
  await io.write(join(OUT_DIR, outFile), doc);

  const before = sources.reduce((sum, s) => sum + statSync(join(SRC_DIR, s)).size, 0);
  const after = statSync(join(OUT_DIR, outFile)).size;
  console.log(`[PackModels] ${outFile}: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`);
}
rmSync(tmp, { recursive: true });
