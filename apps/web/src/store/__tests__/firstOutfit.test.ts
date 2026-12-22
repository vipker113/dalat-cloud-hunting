import { describe, expect, test } from 'bun:test';
import { getCoatGender, HIGHLAND_PALETTE } from '@dalat/protocol';
import { createFirstOutfit } from '../firstOutfit';

describe('first outfit', () => {
  test('always fits the character and stays inside the palettes', () => {
    for (let i = 0; i <= 20; i++) {
      const outfit = createFirstOutfit(() => i / 20);
      expect(getCoatGender(outfit.coatStyle)).toBe(outfit.gender!);
      expect(HIGHLAND_PALETTE.coats).toContain(outfit.coatColor as never);
      expect(HIGHLAND_PALETTE.scarves).toContain(outfit.scarfColor as never);
      expect(HIGHLAND_PALETTE.hair).toContain(outfit.hairColor as never);
    }
  });

  test('newcomers do not all look the same', () => {
    const looks = new Set(Array.from({ length: 40 }, () => JSON.stringify(createFirstOutfit())));
    expect(looks.size).toBeGreaterThan(20);
  });
});
