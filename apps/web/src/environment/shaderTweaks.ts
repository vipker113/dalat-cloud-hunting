import { ShaderChunk } from 'three';

const APPLY_LIGHT =
  'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';

/**
 * three.js runs the full lighting calculation for every lantern on every pixel, also far outside its reach.
 * `visible` is false there, so only pixels a lantern actually reaches pay for it.
 */
export function skipUnlitPointLights(chunk: string): string {
  const start = chunk.indexOf('getPointLightInfo( pointLight,');
  const apply = chunk.indexOf(APPLY_LIGHT, start);
  if (start < 0 || apply < 0) return chunk;
  return `${chunk.slice(0, apply)}if ( directLight.visible ) ${chunk.slice(apply)}`;
}

ShaderChunk.lights_fragment_begin = skipUnlitPointLights(ShaderChunk.lights_fragment_begin);
