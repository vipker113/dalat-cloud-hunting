import { useEffect, useState } from 'react';
import { useLoadProgress } from '../loading/loadProgress';
import { useGameStore } from '../store/gameStore';
import { UI_COLORS, UI_FONTS } from './uiStyles';

/**
 * Highland mist covering the 3D view (but not the landing form) until the scene has everything it needs.
 */
export function MistLoadingVeil() {
  const sceneReady = useGameStore((s) => s.sceneReady);
  const { percent, failed } = useLoadProgress();
  const [unmounted, setUnmounted] = useState(false);

  useEffect(() => {
    if (!sceneReady) return;
    const t = window.setTimeout(() => {
      setUnmounted(true);
    }, 520);
    return () => window.clearTimeout(t);
  }, [sceneReady]);

  if (unmounted) return null;

  return (
    <div
      className="dalat-full-viewport"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: 'var(--dl-vh, 100vh)',
        // Above the HUD, below the landing form so players can pick a name and outfit meanwhile
        zIndex: 50,
        pointerEvents: failed ? 'auto' : 'none',
        opacity: sceneReady ? 0 : 1,
        transition: 'opacity 480ms cubic-bezier(0.22, 1, 0.36, 1)',
        background:
          'radial-gradient(circle at 58% 44%, rgba(31, 44, 62, 0.88) 0%, rgba(12, 18, 28, 0.96) 72%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        padding: '16px',
        textAlign: 'center',
        boxSizing: 'border-box',
        fontFamily: UI_FONTS.sans,
      }}
    >
      <div
        className="dalat-serif"
        style={{
          fontFamily: UI_FONTS.serif,
          fontSize: 'clamp(18px, 5vw, 22px)',
          fontWeight: 600,
          color: UI_COLORS.cream,
          letterSpacing: '-0.01em',
          animation: 'dalatMistBreath 2.4s ease-in-out infinite',
        }}
      >
        {failed ? 'Chưa tải được đồi mây' : '☁️ Sương sớm Cầu Đất đang tan…'}
      </div>
      {failed ? (
        <button
          type="button"
          className="dalat-glass-btn"
          onClick={() => window.location.reload()}
          style={{
            minHeight: '40px',
            padding: '9px 18px',
            borderRadius: '12px',
            border: `1px solid ${UI_COLORS.border}`,
            background: 'rgba(243, 195, 130, 0.16)',
            color: UI_COLORS.warmAmber,
            fontSize: '14px',
            fontWeight: 600,
          }}
        >
          Tải lại trang
        </button>
      ) : (
        <div
          role="progressbar"
          aria-label="Đang tải thế giới"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          style={{
            width: 'min(240px, 60vw)',
            height: '4px',
            borderRadius: '2px',
            background: 'rgba(243, 195, 130, 0.18)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              background: UI_COLORS.warmAmber,
              transform: `scaleX(${percent / 100})`,
              transformOrigin: 'left',
              transition: 'transform 320ms ease-out',
            }}
          />
        </div>
      )}
    </div>
  );
}
