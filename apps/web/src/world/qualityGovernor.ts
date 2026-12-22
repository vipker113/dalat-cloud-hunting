import type { QualityTier } from '../store/gameStore';

export const TIER_ORDER: readonly QualityTier[] = ['mobile', 'medium', 'high'];
/** Sharpness levels to try before giving up on a tier */
export const SCALE_STEPS: readonly number[] = [1, 0.85, 0.72, 0.62];

const SOFTEN_BELOW_FPS = 52;
const DROP_TIER_BELOW_FPS = 48;
const VERY_LOW_FPS = 24;
const RECOVER_ABOVE_FPS = 57;
const SOFTEN_AFTER_SEC = 2;
const DROP_TIER_AFTER_SEC = 3;
const SHARPEN_AFTER_SEC = 8;
const MAX_SHARPEN_AFTER_SEC = 120;
const RAISE_TIER_AFTER_SEC = 6;
/** Slowing down this soon after sharpening means that sharpness is too much for the device */
const REGRET_SEC = 12;
/** Fewer pixels must help at least this much, otherwise the slowness has another cause */
const MIN_GAIN = 1.06;

export interface QualityState {
  tier: QualityTier;
  scale: number;
}

/**
 * Turns one frame-rate reading per second into quality changes: sharpness first, then the tier. Tiers change
 * shadows, plants and effects visibly, while a slightly softer image is hard to notice.
 */
export class QualityGovernor {
  private step = 0;
  private slowSec = 0;
  private fastSec = 0;
  private cooldownSec: number;
  private sharpenAfterSec = SHARPEN_AFTER_SEC;
  private sinceSharpenSec = Infinity;
  /** Frame rate at full sharpness, to judge whether softening helps */
  private fpsAtFullScale = 0;
  /** Softening did not help on this tier */
  private scaleUseless = false;
  /** Highest tier to return to on its own: where the device started, lowered whenever a tier proves too slow */
  private ceiling: number;
  private tier: QualityTier;

  constructor(tier: QualityTier, initialCooldownSec = 0) {
    this.tier = tier;
    this.ceiling = TIER_ORDER.indexOf(tier);
    this.cooldownSec = initialCooldownSec;
  }

  get scale(): number {
    return SCALE_STEPS[this.step];
  }

  hold(seconds: number): void {
    this.cooldownSec = Math.max(this.cooldownSec, seconds);
  }

  /** Call when the player picks a tier */
  setTier(tier: QualityTier): void {
    if (tier === this.tier) return;
    this.enterTier(tier);
    this.ceiling = TIER_ORDER.indexOf(tier);
  }

  /** `elapsedSec` is the length of the measured window */
  update(fps: number, elapsedSec: number, standingStill: boolean): QualityState {
    this.sinceSharpenSec += elapsedSec;
    if (this.cooldownSec > 0) {
      this.cooldownSec -= elapsedSec;
    } else if (fps < SOFTEN_BELOW_FPS) {
      this.slowSec += elapsedSec;
      this.fastSec = 0;
      this.onSlow(fps);
    } else {
      this.slowSec = 0;
      this.fastSec = fps >= RECOVER_ABOVE_FPS ? this.fastSec + elapsedSec : 0;
      if (this.fastSec > 0) this.onFast(standingStill);
    }
    return { tier: this.tier, scale: this.scale };
  }

  private onSlow(fps: number): void {
    const lastStep = SCALE_STEPS.length - 1;
    if (this.step < lastStep && !this.scaleUseless) {
      if (this.slowSec < SOFTEN_AFTER_SEC) return;
      if (this.step === 0) this.fpsAtFullScale = fps;
      if (this.sinceSharpenSec < REGRET_SEC) {
        this.sharpenAfterSec = Math.min(MAX_SHARPEN_AFTER_SEC, this.sharpenAfterSec * 2);
      }
      this.step = fps < VERY_LOW_FPS ? lastStep : this.step + 1;
      this.settle(1);
      return;
    }
    if (this.step > 0 && fps < this.fpsAtFullScale * MIN_GAIN) {
      // The processor, a frame cap or power saving is the limit: a soft image would be for nothing
      this.scaleUseless = true;
      this.step = 0;
    }
    if (fps >= DROP_TIER_BELOW_FPS || this.slowSec < DROP_TIER_AFTER_SEC) return;
    const index = TIER_ORDER.indexOf(this.tier);
    if (index === 0) return;
    const next = fps < VERY_LOW_FPS ? 0 : index - 1;
    this.ceiling = next;
    this.enterTier(TIER_ORDER[next]);
  }

  private onFast(standingStill: boolean): void {
    if (this.step > 0) {
      if (this.fastSec < this.sharpenAfterSec) return;
      this.step -= 1;
      this.sinceSharpenSec = 0;
      this.settle(1);
      return;
    }
    // A tier change is visible, so never do it while the player is moving
    const index = TIER_ORDER.indexOf(this.tier);
    if (this.fastSec >= RAISE_TIER_AFTER_SEC && index < this.ceiling && standingStill) {
      this.enterTier(TIER_ORDER[index + 1]);
    }
  }

  private enterTier(tier: QualityTier): void {
    this.tier = tier;
    this.step = 0;
    this.scaleUseless = false;
    this.sharpenAfterSec = SHARPEN_AFTER_SEC;
    this.settle(4);
  }

  private settle(cooldownSec: number): void {
    this.slowSec = 0;
    this.fastSec = 0;
    this.cooldownSec = cooldownSec;
  }
}
