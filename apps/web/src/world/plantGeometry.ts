import * as THREE from 'three';

type Vec3 = readonly [number, number, number];

/** Repeatable random numbers, so every player sees the same plants */
function createRandom(seed: number): (min?: number, max?: number) => number {
  let state = seed * 9301 + 49297;
  return (min = 0, max = 1) => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return min + (max - min) * (state / 4294967296);
  };
}

const UP = new THREE.Vector3(0, 1, 0);

/** Collects flat-colored leaves, petals and stems into one geometry with position, normal and color */
class PlantBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];

  private vertex(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color): void {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.colors.push(c.r, c.g, c.b);
  }

  triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, n: THREE.Vector3, ca: THREE.Color, cb: THREE.Color, cc: THREE.Color) {
    this.vertex(a, n, ca);
    this.vertex(b, n, cb);
    this.vertex(c, n, cc);
  }

  /**
   * Pointed leaf or petal, folded along its middle and bent at its widest point. `light` pulls the shading towards
   * "facing up", which keeps dense plants soft instead of glittery.
   */
  leaf(base: THREE.Vector3, direction: THREE.Vector3, length: number, width: number, droop: number, dark: THREE.Color, bright: THREE.Color, light = 0.6) {
    const side = new THREE.Vector3().crossVectors(direction, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const face = new THREE.Vector3().crossVectors(side, direction).normalize();
    const middle = base.clone().addScaledVector(direction, length * 0.48);
    const tip = base.clone().addScaledVector(direction, length).addScaledVector(UP, -droop * length);
    const left = middle.clone().addScaledVector(side, width * 0.5).addScaledVector(face, width * 0.16);
    const right = middle.clone().addScaledVector(side, -width * 0.5).addScaledVector(face, width * 0.16);
    const half = dark.clone().lerp(bright, 0.6);
    const nl = face.clone().addScaledVector(side, -0.3).lerp(UP, light).normalize();
    const nr = face.clone().addScaledVector(side, 0.3).lerp(UP, light).normalize();
    this.triangle(base, middle, left, nl, dark, half, half);
    this.triangle(left, middle, tip, nl, half, half, bright);
    this.triangle(base, right, middle, nr, dark, half, half);
    this.triangle(middle, right, tip, nr, half, half, bright);
  }

  stem(from: THREE.Vector3, to: THREE.Vector3, radius: number, color: THREE.Color) {
    const axis = to.clone().sub(from).normalize();
    const x = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0.9, 0.1, 0.4)).normalize();
    const y = new THREE.Vector3().crossVectors(axis, x);
    const corner = (i: number) => {
      const a = (i / 3) * Math.PI * 2;
      return x.clone().multiplyScalar(Math.cos(a)).addScaledVector(y, Math.sin(a));
    };
    for (let i = 0; i < 3; i++) {
      const n0 = corner(i);
      const n1 = corner(i + 1);
      const a = from.clone().addScaledVector(n0, radius);
      const b = from.clone().addScaledVector(n1, radius);
      const n = n0.clone().add(n1).normalize();
      const c = to.clone().addScaledVector(n0, radius * 0.6);
      const d = to.clone().addScaledVector(n1, radius * 0.6);
      this.triangle(a, b, d, n, color, color, color);
      this.triangle(a, d, c, n, color, color, color);
    }
  }

  /** Daisy-like flower facing `facing` */
  flower(center: THREE.Vector3, facing: THREE.Vector3, radius: number, petals: number, inner: THREE.Color, outer: THREE.Color, disc: THREE.Color) {
    const x = new THREE.Vector3().crossVectors(facing, new THREE.Vector3(0.3, 0.2, 0.93)).normalize();
    const y = new THREE.Vector3().crossVectors(facing, x);
    const normal = facing.clone().lerp(UP, 0.35).normalize();
    const around = (angle: number, r: number, lift: number) =>
      center.clone().addScaledVector(x, Math.cos(angle) * r).addScaledVector(y, Math.sin(angle) * r).addScaledVector(facing, lift);
    const step = (Math.PI * 2) / petals;
    const middle = inner.clone().lerp(outer, 0.6);
    for (let i = 0; i < petals; i++) {
      const a = i * step;
      const root = around(a, radius * 0.12, 0);
      const left = around(a - step * 0.44, radius * 0.62, radius * 0.13);
      const right = around(a + step * 0.44, radius * 0.62, radius * 0.13);
      const tip = around(a, radius * (i % 2 ? 0.94 : 1.04), radius * 0.02);
      this.triangle(root, right, left, normal, inner, middle, middle);
      this.triangle(left, right, tip, normal, middle, middle, outer);
    }
    const top = center.clone().addScaledVector(facing, radius * 0.2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const p = around(a, radius * 0.27, radius * 0.06);
      const q = around(a + Math.PI / 3, radius * 0.27, radius * 0.06);
      this.triangle(top, p, q, normal, disc, disc, disc);
    }
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    return geometry;
  }
}

