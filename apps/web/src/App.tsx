import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { DaLatWorldRoot } from './world';
import { GameplayRoot, setNetController } from './gameplay';
import { DiegeticUIRoot } from './ui';
import { SoundscapeController } from './audio';
import { multiplayerManager } from './network';
import { useGameStore, type QualityTier } from './store/gameStore';
import { useViewportLayout } from './ui/useViewportLayout';
import { bindQARendererAndNet, installDalatQABridge } from './qa/qaBridge';

setNetController(multiplayerManager);

if (import.meta.env.DEV) {
  installDalatQABridge();
}

/** Sharpness cap + max rendered pixels per tier (large monitors otherwise cost the same on every tier) */
const RENDER_BUDGET: Record<QualityTier, { maxDpr: number; maxPixels: number }> = {
  high: { maxDpr: 1.35, maxPixels: Infinity },
  medium: { maxDpr: 1.15, maxPixels: 1_600_000 },
  mobile: { maxDpr: 1.0, maxPixels: 1_300_000 },
};

function SceneReadyTracker() {
  const framesRef = useRef(0);
  const doneRef = useRef(false);

  useFrame(() => {
    if (doneRef.current) return;
    framesRef.current += 1;
    if (framesRef.current >= 3) {
      doneRef.current = true;
      useGameStore.getState().markSceneReady();
    }
  });

  return null;
}

export function App() {
  const qualityTier = useGameStore((s) => s.qualityTier);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preferredRoom = (params.get('room') || '').trim().toUpperCase() || undefined;
    multiplayerManager.connect(preferredRoom).catch(() => {
      // Offline / solo exploration fallback handled inside multiplayerManager
    });
    return () => {
      multiplayerManager.disconnect().catch(() => {});
    };
  }, []);

  const { width, height } = useViewportLayout();
  const { maxDpr, maxPixels } = RENDER_BUDGET[qualityTier];
  const dpr = Math.min(
    Math.max(1, window.devicePixelRatio || 1),
    maxDpr,
    Math.sqrt(maxPixels / Math.max(1, width * height))
  );

  return (
    <div style={{ width: '100vw', height: '100vh', position: 'relative', overflow: 'hidden' }}>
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
          toneMappingExposure: 1.08,
        }}
        onCreated={({ gl }) => {
          gl.shadowMap.enabled = true;
          gl.shadowMap.type = THREE.PCFShadowMap;
          if (import.meta.env.DEV) {
            bindQARendererAndNet(gl, multiplayerManager);
          }
        }}
      >
        <DaLatWorldRoot />
        <GameplayRoot net={multiplayerManager} />
        <SceneReadyTracker />
      </Canvas>

      <div
        id="dalat-world-labels"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          overflow: 'hidden',
          zIndex: 12,
        }}
      />
      <SoundscapeController />
      <DiegeticUIRoot net={multiplayerManager} />
    </div>
  );
}

