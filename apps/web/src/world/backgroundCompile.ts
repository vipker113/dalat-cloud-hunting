import * as THREE from 'three';
import { useGameStore } from '../store/gameStore';

let offscreenTarget: THREE.WebGLRenderTarget | null = null;

/**
 * Compiles the shaders of an object that joins the running game, without holding up any frame. Keep the object hidden
 * until this resolves: drawing it earlier makes the browser wait for the driver, up to seconds on a first visit.
 */
export async function compileInBackground(
  gl: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  object: THREE.Object3D
): Promise<void> {
  // Shaders differ between drawing to the canvas (light tier) and to the post-processing buffer (other tiers)
  offscreenTarget ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const compileFor = (target: THREE.WebGLRenderTarget | null) => {
    const previous = gl.getRenderTarget();
    gl.setRenderTarget(target);
    const ready = gl.compileAsync(object, camera, scene);
    gl.setRenderTarget(previous);
    return ready;
  };

  const drawsToCanvas = useGameStore.getState().qualityTier === 'mobile';
  await compileFor(drawsToCanvas ? null : offscreenTarget);
  // A slow device may drop to the light tier later
  if (!drawsToCanvas) void compileFor(null);
}
