import type { QualityTier } from '../store/gameStore';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';

interface ShadowQuality {
  /** Pixels per side, for each of the two maps */
  mapSize: number;
  /** The near map ends here (meters from the camera) */
  nearRange: number;
  range: number;
}

const SHADOW_QUALITY: Record<QualityTier, ShadowQuality> = {
  high: { mapSize: 2048, nearRange: 26, range: 200 },
  medium: { mapSize: 1024, nearRange: 22, range: 150 },
  mobile: { mapSize: 640, nearRange: 16, range: 90 },
};

/** Sunlight with a crisp shadow map around the player and a coarse one that reaches across the valley */
export class ValleySun extends SunLight {
  private nearRange = SHADOW_QUALITY.high.nearRange;

  constructor() {
    super('#FFF3DC', 2);
    this.name = 'ValleySun';
    this.castShadow = true;
    this.shadow.bias = -0.00022;
    this.shadow.normalBias = 0.03;
    this.shadow.radius = 1.6;
    // three.js puts the border between the maps near the middle of the range; the crisp one should stay small
    const splits = (this.shadow as unknown as { _cascadeSplits: number[] })._cascadeSplits;
    Object.defineProperty(splits, 1, { get: () => this.nearRange, set: () => {} });
  }

  setQuality(tier: QualityTier): void {
    const { mapSize, nearRange, range } = SHADOW_QUALITY[tier];
    const { shadow } = this;
    this.nearRange = nearRange;
    shadow.camera.far = range;
    if (shadow.mapSize.width === mapSize) return;
    shadow.mapSize.set(mapSize, mapSize);
    shadow.map?.dispose();
    shadow.map = null;
  }
}
