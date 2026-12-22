import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { sceneRenderStats } from '../../world/sceneRenderStats';
import { VOLUMETRIC_CLOUD_PASS_FRAG, volumetricCloudSharedUniforms } from '../CloudSeaSystem';
import {
  ATMOSPHERE_FRAG,
  BLOOM_DOWN_FRAG,
  BLOOM_PREFILTER_FRAG,
  BLOOM_UP_FRAG,
  CLOUD_TEMPORAL_FRAG,
  FINAL_FRAG,
  FULLSCREEN_VERT,
} from './postShaders';

/** Particles that must be drawn over the cloud sea instead of being covered by it */
export const FG_PARTICLE_LAYER = 2;

const CLOUD_SCALE = 0.5;
const BLOOM_LEVELS = 5;
/** Contribution of each blur size, finest first */
const BLOOM_LEVEL_WEIGHTS = [0.55, 0.58, 0.6, 0.62, 0.65];
const BLOOM_THRESHOLD = 1.06;
/** Golden-ratio sequence: consecutive frames sample well-spread positions along the cloud ray */
const JITTER_STEP = 0.61803398875;
const HISTORY_RATE = 7.5;
/** A camera jump this far (teleport, photo mode) makes the previous clouds useless */
const HISTORY_RESET_DISTANCE = 6;

export interface PostSettings {
  temporalClouds: boolean;
  cloudSteps: number;
}

function hdrTarget(options: THREE.RenderTargetOptions = {}): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    ...options,
  });
}

function fullscreenMaterial(
  name: string,
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
  options: THREE.ShaderMaterialParameters = {}
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    ...options,
  });
}

/**
 * Scene -> clouds (half size) -> atmosphere -> foreground particles -> bloom -> canvas.
 * One instance serves the high and medium tiers, so switching between them compiles nothing.
 */
export class PostPipeline {
  readonly settings: PostSettings = { temporalClouds: true, cloudSteps: 12 };

  private readonly sceneTarget: THREE.WebGLRenderTarget;
  private readonly colorTarget = hdrTarget({ depthBuffer: true });
  private readonly cloudTarget = hdrTarget();
  private historyRead = hdrTarget();
  private historyWrite = hdrTarget();
  private readonly bloomDown = Array.from({ length: BLOOM_LEVELS }, () => hdrTarget());
  private readonly bloomUp = Array.from({ length: BLOOM_LEVELS - 1 }, () => hdrTarget());

  private readonly camera3 = {
    uInvProjection: { value: new THREE.Matrix4() },
    uCamWorldMatrix: { value: new THREE.Matrix4() },
    uCamPos: { value: new THREE.Vector3() },
  };
  private readonly cloudMat = fullscreenMaterial('CloudSea', VOLUMETRIC_CLOUD_PASS_FRAG, {
    ...volumetricCloudSharedUniforms,
    ...this.camera3,
    tDepth: { value: null },
  });
  private readonly temporalMat = fullscreenMaterial('CloudTemporal', CLOUD_TEMPORAL_FRAG, {
    ...this.camera3,
    tCurrent: { value: null },
    tHistory: { value: null },
    tDepth: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uPrevViewProjection: { value: new THREE.Matrix4() },
    uCloudTopY: volumetricCloudSharedUniforms.uCloudTopY,
    uBlend: { value: 1 },
  });
  private readonly atmosphereMat = fullscreenMaterial(
    'Atmosphere',
    ATMOSPHERE_FRAG,
    {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tCloud: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uCloudResolution: { value: new THREE.Vector2(1, 1) },
      uCameraNear: { value: 0.25 },
      uCameraFar: { value: 2600 },
      uInvProjection: this.camera3.uInvProjection,
      uProjection: { value: new THREE.Matrix4() },
      uAoStrength: { value: 0.92 },
      uSunScreenUv: { value: new THREE.Vector2(0.5, 0.5) },
      uSunColor: { value: new THREE.Color('#FFB86C') },
      uGodRayWeight: { value: 0 },
      uDofAmount: { value: 0 },
      uDofFocusDist: { value: 6.5 },
      uTime: { value: 0 },
    },
    { depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }
  );
  private readonly prefilterMat = fullscreenMaterial('BloomPrefilter', BLOOM_PREFILTER_FRAG, {
    tInput: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uThreshold: { value: BLOOM_THRESHOLD },
  });
  private readonly downMat = fullscreenMaterial('BloomDown', BLOOM_DOWN_FRAG, {
    tInput: { value: null },
    uTexel: { value: new THREE.Vector2() },
  });
  private readonly upMat = fullscreenMaterial('BloomUp', BLOOM_UP_FRAG, {
    tInput: { value: null },
    tLevel: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uLevelWeight: { value: 1 },
    uInputWeight: { value: 1 },
  });
  private readonly finalMat = fullscreenMaterial(
    'FinalImage',
    FINAL_FRAG,
    {
      tInput: { value: null },
      tBloom: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uBloomStrength: { value: 0.2 },
      uWarmGrade: { value: 0.65 },
      uTime: { value: 0 },
    },
    { toneMapped: true }
  );

