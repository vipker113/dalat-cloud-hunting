import type { AtmosphereSnapshot } from '@dalat/protocol';
import * as THREE from 'three';

/**
 * The light of the current moment, shared by three.js lights and the hand-written shaders so that grass, ground and
 * objects always match. SkyAndLighting updates it once per frame before anything reads it.
 */
export const lighting = {
  /** Direction towards the sun, or towards the moon at night */
  keyDirection: new THREE.Vector3(0.6, 0.6, 0.2).normalize(),
  keyColor: new THREE.Color('#FFF3DC'),
  keyIntensity: 2,
  skyFill: new THREE.Color('#B6D6F6'),
  groundFill: new THREE.Color('#4E5236'),
  fillIntensity: 0.6,
  environmentIntensity: 0.6,
  fogColor: new THREE.Color('#B8D4EE'),
  fogDensity: 0.0006,
  horizonColor: new THREE.Color('#B8DCFA'),
  /** 0 by day, 1 when lanterns and windows light their surroundings */
  lampGlow: 0,
  /** Light reaching a surface that faces the sun, up and down, ready to multiply with a surface color */
  direct: new THREE.Color(),
  ambientUp: new THREE.Color(),
  ambientDown: new THREE.Color(),
};

interface LightKey {
  hour: number;
  key: string;
  keyIntensity: number;
  sky: string;
  ground: string;
  fill: number;
  environment: number;
}

const LIGHT_KEYS: readonly LightKey[] = [
  { hour: 0, key: '#A6BEEC', keyIntensity: 0.95, sky: '#6A86C2', ground: '#2A3548', fill: 1.0, environment: 0.62 },
  { hour: 4.4, key: '#A6BEEC', keyIntensity: 0.9, sky: '#6A86C2', ground: '#2A3548', fill: 1.0, environment: 0.62 },
  { hour: 4.95, key: '#C9AECB', keyIntensity: 0.7, sky: '#9A97BA', ground: '#3A3B4C', fill: 0.95, environment: 0.6 },
  { hour: 5.4, key: '#FFA56C', keyIntensity: 2.9, sky: '#D0B9B2', ground: '#4A423F', fill: 0.8, environment: 0.42 },
  { hour: 6.3, key: '#FFC48C', keyIntensity: 3.9, sky: '#D0CACC', ground: '#4E483A', fill: 0.72, environment: 0.46 },
  { hour: 7.6, key: '#FFE4BE', keyIntensity: 4.4, sky: '#B4D2F4', ground: '#4E4E38', fill: 0.52, environment: 0.46 },
  { hour: 12, key: '#FFF2DA', keyIntensity: 4.9, sky: '#A9CEF6', ground: '#525638', fill: 0.44, environment: 0.42 },
  { hour: 15.6, key: '#FFE6BE', keyIntensity: 4.5, sky: '#B0CEF0', ground: '#525038', fill: 0.48, environment: 0.44 },
  { hour: 17.1, key: '#FFC083', keyIntensity: 3.8, sky: '#CDBDBE', ground: '#4E463A', fill: 0.66, environment: 0.48 },
  { hour: 18.1, key: '#FF9C6C', keyIntensity: 1.5, sky: '#A294B4', ground: '#3C3848', fill: 0.85, environment: 0.6 },
  { hour: 18.8, key: '#A9B8E4', keyIntensity: 0.8, sky: '#6E84BE', ground: '#2C3448', fill: 1.0, environment: 0.62 },
  { hour: 24, key: '#A6BEEC', keyIntensity: 0.95, sky: '#6A86C2', ground: '#2A3548', fill: 1.0, environment: 0.62 },
];

const KEY_SCALE: Record<AtmosphereSnapshot['weather'], number> = {
  golden_cloud_sea: 1,
  morning_mist_boil: 0.86,
  clear_highland_sun: 1,
  cloudy_breeze: 0.8,
  deep_evening_fog: 0.72,
  light_drizzle: 0.42,
};
const FOG_DENSITY: Record<AtmosphereSnapshot['weather'], number> = {
  golden_cloud_sea: 0.0011,
  morning_mist_boil: 0.0019,
  clear_highland_sun: 0.0009,
  cloudy_breeze: 0.0012,
  deep_evening_fog: 0.0026,
  light_drizzle: 0.0024,
};

