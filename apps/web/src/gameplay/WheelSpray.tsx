import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { getSurfaceType } from '@dalat/protocol';
import { lighting } from '../environment/lighting';
import { useGameStore } from '../store/gameStore';
import { type LiveScooterPose, readLiveScooterPoses } from './SuperCub50Vehicle';

/** One pool for every bike in the room */
const POOL_SIZE = 160;
/** Meters from the camera; further away the puffs are too small to see */
const MAX_DISTANCE = 55;
const DUST = { life: 1.15, size: 0.34, growth: 1.5, gravity: -0.35, drag: 2.6, opacity: 0.34 };
const WATER = { life: 0.5, size: 0.075, growth: 0.35, gravity: 7.5, drag: 0.7, opacity: 0.62 };
const VAPOR = { life: 0.9, size: 0.09, growth: 1.6, gravity: -0.5, drag: 2.2, opacity: 0.2 };
const KINDS = [DUST, WATER, VAPOR];

const clayColor = new THREE.Color('#C08A62');
const grassColor = new THREE.Color('#A9A57C');
const vaporColor = new THREE.Color('#F2F6FA');
const waterColor = new THREE.Color('#DCE8F2');

const vertexShader = /* glsl */ `
  attribute vec4 look; // color, opacity
  attribute float size;
  uniform float uPixelsPerMeter;
  varying vec4 vLook;
  void main() {
    vLook = look;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewPosition;
    gl_PointSize = min(180.0, size * uPixelsPerMeter / max(0.4, -viewPosition.z));
    // Fade out right in front of the lens
    vLook.a *= smoothstep(0.4, 1.4, -viewPosition.z);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uLight;
  varying vec4 vLook;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float softness = 1.0 - dot(p, p);
    if (softness <= 0.0 || vLook.a < 0.004) discard;
    gl_FragColor = vec4(vLook.rgb * uLight, vLook.a * softness * softness);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Dust from dry clay and water from a wet road behind the rear wheel, and vapor from the exhaust */
class Spray {
  readonly positions = new Float32Array(POOL_SIZE * 3);
  readonly looks = new Float32Array(POOL_SIZE * 4);
  readonly sizes = new Float32Array(POOL_SIZE);
  private readonly velocities = new Float32Array(POOL_SIZE * 3);
  private readonly ages = new Float32Array(POOL_SIZE).fill(99);
  /** Index into KINDS */
  private readonly kinds = new Uint8Array(POOL_SIZE);
  private next = 0;
  private owed = 0;
  private vaporOwed = 0;
  private dt = 0;
  private camX = 0;
  private camZ = 0;
  private raining = false;
  alive = 0;

  update(dt: number, camX: number, camZ: number, raining: boolean): void {
    this.dt = dt;
    this.camX = camX;
    this.camZ = camZ;
    this.raining = raining;
    if (this.alive > 0) this.move(dt);
    readLiveScooterPoses().forEach(this.emitFrom);
  }

  private move(dt: number): void {
    this.alive = 0;
    for (let i = 0; i < POOL_SIZE; i++) {
      const kind = KINDS[this.kinds[i]];
      this.ages[i] += dt;
      const t = this.ages[i] / kind.life;
      if (t >= 1) {
        this.sizes[i] = 0;
        this.looks[i * 4 + 3] = 0;
        continue;
      }
      this.alive++;
      const slow = Math.exp(-kind.drag * dt);
      const v = this.velocities;
      v[i * 3] *= slow;
      v[i * 3 + 1] = v[i * 3 + 1] * slow - kind.gravity * dt;
      v[i * 3 + 2] *= slow;
      for (let axis = 0; axis < 3; axis++) this.positions[i * 3 + axis] += v[i * 3 + axis] * dt;
      this.sizes[i] = kind.size * (1 + kind.growth * t * 2);
      this.looks[i * 4 + 3] = kind.opacity * Math.min(1, t * 8) * (1 - t);
    }
  }

  private readonly emitFrom = (pose: LiveScooterPose): void => {
    if (pose.parked || !pose.grounded) return;
    if (Math.hypot(pose.x - this.camX, pose.z - this.camZ) > MAX_DISTANCE) return;
    const speed = Math.abs(pose.forwardSpeed);
    const sin = Math.sin(pose.yaw);
    const cos = Math.cos(pose.yaw);

    this.vaporOwed = Math.min(this.vaporOwed + 5 * this.dt, 3);
    for (; this.vaporOwed >= 1; this.vaporOwed--) {
      // Muffler tip, low on the right side
      this.add(2, vaporColor, pose, sin, cos, -0.165, 0.235, -0.76, (Math.random() - 0.5) * 0.2, 0.15, -0.5 + speed * 0.4);
    }

    const landed = pose.landingImpact > 0.15 ? pose.landingImpact : 0;
    const surface = getSurfaceType(pose.x, pose.z);
    if (surface === 'wood_deck' && !this.raining) return;
    const perSecond = this.raining
      ? Math.max(0, speed - 1.5) * 9 + landed * 60
      : Math.max(0, speed - 3) * 2.6 + (pose.isDrifting ? 34 : 0) + landed * 50;
    this.owed = Math.min(this.owed + perSecond * this.dt, 12);
    const color = this.raining ? waterColor : surface === 'red_basalt_trail' ? clayColor : grassColor;
    const spread = pose.isDrifting || landed ? 2.6 : 1.2;
    for (; this.owed >= 1; this.owed--) {
      const side = Math.random() - 0.5;
      const up = (this.raining ? 1 : 0.35) * (0.7 + Math.random() * (0.8 + speed * 0.13));
      const along = speed * (this.raining ? -0.2 : 0.12) * (0.6 + Math.random() * 0.8);
      this.add(this.raining ? 1 : 0, color, pose, sin, cos, side * 0.12, 0.07, -0.72 - Math.random() * 0.12, side * spread, up, along);
    }
  };

  /** Position and velocity are in the bike's own axes: right, up, forward */
  private add(
    kind: number,
    color: THREE.Color,
    pose: LiveScooterPose,
    sin: number,
    cos: number,
    right: number,
    up: number,
    forward: number,
    rightSpeed: number,
    upSpeed: number,
    forwardSpeed: number
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % POOL_SIZE;
    this.positions[i * 3] = pose.x + sin * forward + cos * right;
    this.positions[i * 3 + 1] = pose.y + up;
    this.positions[i * 3 + 2] = pose.z + cos * forward - sin * right;
    this.velocities[i * 3] = sin * forwardSpeed + cos * rightSpeed;
    this.velocities[i * 3 + 1] = upSpeed;
    this.velocities[i * 3 + 2] = cos * forwardSpeed - sin * rightSpeed;
    color.toArray(this.looks, i * 4);
    this.looks[i * 4 + 3] = 0;
    this.sizes[i] = 0;
    this.ages[i] = 0;
    this.kinds[i] = kind;
    this.alive++;
  }
}

export function WheelSpray() {
  const { spray, points } = useMemo(() => {
    const spray = new Spray();
    const geometry = new THREE.BufferGeometry();
    const dynamic = (array: Float32Array, itemSize: number) =>
      new THREE.BufferAttribute(array, itemSize).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', dynamic(spray.positions, 3));
    geometry.setAttribute('look', dynamic(spray.looks, 4));
    geometry.setAttribute('size', dynamic(spray.sizes, 1));
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { uLight: { value: new THREE.Color() }, uPixelsPerMeter: { value: 800 } },
      transparent: true,
      depthWrite: false,
    });
    const points = new THREE.Points(geometry, material);
    points.name = 'WheelSpray';
    points.frustumCulled = false;
    points.renderOrder = 17;
    return { spray, points };
  }, []);

  useEffect(
    () => () => {
      points.geometry.dispose();
      points.material.dispose();
    },
    [points]
  );

  useFrame(({ camera, gl }, rawDt) => {
    const hadParticles = spray.alive > 0;
    spray.update(
      Math.min(rawDt, 0.05),
      camera.position.x,
      camera.position.z,
      useGameStore.getState().atmosphere.weather === 'light_drizzle'
    );
    points.visible = spray.alive > 0;
    if (!points.visible && !hadParticles) return;

    const { position, look, size } = points.geometry.attributes;
    position.needsUpdate = look.needsUpdate = size.needsUpdate = true;
    const { uLight, uPixelsPerMeter } = points.material.uniforms;
    uLight.value.copy(lighting.direct).multiplyScalar(0.55).add(lighting.ambientUp);
    uPixelsPerMeter.value = 0.5 * gl.domElement.height * camera.projectionMatrix.elements[5];
  });

  return <primitive object={points} />;
}
