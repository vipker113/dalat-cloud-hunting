import { Suspense, useEffect } from 'react';
import { setNetController } from './gameplay/netBridge';
import { DiegeticUIRoot } from './ui/DiegeticUIRoot';
import { SoundscapeController } from './audio';
import { failLoading, finishLoadStep } from './loading/loadProgress';
import { lazyWithRetry, LoadErrorBoundary } from './loading/lazyWithRetry';
import { multiplayerManager } from './network';
import { loadWorldVisual } from './world/worldData';

setNetController(multiplayerManager);

if (import.meta.env.DEV) {
  void import('./qa/qaBridge').then((m) => m.installDalatQABridge());
}

// The landing screen shows immediately; the 3D world downloads alongside it and mounts once its terrain is here
const WorldCanvas = lazyWithRetry(async () => {
  const code = import('./WorldCanvas').then((m) => {
    finishLoadStep('code');
    return m;
  });
  const terrain = loadWorldVisual().then(() => finishLoadStep('terrain'));
  const [module] = await Promise.all([code, terrain]);
  return module.WorldCanvas;
});
void WorldCanvas.preload();

export function App() {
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

  return (
    <div style={{ width: '100vw', height: '100vh', position: 'relative', overflow: 'hidden' }}>
      <LoadErrorBoundary onError={failLoading}>
        <Suspense fallback={null}>
          <WorldCanvas />
        </Suspense>
      </LoadErrorBoundary>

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

