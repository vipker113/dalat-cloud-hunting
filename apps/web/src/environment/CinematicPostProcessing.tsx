import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '../store/gameStore';
import { renderGate } from '../world/renderGate';
import { renderScale } from '../world/renderScale';
import { sceneRenderStats } from '../world/sceneRenderStats';
import { FG_PARTICLE_LAYER, PostPipeline } from './post/PostPipeline';

/**
 * Moves the particle and drizzle meshes to `layer`. The post pipeline draws them after the cloud sea, still
 * depth-tested against the scene; the light tier draws them with everything else.
 */
function moveForegroundParticles(scene: THREE.Scene, layer: number): void {
  const particleGroup = scene.getObjectByName('DaLatAtmosphereParticles');
  particleGroup?.layers.set(layer);
  for (const child of particleGroup?.children ?? []) child.layers.set(layer);
  for (const child of scene.getObjectByName('DaLatSkyAndLighting')?.children ?? []) {
    if ((child as THREE.InstancedMesh).isInstancedMesh && child.renderOrder === 25) child.layers.set(layer);
  }
}
/** Particle meshes are recreated when the tier changes; look them up again this often */
const PARTICLE_LAYER_CHECK_SEC = 0.5;

const _sunWorldPos = new THREE.Vector3();
const _sunDir = new THREE.Vector3();
const _camForward = new THREE.Vector3();

/** Draws every frame: through the post pipeline on the high and medium tiers, straight to the canvas on mobile */
export function CinematicPostProcessing() {
  const { gl, scene } = useThree();
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const isMobile = useGameStore((s) => s.qualityTier === 'mobile');
  const pipelineRef = useRef<PostPipeline | null>(null);
  const particleCheckRef = useRef(0);

  useEffect(() => {
    particleCheckRef.current = 0;
    if (isMobile) {
      camera.layers.enable(0);
      pipelineRef.current?.releaseTargets();
      return;
    }
    const pipeline = (pipelineRef.current ??= new PostPipeline());
    renderGate.listPostMaterials = () => pipeline.offscreenMaterials;
    renderGate.listCanvasMaterials = () => [pipeline.canvasMaterial];
  }, [camera, isMobile]);

  useEffect(
    () => () => {
      renderGate.listPostMaterials = () => [];
      renderGate.listCanvasMaterials = () => [];
      moveForegroundParticles(scene, 0);
      pipelineRef.current?.dispose();
      pipelineRef.current = null;
    },
    [scene]
  );

  // Priority 1: runs after every other frame callback and replaces the default draw
  useFrame(({ clock, size, viewport }, dt) => {
    if (!renderGate.open) return;

    particleCheckRef.current -= dt;
    if (particleCheckRef.current <= 0) {
      particleCheckRef.current = PARTICLE_LAYER_CHECK_SEC;
      moveForegroundParticles(scene, isMobile ? 0 : FG_PARTICLE_LAYER);
    }

    // Without the pipeline, sharpness can only change with the canvas itself; doing it right before drawing never
    // shows an empty canvas
    const pixelRatio = isMobile ? viewport.dpr * renderScale.value : viewport.dpr;
    if (Math.abs(gl.getPixelRatio() - pixelRatio) > 1e-3) gl.setPixelRatio(pixelRatio);

    const pipeline = pipelineRef.current;
    if (isMobile || !pipeline) {
      gl.setRenderTarget(null);
      gl.render(scene, camera);
      sceneRenderStats.drawCalls = gl.info.render.calls;
      sceneRenderStats.triangles = gl.info.render.triangles;
      return;
    }

    const st = useGameStore.getState();
    const atmo = st.atmosphere;
    const isHigh = st.qualityTier === 'high';
    const scale = pixelRatio * (st.photoModeActive ? 1 : renderScale.value);
    pipeline.setSize(size.width * scale, size.height * scale);
    pipeline.settings.cloudSteps = pipeline.settings.temporalClouds ? (isHigh ? 12 : 9) : isHigh ? 20 : 14;

    const u = pipeline.atmosphere;
    u.uTime.value = clock.elapsedTime;
    u.uAoStrength.value = isHigh ? 0.92 : 0.65;

    // Sunrise god rays shine from the sun's position on screen
    _sunDir.set(atmo.sunDirection[0], atmo.sunDirection[1], atmo.sunDirection[2]).normalize();
    camera.getWorldDirection(_camForward);
    const sunAboveHorizon = THREE.MathUtils.smoothstep(_sunDir.y, -0.05, 0.12);
    const lowSun = 1 - THREE.MathUtils.smoothstep(_sunDir.y, 0.22, 0.68);
    const lookWeight = THREE.MathUtils.smoothstep(_camForward.dot(_sunDir), 0.08, 0.86);
    const hazeWeight = atmo.weather === 'light_drizzle' || atmo.weather === 'deep_evening_fog' ? 0.35 : 1;
    _sunWorldPos.copy(camera.position).addScaledVector(_sunDir, 1000).project(camera);
    u.uSunScreenUv.value.set(_sunWorldPos.x * 0.5 + 0.5, _sunWorldPos.y * 0.5 + 0.5);
    u.uSunColor.value.set(atmo.sunLightHex);
    u.uGodRayWeight.value =
      sunAboveHorizon * lookWeight * hazeWeight * (isHigh ? 0.35 + 0.65 * lowSun : 0.45);

    // Background blur in photo mode with the 50 mm and 85 mm lenses
    const targetDof = !st.photoModeActive ? 0 : st.photoFocalMm === 85 ? 1 : st.photoFocalMm === 50 ? 0.52 : 0;
    u.uDofAmount.value += (targetDof - u.uDofAmount.value) * (1 - Math.exp(-dt * 10));
    u.uDofFocusDist.value = st.photoFocalMm === 85 ? 8.5 : 7;

    const final = pipeline.final;
    const targetBloom = atmo.gameHour < 5.35 ? 0.28 : atmo.isSunriseWindow ? 0.24 : 0.19;
    final.uTime.value = clock.elapsedTime;
    final.uWarmGrade.value = atmo.isSunriseWindow ? 0.92 : 0.48;
    final.uBloomStrength.value += (targetBloom - final.uBloomStrength.value) * (1 - Math.exp(-dt * 4));

    pipeline.render(gl, scene, camera, Math.min(dt, 0.1));
  }, 1);

  return null;
}
