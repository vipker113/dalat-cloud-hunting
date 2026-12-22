import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { sampleGroundHeight, WORLD_CONSTANTS } from '@dalat/protocol';
import { useGameStore, type QualityTier } from '../store/gameStore';
import { TERRAIN_STRIDE } from './terrainGrid';
import { getWorldVisual } from './worldData';

const GRASS_MAP_RES = 256;
const WORLD_HALF = WORLD_CONSTANTS.HALF_SIZE; // 450m
const WORLD_SPAN = WORLD_HALF * 2; // 900m
/** Square of world-snapped sectors around the player; three.js skips the ones out of view */
const SECTOR_GRID = 6;
const SECTOR_SPAN = 15.5;
const SECTOR_COUNT = SECTOR_GRID * SECTOR_GRID;
const TUFTS_PER_SECTOR = 4200;
const TIER_DENSITY: Record<QualityTier, number> = { high: 1, medium: 0.55, mobile: 0.24 };

/**
 * Grass gets sparser with distance while each blade gets wider, so the meadow reaches further with fewer triangles.
 * The shader uses the same curve: a tuft is drawn while its rank is below the density at its distance.
 */
const THIN_FROM = 7;
const THIN_TO = 30;
const FAR_DENSITY = 0.14;
/** Sectors hop when the player crosses half a sector, which must happen beyond the outer fade */
const FADE_FROM = 27;
const FADE_TO = (SECTOR_GRID / 2 - 0.5) * SECTOR_SPAN - 0.5;
/** Sectors at least this far away use blades with fewer triangles */
const SIMPLE_BLADES_FROM = 11;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function seeded(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Terrain color at every grid point, so distant grass blends into the hillside behind it */
function createTerrainColorTexture(): THREE.DataTexture {
  const { colors } = getWorldVisual();
  const data = new Uint8Array(TERRAIN_STRIDE * TERRAIN_STRIDE * 4);
  for (let i = 0; i < data.length / 4; i++) {
    // Square roots keep dark tones precise in 8 bits; the shader squares them again
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(Math.sqrt(colors[i * 3 + c]) * 255);
  }
  const tex = new THREE.DataTexture(data, TERRAIN_STRIDE, TERRAIN_STRIDE, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Ground height (R), growth density (G) and pink-meadow mask (B), baked by grassMapBuild.ts */
function createGrassTerrainTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    getWorldVisual().grassMap,
    GRASS_MAP_RES,
    GRASS_MAP_RES,
    THREE.RGBAFormat,
    THREE.HalfFloatType
  );
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * A tuft of slender arched blades at uneven angles. `simple` drops the rearmost blade and the middle segments for
 * tufts too far away to show their curve.
 */
function createTuftGeometry(simple: boolean): THREE.BufferGeometry {
  const specs: Array<{
    yaw: number;
    ox: number;
    oz: number;
    hScale: number;
    archScale: number;
    wScale: number;
  }> = [
    { yaw: 0.12, ox: 0.0, oz: 0.0, hScale: 1.0, archScale: 1.15, wScale: 1.05 },
    { yaw: 1.72, ox: 0.055, oz: -0.035, hScale: 0.86, archScale: 1.32, wScale: 0.96 },
    { yaw: 3.35, ox: -0.048, oz: -0.042, hScale: 0.78, archScale: 1.38, wScale: 0.92 },
    { yaw: -1.38, ox: -0.042, oz: 0.052, hScale: 0.68, archScale: 1.46, wScale: 0.88 },
  ];

  if (simple) specs.length = 3;

  let baseVerts: Array<[number, number, number]> = [
    [-0.028, 0.0, 0.0],
    [0.028, 0.0, 0.0],
    [-0.021, 0.35, 0.055],
    [0.021, 0.35, 0.055],
    [-0.012, 0.70, 0.155],
    [0.012, 0.70, 0.155],
    [0.0, 0.95, 0.31],
  ];

  let baseNorms: Array<[number, number, number]> = [
    [-0.22, 0.42, 0.88],
    [0.22, 0.42, 0.88],
    [-0.18, 0.56, 0.81],
    [0.18, 0.56, 0.81],
    [-0.12, 0.74, 0.66],
    [0.12, 0.74, 0.66],
    [0.0, 0.9, 0.44],
  ];

  let baseIdx = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6];
  if (simple) {
    const kept = [0, 1, 4, 5, 6];
    baseVerts = kept.map((v) => baseVerts[v]);
    baseNorms = kept.map((v) => baseNorms[v]);
    baseIdx = [0, 1, 2, 1, 3, 2, 2, 3, 4];
  }

  const vertsPerBlade = baseVerts.length;
  const trisPerBlade = baseIdx.length / 3;
  const positions = new Float32Array(specs.length * vertsPerBlade * 3);
  const normals = new Float32Array(specs.length * vertsPerBlade * 3);
  const indices = new Uint16Array(specs.length * trisPerBlade * 3);

  for (let b = 0; b < specs.length; b++) {
    const sp = specs[b];
    const cy = Math.cos(sp.yaw);
    const sy = Math.sin(sp.yaw);
    const vBase = b * vertsPerBlade;
    const iBase = b * trisPerBlade * 3;

    for (let v = 0; v < vertsPerBlade; v++) {
      const [bx, by, bz] = baseVerts[v];
      const lx = bx * sp.wScale;
      const ly = by * sp.hScale;
      const lz = bz * sp.archScale * sp.hScale;

      const rx = lx * cy - lz * sy + sp.ox;
      const rz = lx * sy + lz * cy + sp.oz;

      const [nx, ny, nz] = baseNorms[v];
      const rnx = nx * cy - nz * sy;
      const rnz = nx * sy + nz * cy;

      const o = (vBase + v) * 3;
      positions[o] = rx;
      positions[o + 1] = ly;
      positions[o + 2] = rz;
      normals[o] = rnx;
      normals[o + 1] = ny;
      normals[o + 2] = rnz;
    }

    for (let k = 0; k < baseIdx.length; k++) {
      indices[iBase + k] = vBase + baseIdx[k];
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

const GRASS_VERT = /* glsl */ `
  attribute vec4 aBladeInstance; // offset x, offset z, yaw, random

  uniform sampler2D uGrassTerrainTex;
  uniform vec3 uFocusPos;
  uniform vec3 uPlayerPos;
  uniform vec3 uCamPos;
  uniform vec2 uCamForwardXZ;
  uniform float uTime;
  uniform float uWindStrength;
  uniform float uTierDensity;
  uniform sampler2D uTerrainColorTex;

  varying float vBladeH;
  varying float vPinkMask;
  varying float vColorSeed;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vTerrainColor;
  varying float vFar;

  void hide() {
    gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
    vWorldPos = vec3(0.0);
    vWorldNormal = vec3(0.0, 1.0, 0.0);
    vTerrainColor = vec3(0.0);
    vFar = 0.0;
  }

  vec4 sampleGrassField(vec2 worldXZ) {
    vec2 uv = clamp((worldXZ + ${WORLD_HALF.toFixed(1)}) / ${WORLD_SPAN.toFixed(1)}, 0.001, 0.999);
    return texture2D(uGrassTerrainTex, uv);
  }

  void main() {
    vBladeH = clamp(position.y, 0.0, 1.0);
    vColorSeed = aBladeInstance.w;

    vPinkMask = 0.0;

    // Every sector shares one set of tufts; mirroring it per sector hides the repetition
    vec2 sectorCenterXZ = modelMatrix[3].xz;
    vec2 sectorCell = floor(sectorCenterXZ / ${SECTOR_SPAN.toFixed(1)});
    vec2 mirror = 1.0 - 2.0 * mod(sectorCell, 2.0);
    vec2 cellXZ = sectorCenterXZ + aBladeInstance.xy * mirror;

    // Skip tufts behind the camera before any texture is read
    vec2 fromCamXZ = cellXZ - uCamPos.xz;
    float camDistXZ = length(fromCamXZ);
    if (camDistXZ > 4.0 && dot(fromCamXZ / camDistXZ, uCamForwardXZ) < -0.24) {
      hide();
      return;
    }

    float focusDist = length(cellXZ - uFocusPos.xz);
    float density = uTierDensity * mix(1.0, ${FAR_DENSITY.toFixed(2)}, smoothstep(${THIN_FROM.toFixed(1)}, ${THIN_TO.toFixed(1)}, focusDist));
    float rank = float(gl_InstanceID) / ${TUFTS_PER_SECTOR.toFixed(1)};
    float grow = 1.0 - smoothstep(density * 0.8, density, rank);
    float rimScale = (1.0 - smoothstep(${FADE_FROM.toFixed(1)}, ${FADE_TO.toFixed(1)}, focusDist)) * grow;
    if (rimScale <= 0.01) {
      hide();
      return;
    }
    vFar = smoothstep(10.0, 32.0, focusDist);

    vec4 field = sampleGrassField(cellXZ);
    // Exact HalfFloat ground elevation (monotonic hardware LinearFilter — zero floating contour steps!)
    float groundY = field.r;
    float growth = field.g;
    vPinkMask = field.b;

    // Cull cleanly on wooden decks, basalt trail cores, steep cliffs, and right against the camera lens
    float camLensDist = length(vec3(cellXZ.x, groundY + 0.18, cellXZ.y) - uCamPos);
    float lensClearMask = smoothstep(0.45, 1.55, camLensDist);
    float activeMask = smoothstep(0.12, 0.38, growth) * rimScale * lensClearMask;
    if (activeMask <= 0.01) {
      hide();
      return;
    }
    vec3 terrainRoot = texture2D(uTerrainColorTex, (cellXZ + ${WORLD_HALF.toFixed(1)}) / ${WORLD_SPAN.toFixed(1)}).rgb;
    vTerrainColor = terrainRoot * terrainRoot;

    float bladeHeight = (0.24 + aBladeInstance.w * 0.25 + vPinkMask * 0.14) * activeMask;
    // Fewer, wider blades cover the same ground
    float bladeWidth = (0.88 + aBladeInstance.w * 0.34) * clamp(inversesqrt(density), 1.0, 2.6);

    float c = cos(aBladeInstance.z);
    float s = sin(aBladeInstance.z);
    vec3 localPos = vec3(position.x * bladeWidth, position.y * bladeHeight, position.z * bladeHeight);
    vec3 rotatedPos = vec3(
      localPos.x * c - localPos.z * s,
      localPos.y,
      localPos.x * s + localPos.z * c
    );

    // 2. Rolling Da Lat Highland Wind Waves + High-Frequency Flutter
    float bendFactor = vBladeH * vBladeH;
    float gustWave = sin(uTime * (1.65 + uWindStrength * 1.15) - cellXZ.x * 0.14 + cellXZ.y * 0.09)
                   + 0.45 * cos(uTime * 2.8 - cellXZ.x * 0.27 - cellXZ.y * 0.21 + aBladeInstance.z);
    float windAmp = (0.075 + uWindStrength * 0.145) * bendFactor;
    rotatedPos.x -= gustWave * windAmp;
    rotatedPos.z += gustWave * windAmp * 0.42;
    rotatedPos.y -= abs(gustWave) * windAmp * 0.22;

    // 3. Interactive Footstep Trample Bending around Local Player Boots!
    vec2 toPlayer = cellXZ - uPlayerPos.xz;
    float pDist = length(toPlayer);
    if (pDist < 0.95 && abs(groundY - uPlayerPos.y) < 1.2) {
      float push = (1.0 - pDist / 0.95) * bendFactor * 0.34;
      vec2 pushDir = pDist > 0.001 ? (toPlayer / pDist) : vec2(1.0, 0.0);
      rotatedPos.x += pushDir.x * push;
      rotatedPos.z += pushDir.y * push;
      rotatedPos.y *= (1.0 - (1.0 - pDist / 0.95) * 0.45 * vBladeH);
    }

    vec3 worldPos = vec3(cellXZ.x + rotatedPos.x, groundY - 0.018 + rotatedPos.y, cellXZ.y + rotatedPos.z);
    vWorldPos = worldPos;

    vec3 rotN = vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c);
    vWorldNormal = normalize(mix(rotN, vec3(0.0, 1.0, 0.0), mix(mix(0.64, 0.88, vBladeH), 1.0, vFar * 0.8)));

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const GRASS_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uSunIntensity;
  uniform float uPinkPhase;
  uniform float uTime;
  uniform float uLinearHdrOutput;

  varying float vBladeH;
  varying float vPinkMask;
  varying float vColorSeed;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vTerrainColor;
  varying float vFar;

  float grassGrain(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
    float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
    float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float grassFbm(vec2 p) {
    float s = 0.54 * grassGrain(p);
    s += 0.30 * grassGrain(mat2(0.8, -0.6, 0.6, 0.8) * p * 2.13 + vec2(17.3, 9.1));
    s += 0.16 * grassGrain(mat2(-0.6, 0.8, -0.8, -0.6) * p * 4.37 + vec2(5.7, 31.4));
    return s;
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Terrain-matched warm highland olive-moss root -> natural dewy sage-meadow tip (zero dark-speck contrast!)
    float patchVar = grassFbm(vWorldPos.xz * 0.085);
    vec3 rootGreen = mix(vec3(0.108, 0.138, 0.064), vec3(0.135, 0.168, 0.078), patchVar);
    vec3 midGreen  = mix(vec3(0.132, 0.186, 0.082), vec3(0.168, 0.224, 0.096), vColorSeed);
    vec3 tipGreen  = mix(vec3(0.185, 0.252, 0.108), vec3(0.245, 0.305, 0.136), patchVar * 0.6 + vColorSeed * 0.4);
    // Occasional sun-bleached warm golden seed-stem accent (~15% of tussocks)
    if (vColorSeed > 0.85) {
      tipGreen = mix(tipGreen, vec3(0.315, 0.295, 0.162), (vColorSeed - 0.85) * 5.2);
    }
    vec3 albedo = mix(rootGreen, mix(midGreen, tipGreen, smoothstep(0.30, 0.96, vBladeH)), smoothstep(0.04, 0.54, vBladeH));

    // Roots pick up the ground color; far tufts take it over completely so the edge of the grass is not visible
    vec3 ground = vTerrainColor * (0.86 + 0.34 * vBladeH + 0.22 * vColorSeed);
    albedo = mix(albedo, ground, mix(0.5 - 0.35 * vBladeH, 0.86, vFar));

    // Secret Hõm Cỏ Tuyết (frosty silver-dew before 05:15) -> Cỏ Hồng (rose-pink sunrise!)
    if (vPinkMask > 0.02) {
      vec3 snowTip = vec3(0.76, 0.85, 0.95);
      vec3 roseTip = vec3(0.92, 0.42, 0.62);
      vec3 magicTip = mix(snowTip, roseTip, uPinkPhase);
      albedo = mix(albedo, mix(albedo * 0.75, magicTip, smoothstep(0.18, 0.92, vBladeH)), vPinkMask * 0.92);
    }

    // Synced drifting cloud-canopy dapple shadow matching DaLatWorldTerrain 1:1!
    float cloudShadow = smoothstep(0.34, 0.72, grassFbm(vWorldPos.xz * 0.0105 + vec2(uTime * 0.014, -uTime * 0.007)));
    float sunCloudMod = mix(0.48, 1.08, cloudShadow);

    // Hemisphere + Direct Sun + Golden Subsurface Backlight Translucency!
    float ndl = clamp(dot(N, L) * 0.65 + 0.35, 0.0, 1.0);
    float camDist = length(vWorldPos - cameraPosition);
    float rootAO = mix(mix(0.66, 0.94, vFar), 1.0, smoothstep(0.0, 0.55, vBladeH));
    float forwardScatter = pow(clamp(dot(-V, L), 0.0, 1.0), 2.8) * vBladeH;

    vec3 ambient = mix(vec3(0.095, 0.125, 0.165), uHorizonColor * 0.48, 0.58) * mix(0.86, 1.04, cloudShadow);
    vec3 direct = uSunColor * (ndl * uSunIntensity * 0.64 * sunCloudMod);
    vec3 sssGlow = uSunColor * forwardScatter * uSunIntensity * 0.62 * sunCloudMod;

    vec3 color = albedo * (ambient + direct) * rootAO + albedo * sssGlow;

    // Morning dew sheen on arched blade tips
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 20.0) * vBladeH * 0.09 * uSunIntensity * sunCloudMod;
    color += uSunColor * spec;

    // Exponential highland fog + outer-carpet mist blend matching terrain 1:1
    float fogFactor = 1.0 - exp(-pow(camDist * uFogDensity, 2.0));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
    if (uLinearHdrOutput < 0.5) {
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  }
`;

const _cSun = new THREE.Color();
const _cHoriz = new THREE.Color();
const _cFog = new THREE.Color();
const _camDir = new THREE.Vector3();
const SECTOR_INDICES = Array.from({ length: SECTOR_COUNT }, (_, idx) => idx);

/** Tufts in a random order, so that any leading part of the list still covers the sector evenly */
function createTuftInstances(): THREE.InstancedBufferAttribute {
  const data = new Float32Array(TUFTS_PER_SECTOR * 4);
  const gridN = Math.ceil(Math.sqrt(TUFTS_PER_SECTOR));
  const step = SECTOR_SPAN / gridN;
  const order = Array.from({ length: TUFTS_PER_SECTOR }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const k = Math.floor(seeded(i * 11 + 9) * (i + 1));
    [order[i], order[k]] = [order[k], order[i]];
  }
  for (let i = 0; i < TUFTS_PER_SECTOR; i++) {
    const cell = order[i];
    data[i * 4] = ((cell % gridN) + seeded(cell * 3 + 1)) * step - SECTOR_SPAN * 0.5;
    data[i * 4 + 1] = (Math.floor(cell / gridN) + seeded(cell * 3 + 2)) * step - SECTOR_SPAN * 0.5;
    data[i * 4 + 2] = seeded(cell * 5 + 3) * Math.PI * 2;
    data[i * 4 + 3] = seeded(cell * 7 + 5);
  }
  return new THREE.InstancedBufferAttribute(data, 4);
}

function createSectorGeometry(
  simple: boolean,
  instances: THREE.InstancedBufferAttribute
): THREE.InstancedBufferGeometry {
  const tuft = createTuftGeometry(simple);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = tuft.index;
  geo.attributes.position = tuft.attributes.position;
  geo.attributes.normal = tuft.attributes.normal;
  geo.setAttribute('aBladeInstance', instances);
  geo.instanceCount = TUFTS_PER_SECTOR;
  // Covers the sector's diagonal plus the height difference across it
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 16.5);
  return geo;
}

/** Number of leading tufts that can be visible in a sector whose nearest point is `distance` away */
function tuftsAtDistance(distance: number, tierDensity: number): number {
  if (distance >= FADE_TO) return 0;
  const density = tierDensity * (1 + (FAR_DENSITY - 1) * smoothstep(THIN_FROM, THIN_TO, distance));
  return Math.min(TUFTS_PER_SECTOR, Math.ceil(density * TUFTS_PER_SECTOR));
}

export function HighlandMeadowGrass() {
  const qualityTier = useGameStore((s) => s.qualityTier);

  const terrainTex = useMemo(() => createGrassTerrainTexture(), []);
  const terrainColorTex = useMemo(() => createTerrainColorTexture(), []);
  const [detailedGeo, simpleGeo] = useMemo(() => {
    const instances = createTuftInstances();
    return [createSectorGeometry(false, instances), createSectorGeometry(true, instances)];
  }, []);

  // Tier-independent: recreating this material on a quality change would recompile its shader mid-game
  const grassMat = useMemo(() => {
    const initAtmo = useGameStore.getState().atmosphere;
    return new THREE.ShaderMaterial({
      uniforms: {
        uGrassTerrainTex: { value: terrainTex },
        uTerrainColorTex: { value: terrainColorTex },
        uTierDensity: { value: 1 },
        uFocusPos: { value: new THREE.Vector3(-35, 135, 28) },
        uPlayerPos: { value: new THREE.Vector3(-35, 135, 28) },
        uCamPos: { value: new THREE.Vector3(-35, 135, 28) },
        uCamForwardXZ: { value: new THREE.Vector2(0, -1) },
        uTime: { value: 0 },
        uWindStrength: { value: initAtmo.windStrength },
        uSunDir: { value: new THREE.Vector3(...initAtmo.sunDirection) },
        uSunColor: { value: new THREE.Color(initAtmo.sunLightHex) },
        uHorizonColor: { value: new THREE.Color(initAtmo.skyHorizonHex) },
        uFogColor: { value: new THREE.Color(initAtmo.fogHex) },
        uFogDensity: { value: 0.00088 },
        uSunIntensity: { value: initAtmo.sunIntensity },
        uPinkPhase: { value: 0 },
        uLinearHdrOutput: { value: 1.0 },
      },
      vertexShader: GRASS_VERT,
      fragmentShader: GRASS_FRAG,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }, [terrainTex, terrainColorTex]);

  useEffect(() => {
    grassMat.uniforms.uTierDensity.value = TIER_DENSITY[qualityTier];
    grassMat.uniforms.uLinearHdrOutput.value = qualityTier === 'mobile' ? 0.0 : 1.0;
  }, [qualityTier, grassMat]);

  useEffect(
    () => () => {
      detailedGeo.dispose();
      simpleGeo.dispose();
    },
    [detailedGeo, simpleGeo]
  );

  useEffect(() => {
    return () => grassMat.dispose();
  }, [grassMat]);

  useEffect(() => {
    return () => {
      terrainTex.dispose();
      terrainColorTex.dispose();
    };
  }, [terrainTex, terrainColorTex]);

  const sectorRefs = useRef<Array<THREE.Mesh | null>>([]);
  const lastSnapRef = useRef({ ix: NaN, iz: NaN });
  /** Per sector: tufts to draw this frame, read right before it is drawn because sectors share geometry */
  const tuftCounts = useRef(new Int32Array(SECTOR_COUNT));

  useFrame(({ clock, camera, scene }) => {
    const st = useGameStore.getState();
    const atmo = st.atmosphere;
    const lt = st.localTransient;
    const u = grassMat.uniforms;

    u.uTime.value = clock.elapsedTime;
    u.uWindStrength.value = atmo.windStrength;

    if (st.hasEnteredWorld && !st.photoModeActive) {
      u.uFocusPos.value.set(lt.x, lt.y, lt.z);
    } else {
      u.uFocusPos.value.copy(camera.position);
    }
    u.uPlayerPos.value.set(lt.x, lt.y, lt.z);
    u.uCamPos.value.copy(camera.position);
    camera.getWorldDirection(_camDir);
    const fwdLen = Math.hypot(_camDir.x, _camDir.z);
    if (fwdLen > 1e-4) {
      u.uCamForwardXZ.value.set(_camDir.x / fwdLen, _camDir.z / fwdLen);
    }

    const focusX = u.uFocusPos.value.x;
    const focusZ = u.uFocusPos.value.z;
    const baseIx = Math.round(focusX / SECTOR_SPAN) - SECTOR_GRID / 2;
    const baseIz = Math.round(focusZ / SECTOR_SPAN) - SECTOR_GRID / 2;
    const snap = lastSnapRef.current;
    const hopped = baseIx !== snap.ix || baseIz !== snap.iz;
    snap.ix = baseIx;
    snap.iz = baseIz;
    for (let idx = 0; idx < SECTOR_COUNT; idx++) {
      const mesh = sectorRefs.current[idx];
      if (!mesh) continue;
      const cx = (baseIx + (idx % SECTOR_GRID) + 0.5) * SECTOR_SPAN;
      const cz = (baseIz + Math.floor(idx / SECTOR_GRID) + 0.5) * SECTOR_SPAN;
      if (hopped) mesh.position.set(cx, sampleGroundHeight(cx, cz), cz);
      const dx = Math.max(0, Math.abs(focusX - cx) - SECTOR_SPAN / 2);
      const dz = Math.max(0, Math.abs(focusZ - cz) - SECTOR_SPAN / 2);
      const distance = Math.hypot(dx, dz);
      const count = tuftsAtDistance(distance, u.uTierDensity.value);
      tuftCounts.current[idx] = count;
      // No grass grows below this height
      mesh.visible = count > 0 && mesh.position.y > 62;
      mesh.geometry = distance < SIMPLE_BLADES_FROM ? detailedGeo : simpleGeo;
    }

    u.uSunDir.value.set(atmo.sunDirection[0], atmo.sunDirection[1], atmo.sunDirection[2]).normalize();
    _cSun.set(atmo.sunLightHex);
    _cHoriz.set(atmo.skyHorizonHex);
    _cFog.set(atmo.fogHex);

    u.uSunColor.value.copy(_cSun);
    u.uHorizonColor.value.copy(_cHoriz);
    u.uFogColor.value.copy(_cFog);
    u.uSunIntensity.value = atmo.sunIntensity;

    const gh = atmo.gameHour;
    u.uPinkPhase.value = gh >= 5.15 && gh <= 18.2 ? smoothstep(5.12, 5.48, gh) : 0.0;

    if (scene.fog && (scene.fog as THREE.FogExp2).isFogExp2) {
      u.uFogDensity.value = (scene.fog as THREE.FogExp2).density;
    }
  });

  return (
    <group name="HighlandMeadowGrassCarpet">
      {SECTOR_INDICES.map((idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            sectorRefs.current[idx] = el;
            // Place new sectors on the next frame
            if (el) lastSnapRef.current.ix = NaN;
          }}
          onBeforeRender={(_gl, _scene, _camera, geometry) => {
            (geometry as THREE.InstancedBufferGeometry).instanceCount = tuftCounts.current[idx];
          }}
          name={`GrassSector_${idx}`}
          geometry={detailedGeo}
          material={grassMat}
          frustumCulled
        />
      ))}
    </group>
  );
}
