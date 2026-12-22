import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { GameplayRoot } from './gameplay/GameplayRoot';
import { multiplayerManager } from './network';
import { useGameStore, type QualityTier } from './store/gameStore';
import { useViewportLayout } from './ui/useViewportLayout';
import { bindQARendererAndNet } from './qa/qaBridge';
import { DaLatWorldRoot, WORLD_PART_COUNT } from './world/DaLatWorldRoot';
import { ScenePreparation } from './world/ScenePreparation';

/** Sharpness cap + max rendered pixels per tier (large monitors otherwise cost the same on every tier) */
const RENDER_BUDGET: Record<QualityTier, { maxDpr: number; maxPixels: number }> = {
  high: { maxDpr: 1.35, maxPixels: Infinity },
  medium: { maxDpr: 1.15, maxPixels: 1_600_000 },
  mobile: { maxDpr: 1.0, maxPixels: 1_300_000 },
};

/** Mounts one part of the world per frame, then the gameplay layer, so no single frame does all the setup */
function SceneContents() {
  const [mounted, setMounted] = useState(1);
  const complete = mounted > WORLD_PART_COUNT;

  useEffect(() => {
    if (complete) return;
    const id = requestAnimationFrame(() => setMounted((n) => n + 1));
    return () => cancelAnimationFrame(id);
  }, [mounted, complete]);

  return (
    <>
      <DaLatWorldRoot mountedParts={mounted} />
      {complete && <GameplayRoot net={multiplayerManager} />}
      {complete && <ScenePreparation />}
    </>
  );
}

export function WorldCanvas() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const { width, height } = useViewportLayout();
  const { maxDpr, maxPixels } = RENDER_BUDGET[qualityTier];
  const dpr = Math.min(
    Math.max(1, window.devicePixelRatio || 1),
    maxDpr,
    Math.sqrt(maxPixels / Math.max(1, width * height))
  );

  return (
    <Canvas
      shadows
      style={{ touchAction: 'none' }}
      dpr={dpr}
      camera={{ fov: 52, near: 0.25, far: 2600, position: [-45, 138, 42] }}
      gl={{
        antialias: qualityTier !== 'mobile',
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
        toneMapping: THREE.AgXToneMapping,
        toneMappingExposure: 1.36,
      }}
      onCreated={({ gl }) => {
        gl.shadowMap.enabled = true;
        gl.shadowMap.type = THREE.PCFShadowMap;
        if (import.meta.env.DEV) {
          bindQARendererAndNet(gl, multiplayerManager);
        }
      }}
    >
      <SceneContents />
    </Canvas>
  );
}
