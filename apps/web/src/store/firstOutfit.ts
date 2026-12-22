import { DEFAULT_OUTFIT, HIGHLAND_PALETTE, type CoatStyleId, type PlayerOutfit } from '@dalat/protocol';

/** Fitted coats; the loose capes and ponchos are for players who pick them */
const COATS: Record<'female' | 'male', ReadonlyArray<CoatStyleId>> = {
  female: ['wool_trench', 'knit_sweater', 'cardigan_vest'],
  male: ['puffer_vest', 'corduroy_safari', 'tweed_overcoat'],
};
const HEADWEAR: ReadonlyArray<PlayerOutfit['headwear']> = ['beanie', 'beret', 'none'];

/** A new visitor's clothes: picked at random, so a group of newcomers does not look like clones */
export function createFirstOutfit(random: () => number = Math.random): PlayerOutfit {
  const pick = <T>(list: ReadonlyArray<T>): T => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
  const gender = random() < 0.5 ? 'female' : 'male';
  return {
    ...DEFAULT_OUTFIT,
    gender,
    coatStyle: pick(COATS[gender]),
    coatColor: pick(HIGHLAND_PALETTE.coats),
    scarfColor: pick(HIGHLAND_PALETTE.scarves),
    hairColor: pick(HIGHLAND_PALETTE.hair),
    headwear: pick(HEADWEAR),
  };
}
