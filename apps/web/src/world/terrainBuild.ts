/**
 * Offline world builders: terrain sculpting, splat weights and collider geometry.
 * Used only by tools/asset-pipeline/bakeWorldData.ts and tests. Do not import from runtime code: the browser
 * loads the baked result through worldData.ts instead of spending seconds computing it.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  distanceToTrail,
  fbm2D,
  getSurfaceType,
  sampleGroundGradient,
  sampleGroundHeight,
  SHARED_BENCHES,
} from '@dalat/protocol';
import { TERRAIN_SEGMENTS, WORLD_SPAN } from './terrainGrid';
import {
  getDeterministicPinesAndLanterns,
  seededHash,
  TURBINE_PEDESTALS,
} from './worldScatterDeterministic';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gaussian2D(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

/**
 * Strips non-position attributes from a geometry so mergeGeometries + MeshBVH stay compact & fast.
 */
function toPositionOnlyGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos = src.getAttribute('position');
  geo.setAttribute('position', pos.clone());
  if (src.index) {
    geo.setIndex(src.index.clone());
  }
  return geo;
}

/**
 * Extracts only upward-facing walkable triangles (normal.y > 0.5) from a deck geometry,
 * stripping vertical perimeter side skirts and bottom caps so they never act as invisible walls!
 */
function toTopSurfaceOnlyGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = src.getAttribute('position') as THREE.BufferAttribute;
  const idx = src.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

  const outPositions: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const norm = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    norm.crossVectors(ab, ac);
    const len = norm.length();
    if (len > 1e-8 && norm.y / len > 0.5) {
      outPositions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  }

  const geo = new THREE.BufferGeometry();
  const vertArray = new Float32Array(outPositions);
  geo.setAttribute('position', new THREE.BufferAttribute(vertArray, 3));
  const vertCount = vertArray.length / 3;
  const indices = new Uint32Array(vertCount);
  for (let i = 0; i < vertCount; i++) indices[i] = i;
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Builds the exact walkable collider geometry for Cầu Gỗ Săn Mây (x: 47.8..97.8, z: -75, smooth entry + ramp + flat 198.28m sunrise deck),
 * Tiệm Cà Phê Mơ Sương stilted veranda deck (x: -51.85..-24.15, z: 19.65..40.35, y: 135.307),
 * and Gác Chè Cổ 1927 timber pavilion platform.
 */
function createWalkableDeckColliders(): THREE.BufferGeometry[] {
  // 1. Cầu Gỗ Săn Mây inclined wooden bridge corridor + flush entry apron: x in [47.8, 85.2], z in [-77.7, -72.3]
  const bridgeStartX = 47.8;
  const bridgeLen = 85.2 - bridgeStartX;
  const bridgeWidth = 5.4;
  const bridgeThickness = 0.5;
  const bridgeBox = new THREE.BoxGeometry(bridgeLen, bridgeThickness, bridgeWidth, 34, 1, 6);
  bridgeBox.translate(bridgeStartX + bridgeLen * 0.5, -bridgeThickness * 0.5, -75);

  const bPos = bridgeBox.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < bPos.count; i++) {
    const wx = bPos.getX(i);
    const wz = bPos.getZ(i);
    const localY = bPos.getY(i); // 0 on top face, -0.5 on bottom face
    const groundY = sampleGroundHeight(wx, wz);
    const entryBlend = smoothstep(47.8, 52.0, wx);
    const rampY = 196.15 + clamp(wx - 52, 0, 32.5) * 0.0525;
    const deckBlend = smoothstep(83.2, 84.6, wx);
    const targetDeckY = rampY * (1 - deckBlend) + 198.28 * deckBlend;
    const surfaceY = Math.max(groundY, groundY * (1 - entryBlend) + targetDeckY * entryBlend);
    bPos.setY(i, surfaceY + localY);
  }

  // 2. Cầu Gỗ Săn Mây flat circular sunrise deck centered at (91, -75), radius 6.75m, exact plank top y = 198.28m
  const roundDeck = new THREE.CylinderGeometry(6.75, 6.75, bridgeThickness, 32, 1);
  roundDeck.translate(91, 198.28 - bridgeThickness * 0.5, -75);

  // 3. Tiệm Cà Phê Mơ Sương stilted veranda deck: x in [-51.85, -24.15], z in [19.65, 40.35], exact plank top y = 135.307m
  const cafeWidthX = -24.15 - -51.85; // 27.7m
  const cafeDepthZ = 40.35 - 19.65; // 20.7m
  const cafeThickness = 0.8;
  const cafeDeck = new THREE.BoxGeometry(cafeWidthX, cafeThickness, cafeDepthZ, 4, 1, 4);
  cafeDeck.translate(-38.0, 135.307 - cafeThickness * 0.5, 30);

  // 4. Gác Chè Cổ 1927 weathered timber pavilion platform at [-21, gacCheY, -181] (4.2 x 0.5 x 3.6, yaw 0.65)
  const gacCheGroundY = sampleGroundHeight(-21, -181);
  const gacCheDeck = new THREE.BoxGeometry(4.2, 0.5, 3.6);
  gacCheDeck.rotateY(0.65);
  gacCheDeck.translate(-21, gacCheGroundY + 0.25, -181);

  const out = [
    toTopSurfaceOnlyGeometry(bridgeBox),
    toTopSurfaceOnlyGeometry(roundDeck),
    toTopSurfaceOnlyGeometry(cafeDeck),
    toTopSurfaceOnlyGeometry(gacCheDeck),
  ];

  bridgeBox.dispose();
  roundDeck.dispose();
  cafeDeck.dispose();
  gacCheDeck.dispose();

  return out;
}

