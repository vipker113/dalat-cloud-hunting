import { expect, test } from 'bun:test';
import { ShaderChunk } from 'three';
import '../shaderTweaks';

// Fails when a three.js update changes the text this relies on
test('point lights are skipped on pixels they do not reach', () => {
  const chunk = ShaderChunk.lights_fragment_begin;
  expect(chunk.split('if ( directLight.visible ) RE_Direct(').length).toBe(2);
  expect(chunk.indexOf('if ( directLight.visible ) RE_Direct(')).toBeLessThan(
    chunk.indexOf('SpotLight spotLight;')
  );
});