const color = (hex: string) => new THREE.Color(hex);
const direction = (angle: number, rise: number) =>
  new THREE.Vector3(Math.cos(angle) * Math.cos(rise), Math.sin(rise), Math.sin(angle) * Math.cos(rise));

/** Hoa dã quỳ: a waist-high bush of arching stems, golden flowers on top */
export function buildWildSunflowerBush(seed: number, stems: number): THREE.BufferGeometry {
  const random = createRandom(seed);
  const plant = new PlantBuilder();
  const stalk = color('#55703A');
  for (let i = 0; i < stems; i++) {
    const angle = i * 2.39996 + random(-0.3, 0.3);
    const lean = (0.12 + 0.4 * Math.sqrt(i / stems)) * random(0.85, 1.15);
    const height = random(0.85, 1.25) * (1.15 - 0.45 * (i / stems));
    const foot = new THREE.Vector3(Math.cos(angle) * 0.1, 0, Math.sin(angle) * 0.1);
    const knee = foot.clone().add(new THREE.Vector3(Math.cos(angle) * lean * 0.3, height * 0.55, Math.sin(angle) * lean * 0.3));
    const head = foot.clone().add(new THREE.Vector3(Math.cos(angle) * lean, height, Math.sin(angle) * lean));
    plant.stem(foot, knee, 0.014, stalk);
    plant.stem(knee, head, 0.01, stalk);
    const leaves = 6;
    for (let k = 0; k < leaves; k++) {
      const t = 0.12 + (k / leaves) * 0.8;
      const at = t < 0.55 ? foot.clone().lerp(knee, t / 0.55) : knee.clone().lerp(head, (t - 0.55) / 0.45);
      const shade = 0.35 + 0.65 * t;
      plant.leaf(
        at, direction(angle + k * 2.2 + random(-0.4, 0.4), random(0.1, 0.55)), random(0.24, 0.36) * (1.15 - 0.4 * t),
        random(0.12, 0.17), 0.3, color('#1F3B1C').lerp(color('#3C6A2C'), shade), color('#3F6E2E').lerp(color('#76A546'), shade)
      );
    }
    const facing = direction(angle + random(-0.5, 0.5), random(0.65, 1.2));
    plant.flower(head, facing, random(0.12, 0.155), 11, color('#F08A00'), color('#FFC61A'), color('#A4560C'));
    if (i % 3 === 0) {
      const bud = knee.clone().lerp(head, 0.55).add(direction(angle + 1.6, 0.5).multiplyScalar(0.17));
      plant.stem(knee.clone().lerp(head, 0.35), bud, 0.007, stalk);
      plant.flower(bud, direction(angle + 1.6, 0.8), 0.09, 9, color('#EE8E05'), color('#FFD03A'), color('#A4560C'));
    }
  }
  return plant.build();
}

/** Cẩm tú cầu: round heads of small flowers over broad leaves */
export function buildHydrangeaBush(seed: number, deep: string, pale: string): THREE.BufferGeometry {
  const random = createRandom(seed);
  const plant = new PlantBuilder();
  for (let i = 0; i < 26; i++) {
    const t = i / 26;
    const angle = i * 2.39996;
    const base = new THREE.Vector3(Math.cos(angle) * 0.12, 0.08 + t * 0.34, Math.sin(angle) * 0.12);
    plant.leaf(
      base, direction(angle, 0.25 + t * 0.55), random(0.32, 0.42) * (1.1 - 0.3 * t), random(0.18, 0.23), 0.3,
      color('#17321B').lerp(color('#2F5C33'), t), color('#356B38').lerp(color('#64994E'), t)
    );
  }
  const heads: Vec3[] = [[0.02, 0.62, 0.02], [0.3, 0.5, 0.1], [-0.24, 0.52, 0.2], [-0.12, 0.5, -0.28], [0.17, 0.47, -0.24], [0.1, 0.44, 0.34]];
  for (const [hx, hy, hz] of heads) {
    const center = new THREE.Vector3(hx * random(0.9, 1.15), hy * random(0.92, 1.08), hz * random(0.9, 1.15));
    const radius = random(0.115, 0.155);
    plant.stem(new THREE.Vector3(hx * 0.3, 0.05, hz * 0.3), center, 0.012, color('#456B36'));
    const florets = 30;
    for (let i = 0; i < florets; i++) {
      const y = 1 - (1.62 * (i + 0.5)) / florets;
      const ring = Math.sqrt(1 - y * y);
      const angle = i * 2.39996;
      const outward = new THREE.Vector3(Math.cos(angle) * ring, y, Math.sin(angle) * ring);
      const at = center.clone().addScaledVector(outward, radius * random(0.86, 1.04));
      const tone = color(deep).lerp(color(pale), THREE.MathUtils.clamp(0.42 + y * 0.42 + random(-0.22, 0.22), 0, 1));
      const x = new THREE.Vector3().crossVectors(outward, new THREE.Vector3(0.2, 0.3, 0.9)).normalize();
      const z = new THREE.Vector3().crossVectors(outward, x);
      const turn = random(0, Math.PI);
      const size = radius * 0.52;
      const corner = (k: number) =>
        at.clone()
          .addScaledVector(x, Math.cos(turn + (k * Math.PI) / 2) * size)
          .addScaledVector(z, Math.sin(turn + (k * Math.PI) / 2) * size);
      const rim = tone.clone().lerp(color('#FFFFFF'), 0.22);
      // Four petals: corners raised, the middle sits deeper and darker
      const heart = at.clone().addScaledVector(outward, -radius * 0.1);
      for (let k = 0; k < 4; k++) plant.triangle(heart, corner(k), corner(k + 1), outward, tone.clone().multiplyScalar(0.7), rim, rim);
    }
  }
  return plant.build();
}

