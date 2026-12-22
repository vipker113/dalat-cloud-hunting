import { describe, expect, test } from 'bun:test';
import { QualityGovernor, SCALE_STEPS } from '../qualityGovernor';

/** Feeds one reading per second and returns the last state */
function run(governor: QualityGovernor, seconds: number, fps: (scale: number) => number, still = true) {
  let state = governor.update(fps(governor.scale), 1, still);
  for (let i = 1; i < seconds; i++) state = governor.update(fps(governor.scale), 1, still);
  return state;
}

describe('QualityGovernor', () => {
  test('changes nothing at 60 FPS', () => {
    expect(run(new QualityGovernor('high'), 120, () => 60)).toEqual({ tier: 'high', scale: 1 });
  });

  test('lowers sharpness before the tier when pixels are the problem', () => {
    const governor = new QualityGovernor('high');
    // Fast enough once a quarter of the pixels are gone
    const state = run(governor, 40, (scale) => Math.min(60, 42 / scale ** 2));
    expect(state.tier).toBe('high');
    expect(state.scale).toBeLessThan(1);
  });

  test('drops the tier, at full sharpness, when fewer pixels do not help', () => {
    const governor = new QualityGovernor('high');
    expect(run(governor, 30, () => 40).tier).not.toBe('high');
    expect(governor.scale).toBe(1);
  });

  test('goes straight to the light tier when the game barely moves', () => {
    expect(run(new QualityGovernor('high'), 12, () => 12).tier).toBe('mobile');
  });

  test('does not climb back to a tier that was too slow', () => {
    const governor = new QualityGovernor('high');
    run(governor, 30, () => 12);
    expect(run(governor, 300, () => 60).tier).toBe('mobile');
  });

  test('keeps full sharpness on a display capped at 50 FPS', () => {
    expect(run(new QualityGovernor('medium'), 120, () => 50)).toEqual({ tier: 'medium', scale: 1 });
  });

  test('restores sharpness once frames are fast again', () => {
    const governor = new QualityGovernor('high');
    run(governor, 20, (scale) => Math.min(60, 42 / scale ** 2));
    expect(governor.scale).toBeLessThan(1);
    expect(run(governor, 60, () => 60).scale).toBe(1);
  });

  test('tries a too demanding sharpness less and less often', () => {
    const governor = new QualityGovernor('high');
    let changes = 0;
    let previous = governor.scale;
    for (let i = 0; i < 600; i++) {
      const { scale } = governor.update(governor.scale > 0.9 ? 44 : 60, 1, true);
      if (scale !== previous) changes++;
      previous = scale;
    }
    expect(changes).toBeLessThan(16);
    expect(SCALE_STEPS).toContain(governor.scale);
  });

  test('a tier picked by the player becomes the new limit', () => {
    const governor = new QualityGovernor('mobile');
    governor.setTier('high');
    expect(run(governor, 30, () => 60).tier).toBe('high');
  });
});
