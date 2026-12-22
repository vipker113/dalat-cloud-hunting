import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { Plugin } from 'vite';

/** WebP and the baked .bin files are already compressed */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.glb']);
/** A variant that saves less than this is not worth shipping */
const MAX_SIZE_RATIO = 0.95;

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** Writes `.br` and `.gz` next to each compressible build output, for the game server to send as they are */
export function precompress(): Plugin {
  let outDir = '';
  return {
    name: 'precompress',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle(error?: Error) {
      // Vercel compresses responses itself
      if (error || process.env.VERCEL) return;
      const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
      const files = entries.filter((e) => e.isFile() && COMPRESSIBLE.has(extname(e.name)));
      await Promise.all(
        files.map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          const source = await readFile(path);
          const [br, gz] = await Promise.all([
            brotliAsync(source, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: source.length } }),
            gzipAsync(source, { level: 9 }),
          ]);
          const limit = source.length * MAX_SIZE_RATIO;
          if (br.length < limit) await writeFile(`${path}.br`, br);
          if (gz.length < limit) await writeFile(`${path}.gz`, gz);
        })
      );
    },
  };
}
