import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { areAssetsLoaded, finishLoadStep } from '../loading/loadProgress';
import { useGameStore } from '../store/gameStore';
import { renderGate } from './renderGate';

/** Show the world with simple stand-in shapes rather than keep a very slow connection waiting */
const MAX_ASSET_WAIT_MS = 15_000;
const MAX_COMPILE_WAIT_MS = 8_000;
/** Frames for freshly loaded models to replace their stand-ins */
const SETTLE_FRAMES = 6;
/** Main-thread time to spend per frame on preparation work */
const FRAME_BUDGET_MS = 5;
const WARM_BATCH_SIZE = 8;
const WARM_LAYER = 30;
const VISIBLE_FRAMES_BEFORE_REVEAL = 3;

/** The light tier's shader variants are prepared after the reveal, this much per frame */
const STANDBY_COMPILE_PER_FRAME = 1;
const STANDBY_WARM_PER_FRAME = 1;

type Phase =
  | 'assets'
  | 'settle'
  | 'compile'
  | 'link'
  | 'textures'
  | 'warm'
  | 'reveal'
  | 'standbyCompile'
  | 'standbyLink'
  | 'standbyWarm'
  | 'done';

function createWarmupTarget(): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(64, 64);
  depthTexture.type = THREE.UnsignedIntType;
  return new THREE.WebGLRenderTarget(64, 64, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthTexture,
  });
}

function collectTextures(objects: THREE.Object3D[]): THREE.Texture[] {
  const textures = new Set<THREE.Texture>();
  for (const object of objects) {
    const { material } = object as THREE.Mesh;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const value of Object.values(m)) {
        // Render target textures have no image data to upload
        if (value instanceof THREE.Texture && !value.isRenderTargetTexture) textures.add(value);
      }
    }
  }
  return [...textures];
}

