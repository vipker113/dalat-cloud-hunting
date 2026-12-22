import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { choosePrecompressed } from '../precompressed';

const dir = mkdtempSync(join(tmpdir(), 'precompressed-'));
const script = join(dir, 'app.js');
const image = join(dir, 'photo.webp');
const gzipOnly = join(dir, 'old.css');
for (const path of [script, `${script}.br`, `${script}.gz`, image, gzipOnly, `${gzipOnly}.gz`]) {
  writeFileSync(path, 'x');
}
afterAll(() => rmSync(dir, { recursive: true }));

describe('choosePrecompressed', () => {
  test('prefers Brotli, then gzip, then the original', () => {
    expect(choosePrecompressed(script, 'gzip, deflate, br, zstd')).toEqual({
      path: `${script}.br`,
      encoding: 'br',
      varies: true,
    });
    expect(choosePrecompressed(script, 'gzip, deflate').path).toBe(`${script}.gz`);
    expect(choosePrecompressed(script, null)).toEqual({ path: script, encoding: null, varies: true });
    expect(choosePrecompressed(gzipOnly, 'br, gzip').encoding).toBe('gzip');
  });

  test('respects encodings the client refuses', () => {
    expect(choosePrecompressed(script, 'br;q=0, gzip;q=0.5').encoding).toBe('gzip');
    expect(choosePrecompressed(script, 'identity, *;q=0').encoding).toBeNull();
    expect(choosePrecompressed(script, '*').encoding).toBe('br');
  });

  test('sends files without a variant as they are', () => {
    expect(choosePrecompressed(image, 'br, gzip')).toEqual({ path: image, encoding: null, varies: false });
  });
});
