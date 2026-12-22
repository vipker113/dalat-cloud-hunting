import { expect, test } from 'bun:test';
import { computeWorldAtmosphere } from '@dalat/protocol';
import { lampGlowAt, lighting, sunShare, updateLighting } from '../lighting';

test('lanterns glow at night only', () => {
  expect(lampGlowAt(2)).toBe(1);
  expect(lampGlowAt(12)).toBe(0);
  expect(lampGlowAt(20)).toBe(1);
});

test('the moon takes over from the sun at night', () => {
  expect(sunShare(1)).toBe(0);
  expect(sunShare(12)).toBe(1);
  expect(sunShare(22)).toBe(0);
});

test('light changes smoothly through the whole day', () => {
  updateLighting(computeWorldAtmosphere(0, 0, 'clear_highland_sun'), 1);
  let previous = lighting.keyIntensity;
  for (let hour = 0.05; hour < 24; hour += 0.05) {
    updateLighting(computeWorldAtmosphere(0, hour, 'clear_highland_sun'), 1);
    expect(Math.abs(lighting.keyIntensity - previous)).toBeLessThan(0.35);
    expect(lighting.keyDirection.y).toBeGreaterThan(0.1);
    expect(lighting.keyDirection.length()).toBeCloseTo(1, 5);
    for (const value of [...lighting.direct, ...lighting.ambientUp, ...lighting.ambientDown]) {
      expect(value).toBeGreaterThan(0);
    }
    previous = lighting.keyIntensity;
  }
});
