import * as THREE from 'three';
import { lighting } from '../environment/lighting';

/**
 * Tiệm Cà Phê Mơ Sương has no rooms behind its windows. This shader follows each line of sight through the glass into
 * an imaginary room, so shelves, counter and lamps shift behind the window frame as if they were really there.
 * Coordinates are the café model's own, in meters.
 */
const INTERIOR_GLSL = /* glsl */ `
  uniform vec3 uCafeOrigin;
  uniform float uInterior;
  varying vec3 vCafe;

  const vec3 ROOM_MIN = vec3(-11.9, 0.16, -5.85);
  const vec3 ROOM_MAX = vec3(-3.45, 3.05, 5.85);

  float roomHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

  vec3 lampAt(int i) { return vec3(-6.4 - 2.2 * mod(float(i), 2.0), 2.25, -3.9 + 2.6 * float(i)); }

  float lampReach(vec3 p) {
    float sum = 0.16;
    for (int i = 0; i < 4; i++) {
      vec3 d = p - lampAt(i);
      sum += 0.95 / (0.7 + dot(d, d));
    }
    return sum;
  }

  /** Plank wall with shelves of cups, jars and books; "along" runs sideways */
  vec3 shelfWall(float along, float y) {
    float plank = floor(y / 0.19);
    vec3 color = vec3(0.36, 0.19, 0.095) * (0.78 + 0.4 * roomHash(vec2(plank, floor(along / 1.7))));
    color *= smoothstep(0.0, 0.08, fract(y / 0.19)) * 0.35 + 0.65;

    float bay = fract(along / 3.1);
    if (bay < 0.62 && y > 0.98 && y < 2.62) {
      float level = (y - 0.98) / 0.42;
      float inLevel = fract(level) * 0.42;
      color *= 0.55;
      if (inLevel < 0.035) return vec3(0.42, 0.25, 0.13);
      vec2 cell = vec2(floor(along / 0.15), floor(level));
      float kind = roomHash(cell);
      float height = 0.09 + 0.17 * roomHash(cell + 7.7);
      float across = abs(fract(along / 0.15) - 0.5);
      if (kind > 0.16 && inLevel < 0.035 + height && across < 0.26 + 0.17 * kind) {
        vec3 item = kind < 0.45 ? vec3(0.82, 0.74, 0.6) : kind < 0.62 ? vec3(0.5, 0.17, 0.1) : kind < 0.8 ? vec3(0.16, 0.3, 0.27) : vec3(0.72, 0.45, 0.14);
        return item * (0.75 + 0.6 * across);
      }
      return color;
    }
    // Framed photos between the shelves
    vec2 frame = abs(vec2(bay - 0.81, y - 1.85));
    if (frame.x < 0.1 && frame.y < 0.36) return frame.x < 0.083 && frame.y < 0.31 ? mix(vec3(0.75, 0.6, 0.42), vec3(0.26, 0.4, 0.42), step(y, 1.8)) : vec3(0.08, 0.05, 0.035);
    return color;
  }

  vec3 cafeInterior(vec3 from, vec3 ray) {
    vec3 safeRay = vec3(abs(ray.x) < 1e-4 ? 1e-4 : ray.x, abs(ray.y) < 1e-4 ? 1e-4 : ray.y, abs(ray.z) < 1e-4 ? 1e-4 : ray.z);
    vec3 start = clamp(from, ROOM_MIN, ROOM_MAX);
    vec3 exits = (mix(ROOM_MIN, ROOM_MAX, step(0.0, safeRay)) - start) / safeRay;
    float reach = min(exits.x, min(exits.y, exits.z));
    vec3 hit = start + safeRay * reach;

    vec3 color;
    if (reach == exits.y) {
      bool floorHit = safeRay.y < 0.0;
      float board = floor(hit.z / 0.24);
      color = (floorHit ? vec3(0.3, 0.17, 0.09) : vec3(0.17, 0.095, 0.05)) * (0.75 + 0.45 * roomHash(vec2(board, floorHit ? 1.0 : 2.0)));
      if (!floorHit && fract(hit.x / 1.4) < 0.13) color *= 0.4;
    } else {
      color = shelfWall(reach == exits.x ? hit.z : hit.x, hit.y);
    }

    // Counter across the room, with cups and a cake dome on top
    float toCounter = (-8.3 - start.x) / safeRay.x;
    if (toCounter > 0.0 && toCounter < reach) {
      vec3 p = start + safeRay * toCounter;
      if (abs(p.z) < 3.4) {
        vec2 cell = vec2(floor(p.z / 0.32), 3.0);
        float top = 1.12 + (roomHash(cell) > 0.45 && abs(fract(p.z / 0.32) - 0.5) < 0.2 ? 0.05 + 0.16 * roomHash(cell + 2.0) : 0.0);
        if (p.y < top) {
          hit = p;
          reach = toCounter;
          color = p.y > 1.12 ? vec3(0.86, 0.78, 0.66) : p.y > 1.05 ? vec3(0.5, 0.31, 0.17) : vec3(0.2, 0.3, 0.27) * (0.8 + 0.3 * step(0.08, fract(p.z / 0.5)));
        }
      }
    }

    color *= lampReach(hit) * vec3(1.0, 0.72, 0.42) * 1.9;

    // Hanging lamps: bright bulb and a soft halo, hidden by whatever stands in front
    for (int i = 0; i < 4; i++) {
      vec3 toLamp = lampAt(i) - start;
      float along = dot(toLamp, ray);
      if (along < 0.0 || along > reach) continue;
      float miss = length(toLamp - ray * along);
      color += vec3(1.0, 0.66, 0.3) * (smoothstep(0.13, 0.09, miss) * 3.2 + 0.09 * exp(-miss * 4.5));
    }
    return color;
  }
`;

