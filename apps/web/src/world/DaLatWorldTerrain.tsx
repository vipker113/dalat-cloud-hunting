import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore, whenSceneReady } from '../store/gameStore';
import { worldColliderRegistry } from './colliderRegistry';
import { gridCoord, TERRAIN_SEGMENTS, TERRAIN_STRIDE } from './terrainGrid';
import { createWorldColliders, type WorldColliderMeshes } from './worldColliders';
import { getWorldVisual, loadWorldCollider } from './worldData';
import type { WorldVisual } from './worldPacking';

const TERRAIN_TILE_GRID = 4; // 4x4 spatial terrain chunks (64x64 quads each) for frustum culling

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Slices the baked 257x257 terrain grid into 4x4 seamless tiles (64x64 quads each). Neighbouring tiles copy the
 * same border vertices, so there are no seams while Three.js can still frustum-cull most of the terrain.
 */
function createTerrainTiles(visual: WorldVisual): THREE.BufferGeometry[] {
  const { heights, normals, colors, weights } = visual;
  const tileSegs = TERRAIN_SEGMENTS / TERRAIN_TILE_GRID;
  const tileSide = tileSegs + 1;
  const vertCount = tileSide * tileSide;

  const indexArr = new Uint16Array(tileSegs * tileSegs * 6);
  let ptr = 0;
  for (let lz = 0; lz < tileSegs; lz++) {
    for (let lx = 0; lx < tileSegs; lx++) {
      const a = lz * tileSide + lx;
      const b = a + tileSide;
      indexArr[ptr++] = a;
      indexArr[ptr++] = b;
      indexArr[ptr++] = a + 1;
      indexArr[ptr++] = b;
      indexArr[ptr++] = b + 1;
      indexArr[ptr++] = a + 1;
    }
  }
  const sharedIndex = new THREE.BufferAttribute(indexArr, 1);

  const tiles: THREE.BufferGeometry[] = [];
  for (let tz = 0; tz < TERRAIN_TILE_GRID; tz++) {
    for (let tx = 0; tx < TERRAIN_TILE_GRID; tx++) {
      const posArr = new Float32Array(vertCount * 3);
      const normArr = new Float32Array(vertCount * 3);
      const uvArr = new Float32Array(vertCount * 2);
      const colArr = new Float32Array(vertCount * 3);
      const wArr = new Float32Array(vertCount * 4);

      for (let lz = 0; lz < tileSide; lz++) {
        const gz = tz * tileSegs + lz;
        for (let lx = 0; lx < tileSide; lx++) {
          const gx = tx * tileSegs + lx;
          const src = gz * TERRAIN_STRIDE + gx;
          const dst = lz * tileSide + lx;

          posArr[dst * 3] = gridCoord(gx);
          posArr[dst * 3 + 1] = heights[src];
          posArr[dst * 3 + 2] = gridCoord(gz);
          uvArr[dst * 2] = gx / TERRAIN_SEGMENTS;
          uvArr[dst * 2 + 1] = 1 - gz / TERRAIN_SEGMENTS;
          for (let c = 0; c < 3; c++) {
            normArr[dst * 3 + c] = normals[src * 3 + c];
            colArr[dst * 3 + c] = colors[src * 3 + c];
          }
          for (let c = 0; c < 4; c++) wArr[dst * 4 + c] = weights[src * 4 + c] / 255;
        }
      }

      const tile = new THREE.BufferGeometry();
      tile.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      tile.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
      tile.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      tile.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      tile.setAttribute('aSurfaceWeights', new THREE.BufferAttribute(wArr, 4));
      tile.setIndex(sharedIndex);
      tile.computeBoundingBox();
      tile.computeBoundingSphere();
      tiles.push(tile);
    }
  }
  return tiles;
}

// Terrain and colliders never change, so keep them across remounts
let cachedTiles: THREE.BufferGeometry[] | null = null;
let cachedColliders: WorldColliderMeshes | null = null;

interface TerrainShaderUniforms {
  uTime: { value: number };
  uDrizzle: { value: number };
  uPinkGrassPhase: { value: number };
  uPinkDayFade: { value: number };
  uSnowGrassColor: { value: THREE.Color };
  uRosePinkColor: { value: THREE.Color };
  uDayPinkMeadowColor: { value: THREE.Color };
  uBasaltDiff: { value: THREE.Texture };
  uBasaltNor: { value: THREE.Texture };
  uForestDiff: { value: THREE.Texture };
  uForestNor: { value: THREE.Texture };
}

