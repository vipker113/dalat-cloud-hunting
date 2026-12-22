import { sampleGroundHeight } from '@dalat/protocol';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { lighting } from '../environment/lighting';
import { useGameStore, type QualityTier } from '../store/gameStore';
import { extractWorldBakedMesh } from './glbGeometry';
import { getDeterministicPinesAndLanterns } from './worldScatterDeterministic';

// Built by tools/blender_build_pines.py
const SHAPES = ['PineTall', 'PineFull', 'PineLeaning', 'PineHero'] as const;
type PineShape = (typeof SHAPES)[number];
const LOD_COUNT = 3;

/** Meters from the camera up to which the close and the middle version are drawn */
const LOD_RANGE: Record<QualityTier, readonly [number, number]> = {
  high: [46, 130],
  medium: [34, 95],
  mobile: [22, 62],
};
/** The versions are chosen again after the camera moved this far */
const REFRESH_DISTANCE = 1.5;

/** Đồi Thông Cô Đơn: the lone big pine */
const HERO_POSITION = { x: -95, z: -155 };

/** Texture left of this u is needles, right of it bark (see the Blender script) */
const BARK_U = '0.8751';

export interface PineModels {
  geometries: Record<PineShape, THREE.BufferGeometry[]>;
  map: THREE.Texture;
}

export function readPineModels(scene: THREE.Group): PineModels | null {
  const geometries = {} as Record<PineShape, THREE.BufferGeometry[]>;
  let map: THREE.Texture | null = null;
  for (const shape of SHAPES) {
    geometries[shape] = [];
    for (let lod = 0; lod < LOD_COUNT; lod++) {
      const mesh = extractWorldBakedMesh(scene, `${shape}_LOD${lod}`);
      if (!mesh) return null;
      geometries[shape].push(mesh.geo);
      map ??= (mesh.mat as THREE.MeshStandardMaterial).map;
    }
  }
  if (!map) return null;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return { geometries, map };
}

const WIND_VERTEX = /* glsl */ `
  #include <begin_vertex>
  {
    vec3 treeOrigin = instanceMatrix[3].xyz;
    float bend = clamp(transformed.y / 11.2, 0.0, 1.25);
    bend *= bend;
    float gust = uTime * (1.25 + uWindStrength * 0.85) + treeOrigin.x * 0.07 + treeOrigin.z * 0.05;
    transformed.x += sin(gust) * 0.3 * uWindStrength * bend;
    transformed.z += cos(gust * 0.83 + 1.1) * 0.2 * uWindStrength * bend;
    if (uv.x < ${BARK_U}) {
      // Every needle cloud rocks on its branch
      float rock = uTime * 2.3 + position.x * 1.1 + position.z * 1.3 + treeOrigin.x;
      transformed.y += sin(rock) * 0.07 * uWindStrength;
      transformed.xz += vec2(sin(rock * 1.9), cos(rock * 1.6)) * 0.035 * uWindStrength;
    }
  }
`;

const windUniforms = { uTime: { value: 0 }, uWindStrength: { value: 1 } };

function addWind(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, windUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWindStrength;')
    .replace('#include <begin_vertex>', WIND_VERTEX);
}

/** Thin needles vanish in smaller versions of the texture; raising alpha there keeps distant crowns full */
const NEEDLE_ALPHA = /* glsl */ `
  vec2 texelStep = fwidth(vMapUv) * vec2(1024.0, 512.0);
  float smaller = max(0.0, log2(max(max(texelStep.x, texelStep.y), 1.0)));
  diffuseColor.a *= 1.0 + 0.22 * smaller;
`;

function createMaterials(map: THREE.Texture) {
  const pine = new THREE.MeshStandardMaterial({
    map,
    vertexColors: true,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0,
  });
  const sunThrough = { uSunDirection: { value: lighting.keyDirection }, uSunLight: { value: lighting.direct } };
  pine.onBeforeCompile = (shader) => {
    addWind(shader);
    Object.assign(shader.uniforms, sunThrough);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTint;\nvarying vec3 vPineWorld;')
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        #include <project_vertex>
        vPineWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        // No two neighbours have quite the same green
        float shade = fract(sin(dot(instanceMatrix[3].xz, vec2(12.99, 78.23))) * 43758.5);
        float warm = fract(shade * 17.3);
        vTint = uv.x < ${BARK_U} ? mix(vec3(0.8, 0.88, 0.95), vec3(1.22, 1.12, 0.9), warm) * (0.86 + 0.28 * shade) : vec3(1.0);
        `
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vTint;\nvarying vec3 vPineWorld;\nuniform vec3 uSunDirection;\nuniform vec3 uSunLight;'
      )
      .replace('#include <map_fragment>', `#include <map_fragment>\n${NEEDLE_ALPHA}\ndiffuseColor.rgb *= vTint;`)
      // Needle cards are lit like the round cloud they belong to, whichever side is seen
      .replace(
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;'
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        if (vMapUv.x < ${BARK_U}) {
          float facing = pow(clamp(dot(normalize(vPineWorld - cameraPosition), uSunDirection), 0.0, 1.0), 3.0);
          totalEmissiveRadiance += diffuseColor.rgb * uSunLight * (0.1 + 0.9 * facing);
        }
        `
      );
  };
  pine.customProgramCacheKey = () => 'dalat-pine-v1';

  const depth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  depth.onBeforeCompile = (shader) => {
    addWind(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>\n${NEEDLE_ALPHA}`);
  };
  depth.customProgramCacheKey = () => 'dalat-pine-depth-v1';
  return { pine, depth };
}

