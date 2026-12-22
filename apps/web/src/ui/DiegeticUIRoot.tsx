import { Suspense, useEffect, useState } from 'react';
import type { IMultiplayerController } from '../network/types';
import { NetControllerContext, setNetController } from '../gameplay/netBridge';
import { lazyWithRetry, LoadErrorBoundary } from '../loading/lazyWithRetry';
import { whenIdle } from '../loading/whenIdle';
import { useGameStore } from '../store/gameStore';
import { LandingOverlay } from './LandingOverlay';
import { MistLoadingVeil } from './MistLoadingVeil';
import { DIEGETIC_GLOBAL_CSS } from './uiStyles';

const DiegeticHUD = lazyWithRetry(() => import('./DiegeticHUD').then((m) => m.DiegeticHUD));
const MobileTouchControls = lazyWithRetry(() =>
  import('./MobileTouchControls').then((m) => m.MobileTouchControls)
);
const AnalogPhotoMode = lazyWithRetry(() => import('./AnalogPhotoMode').then((m) => m.AnalogPhotoMode));
const PocketMapModal = lazyWithRetry(() => import('./modals/PocketMapModal').then((m) => m.PocketMapModal));
const WardrobeModal = lazyWithRetry(() => import('./modals/WardrobeModal').then((m) => m.WardrobeModal));
const ChannelsModal = lazyWithRetry(() => import('./modals/ChannelsModal').then((m) => m.ChannelsModal));
const PolaroidWallModal = lazyWithRetry(() =>
  import('./modals/PolaroidWallModal').then((m) => m.PolaroidWallModal)
);
const WindChimeModal = lazyWithRetry(() => import('./modals/WindChimeModal').then((m) => m.WindChimeModal));
const AlmanacModal = lazyWithRetry(() => import('./modals/AlmanacModal').then((m) => m.AlmanacModal));
const SettingsModal = lazyWithRetry(() => import('./modals/SettingsModal').then((m) => m.SettingsModal));

const OPENED_ON_DEMAND = [
  AnalogPhotoMode,
  PocketMapModal,
  WardrobeModal,
  ChannelsModal,
  PolaroidWallModal,
  WindChimeModal,
  AlmanacModal,
  SettingsModal,
];

export interface DiegeticUIRootProps {
  net?: IMultiplayerController;
}

/**
 * Whisper-Quiet Diegetic UX Overlay Root for "Chạm Mây Đà Lạt".
 * Floats cleanly over the live WebGL 3D world with frosted dark highland glass,
 * 4.5s stillness auto-fade, 35mm Analog Film Photo Mode, and cozy illustrated modals.
 */
export function DiegeticUIRoot({ net }: DiegeticUIRootProps) {
  const hasEnteredWorld = useGameStore((s) => s.hasEnteredWorld);
  const photoModeActive = useGameStore((s) => s.photoModeActive);
  const activeModal = useGameStore((s) => s.activeModal);
  const sceneReady = useGameStore((s) => s.sceneReady);
  const [hudPrewarmed, setHudPrewarmed] = useState(false);

  useEffect(() => {
    if (net) {
      setNetController(net);
    }
  }, [net]);

  // Once the world is visible, fetch the rest in the background so nothing has to load on first use
  useEffect(() => {
    if (!sceneReady) return;
    whenIdle(() => {
      void MobileTouchControls.preload();
      void DiegeticHUD.preload().then(() => setHudPrewarmed(true));
      whenIdle(() => {
        OPENED_ON_DEMAND.forEach((part) => void part.preload());
        void import('../gameplay/HighlandAvatar').then((m) => m.preloadAllHikers()).catch(() => {});
      });
    });
  }, [sceneReady]);

  return (
    <NetControllerContext.Provider value={net ?? null}>
      <style>{DIEGETIC_GLOBAL_CSS}</style>

      <div
        className="dalat-full-viewport"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: 'var(--dl-vh, 100vh)',
          maxWidth: '100vw',
          overflow: 'hidden',
          pointerEvents: 'none',
          zIndex: 25,
        }}
      >
        <MistLoadingVeil />

        {!hasEnteredWorld && <LandingOverlay net={net} />}

        <LoadErrorBoundary>
          <Suspense fallback={null}>
            {(hasEnteredWorld || hudPrewarmed) && (
              <div
                style={{ display: hasEnteredWorld && !photoModeActive ? 'contents' : 'none' }}
                aria-hidden={!hasEnteredWorld || photoModeActive}
              >
                <DiegeticHUD net={net} />
              </div>
            )}
          </Suspense>
        </LoadErrorBoundary>

        <LoadErrorBoundary>
          <Suspense fallback={null}>
            {hasEnteredWorld && photoModeActive && <AnalogPhotoMode net={net} />}
          </Suspense>
        </LoadErrorBoundary>

        <LoadErrorBoundary>
          <Suspense fallback={null}>
            {hasEnteredWorld && <MobileTouchControls />}
          </Suspense>
        </LoadErrorBoundary>

        <LoadErrorBoundary key={activeModal}>
          <Suspense fallback={null}>
            {hasEnteredWorld && !photoModeActive && activeModal === 'map' && <PocketMapModal />}
            {hasEnteredWorld && !photoModeActive && activeModal === 'wardrobe' && (
              <WardrobeModal net={net} />
            )}
            {hasEnteredWorld && !photoModeActive && activeModal === 'channels' && (
              <ChannelsModal net={net} />
            )}
            {hasEnteredWorld && !photoModeActive && activeModal === 'polaroids' && (
              <PolaroidWallModal net={net} />
            )}
            {hasEnteredWorld && !photoModeActive && activeModal === 'windchimes' && (
              <WindChimeModal net={net} />
            )}
            {hasEnteredWorld && !photoModeActive && activeModal === 'almanac' && <AlmanacModal />}
            {hasEnteredWorld && !photoModeActive && activeModal === 'settings' && <SettingsModal />}
          </Suspense>
        </LoadErrorBoundary>
      </div>
    </NetControllerContext.Provider>
  );
}