const MOON_DIRECTION = new THREE.Vector3(-0.42, 0.8, 0.43).normalize();
/** Lower sun would stretch shadows across the whole map */
const MIN_KEY_HEIGHT = 0.12;

const parsedKeys = LIGHT_KEYS.map((k) => ({
  key: new THREE.Color(k.key),
  sky: new THREE.Color(k.sky),
  ground: new THREE.Color(k.ground),
}));

/** 1 while the sun lights the world, 0 while the moon does */
export function sunShare(gameHour: number): number {
  const { smoothstep } = THREE.MathUtils;
  return smoothstep(gameHour, 4.8, 5.15) * (1 - smoothstep(gameHour, 18.35, 18.75));
}

/** How strongly lanterns and windows light their surroundings */
export function lampGlowAt(gameHour: number): number {
  const { smoothstep } = THREE.MathUtils;
  return Math.max(1 - smoothstep(gameHour, 5.0, 6.1), smoothstep(gameHour, 16.9, 18.3));
}

const _direction = new THREE.Vector3();
const _color = new THREE.Color();
const _zenith = new THREE.Color();
const _horizon = new THREE.Color();

/** Moves `lighting` towards the given atmosphere; `blend` is the share of the way to go, 1 jumps there */
export function updateLighting(atmo: AtmosphereSnapshot, blend: number): void {
  const hour = atmo.gameHour;
  let i = 0;
  while (i < LIGHT_KEYS.length - 2 && hour >= LIGHT_KEYS[i + 1].hour) i++;
  const a = LIGHT_KEYS[i];
  const b = LIGHT_KEYS[i + 1];
  const t = THREE.MathUtils.clamp((hour - a.hour) / (b.hour - a.hour), 0, 1);
  const { lerp } = THREE.MathUtils;

  _direction
    .set(atmo.sunDirection[0], Math.max(MIN_KEY_HEIGHT, atmo.sunDirection[1]), atmo.sunDirection[2])
    .normalize()
    .lerp(MOON_DIRECTION, 1 - sunShare(hour))
    .normalize();
  lighting.keyDirection.lerp(_direction, blend).normalize();

  const overcast = 1 - KEY_SCALE[atmo.weather];
  lighting.keyColor.lerp(_color.lerpColors(parsedKeys[i].key, parsedKeys[i + 1].key, t), blend);
  lighting.skyFill.lerp(_color.lerpColors(parsedKeys[i].sky, parsedKeys[i + 1].sky, t), blend);
  lighting.groundFill.lerp(_color.lerpColors(parsedKeys[i].ground, parsedKeys[i + 1].ground, t), blend);
  const keyIntensity = lerp(a.keyIntensity, b.keyIntensity, t) * KEY_SCALE[atmo.weather];
  const fill = lerp(a.fill, b.fill, t) * (1 + overcast * 0.6);
  lighting.keyIntensity = lerp(lighting.keyIntensity, keyIntensity, blend);
  lighting.fillIntensity = lerp(lighting.fillIntensity, fill, blend);
  lighting.environmentIntensity = lerp(
    lighting.environmentIntensity,
    lerp(a.environment, b.environment, t),
    blend
  );
  lighting.lampGlow = lerp(lighting.lampGlow, lampGlowAt(hour), blend);
  lighting.fogDensity = lerp(lighting.fogDensity, FOG_DENSITY[atmo.weather], blend);
  lighting.fogColor.lerp(_color.set(atmo.fogHex), blend);
  lighting.horizonColor.lerp(_color.set(atmo.skyHorizonHex), blend);

  // The same sums three.js does for a matte surface: light divided by pi, plus the blurred sky image
  lighting.direct.copy(lighting.keyColor).multiplyScalar(lighting.keyIntensity / Math.PI);
  _zenith.set(atmo.skyZenithHex);
  _horizon.set(atmo.skyHorizonHex);
  const { fillIntensity, environmentIntensity } = lighting;
  _color.copy(_zenith).lerp(_horizon, 0.45).multiplyScalar(environmentIntensity);
  lighting.ambientUp.copy(lighting.skyFill).multiplyScalar(fillIntensity / Math.PI).add(_color);
  _color.copy(lighting.fogColor).multiplyScalar(environmentIntensity * 0.4);
  lighting.ambientDown.copy(lighting.groundFill).multiplyScalar(fillIntensity / Math.PI).add(_color);
}