interface PineGroup {
  shape: PineShape;
  /** 16 numbers per tree */
  matrices: Float32Array;
  count: number;
}

function placePines(): PineGroup[] {
  const lists: Record<PineShape, THREE.Matrix4[]> = { PineTall: [], PineFull: [], PineLeaning: [], PineHero: [] };
  const euler = new THREE.Euler();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  getDeterministicPinesAndLanterns().pines.forEach((p, i) => {
    const shape: PineShape = p.species === 'B' ? 'PineFull' : i % 3 === 0 ? 'PineLeaning' : 'PineTall';
    rotation.setFromEuler(euler.set(p.tiltX, p.yaw, p.tiltZ));
    lists[shape].push(
      new THREE.Matrix4().compose(position.set(p.x, p.y, p.z), rotation, scale.set(p.scaleXZ, p.scaleY, p.scaleXZ))
    );
  });
  const { x, z } = HERO_POSITION;
  lists.PineHero.push(new THREE.Matrix4().makeTranslation(x, sampleGroundHeight(x, z) - 0.15, z));

  return SHAPES.map((shape) => {
    const matrices = new Float32Array(lists[shape].length * 16);
    lists[shape].forEach((m, i) => m.toArray(matrices, i * 16));
    return { shape, matrices, count: lists[shape].length };
  });
}

export function PineForest({ models }: { models: PineModels }) {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const groups = useMemo(placePines, []);
  const materials = useMemo(() => createMaterials(models.map), [models]);
  useEffect(
    () => () => {
      materials.pine.dispose();
      materials.depth.dispose();
    },
    [materials]
  );

  /** One mesh per shape and level of detail, each with room for every tree of that shape */
  const meshes = useMemo(
    () =>
      groups.map(({ shape, count }) =>
        models.geometries[shape].map((geometry, lod) => {
          const mesh = new THREE.InstancedMesh(geometry, materials.pine, count);
          mesh.name = `${shape}_LOD${lod}`;
          mesh.customDepthMaterial = materials.depth;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.receiveShadow = true;
          // Trees are spread over the whole world
          mesh.frustumCulled = false;
          mesh.count = 0;
          return mesh;
        })
      ),
    [groups, materials, models]
  );
  useEffect(() => () => meshes.forEach((lods) => lods.forEach((mesh) => mesh.dispose())), [meshes]);

  const chosenAt = useRef({ x: Infinity, z: Infinity });
  useEffect(() => {
    chosenAt.current.x = Infinity;
    // Phones draw shadows only as far as the middle version reaches
    for (const lods of meshes) lods.forEach((mesh, lod) => (mesh.castShadow = lod < 2 || qualityTier !== 'mobile'));
  }, [meshes, qualityTier]);

  useFrame(({ clock, camera }) => {
    windUniforms.uTime.value = clock.elapsedTime;
    windUniforms.uWindStrength.value = useGameStore.getState().atmosphere.windStrength;

    const { x, z } = camera.position;
    const last = chosenAt.current;
    if (Math.abs(x - last.x) < REFRESH_DISTANCE && Math.abs(z - last.z) < REFRESH_DISTANCE) return;
    last.x = x;
    last.z = z;

    const [near, middle] = LOD_RANGE[qualityTier];
    for (let g = 0; g < groups.length; g++) {
      const { matrices, count } = groups[g];
      const lods = meshes[g];
      // The hero pine is bigger, so it keeps its detail longer
      const reach = groups[g].shape === 'PineHero' ? 2 : 1;
      for (let lod = 0; lod < LOD_COUNT; lod++) lods[lod].count = 0;
      for (let i = 0; i < count; i++) {
        const o = i * 16;
        const distance = Math.hypot(matrices[o + 12] - x, matrices[o + 14] - z) / reach;
        const mesh = lods[distance < near ? 0 : distance < middle ? 1 : 2];
        const target = mesh.instanceMatrix.array;
        const to = mesh.count++ * 16;
        for (let k = 0; k < 16; k++) target[to + k] = matrices[o + k];
      }
      for (let lod = 0; lod < LOD_COUNT; lod++) {
        const attribute = lods[lod].instanceMatrix;
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, lods[lod].count * 16);
        attribute.needsUpdate = true;
      }
    }
  });

  return (
    <group name="PineForest">
      {meshes.map((lods) => lods.map((mesh) => <primitive key={mesh.name} object={mesh} />))}
    </group>
  );
}