/** Hoa sim: a low dark bush with purple flowers, common on the hills */
export function buildRoseMyrtleBush(seed: number): THREE.BufferGeometry {
  const random = createRandom(seed);
  const plant = new PlantBuilder();
  const leaves = 84;
  for (let i = 0; i < leaves; i++) {
    const y = 1 - (i + 0.5) / leaves;
    const ring = Math.sqrt(1 - y * y);
    const angle = i * 2.39996 + random(-0.2, 0.2);
    const bump = 0.82 + 0.22 * Math.sin(angle * 3 + seed) * ring + random(-0.08, 0.08);
    const at = new THREE.Vector3(Math.cos(angle) * ring * 0.5 * bump, 0.08 + y * 0.6 * bump, Math.sin(angle) * ring * 0.5 * bump);
    const tone = 0.25 + 0.75 * y;
    plant.leaf(
      at, direction(angle + random(-0.5, 0.5), 0.2 + y * 0.9), random(0.16, 0.24), random(0.08, 0.11), 0.2,
      color('#1C3520').lerp(color('#37602F'), tone), color('#3E6B35').lerp(color('#82A256'), tone), 0.75
    );
    if (i % 8 === 2) {
      const facing = direction(angle, 0.5 + y * 0.6);
      plant.flower(at.clone().addScaledVector(facing, 0.13), facing, random(0.05, 0.07), 5, color('#B0428A'), color('#E48BC4'), color('#F4DC7A'));
    }
  }
  return plant.build();
}

/** Cúc dại: a loose patch of small white daisies in the grass */
export function buildDaisyPatch(seed: number): THREE.BufferGeometry {
  const random = createRandom(seed);
  const plant = new PlantBuilder();
  for (let i = 0; i < 13; i++) {
    const r = Math.sqrt(i / 13) * 0.62;
    const angle = i * 2.39996 + random(-0.4, 0.4);
    const foot = new THREE.Vector3(Math.cos(angle) * r, 0, Math.sin(angle) * r);
    const head = foot.clone().add(new THREE.Vector3(random(-0.07, 0.07), random(0.26, 0.42), random(-0.07, 0.07)));
    plant.stem(foot, head, 0.006, color('#5C7F3C'));
    plant.leaf(foot, direction(angle, 0.7), 0.15, 0.04, 0.2, color('#2E5325'), color('#6C9440'));
    plant.flower(head, direction(angle, random(0.9, 1.4)), random(0.042, 0.06), 8, color('#E9E6DA'), color('#FFFFFF'), color('#F2B21B'));
  }
  return plant.build();
}

/** Granite boulder with flat faces, cracks and moss on top */
export function buildMossRock(seed: number, stretch: Vec3): THREE.BufferGeometry {
  const random = createRandom(seed);
  const geometry = new THREE.IcosahedronGeometry(0.5, 3);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  // Cutting a ball with random planes gives the broken faces of real rock
  const cuts = Array.from({ length: 15 }, () => ({
    normal: new THREE.Vector3(random(-1, 1), random(-0.7, 1), random(-1, 1)).normalize(),
    distance: random(0.3, 0.43),
  }));
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    for (const { normal, distance } of cuts) {
      const over = p.dot(normal) - distance;
      if (over > 0) p.addScaledVector(normal, -over * 0.94);
    }
    const rough = Math.sin(p.x * 23 + seed) * Math.sin(p.y * 19 + seed * 2) * Math.sin(p.z * 21) * 0.02;
    p.multiplyScalar(1 + rough);
    position.setXYZ(i, p.x * stretch[0], p.y * stretch[1] + 0.2 * stretch[1], p.z * stretch[2]);
  }
  geometry.deleteAttribute('uv');
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  const stone = color('#7F807C');
  const shade = color('#4B4A49');
  const moss = color('#5E7A35');
  const c = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const speckle = Math.sin(p.x * 41 + seed) * Math.sin(p.y * 37) * Math.sin(p.z * 43);
    c.copy(shade).lerp(stone, THREE.MathUtils.clamp(0.35 + p.y * 1.1 + speckle * 0.35, 0, 1));
    const cover = THREE.MathUtils.smoothstep(normal.getY(i) + speckle * 0.2 + Math.sin(p.x * 6 + p.z * 5 + seed) * 0.25, 0.5, 0.95);
    c.lerp(moss, cover * 0.85).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}