  private readonly quad = new FullScreenQuad();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly lastCamPos = new THREE.Vector3(Infinity, 0, 0);
  private historyValid = false;
  private jitter = 0;
  private width = 0;
  private height = 0;

  constructor() {
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    this.sceneTarget = hdrTarget({ depthBuffer: true, depthTexture });
  }

  get atmosphere(): Record<string, THREE.IUniform> {
    return this.atmosphereMat.uniforms;
  }

  get final(): Record<string, THREE.IUniform> {
    return this.finalMat.uniforms;
  }

  /** Materials drawn into off-screen targets; the final one goes to the canvas and compiles differently */
  get offscreenMaterials(): THREE.Material[] {
    return [
      this.cloudMat,
      this.temporalMat,
      this.atmosphereMat,
      this.prefilterMat,
      this.downMat,
      this.upMat,
    ];
  }

  get canvasMaterial(): THREE.Material {
    return this.finalMat;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.historyValid = false;

    this.sceneTarget.setSize(w, h);
    this.colorTarget.setSize(w, h);
    this.atmosphereMat.uniforms.uResolution.value.set(w, h);
    this.finalMat.uniforms.uTexel.value.set(1 / w, 1 / h);

    const cw = Math.max(1, Math.round(w * CLOUD_SCALE));
    const ch = Math.max(1, Math.round(h * CLOUD_SCALE));
    for (const target of [this.cloudTarget, this.historyRead, this.historyWrite]) target.setSize(cw, ch);
    this.atmosphereMat.uniforms.uCloudResolution.value.set(cw, ch);
    this.temporalMat.uniforms.uTexel.value.set(1 / cw, 1 / ch);

    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const bw = Math.max(1, w >> (i + 2));
      const bh = Math.max(1, h >> (i + 2));
      this.bloomDown[i].setSize(bw, bh);
      if (i < BLOOM_LEVELS - 1) this.bloomUp[i].setSize(bw, bh);
    }
  }

  /** Frees graphics memory while the light tier draws without this pipeline; compiled shaders are kept */
  releaseTargets(): void {
    this.setSize(1, 1);
  }

  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number): void {
    camera.updateMatrixWorld();
    this.camera3.uInvProjection.value.copy(camera.projectionMatrixInverse);
    this.camera3.uCamWorldMatrix.value.copy(camera.matrixWorld);
    this.camera3.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    const atmosphere = this.atmosphereMat.uniforms;
    atmosphere.uCameraNear.value = camera.near;
    atmosphere.uCameraFar.value = camera.far;
    atmosphere.uProjection.value.copy(camera.projectionMatrix);

    // Scene without foreground particles
    camera.layers.disable(FG_PARTICLE_LAYER);
    gl.setRenderTarget(this.sceneTarget);
    gl.render(scene, camera);
    sceneRenderStats.drawCalls = gl.info.render.calls;
    sceneRenderStats.triangles = gl.info.render.triangles;

    atmosphere.tCloud.value = this.renderClouds(gl, camera, dt);
    atmosphere.tDiffuse.value = this.sceneTarget.texture;
    atmosphere.tDepth.value = this.sceneTarget.depthTexture;
    this.draw(gl, this.atmosphereMat, this.colorTarget);

    this.renderForegroundParticles(gl, scene, camera);
    this.renderBloom(gl);

    this.finalMat.uniforms.tInput.value = this.colorTarget.texture;
    this.finalMat.uniforms.tBloom.value = this.bloomUp[0].texture;
    this.draw(gl, this.finalMat, null);

    // Full-screen passes would otherwise hide the scene numbers in the performance readout
    gl.info.render.calls = sceneRenderStats.drawCalls;
    gl.info.render.triangles = sceneRenderStats.triangles;
  }

  dispose(): void {
    for (const material of [...this.offscreenMaterials, this.finalMat]) material.dispose();
    this.sceneTarget.depthTexture?.dispose();
    for (const target of [
      this.sceneTarget,
      this.colorTarget,
      this.cloudTarget,
      this.historyRead,
      this.historyWrite,
      ...this.bloomDown,
      ...this.bloomUp,
    ]) {
      target.dispose();
    }
    this.quad.dispose();
  }

  private draw(gl: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    gl.setRenderTarget(target);
    this.quad.render(gl);
  }

  private renderClouds(
    gl: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    dt: number
  ): THREE.Texture {
    const { temporalClouds, cloudSteps } = this.settings;
    this.jitter = temporalClouds ? (this.jitter + JITTER_STEP) % 1 : 0;
    volumetricCloudSharedUniforms.uJitter.value = this.jitter;
    volumetricCloudSharedUniforms.uQualitySteps.value = cloudSteps;
    this.cloudMat.uniforms.tDepth.value = this.sceneTarget.depthTexture;
    this.draw(gl, this.cloudMat, this.cloudTarget);
    if (!temporalClouds) {
      this.historyValid = false;
      return this.cloudTarget.texture;
    }

    const camPos = this.camera3.uCamPos.value;
    if (camPos.distanceToSquared(this.lastCamPos) > HISTORY_RESET_DISTANCE ** 2) this.historyValid = false;
    this.lastCamPos.copy(camPos);

    const u = this.temporalMat.uniforms;
    u.tCurrent.value = this.cloudTarget.texture;
    u.tHistory.value = this.historyRead.texture;
    u.tDepth.value = this.sceneTarget.depthTexture;
    u.uBlend.value = this.historyValid ? 1 - Math.exp(-dt * HISTORY_RATE) : 1;
    this.draw(gl, this.temporalMat, this.historyWrite);

    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.uPrevViewProjection.value.copy(this.viewProjection);
    this.historyValid = true;
    const result = this.historyWrite;
    this.historyWrite = this.historyRead;
    this.historyRead = result;
    return result.texture;
  }

  private renderForegroundParticles(
    gl: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ): void {
    const { autoClear } = gl;
    const { autoUpdate } = gl.shadowMap;
    const { background } = scene;
    const { mask } = camera.layers;
    gl.autoClear = false;
    gl.shadowMap.autoUpdate = false;
    scene.background = null;
    camera.layers.set(FG_PARTICLE_LAYER);

    gl.setRenderTarget(this.colorTarget);
    gl.render(scene, camera);
    sceneRenderStats.drawCalls += gl.info.render.calls;
    sceneRenderStats.triangles += gl.info.render.triangles;

    camera.layers.mask = mask;
    scene.background = background;
    gl.shadowMap.autoUpdate = autoUpdate;
    gl.autoClear = autoClear;
  }

  private renderBloom(gl: THREE.WebGLRenderer): void {
    this.prefilterMat.uniforms.tInput.value = this.colorTarget.texture;
    this.prefilterMat.uniforms.uTexel.value.set(1 / this.width, 1 / this.height);
    this.draw(gl, this.prefilterMat, this.bloomDown[0]);

    for (let i = 1; i < BLOOM_LEVELS; i++) {
      const source = this.bloomDown[i - 1];
      this.downMat.uniforms.tInput.value = source.texture;
      this.downMat.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      this.draw(gl, this.downMat, this.bloomDown[i]);
    }

    const up = this.upMat.uniforms;
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      const last = i === BLOOM_LEVELS - 2;
      const source = last ? this.bloomDown[i + 1] : this.bloomUp[i + 1];
      up.tInput.value = source.texture;
      up.tLevel.value = this.bloomDown[i].texture;
      up.uTexel.value.set(1 / source.width, 1 / source.height);
      up.uLevelWeight.value = BLOOM_LEVEL_WEIGHTS[i];
      up.uInputWeight.value = last ? BLOOM_LEVEL_WEIGHTS[i + 1] : 1;
      this.draw(gl, this.upMat, this.bloomUp[i]);
    }
  }
}
