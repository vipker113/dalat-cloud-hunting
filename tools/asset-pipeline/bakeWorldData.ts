/**
 * Precomputes terrain, grass, cloud and collider data so browsers load it instead of computing it at startup.
 * Run after changing packages/protocol terrain functions or any *Build.ts file in apps/web/src:
 *   bun tools/asset-pipeline/bakeWorldData.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bakeWorldCollider, bakeWorldVisual } from '../../apps/web/src/world/worldBake';

const OUT_DIR = join(import.meta.dir, '../../apps/web/src/world/baked');
mkdirSync(OUT_DIR, { recursive: true });

for (const [file, bake] of [
  ['world-visual.bin', bakeWorldVisual],
  ['world-collider.bin', bakeWorldCollider],
] as const) {
  const raw = bake();
  const packed = gzipSync(raw, { level: 9 });
  writeFileSync(join(OUT_DIR, file), packed);
  console.log(`[BakeWorld] ${file}: ${(raw.length / 1024).toFixed(0)} KB -> ${(packed.length / 1024).toFixed(0)} KB`);
}
