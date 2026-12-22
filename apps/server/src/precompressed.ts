import { existsSync } from 'node:fs';

/** Best first. The web build writes these next to the original files (apps/web/precompressPlugin.ts) */
const VARIANTS = [
  { encoding: 'br', suffix: '.br' },
  { encoding: 'gzip', suffix: '.gz' },
] as const;

export interface PrecompressedChoice {
  /** File to send: a compressed variant, or the original */
  path: string;
  encoding: 'br' | 'gzip' | null;
  /** The response depends on Accept-Encoding, so caches must keep the variants apart */
  varies: boolean;
}

function acceptsEncoding(acceptEncoding: string, encoding: string): boolean {
  let wildcard = false;
  for (const part of acceptEncoding.toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const q = params.find((p) => p.startsWith('q='));
    const allowed = q === undefined || Number(q.slice(2)) > 0;
    if (name === encoding) return allowed;
    if (name === '*') wildcard = allowed;
  }
  return wildcard;
}

export function choosePrecompressed(
  filePath: string,
  acceptEncoding: string | null
): PrecompressedChoice {
  const available = VARIANTS.filter((v) => existsSync(filePath + v.suffix));
  const match = available.find((v) => acceptsEncoding(acceptEncoding ?? '', v.encoding));
  return {
    path: match ? filePath + match.suffix : filePath,
    encoding: match?.encoding ?? null,
    varies: available.length > 0,
  };
}