/** One object per distinct shader variant in the scene */
function collectCompileQueue(scene: THREE.Scene): THREE.Object3D[] {
  const seen = new Set<string>();
  const queue: THREE.Object3D[] = [];
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh & Partial<THREE.InstancedMesh> & Partial<THREE.SkinnedMesh>;
    if (!mesh.material) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const attributes = Object.keys(mesh.geometry?.attributes ?? {}).join();
    const key = `${materials.map((m) => m.uuid)}|${object.type}|${mesh.isInstancedMesh}|${mesh.isSkinnedMesh}|${mesh.receiveShadow}|${attributes}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(object);
  });
  return queue;
}

function asQuads(materials: THREE.Material[]): THREE.Object3D[] {
  const quad = new THREE.PlaneGeometry(2, 2);
  return materials.map((material) => new THREE.Mesh(quad, material));
}

/** Draws only `objects` into the current target, so the driver finishes their shaders before they are needed */
function drawHidden(gl: THREE.WebGLRenderer, scene: THREE.Scene, objects: THREE.Object3D[]): void {
  const culled = objects.filter((object) => object.frustumCulled);
  const hidden = objects.filter((object) => !object.visible);
  const lights: THREE.Object3D[] = [];
  scene.traverse((object) => {
    if ((object as THREE.Light).isLight) lights.push(object);
  });
  for (const object of [...objects, ...lights]) object.layers.enable(WARM_LAYER);
  for (const object of culled) object.frustumCulled = false;
  for (const object of hidden) object.visible = true;
  gl.render(scene, warmCamera);
  for (const object of hidden) object.visible = false;
  for (const object of culled) object.frustumCulled = true;
  for (const object of [...objects, ...lights]) object.layers.disable(WARM_LAYER);
}

const savedViewport = new THREE.Vector4();
const warmCamera = new THREE.PerspectiveCamera(135, 1, 0.25, 2600);
warmCamera.layers.set(WARM_LAYER);
warmCamera.position.set(-30.8, 142.0, 32.5);
warmCamera.lookAt(85, 150, -65);
warmCamera.updateMatrixWorld(true);

/**
 * Prepares the scene behind the loading veil: waits for models, compiles shaders in the background, uploads
 * textures and draws a few hidden frames, then lets the real frames through.
 */
export function ScenePreparation() {
  const { gl, scene, camera } = useThree();
  const phaseRef = useRef<Phase>('assets');
  const phaseStartRef = useRef(performance.now());
  const framesRef = useRef(0);
  const queueRef = useRef<THREE.Object3D[]>([]);
  const warmQueueRef = useRef<THREE.Object3D[]>([]);
  const texturesRef = useRef<THREE.Texture[]>([]);
  const canvasQueueRef = useRef<THREE.Object3D[]>([]);
  const pendingRef = useRef(0);
  const targetRef = useRef<THREE.WebGLRenderTarget | null>(null);

  useFrame(() => {
    if (phaseRef.current === 'done') return;
    const now = performance.now();
    const elapsed = now - phaseStartRef.current;
    const enter = (phase: Phase) => {
      phaseRef.current = phase;
      phaseStartRef.current = now;
      framesRef.current = 0;
    };
    const compile = (object: THREE.Object3D) => {
      pendingRef.current += 1;
      void gl.compileAsync(object, camera, scene).finally(() => {
        pendingRef.current -= 1;
      });
    };
    framesRef.current += 1;

    switch (phaseRef.current) {
      case 'assets':
        if (areAssetsLoaded() || elapsed > MAX_ASSET_WAIT_MS) enter('settle');
        return;

      case 'settle':
        if (framesRef.current < SETTLE_FRAMES) return;
        warmQueueRef.current = collectCompileQueue(scene);
        queueRef.current = [...warmQueueRef.current, ...asQuads(renderGate.listPostMaterials())];
        canvasQueueRef.current = asQuads(renderGate.listCanvasMaterials());
        texturesRef.current = collectTextures(warmQueueRef.current);
        // Shader variants depend on where the scene is drawn: the mobile tier has no post-processing and draws
        // straight to the canvas
        targetRef.current =
          useGameStore.getState().qualityTier === 'mobile' ? null : createWarmupTarget();
        enter('compile');
        return;

      case 'compile': {
        const previous = gl.getRenderTarget();
        gl.setRenderTarget(null);
        for (const object of canvasQueueRef.current.splice(0)) compile(object);
        gl.setRenderTarget(targetRef.current);
        while (queueRef.current.length > 0 && performance.now() - now < FRAME_BUDGET_MS) {
          compile(queueRef.current.pop()!);
        }
        gl.setRenderTarget(previous);
        if (queueRef.current.length === 0) enter('link');
        return;
      }

      case 'link':
        if (pendingRef.current === 0 || elapsed > MAX_COMPILE_WAIT_MS) enter('textures');
        return;

      case 'textures':
        while (texturesRef.current.length > 0 && performance.now() - now < FRAME_BUDGET_MS) {
          gl.initTexture(texturesRef.current.pop()!);
        }
        if (texturesRef.current.length === 0) enter('warm');
        return;

      case 'warm': {
        // The driver finishes its own setup on the first real draw of each variant, so draw a few per frame
        const previous = gl.getRenderTarget();
        gl.setRenderTarget(targetRef.current);
        drawHidden(gl, scene, warmQueueRef.current.splice(0, WARM_BATCH_SIZE));
        gl.setRenderTarget(previous);
        if (warmQueueRef.current.length > 0) return;

        targetRef.current?.depthTexture?.dispose();
        targetRef.current?.dispose();
        targetRef.current = null;
        renderGate.open = true;
        enter('reveal');
        return;
      }

      case 'reveal':
        if (framesRef.current < VISIBLE_FRAMES_BEFORE_REVEAL) return;
        finishLoadStep('scene');
        useGameStore.getState().markSceneReady();
        warmQueueRef.current = collectCompileQueue(scene);
        queueRef.current = [...warmQueueRef.current];
        enter(useGameStore.getState().qualityTier === 'mobile' ? 'done' : 'standbyCompile');
        return;

      // From here on the world is visible. The light tier draws straight to the canvas, which needs its own variant
      // of every shader; having them ready lets a slow device switch down without freezing.
      case 'standbyCompile': {
        const previous = gl.getRenderTarget();
        gl.setRenderTarget(null);
        for (const object of queueRef.current.splice(0, STANDBY_COMPILE_PER_FRAME)) compile(object);
        gl.setRenderTarget(previous);
        if (queueRef.current.length === 0) enter('standbyLink');
        return;
      }

      case 'standbyLink':
        if (pendingRef.current === 0) enter('standbyWarm');
        return;

      case 'standbyWarm': {
        // Drawn into one corner pixel of the canvas, which this frame's image then covers
        const { autoUpdate } = gl.shadowMap;
        const { background } = scene;
        const previous = gl.getRenderTarget();
        gl.shadowMap.autoUpdate = false;
        scene.background = null;
        gl.setRenderTarget(null);
        gl.getViewport(savedViewport);
        gl.setViewport(0, 0, 1, 1);
        drawHidden(gl, scene, warmQueueRef.current.splice(0, STANDBY_WARM_PER_FRAME));
        gl.setViewport(savedViewport);
        gl.setRenderTarget(previous);
        gl.shadowMap.autoUpdate = autoUpdate;
        scene.background = background;
        if (warmQueueRef.current.length === 0) enter('done');
      }
    }
  });

  return null;
}