function make1x1FallbackTex(r: number, g: number, b: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function DaLatWorldTerrain() {
  const tileGeometries = useMemo(() => (cachedTiles ??= createTerrainTiles(getWorldVisual())), []);

  // Movement and camera fall back to the analytic ground height until the colliders arrive
  useEffect(() => {
    let cancelled = false;
    const register = (c: WorldColliderMeshes) =>
      worldColliderRegistry.setCollider(c.colliderMesh, c.bvh, c.obstacleMesh, c.obstacleBvh);

    if (cachedColliders) {
      register(cachedColliders);
    } else {
      loadWorldCollider()
        .then((data) => {
          cachedColliders ??= createWorldColliders(getWorldVisual().heights, data);
          if (!cancelled) register(cachedColliders);
        })
        .catch((err) => console.error('[World] Could not load colliders', err));
    }
    return () => {
      cancelled = true;
      worldColliderRegistry.clearCollider();
    };
  }, []);

  // Custom shader uniforms shared with MeshStandardMaterial.onBeforeCompile
  const shaderUniforms = useMemo<TerrainShaderUniforms>(
    () => ({
      uTime: { value: 0 },
      uDrizzle: { value: 0 },
      uPinkGrassPhase: { value: 0 }, // 0 = frosty silver-white (#DCE8F2), 1 = sunrise rose-pink (#F28DB2)
      uPinkDayFade: { value: 0 }, // >07:00 soft sunlit meadow blend
      uSnowGrassColor: { value: new THREE.Color('#DCE8F2') },
      uRosePinkColor: { value: new THREE.Color('#F28DB2') },
      uDayPinkMeadowColor: { value: new THREE.Color('#C88BA6') },
      uBasaltDiff: { value: make1x1FallbackTex(160, 102, 78, true) },
      uBasaltNor: { value: make1x1FallbackTex(128, 128, 255, false) },
      uForestDiff: { value: make1x1FallbackTex(96, 122, 88, true) },
      uForestNor: { value: make1x1FallbackTex(128, 128, 255, false) },
    }),
    []
  );

  // Stream compact 512x512 WebP Poly Haven PBR ground detail maps seamlessly
  useEffect(() => {
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    const loaded: THREE.Texture[] = [];

    const loadMap = (
      url: string,
      srgb: boolean,
      assign: (tex: THREE.Texture) => void
    ) => {
      loader.load(url, (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        loaded.push(tex);
        assign(tex);
      });
    };

    // Close-up detail only: the baked vertex colors already look right from the landing camera
    void whenSceneReady().then(() => {
      if (cancelled) return;
      loadMap('/assets/textures/basalt_diff.webp', true, (t) => {
        shaderUniforms.uBasaltDiff.value = t;
      });
      loadMap('/assets/textures/basalt_nor.webp', false, (t) => {
        shaderUniforms.uBasaltNor.value = t;
      });
      loadMap('/assets/textures/forest_diff.webp', true, (t) => {
        shaderUniforms.uForestDiff.value = t;
      });
      loadMap('/assets/textures/forest_nor.webp', false, (t) => {
        shaderUniforms.uForestNor.value = t;
      });
    });

    return () => {
      cancelled = true;
      for (const t of loaded) t.dispose();
    };
  }, [shaderUniforms]);

  const terrainMaterial = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.03,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = shaderUniforms.uTime;
      shader.uniforms.uDrizzle = shaderUniforms.uDrizzle;
      shader.uniforms.uPinkGrassPhase = shaderUniforms.uPinkGrassPhase;
      shader.uniforms.uPinkDayFade = shaderUniforms.uPinkDayFade;
      shader.uniforms.uSnowGrassColor = shaderUniforms.uSnowGrassColor;
      shader.uniforms.uRosePinkColor = shaderUniforms.uRosePinkColor;
      shader.uniforms.uDayPinkMeadowColor = shaderUniforms.uDayPinkMeadowColor;
      shader.uniforms.uBasaltDiff = shaderUniforms.uBasaltDiff;
      shader.uniforms.uBasaltNor = shaderUniforms.uBasaltNor;
      shader.uniforms.uForestDiff = shaderUniforms.uForestDiff;
      shader.uniforms.uForestNor = shaderUniforms.uForestNor;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute vec4 aSurfaceWeights;
          varying vec4 vSurfaceWeights;
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;
          `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vSurfaceWeights = aSurfaceWeights;
          vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uTime;
          uniform float uDrizzle;
          uniform float uPinkGrassPhase;
          uniform float uPinkDayFade;
          uniform vec3 uSnowGrassColor;
          uniform vec3 uRosePinkColor;
          uniform vec3 uDayPinkMeadowColor;
          uniform sampler2D uBasaltDiff;
          uniform sampler2D uBasaltNor;
          uniform sampler2D uForestDiff;
          uniform sampler2D uForestNor;
          varying vec4 vSurfaceWeights;
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;

          float terrainGrain(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
            float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
            float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
            float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }

          float terrainFbm(vec2 p) {
            float s = 0.0;
            s += 0.54 * terrainGrain(p);
            s += 0.30 * terrainGrain(mat2(0.8, -0.6, 0.6, 0.8) * p * 2.13 + vec2(17.3, 9.1));
            s += 0.16 * terrainGrain(mat2(-0.6, 0.8, -0.8, -0.6) * p * 4.37 + vec2(5.7, 31.4));
            return s;
          }
          `
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          float viewDist = length(vViewPosition);
          float worldUpY = clamp(normalize(vTerrainWorldNormal).y, 0.0, 1.0);

          // Organic pebble-feathered red-basalt trail mask + natural exposed soil/rock on steep banks
          float edgeNoise = terrainFbm(vTerrainWorldPos.xz * 0.92);
          float trailW = clamp(vSurfaceWeights.x + (edgeNoise - 0.5) * 0.34 * smoothstep(0.04, 0.5, vSurfaceWeights.x) * (1.0 - smoothstep(0.65, 0.96, vSurfaceWeights.x)), 0.0, 1.0);
          float pinkW = vSurfaceWeights.y;
          float teaW = vSurfaceWeights.z;
          float slopeSoilMask = smoothstep(0.16, 0.44, 1.0 - worldUpY) * (1.0 - teaW * 0.65);

          float pbrNearFade = 1.0 - smoothstep(62.0, 188.0, viewDist);
          float pbrFineFade = 1.0 - smoothstep(22.0, 68.0, viewDist);

          // Stochastic multi-scale rotated PBR ground detail (zero tiling grid out to 188m!)
          if (pbrNearFade > 0.01) {
            vec2 uvFine = vTerrainWorldPos.xz * 0.44;
            vec2 uvRotMed = (mat2(0.866, -0.5, 0.5, 0.866) * vTerrainWorldPos.xz) * 0.118 + vec2(0.37, 0.61);
            vec2 uvMacro = (mat2(0.6, 0.8, -0.8, 0.6) * vTerrainWorldPos.xz) * 0.028 + vec2(0.19, 0.83);

            vec3 forestMed = mix(texture2D(uForestDiff, uvRotMed).rgb, texture2D(uForestDiff, uvMacro).rgb, 0.38);
            vec3 forestSample = mix(forestMed, texture2D(uForestDiff, uvFine).rgb, pbrFineFade * 0.62);

            vec3 basaltMed = mix(texture2D(uBasaltDiff, uvRotMed * 1.12).rgb, texture2D(uBasaltDiff, uvMacro * 1.1).rgb, 0.34);
            vec3 basaltSample = mix(basaltMed, texture2D(uBasaltDiff, uvFine * 1.25).rgb, pbrFineFade * 0.66);

            // Natural mossy humus, fallen pine needles & clover patches across grass
            float patchVar = terrainFbm(vTerrainWorldPos.xz * 0.085);
            vec3 forestRich = mix(diffuseColor.rgb * (0.72 + 0.58 * clamp(dot(forestSample, vec3(0.333)) * 2.4, 0.68, 1.32)), forestSample * 1.14, 0.36);
            forestRich = mix(forestRich * vec3(0.88, 0.96, 0.86), forestRich * vec3(1.12, 1.06, 0.88), patchVar);
            diffuseColor.rgb = mix(diffuseColor.rgb, forestRich, (1.0 - trailW) * pbrNearFade * 0.82);

            // Steep highland embankments expose weathered laterite clay & mossy granite
            if (slopeSoilMask > 0.01) {
              vec3 bankRock = mix(basaltSample * vec3(0.76, 0.72, 0.68), vec3(0.24, 0.23, 0.22), 0.38);
              diffuseColor.rgb = mix(diffuseColor.rgb, bankRock, slopeSoilMask * pbrNearFade * 0.72);
            }

            if (trailW > 0.01) {
              // Subtle wheel/footstep rut darkening along trail shoulder + rich Da Lat red basalt clay
              float rutPattern = terrainFbm(vTerrainWorldPos.xz * 0.42);
              vec3 richTrail = mix(diffuseColor.rgb, basaltSample * (0.94 + 0.32 * rutPattern), 0.68);
              diffuseColor.rgb = mix(diffuseColor.rgb, richTrail, trailW * pbrNearFade);
            }
          }

          // Macro terrain tonal richness + real-time drifting cloud-canopy dapple shadows across the whole mountain!
          float micro = terrainFbm(vTerrainWorldPos.xz * 1.45);
          float macroMottle = terrainFbm(vTerrainWorldPos.xz * 0.032);
          float cloudShadow = smoothstep(0.34, 0.72, terrainFbm(vTerrainWorldPos.xz * 0.0105 + vec2(uTime * 0.014, -uTime * 0.007)));
          diffuseColor.rgb *= (0.91 + 0.16 * micro) * (0.92 + 0.16 * macroMottle);
          diffuseColor.rgb *= mix(vec3(0.80, 0.85, 0.93), vec3(1.06, 1.03, 0.98), cloudShadow);

          // Crisp Cầu Đất tea terrace contour soil-and-leaf stripe accent
          if (teaW > 0.01) {
            float contourWave = 0.5 + 0.5 * sin(vTerrainWorldPos.y * (6.28318 / 1.65));
            diffuseColor.rgb *= mix(1.0, 0.84 + 0.26 * contourWave, teaW * 0.78);
          }

          // Magical Cỏ Tuyết (#DCE8F2 before 05:15) -> Cỏ Hồng (#F28DB2 during 05:15-07:00 sunrise)
          if (pinkW > 0.01) {
            vec3 meadowTint = mix(uSnowGrassColor, uRosePinkColor, uPinkGrassPhase);
            meadowTint = mix(meadowTint, uDayPinkMeadowColor, uPinkDayFade);
            float frostSparkle = 0.90 + 0.18 * terrainGrain(vTerrainWorldPos.xz * 3.6);
            diffuseColor.rgb = mix(diffuseColor.rgb, meadowTint * frostSparkle, pinkW * 0.88);
          }

          // Red-Basalt clay trail darkens richly with glossy rain puddles during Highland Drizzle
          if (trailW > 0.01 && uDrizzle > 0.01) {
            float puddlePatch = smoothstep(0.42, 0.76, terrainFbm(vTerrainWorldPos.xz * 0.48));
            float wetDarken = mix(1.0, 0.52 - 0.18 * puddlePatch, trailW * uDrizzle);
            diffuseColor.rgb *= wetDarken;
          }
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          #include <normal_fragment_maps>
          float nDist = length(vViewPosition);
          float nNear = 1.0 - smoothstep(38.0, 145.0, nDist);
          float nFine = 1.0 - smoothstep(18.0, 56.0, nDist);
          if (nNear > 0.01) {
            vec2 nUvFine = vTerrainWorldPos.xz * 0.44;
            vec2 nUvMed = (mat2(0.866, -0.5, 0.5, 0.866) * vTerrainWorldPos.xz) * 0.118 + vec2(0.37, 0.61);

            vec3 fNorMed = texture2D(uForestNor, nUvMed).xyz * 2.0 - 1.0;
            vec3 fNor = mix(fNorMed, texture2D(uForestNor, nUvFine).xyz * 2.0 - 1.0, nFine * 0.68);

            vec3 bNorMed = texture2D(uBasaltNor, nUvMed * 1.12).xyz * 2.0 - 1.0;
            vec3 bNor = mix(bNorMed, texture2D(uBasaltNor, nUvFine * 1.25).xyz * 2.0 - 1.0, nFine * 0.72);

            float slopeBank = smoothstep(0.16, 0.44, 1.0 - clamp(normalize(vTerrainWorldNormal).y, 0.0, 1.0));
            float rockWeight = clamp(vSurfaceWeights.x + slopeBank * 0.65, 0.0, 1.0);
            vec2 xzSlope = mix(fNor.xy * 0.68, bNor.xy * 0.96, rockWeight) * nNear;

            // Flatten pebble micro-normals inside smooth mirror puddles during drizzle
            float puddleFlat = smoothstep(0.46, 0.76, terrainFbm(vTerrainWorldPos.xz * 0.48));
            float puddleFlatten = 1.0 - vSurfaceWeights.x * uDrizzle * (0.45 + 0.45 * puddleFlat);
            vec3 worldPerturb = vec3(xzSlope.x, 0.0, xzSlope.y) * puddleFlatten;
            vec3 viewPerturb = (viewMatrix * vec4(worldPerturb, 0.0)).xyz;
            normal = normalize(normal + viewPerturb);
          }
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          // Wet red-basalt clay puddles & morning dew shimmer reduce surface roughness for live sky reflections!
          float puddleMask = smoothstep(0.46, 0.76, terrainFbm(vTerrainWorldPos.xz * 0.48));
          float microRough = (terrainGrain(vTerrainWorldPos.xz * 2.2) - 0.5) * 0.12;
          float wetTrailSheen = vSurfaceWeights.x * uDrizzle * (0.38 + 0.46 * puddleMask);
          float morningDewSheen = vSurfaceWeights.w * (1.0 - uPinkDayFade) * 0.22;
          roughnessFactor = clamp(roughnessFactor + microRough - wetTrailSheen - morningDewSheen, 0.08, 0.96);
          `
        );
    };

    mat.customProgramCacheKey = () => 'dalat-painterly-pbr-terrain-v3';
    return mat;
  }, [shaderUniforms]);

  useEffect(() => () => terrainMaterial.dispose(), [terrainMaterial]);

  // Animate dynamic Cỏ Tuyết / Cỏ Hồng sunrise shift, cloud dapple & wet basalt drizzle sheen (zero allocations)
  useFrame(({ clock }, dt) => {
    const atmo = useGameStore.getState().atmosphere;
    const lerpRate = Math.min(1, dt * 4.0);
    const gh = atmo.gameHour;
    shaderUniforms.uTime.value = clock.elapsedTime;

    // Frosty silver-white (#DCE8F2) before 05:15 -> glowing rose-pink (#F28DB2) during 05:15-07:00 sunrise!
    let targetPinkPhase = 0.0;
    let targetDayFade = 0.0;
    if (gh >= 5.15 && gh <= 7.15) {
      targetPinkPhase = smoothstep(5.12, 5.45, gh);
      targetDayFade = smoothstep(6.75, 7.25, gh) * 0.55;
    } else if (gh > 7.15 && gh < 17.6) {
      targetPinkPhase = 1.0;
      targetDayFade = 0.65;
    } else if (gh >= 17.6 && gh < 18.8) {
      targetPinkPhase = 1.0 - smoothstep(17.6, 18.7, gh);
      targetDayFade = 0.3 * (1.0 - smoothstep(17.6, 18.4, gh));
    }

    shaderUniforms.uDrizzle.value +=
      (atmo.drizzleIntensity - shaderUniforms.uDrizzle.value) * lerpRate;
    shaderUniforms.uPinkGrassPhase.value +=
      (targetPinkPhase - shaderUniforms.uPinkGrassPhase.value) * lerpRate;
    shaderUniforms.uPinkDayFade.value +=
      (targetDayFade - shaderUniforms.uPinkDayFade.value) * lerpRate;
  });

  return (
    <group name="DaLatWorldTerrainGroup">
      <group name="DaLatSculptedTerrain">
        {tileGeometries.map((tileGeo, idx) => (
          <mesh
            key={idx}
            name={`DaLatTerrainTile_${idx}`}
            geometry={tileGeo}
            material={terrainMaterial}
            receiveShadow
          />
        ))}
      </group>
    </group>
  );
}