const interiorStrength = { value: 1 };
const bulbs: Array<{ material: THREE.MeshStandardMaterial; intensity: number }> = [];

/** Gives the café model its window interior; call once per loaded model, before it is first drawn */
export function dressCafe(scene: THREE.Object3D, origin: THREE.Vector3): void {
  const seen = new Set<THREE.Material>();
  scene.traverse((child) => {
    const material = (child as THREE.Mesh).material;
    if (!(material instanceof THREE.MeshStandardMaterial) || seen.has(material)) return;
    seen.add(material);
    if (material.name === 'HL_WarmBulb') bulbs.push({ material, intensity: material.emissiveIntensity });
    if (material.name !== 'HL_WarmWin') return;

    // Dark smooth glass, so the sky still mirrors in it by day
    material.color.set('#15110d');
    material.emissive.set('#000000');
    material.roughness = 0.12;
    material.metalness = 0;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uCafeOrigin = { value: origin };
      shader.uniforms.uInterior = interiorStrength;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCafe;\nuniform vec3 uCafeOrigin;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvCafe = (modelMatrix * vec4(transformed, 1.0)).xyz - uCafeOrigin;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${INTERIOR_GLSL}`)
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += cafeInterior(vCafe, normalize(vCafe + uCafeOrigin - cameraPosition)) * uInterior;`
        );
    };
    material.customProgramCacheKey = () => 'dalat-cafe-window-v1';
  });
}

/** Lamps are on all day; at dusk they take over from the daylight */
export function updateCafeLights(): void {
  const { lampGlow } = lighting;
  interiorStrength.value = 0.8 + 1.3 * lampGlow;
  for (const { material, intensity } of bulbs) material.emissiveIntensity = intensity * (0.4 + 0.8 * lampGlow);
}

function createMenuTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#26302b';
  g.fillRect(0, 0, 256, 384);
  g.strokeStyle = 'rgba(244,234,214,.55)';
  g.lineWidth = 3;
  g.strokeRect(12, 12, 232, 360);
  g.fillStyle = '#f4ead6';
  g.textAlign = 'center';
  g.font = '700 36px Georgia, serif';
  g.fillText('Mơ Sương', 128, 64);
  g.fillStyle = '#f0c674';
  g.fillRect(78, 80, 100, 2);
  g.font = '22px Georgia, serif';
  g.fillStyle = '#f4ead6';
  const lines = ['Cà phê trứng', 'Bạc xỉu', 'Sữa đậu nành nóng', 'Trà atisô', 'Bánh mì xíu mại', 'Khoai nướng'];
  lines.forEach((line, i) => g.fillText(line, 128, 124 + i * 38));
  g.fillStyle = '#f0c674';
  g.font = 'italic 19px Georgia, serif';
  g.fillText('săn mây xong ghé nha!', 128, 354);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createMenuMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map: createMenuTexture(), roughness: 0.9 });
}
