import { expect, test } from 'bun:test';
import { ShaderChunk } from 'three';
import '../shaderTweaks';

// These fail when a three.js update changes the text the tweaks rely on
test('point lights run in one loop that skips lanterns out of reach', () => {
  const chunk = ShaderChunk.lights_fragment_begin;
  const pointLights = chunk.slice(chunk.indexOf('PointLight pointLight;'), chunk.indexOf('SpotLight spotLight;'));
  expect(pointLights).toContain('dot( toLamp, toLamp ) < pointLight.distance');
  expect(pointLights).not.toContain('unroll_loop');
  expect(pointLights).not.toContain('RE_Direct(');
  expect(ShaderChunk.lights_physical_pars_fragment).toContain('vec3 diffuseContribution;');
});

test('haze replaces the three.js fog curve', () => {
  expect(ShaderChunk.fog_fragment).toContain('hazeAmount( fogDensity, vFogDepth )');
});

test('the sun shadow is looked up once per pixel', () => {
  const chunk = ShaderChunk.shadowmap_pars_fragment;
  const start = chunk.indexOf('float getSunShadow(');
  const body = chunk.slice(start, chunk.indexOf('return shadow;', start));
  expect(start).toBeGreaterThan(0);
  expect(body.split('getShadow(').length).toBe(2);
  expect(body).toContain('sunShadowMatrix[ first + 1 ]');
});

test('tone mapping has the extra contrast and color', () => {
  expect(ShaderChunk.tonemapping_pars_fragment).toContain('vec3( 1.18 )');
});
