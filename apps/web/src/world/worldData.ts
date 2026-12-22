import { unpackChannels, type ChannelArray } from './packedChannels';
import colliderUrl from './baked/world-collider.bin?url';
import visualUrl from './baked/world-visual.bin?url';
import {
  decodeWorldCollider,
  decodeWorldVisual,
  type WorldCollider,
  type WorldVisual,
} from './worldPacking';

async function gunzip(res: Response): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'function' && res.body) {
    const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  // Safari before 16.4
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  return gunzipSync(new Uint8Array(await res.arrayBuffer()));
}

const RETRY_DELAYS_MS = [600, 1800, 4000];

async function fetchPacked(url: string): Promise<Record<string, ChannelArray>> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return unpackChannels(await gunzip(res));
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

let visual: WorldVisual | null = null;
let visualPromise: Promise<WorldVisual> | null = null;
let colliderPromise: Promise<WorldCollider> | null = null;

export function loadWorldVisual(): Promise<WorldVisual> {
  visualPromise ??= fetchPacked(visualUrl).then((raw) => (visual = decodeWorldVisual(raw)));
  return visualPromise;
}

export function loadWorldCollider(): Promise<WorldCollider> {
  colliderPromise ??= fetchPacked(colliderUrl).then(decodeWorldCollider);
  return colliderPromise;
}

/** The 3D world only mounts after loadWorldVisual() resolves, so scene components can read this synchronously */
export function getWorldVisual(): WorldVisual {
  if (!visual) throw new Error('World data is not loaded yet');
  return visual;
}
