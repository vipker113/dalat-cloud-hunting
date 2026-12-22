import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getLampMap, LAMP_GLSL } from '../environment/lampMap';
import { lighting } from '../environment/lighting';
import { getNoiseTexture, NOISE_GLSL } from '../environment/noiseTexture';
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
  uNoiseTex: { value: THREE.Texture };
  uLampMap: { value: THREE.Texture };
  uLampGlow: { value: number };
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
      uNoiseTex: { value: getNoiseTexture() },
      uLampMap: { value: getLampMap() },
      uLampGlow: { value: 0 },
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
      Object.assign(shader.uniforms, shaderUniforms);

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

          uniform sampler2D uNoiseTex;
          uniform sampler2D uLampMap;
          uniform float uLampGlow;
          ${NOISE_GLSL}
          ${LAMP_GLSL}
          `
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          float viewDist = length(vViewPosition);
          vec2 groundXZ = vTerrainWorldPos.xz;
          float slope = 1.0 - clamp(normalize(vTerrainWorldNormal).y, 0.0, 1.0);
          float nearFade = 1.0 - smoothstep(62.0, 190.0, viewDist);
          float fineFade = 1.0 - smoothstep(20.0, 66.0, viewDist);

          float patches = cloudyNoise(groundXZ * 0.085);
          float mottle = cloudyNoiseB(groundXZ * 0.032);
          float puddles = cloudyNoiseB(groundXZ * 0.48);
          float micro = cloudyNoise(groundXZ * 1.45);

          float pinkW = vSurfaceWeights.y;
          float teaW = vSurfaceWeights.z;
          // Trail edges fray into the grass instead of following the terrain grid
          float trailEdge = smoothstep(0.03, 0.4, vSurfaceWeights.x) * (1.0 - smoothstep(0.7, 0.98, vSurfaceWeights.x));
          float trailW = clamp(vSurfaceWeights.x + (cloudyNoiseB(groundXZ * 0.9) + micro - 1.0) * 0.62 * trailEdge, 0.0, 1.0);
          trailW = smoothstep(0.12, 0.8, trailW);
          float bankW = smoothstep(0.17, 0.42, slope + (patches - 0.5) * 0.16) * (1.0 - teaW * 0.65);

          vec2 uvFine = groundXZ * 0.44;
          vec2 uvMed = (mat2(0.866, -0.5, 0.5, 0.866) * groundXZ) * 0.118 + vec2(0.37, 0.61);
          vec3 forestTex = mix(texture2D(uForestDiff, uvMed).rgb, texture2D(uForestDiff, uvFine).rgb, fineFade * 0.6);
          vec3 basaltTex = mix(texture2D(uBasaltDiff, uvMed * 1.12).rgb, texture2D(uBasaltDiff, uvFine * 1.25).rgb, fineFade * 0.65);
          float forestShade = clamp(dot(forestTex, vec3(0.8)), 0.62, 1.4);

          // Grass: sunny meadow and deeper moss in large patches, the tone the grass blades fade into
          vec3 baseGround = diffuseColor.rgb;
          vec3 meadow = mix(baseGround * vec3(1.14, 1.0, 0.62), baseGround * vec3(1.86, 1.38, 0.62), smoothstep(0.32, 0.72, mottle));
          meadow *= mix(1.0, forestShade, 0.55 * nearFade);
          meadow = mix(meadow, forestTex * vec3(0.62, 0.6, 0.42), nearFade * smoothstep(0.6, 0.8, patches) * 0.28);
          // Tufts and bushes seen from afar, where no grass blades are drawn
          float tufts = cloudyNoiseB(groundXZ * 0.31) * 0.6 + micro * 0.4;
          meadow *= mix(1.0, 0.5 + 0.98 * smoothstep(0.3, 0.68, tufts), 0.3 + 0.4 * smoothstep(25.0, 60.0, viewDist));
          diffuseColor.rgb = mix(meadow, baseGround, teaW * 0.6);

          // Bare clay and stone on steep banks, in level bands
          float strata = 0.86 + 0.24 * cloudyNoise(vec2(vTerrainWorldPos.y * 1.6, dot(groundXZ, vec2(0.05, 0.04))));
          vec3 bank = mix(basaltTex * vec3(0.66, 0.58, 0.5), vec3(0.2, 0.185, 0.16), 0.35) * strata;
          diffuseColor.rgb = mix(diffuseColor.rgb, bank, bankW * 0.78);

          // Trail: worn pale clay in the middle, darker damp soil towards the edges
          vec3 clay = mix(baseGround, basaltTex, 0.62 * nearFade);
          clay = mix(vec3(dot(clay, vec3(0.3, 0.59, 0.11))) * vec3(1.34, 0.98, 0.74), clay, 0.52);
          clay *= mix(0.72, 1.24, smoothstep(0.35, 1.0, trailW) * (0.55 + 0.45 * puddles) + 0.12 * micro);
          diffuseColor.rgb = mix(diffuseColor.rgb, clay, trailW * (1.0 - bankW * 0.5));

          if (teaW > 0.01) {
            float contourWave = 0.5 + 0.5 * sin(vTerrainWorldPos.y * (6.28318 / 1.65));
            float rows = teaW * 0.78 * (1.0 - 0.75 * smoothstep(50.0, 170.0, viewDist));
            diffuseColor.rgb *= mix(1.0, 0.84 + 0.26 * contourWave, rows);
          }

          // Cỏ Tuyết before dawn, Cỏ Hồng from sunrise on; green shows through in patches
          if (pinkW > 0.01) {
            vec3 meadowTint = mix(uSnowGrassColor * 0.7, uRosePinkColor * vec3(0.7, 0.98, 0.6), uPinkGrassPhase);
            meadowTint = mix(meadowTint, uDayPinkMeadowColor * vec3(0.8, 0.88, 0.62), uPinkDayFade);
            meadowTint *= 0.82 + 0.3 * grainNoise(groundXZ * 3.6);
            float cover = pinkW * (0.35 + 0.6 * smoothstep(0.3, 0.62, patches));
            diffuseColor.rgb = mix(diffuseColor.rgb, meadowTint, cover);
          }

          diffuseColor.rgb *= (0.9 + 0.2 * micro * nearFade) * (0.9 + 0.2 * mottle);
          diffuseColor.rgb *= mix(vec3(0.66, 0.72, 0.84), vec3(1.05, 1.03, 0.99), passingSun(groundXZ));

          float puddleW = trailW * uDrizzle * smoothstep(0.46, 0.7, puddles);
          diffuseColor.rgb *= mix(1.0, 0.62, trailW * uDrizzle) * mix(1.0, 0.6, puddleW);
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          #include <normal_fragment_maps>
          float normalFade = 1.0 - smoothstep(38.0, 140.0, viewDist);
          if (normalFade > 0.01) {
            vec3 forestNor = mix(texture2D(uForestNor, uvMed).xyz, texture2D(uForestNor, uvFine).xyz, fineFade * 0.65) * 2.0 - 1.0;
            vec3 basaltNor = mix(texture2D(uBasaltNor, uvMed * 1.12).xyz, texture2D(uBasaltNor, uvFine * 1.25).xyz, fineFade * 0.7) * 2.0 - 1.0;
            vec2 bump = mix(forestNor.xy * 0.68, basaltNor.xy * 0.96, clamp(trailW + bankW * 0.65, 0.0, 1.0));
            // Puddles are flat
            bump *= normalFade * (1.0 - puddleW);
            normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, bump.y, 0.0)).xyz);
          }
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          #include <roughnessmap_fragment>
          float dew = vSurfaceWeights.w * (1.0 - uPinkDayFade) * 0.16;
          roughnessFactor = clamp(roughnessFactor + (micro - 0.5) * 0.12 - trailW * uDrizzle * 0.3 - puddleW * 0.5 - dew, 0.06, 0.96);
          `
        )
        .replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `
          #include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * lampLight(groundXZ);
          `
        );
    };

    mat.customProgramCacheKey = () => 'dalat-terrain-v4';
    return mat;
  }, [shaderUniforms]);

  useEffect(() => () => terrainMaterial.dispose(), [terrainMaterial]);

  // Animate dynamic Cỏ Tuyết / Cỏ Hồng sunrise shift, cloud dapple & wet basalt drizzle sheen (zero allocations)
  useFrame(({ clock }, dt) => {
    const atmo = useGameStore.getState().atmosphere;
    const lerpRate = Math.min(1, dt * 4.0);
    const gh = atmo.gameHour;
    shaderUniforms.uTime.value = clock.elapsedTime;
    shaderUniforms.uLampGlow.value = lighting.lampGlow;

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