/**
 * Open-ended 4-wall vertical prism (zero top/bottom caps -> normal.y === 0 everywhere,
 * so downward floor raycasts never step onto walls, railings, cabins, benches, or tables!).
 */
function makeOpenWallPrism(
  width: number,
  height: number,
  depth: number,
  cx: number,
  bottomY: number,
  cz: number,
  yaw = 0
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const positions = new Float32Array([
    -hw, 0, -hd,
     hw, 0, -hd,
     hw, 0,  hd,
    -hw, 0,  hd,
    -hw, height, -hd,
     hw, height, -hd,
     hw, height,  hd,
    -hw, height,  hd,
  ]);
  const indices = new Uint16Array([
    1, 0, 4,  1, 4, 5, // North (-Z)
    2, 1, 5,  2, 5, 6, // East (+X)
    3, 2, 6,  3, 6, 7, // South (+Z)
    0, 3, 7,  0, 7, 4, // West (-X)
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  if (yaw !== 0) {
    geo.rotateY(yaw);
  }
  geo.translate(cx, bottomY, cz);
  return geo;
}

function makeWallSegment2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  bottomY: number,
  height: number,
  thickness = 0.34
): THREE.BufferGeometry {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 0.1;
  const yaw = Math.atan2(-dz, dx);
  return makeOpenWallPrism(len + 0.08, height, thickness, (ax + bx) * 0.5, bottomY, (az + bz) * 0.5, yaw);
}

function makeOpenCylinderCollider(
  radius: number,
  height: number,
  cx: number,
  bottomY: number,
  cz: number,
  radialSegments = 8
): THREE.BufferGeometry {
  const cyl = new THREE.CylinderGeometry(radius, radius, height, radialSegments, 1, true);
  cyl.translate(cx, bottomY + height * 0.5, cz);
  const out = toPositionOnlyGeometry(cyl);
  cyl.dispose();
  return out;
}

/**
 * Watertight solid obstacle colliders for all buildings, railings, tables, benches,
 * campfire stones, Vintage Super Cub 50, pavilion pillars, support stilts, wind turbines,
 * trail lanterns, greenhouses & highland pine trunks!
 */
function createObstacleWallAndPropColliders(): THREE.BufferGeometry[] {
  const obs: THREE.BufferGeometry[] = [];

  // 1. Tiệm Cà Phê Gỗ "Mơ Sương" (origin [-38, 135.15, 30])
  // Main A-frame wooden cabin body + front espresso service counter
  obs.push(makeOpenWallPrism(9.1, 5.8, 12.75, -45.6, 134.8, 29.95));
  obs.push(makeOpenWallPrism(1.6, 2.0, 4.5, -40.35, 135.0, 30.0));

  // Veranda wooden railings along North (z=20.05), South (z=39.95), and East cliff edge (x=-24.42)
  obs.push(makeWallSegment2D(-41.55, 20.05, -24.3, 20.05, 135.0, 1.75, 0.36));
  obs.push(makeWallSegment2D(-41.55, 39.95, -24.3, 39.95, 135.0, 1.75, 0.36));
  obs.push(makeWallSegment2D(-24.42, 19.95, -24.42, 40.05, 135.0, 1.75, 0.36));

  // Veranda string-light timber poles & 3 bistro table sets (tight radii so walkways never snag)
  obs.push(makeOpenCylinderCollider(0.18, 4.0, -26.5, 135.0, 24.5, 8));
  obs.push(makeOpenCylinderCollider(0.18, 4.0, -26.5, 135.0, 35.5, 8));
  obs.push(makeOpenCylinderCollider(0.42, 1.15, -32.5, 135.0, 35.0, 10));
  obs.push(makeOpenCylinderCollider(0.42, 1.15, -32.5, 135.0, 25.5, 10));
  obs.push(makeOpenCylinderCollider(0.42, 1.15, -28.5, 135.0, 30.0, 10));

  // Under-veranda timber support stilts (strictly below deck floor 135.06m so they never poke through!)
  for (const sx of [-50.5, -42.0, -33.0, -25.0]) {
    for (const sz of [20.5, 30.0, 39.5]) {
      const gy = sampleGroundHeight(sx, sz);
      const clearance = 135.06 - gy;
      if (clearance > 1.85) {
        const botY = gy - 0.2;
        const maxTopY = 135.06 - 0.6;
        const h = Math.max(0.5, maxTopY - botY);
        obs.push(makeOpenCylinderCollider(0.18, h, sx, botY, sz, 6));
      }
    }
  }

  // 2. Cầu Gỗ Săn Mây (ramp x=51.8..85.4, z=-75 ± 2.32 + circular sunrise deck at (91, -75) r=6.68m)
  const rampSegs = 6;
  for (let s = 0; s < rampSegs; s++) {
    const x0 = 51.8 + (33.6 * s) / rampSegs;
    const x1 = 51.8 + (33.6 * (s + 1)) / rampSegs;
    const xm = (x0 + x1) * 0.5;
    const baseY = 195.85 + clamp(xm - 52, 0, 32.5) * 0.0525;
    obs.push(makeWallSegment2D(x0, -77.34, x1, -77.34, baseY, 2.05, 0.36));
    obs.push(makeWallSegment2D(x0, -72.66, x1, -72.66, baseY, 2.05, 0.36));
  }

  // Circular sunrise deck perimeter railing (28 segments, leaving only West ramp entrance open!)
  const ringSegs = 28;
  const deckR = 6.68;
  for (let k = 0; k < ringSegs; k++) {
    const a0 = (k / ringSegs) * Math.PI * 2;
    const a1 = ((k + 1) / ringSegs) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const mx = 91.0 + Math.cos(am) * deckR;
    const mz = -75.0 + Math.sin(am) * deckR;
    // Leave West bridge corridor mouth open
    if (mx < 85.7 && Math.abs(mz - -75.0) < 2.28) continue;
    obs.push(
      makeWallSegment2D(
        91.0 + Math.cos(a0) * deckR,
        -75.0 + Math.sin(a0) * deckR,
        91.0 + Math.cos(a1) * deckR,
        -75.0 + Math.sin(a1) * deckR,
        198.0,
        1.85,
        0.36
      )
    );
  }
  // Wooden check-in signboard on circular sunrise deck
  obs.push(makeOpenWallPrism(0.8, 2.5, 1.7, 96.2, 198.05, -78.3));

  // Under-bridge timber trestle columns (strictly below bridge deck & x >= 63.5 so REG-09 entry ramp never snags!)
  const cauGoTrestleCols: Array<[number, number, number]> = [
    [63.5, -77.15, 196.15 + (63.5 - 52) * 0.0525],
    [63.5, -72.85, 196.15 + (63.5 - 52) * 0.0525],
    [69.0, -77.15, 196.15 + (69.0 - 52) * 0.0525],
    [69.0, -72.85, 196.15 + (69.0 - 52) * 0.0525],
    [74.5, -77.15, 196.15 + (74.5 - 52) * 0.0525],
    [74.5, -72.85, 196.15 + (74.5 - 52) * 0.0525],
    [80.0, -77.15, 196.15 + (80.0 - 52) * 0.0525],
    [80.0, -72.85, 196.15 + (80.0 - 52) * 0.0525],
    [84.5, -77.15, 198.28],
    [84.5, -72.85, 198.28],
    [86.4, -77.8, 198.28],
    [86.4, -72.2, 198.28],
    [91.0, -80.4, 198.28],
    [91.0, -69.6, 198.28],
    [91.0, -77.4, 198.28],
    [91.0, -72.6, 198.28],
    [95.6, -77.8, 198.28],
    [95.6, -72.2, 198.28],
  ];
  for (const [bx, bz, topY] of cauGoTrestleCols) {
    const gy = sampleGroundHeight(bx, bz);
    if (topY - gy > 1.85) {
      const botY = gy - 1.2;
      const maxTopY = topY - 0.65;
      obs.push(makeOpenCylinderCollider(0.22, Math.max(0.5, maxTopY - botY), bx, botY, bz, 6));
    }
  }

  // 3. Gác Chè Cổ 1927 timber pavilion 4 corner columns at [-21, gacCheGroundY, -181] (yaw 0.65)
  const gacCheY = sampleGroundHeight(-21, -181);
  const cosG = Math.cos(0.65);
  const sinG = Math.sin(0.65);
  for (const [lx, lz] of [
    [-1.75, -1.45],
    [1.75, -1.45],
    [-1.75, 1.45],
    [1.75, 1.45],
  ] as const) {
    const wx = -21 + lx * cosG + lz * sinG;
    const wz = -181 - lx * sinG + lz * cosG;
    obs.push(makeOpenWallPrism(0.32, 2.7, 0.32, wx, gacCheY + 0.2, wz, 0.65));
  }

  // 4. Campfire Stone Pit, Lonely Pine Hero Trunk & 5 Wind Turbine Towers (Super Cub 50 is now a live drivable fleet!)
  obs.push(makeOpenCylinderCollider(1.16, 1.45, -53.0, 134.95, 24.0, 10));
  obs.push(
    makeOpenCylinderCollider(0.84, 6.8, -95.0, sampleGroundHeight(-95, -155) - 0.5, -155.0, 10)
  );
  for (const [tx, tz] of TURBINE_PEDESTALS) {
    obs.push(makeOpenCylinderCollider(6.2, 18.0, tx, sampleGroundHeight(tx, tz) - 1.0, tz, 12));
  }

  // 5. All Shared Wooden Benches (players still sit smoothly via [E], blocked from walking through!)
  for (const b of SHARED_BENCHES) {
    obs.push(makeOpenWallPrism(1.66, 1.1, 0.48, b.position[0], b.position[1] - 0.1, b.position[2], b.yaw));
  }

  // 6. All ~460 Highland Pine Tree Trunks & Trail Lantern Posts (tight bark/pole-flush radii!)
  const { pines, lanterns } = getDeterministicPinesAndLanterns();
  for (const p of pines) {
    obs.push(makeOpenCylinderCollider(0.26 * p.scaleXZ, 4.2, p.x, p.y - 0.25, p.z, 7));
  }
  for (const lp of lanterns) {
    obs.push(makeOpenCylinderCollider(0.14, 2.85, lp.x, lp.y - 0.1, lp.z, 6));
  }

  // Note: Low trailside mossy fieldstones (~0.24m radius nestled in meadow grass) intentionally omit
  // vertical wall cylinders so hikers never snag on grass-hidden stones alongside trails.

  // 6c. Cầu Đất Contour Tea Hedge Rows (farmer footpath gaps + leaf-flush bounds synced 1:1 with visual!)
  let teaCount = 0;
  for (let ring = 0; ring < 14 && teaCount < 380; ring++) {
    const radius = 14 + ring * 3.7;
    const segCount = Math.floor((2 * Math.PI * radius) / 2.65);
    for (let s = 0; s < segCount && teaCount < 380; s++) {
      if ((s + ring * 2) % 7 === 0) continue;
      const angle = (s / segCount) * Math.PI * 2 + ring * 0.19;
      const hx = 36 + Math.cos(angle) * radius;
      const hz = -58 + Math.sin(angle) * radius * 0.95;
      if (distanceToTrail(hx, hz) < 4.7) continue;
      if (Math.hypot(hx - 52, hz - -75) < 15.5) continue;
      if (sampleGroundGradient(hx, hz).normalY < 0.84) continue;
      const hy = sampleGroundHeight(hx, hz);
      const gx = sampleGroundHeight(hx + 1.2, hz) - sampleGroundHeight(hx - 1.2, hz);
      const gz = sampleGroundHeight(hx, hz + 1.2) - sampleGroundHeight(hx, hz - 1.2);
      const contourYaw = Math.atan2(gx, -gz);
      obs.push(makeOpenWallPrism(2.05, 0.95, 0.76, hx, hy - 0.25, hz, contourYaw));
      teaCount++;
    }
  }

  // 7. Thung Lũng Đèn Valley Greenhouses (contour-aligned terraced parcels, synced 1:1!)
  let ghCount = 0;
  // 7a. Southern & Southeastern Valley directly below Đài Ngắm Thung Lũng Đèn
  for (let gx = -32; gx <= 260 && ghCount < 135; gx += 17.5) {
    for (let gz = 148; gz <= 378 && ghCount < 135; gz += 19.5) {
      const jx = gx + (seededHash(gx * 13 + gz * 7 + 5) - 0.5) * 6.4;
      const jz = gz + (seededHash(gx * 19 + gz * 11 + 9) - 0.5) * 6.4;
      if (jx < -36 || jx > 264 || jz < 144 || jz > 382) continue;
      if (jx >= 145 && jz <= 230) continue; // Handled by Zone B
      if (distanceToTrail(jx, jz) < 10.0) continue;
      const gy = sampleGroundHeight(jx, jz);
      if (gy > 86) continue;
      const grad = sampleGroundGradient(jx, jz);
      if (grad.normalY < 0.80) continue;
      if (seededHash(gx * 31 + gz * 17) < 0.18) continue;
      const contourYaw = grad.slopeTan > 0.04 ? Math.atan2(-grad.dhdz, grad.dhdx) : 0.14;
      const yaw = contourYaw + (seededHash(gx * 7 + gz * 23) - 0.5) * 0.26;
      const sc = 0.88 + seededHash(gx * 41 + gz * 3) * 0.36;
      const scZ = sc * (0.85 + seededHash(gx + gz) * 0.35);
      obs.push(makeOpenWallPrism(5.6 * sc, 4.8 * sc, 11.4 * scZ, jx, gy - 1.6, jz, yaw));
      ghCount++;
    }
  }
  // 7b. Eastern Thái Phiên Basin
  for (let gx = 148; gx <= 378 && ghCount < 275; gx += 16.5) {
    for (let gz = -42; gz <= 232 && ghCount < 275; gz += 19.0) {
      const jx = gx + (seededHash(gx * 13 + gz * 7) - 0.5) * 6.2;
      const jz = gz + (seededHash(gx * 19 + gz * 11) - 0.5) * 6.2;
      if (jx < 145 || jx > 380 || jz < -45 || jz > 234) continue;
      const gy = sampleGroundHeight(jx, jz);
      if (gy > 78) continue;
      const grad = sampleGroundGradient(jx, jz);
      if (grad.normalY < 0.80) continue;
      if (seededHash(gx * 31 + gz * 17) < 0.18) continue;
      const contourYaw = grad.slopeTan > 0.04 ? Math.atan2(-grad.dhdz, grad.dhdx) : 0.12;
      const yaw = contourYaw + (seededHash(gx * 7 + gz * 23) - 0.5) * 0.24;
      const sc = 0.86 + seededHash(gx * 41 + gz * 3) * 0.36;
      const scZ = sc * (0.85 + seededHash(gx + gz) * 0.35);
      obs.push(makeOpenWallPrism(5.6 * sc, 4.8 * sc, 11.4 * scZ, jx, gy - 1.6, jz, yaw));
      ghCount++;
    }
  }

  return obs;
}

/** Full 257x257 terrain grid with height, normal, painted color and splat weights */
export function buildTerrainGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(
    WORLD_SPAN,
    WORLD_SPAN,
    TERRAIN_SEGMENTS,
    TERRAIN_SEGMENTS
  );
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const vertCount = posAttr.count;

  // 1. Displace Y using exact shared protocol terrain heightfield
  for (let i = 0; i < vertCount; i++) {
    const wx = posAttr.getX(i);
    const wz = posAttr.getZ(i);
    posAttr.setY(i, sampleGroundHeight(wx, wz));
  }
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();

  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const colors = new Float32Array(vertCount * 3);
  // vec4: x = redBasaltTrailMask, y = pinkGrassMeadowMask, z = teaTerraceMask, w = morningDewMask
  const surfaceWeights = new Float32Array(vertCount * 4);

  // Linear-sRGB palette colors via THREE.Color
  const cGrassLight = new THREE.Color('#3E6B48');
  const cGrassDeep = new THREE.Color('#2A4B3C');
  const cBasaltClay = new THREE.Color('#8F4933');
  const cBasaltEdge = new THREE.Color('#704432');
  const cTeaLeaf = new THREE.Color('#4F7D3B');
  const cTeaSoil = new THREE.Color('#5A3B2B');
  const cValleySoil = new THREE.Color('#324433');
  const cScratch = new THREE.Color();
  const cBlend = new THREE.Color();

  for (let i = 0; i < vertCount; i++) {
    const wx = posAttr.getX(i);
    const wy = posAttr.getY(i);
    const wz = posAttr.getZ(i);
    const ny = normAttr.getY(i);

    const dapple = clamp(0.5 + fbm2D(wx * 0.045, wz * 0.045, 2) * 0.65, 0, 1);
    const slopeSteepness = clamp((1.0 - ny) * 3.2, 0, 1);

    // Base Highland Dewy Pine Grass (#3E6B48 -> #2A4B3C)
    const grassMix = clamp(slopeSteepness * 0.55 + (1.0 - dapple) * 0.45, 0, 1);
    cScratch.copy(cGrassLight).lerp(cGrassDeep, grassMix);

    // Valley floor transition below Y = 52m
    const valleyMask = smoothstep(56, 38, wy);
    if (valleyMask > 0.001) {
      cScratch.lerp(cValleySoil, valleyMask * 0.72);
    }

    // Cầu Đất Tea Terrace soil & contour stripes (#4F7D3B)
    const surfaceType = getSurfaceType(wx, wz);
    const teaFieldGauss = gaussian2D(wx, wz, 36, -58, 64, 64);
    const teaMask =
      surfaceType === 'tea_terrace'
        ? clamp(teaFieldGauss * 1.65, 0, 1)
        : smoothstep(0.24, 0.42, teaFieldGauss);

    if (teaMask > 0.001) {
      const stepPhase = (((wy % 1.65) + 1.65) % 1.65) / 1.65;
      const riserSoil = smoothstep(0.0, 0.28, stepPhase) * (1.0 - smoothstep(0.28, 0.55, stepPhase));
      cBlend.copy(cTeaLeaf).lerp(cTeaSoil, riserSoil * 0.58 + slopeSteepness * 0.25);
      cScratch.lerp(cBlend, teaMask * 0.88);
    }

    // Secret Hõm Cỏ Tuyết / Cỏ Hồng meadow mask around (-12, -175)
    const pinkGauss = gaussian2D(wx, wz, -12, -175, 42, 38);
    const pinkMask =
      surfaceType === 'pink_grass_meadow'
        ? clamp((pinkGauss - 0.25) * 1.8, 0.45, 1.0)
        : smoothstep(0.28, 0.48, pinkGauss);

    // Da Lat Red-Basalt Clay (#8F4933) along TRAIL_SEGMENTS + landmark footpaths
    const distTrail = distanceToTrail(wx, wz);
    const trailCore = 1.0 - smoothstep(2.35, 3.85, distTrail);
    const trailMask = surfaceType === 'red_basalt_trail' ? Math.max(0.85, trailCore) : trailCore;

    if (trailMask > 0.001) {
      const pebble = 0.88 + 0.22 * fbm2D(wx * 0.28, wz * 0.28, 2);
      cBlend.copy(cBasaltEdge).lerp(cBasaltClay, smoothstep(0.15, 0.78, trailMask));
      cBlend.multiplyScalar(pebble);
      cScratch.lerp(cBlend, trailMask);
    }

    colors[i * 3] = cScratch.r;
    colors[i * 3 + 1] = cScratch.g;
    colors[i * 3 + 2] = cScratch.b;

    surfaceWeights[i * 4] = trailMask;
    surfaceWeights[i * 4 + 1] = pinkMask * (1.0 - trailMask * 0.92);
    surfaceWeights[i * 4 + 2] = teaMask * (1.0 - trailMask);
    surfaceWeights[i * 4 + 3] = clamp((1.0 - trailMask) * ny, 0, 1);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSurfaceWeights', new THREE.BufferAttribute(surfaceWeights, 4));
  return geo;
}

export interface ColliderGeometries {
  /** Walls, railings, props and trunks only */
  obstacles: THREE.BufferGeometry;
  /** Terrain + decks + obstacles; the first (TERRAIN_SEGMENTS + 1)^2 vertices are the terrain grid */
  walkable: THREE.BufferGeometry;
}

export function buildColliderGeometries(terrain: THREE.BufferGeometry): ColliderGeometries {
  const obstacles = mergeGeometries(createObstacleWallAndPropColliders(), false);
  const walkable = mergeGeometries(
    [toPositionOnlyGeometry(terrain), ...createWalkableDeckColliders(), obstacles],
    false
  );
  return { obstacles, walkable };
}
