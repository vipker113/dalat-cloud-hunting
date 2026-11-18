import { useEffect, useRef } from 'react';
import type React from 'react';
import { ArrowUp, Sparkles } from 'lucide-react';
import { playKickstandClack, playScooterHorn } from '../audio/highlandAudio';
import { executeInteractPrompt } from '../gameplay/interactions';
import { useNetController } from '../gameplay/netBridge';
import { useGameStore } from '../store/gameStore';
import { GLASS_PILL_STYLE, UI_COLORS, UI_FONTS } from './uiStyles';
import { useViewportLayout } from './useViewportLayout';

const JOYSTICK_RADIUS = 50;
const UI_TOUCH_IGNORE_SELECTOR =
  '[data-ui-overlay="true"], [data-dalat-drawer="true"], [role="dialog"], button, input, textarea, select, label, a, form, nav';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isUiTouchTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && typeof el.closest === 'function' && el.closest(UI_TOUCH_IGNORE_SELECTOR));
}

export function MobileTouchControls() {
  const net = useNetController();
  const { isTouchCapable } = useViewportLayout();

  const hasEnteredWorld = useGameStore((s) => s.hasEnteredWorld);
  const activeModal = useGameStore((s) => s.activeModal);
  const photoModeActive = useGameStore((s) => s.photoModeActive);
  const qualityTier = useGameStore((s) => s.qualityTier);
  const nearbyPrompt = useGameStore((s) => s.nearbyPrompt);
  const seatedBenchId = useGameStore((s) => s.seatedBenchId);
  const onboardingStep = useGameStore((s) => s.onboardingStep);
  const localVehicleId = useGameStore((s) => s.localVehicleId);
  const localVehicleRole = useGameStore((s) => s.localVehicleRole);
  const incomingRideInvite = useGameStore((s) => s.incomingRideInvite);

  const isTouchDevice = isTouchCapable || qualityTier === 'mobile';

  // Refs for visual joystick ring updated via DOM styles (0 React re-renders during 60Hz drag!)
  const ringRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const lastTapActionMsRef = useRef(0);
  const driftTouchIdsRef = useRef<Set<number>>(new Set());

  const touchState = useRef({
    moveId: null as number | null,
    originX: 0,
    originY: 0,
    lookId: null as number | null,
    lastLookX: 0,
    lastLookY: 0,
    pinchIdA: null as number | null,
    pinchIdB: null as number | null,
    pinchDist: 0,
  });

  /**
   * Fires an action immediately on `touchstart` (even while Left Thumb is actively moving on the joystick!)
   * and suppresses duplicate synthetic `click` events within 320ms.
   */
  const bindInstantTap = (action: () => void) => ({
    onTouchStart: (e: React.TouchEvent) => {
      e.stopPropagation();
      lastTapActionMsRef.current = performance.now();
      action();
    },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (performance.now() - lastTapActionMsRef.current < 320) return;
      action();
    },
  });

  useEffect(() => {
    if (!isTouchDevice || !hasEnteredWorld || activeModal !== 'none') {
      const lt = useGameStore.getState().localTransient;
      lt.moveInputX = 0;
      lt.moveInputZ = 0;
      lt.handbrakeHeld = false;
      driftTouchIdsRef.current.clear();
      return;
    }

    const showRing = (x: number, y: number, dx: number, dy: number, sprinting: boolean) => {
      if (ringRef.current) {
        ringRef.current.style.opacity = '1';
        ringRef.current.style.borderColor = sprinting
          ? 'rgba(243, 195, 130, 0.85)'
          : 'rgba(255, 232, 204, 0.36)';
        ringRef.current.style.boxShadow = sprinting
          ? '0 0 18px rgba(243, 195, 130, 0.35)'
          : 'none';
        ringRef.current.style.transform = `translate3d(${x - JOYSTICK_RADIUS}px, ${y - JOYSTICK_RADIUS}px, 0)`;
      }
      if (knobRef.current) {
        knobRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      }
    };

    const hideRing = () => {
      if (ringRef.current) {
        ringRef.current.style.opacity = '0';
        ringRef.current.style.boxShadow = 'none';
      }
      if (knobRef.current) {
        knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
      }
    };

    const findTouchById = (list: TouchList, id: number | null): Touch | null => {
      if (id === null) return null;
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };

    const onTouchStart = (e: TouchEvent) => {
      const st = useGameStore.getState();
      if (st.activeModal !== 'none') return;

      const ts = touchState.current;
      const halfW = window.innerWidth * 0.45;
      let claimedAnyCanvasTouch = false;

      // 1. Always assign Left-Thumb Joystick (`moveId`) & Right-Thumb Look (`lookId`) independently per finger!
      //    Touching with BOTH thumbs simultaneously (or Right thumb first, then Left thumb) NEVER cancels either!
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (isUiTouchTarget(t.target)) continue;

        claimedAnyCanvasTouch = true;

        if (t.clientX < halfW && ts.moveId === null) {
          ts.moveId = t.identifier;
          ts.originX = t.clientX;
          ts.originY = t.clientY;
          // Cancel any active pinch if player starts moving with left thumb
          ts.pinchIdA = null;
          ts.pinchIdB = null;
          ts.pinchDist = 0;
          showRing(t.clientX, t.clientY, 0, 0, false);
        } else if (t.clientX >= halfW) {
          if (ts.lookId === null && ts.pinchIdA === null) {
            ts.lookId = t.identifier;
            ts.lastLookX = t.clientX;
            ts.lastLookY = t.clientY;
          } else if (
            ts.moveId === null &&
            !st.photoModeActive &&
            ts.lookId !== null &&
            ts.pinchIdA === null
          ) {
            // 2 fingers BOTH placed in the Right Camera Zone while standing still -> smooth Pinch-to-Zoom!
            const lookTouch = findTouchById(e.touches, ts.lookId);
            if (lookTouch && lookTouch.clientX >= halfW * 0.65) {
              ts.pinchIdA = lookTouch.identifier;
              ts.pinchIdB = t.identifier;
              ts.pinchDist = Math.hypot(
                lookTouch.clientX - t.clientX,
                lookTouch.clientY - t.clientY
              );
              ts.lookId = null;
            }
          }
        }
      }

      // Prevent mobile browser from firing `touchcancel` or hijacking 2-thumb gameplay as pinch-zoom/scroll!
      if (claimedAnyCanvasTouch && e.cancelable) {
        e.preventDefault();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const ts = touchState.current;
      const st = useGameStore.getState();
      if (st.activeModal !== 'none') return;

      const targetIsUi = isUiTouchTarget(e.target);
      const hasActiveGameplayTouch =
        ts.moveId !== null || ts.lookId !== null || ts.pinchIdA !== null;
      if (!hasActiveGameplayTouch && targetIsUi) {
        return;
      }

      if (hasActiveGameplayTouch && !targetIsUi && e.cancelable) {
        e.preventDefault();
      }

      const lt = st.localTransient;

      // 1. Right-Zone 2-Finger Pinch-to-Zoom (ONLY when left joystick is NOT active)
      if (ts.moveId === null && ts.pinchIdA !== null && ts.pinchIdB !== null && !st.photoModeActive) {
        const tA = findTouchById(e.touches, ts.pinchIdA);
        const tB = findTouchById(e.touches, ts.pinchIdB);
        if (tA && tB) {
          const nextDist = Math.hypot(tA.clientX - tB.clientX, tA.clientY - tB.clientY);
          if (ts.pinchDist > 8) {
            const delta = ts.pinchDist - nextDist;
            lt.targetCameraDistance = clamp(lt.targetCameraDistance + delta * 0.016, 1.45, 8.4);
          }
          ts.pinchDist = nextDist;
          return;
        }
      }

      const isDriving = st.localVehicleRole === 'driver' && Boolean(st.localVehicleId);
      const isRiding =
        (st.localVehicleRole === 'driver' || st.localVehicleRole === 'passenger') &&
        Boolean(st.localVehicleId);

      // 2. Process Left-Thumb Move/Steer & Right-Thumb Camera Look simultaneously in the same frame!
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === ts.moveId) {
          const rawDx = t.clientX - ts.originX;
          const rawDy = t.clientY - ts.originY;
          const dist = Math.hypot(rawDx, rawDy);
          const clampedDist = Math.min(JOYSTICK_RADIUS, dist);
          const angle = Math.atan2(rawDy, rawDx);
          const kx = Math.cos(angle) * clampedDist;
          const ky = Math.sin(angle) * clampedDist;
          const normMag = clampedDist / JOYSTICK_RADIUS;

          if (isDriving) {
            // Ergonomic Scooter Joystick: decoupled forward throttle & progressive handlebar steering
            // so pushing diagonally forward-left / forward-right maintains 100% 60 km/h boost speed!
            const rawSteerNorm = clamp(rawDx / (JOYSTICK_RADIUS * 0.92), -1, 1);
            const deadSteer =
              Math.abs(rawSteerNorm) < 0.1
                ? 0
                : ((Math.abs(rawSteerNorm) - 0.1) / 0.9) * Math.sign(rawSteerNorm);
            lt.moveInputX = Math.sign(deadSteer) * Math.pow(Math.abs(deadSteer), 1.18);

            if (rawDy < -7) {
              // Upper forward arc: full throttle + smooth boost when pushed toward outer ring
              const vertPull = clamp(-rawDy / (JOYSTICK_RADIUS * 0.68), 0, 1);
              lt.moveInputZ = -Math.max(vertPull, normMag * 0.96);
            } else if (rawDy > 11) {
              // Lower arc: smooth drum brake & reverse
              lt.moveInputZ = clamp((rawDy - 11) / (JOYSTICK_RADIUS * 0.78), 0, 1);
            } else {
              lt.moveInputZ = 0;
            }
          } else {
            lt.moveInputX = kx / JOYSTICK_RADIUS;
            lt.moveInputZ = ky / JOYSTICK_RADIUS;
          }

          showRing(ts.originX, ts.originY, kx, ky, normMag > 0.86);
          if (normMag > 0.25) {
            st.advanceOnboarding('move');
          }
        } else if (t.identifier === ts.lookId) {
          const dx = clamp(t.clientX - ts.lastLookX, -140, 140);
          const dy = clamp(t.clientY - ts.lastLookY, -140, 140);
          ts.lastLookX = t.clientX;
          ts.lastLookY = t.clientY;

          if (Math.abs(dx) > 0.3) {
            lt.lastTouchLookMs = performance.now();
          }

          const baseSens = st.photoModeActive ? 0.0034 : 0.0052;
          const sens = baseSens * st.cameraSensitivity;
          lt.cameraYaw -= dx * sens;
          const minP = st.photoModeActive ? -0.8 : isRiding ? -0.14 : -0.34;
          const maxP = st.photoModeActive ? 0.9 : isRiding ? 0.44 : 0.98;
          lt.cameraPitch = clamp(lt.cameraPitch + dy * sens, minP, maxP);
          if (Math.hypot(dx, dy) > 4) {
            st.advanceOnboarding('look');
          }
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const ts = touchState.current;
      const lt = useGameStore.getState().localTransient;

      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === ts.moveId) {
          ts.moveId = null;
          lt.moveInputX = 0;
          lt.moveInputZ = 0;
          hideRing();
        }
        if (t.identifier === ts.lookId) {
          ts.lookId = null;
        }
        if (t.identifier === ts.pinchIdA || t.identifier === ts.pinchIdB) {
          const survivorId = t.identifier === ts.pinchIdA ? ts.pinchIdB : ts.pinchIdA;
          ts.pinchIdA = null;
          ts.pinchIdB = null;
          ts.pinchDist = 0;
          // Seamlessly hand the remaining right-side finger back to camera look without jumping!
          const survivor = findTouchById(e.touches, survivorId);
          if (survivor && ts.lookId === null) {
            ts.lookId = survivor.identifier;
            ts.lastLookX = survivor.clientX;
            ts.lastLookY = survivor.clientY;
          }
        }
        if (driftTouchIdsRef.current.has(t.identifier)) {
          driftTouchIdsRef.current.delete(t.identifier);
          if (driftTouchIdsRef.current.size === 0) {
            lt.handbrakeHeld = false;
          }
        }
      }

      // Safety sweep: if OS dropped all touches, guarantee zero stuck inputs
      if (e.touches.length === 0) {
        ts.moveId = null;
        ts.lookId = null;
        ts.pinchIdA = null;
        ts.pinchIdB = null;
        ts.pinchDist = 0;
        lt.moveInputX = 0;
        lt.moveInputZ = 0;
        lt.handbrakeHeld = false;
        driftTouchIdsRef.current.clear();
        hideRing();
      }
    };

    // IMPORTANT: passive: false is required on iOS Safari & Android Chrome so preventDefault() stops
    // native 2-finger browser pinch/scroll from firing `touchcancel` and killing dual-thumb controls!
    window.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: false });
    window.addEventListener('touchcancel', onTouchEnd, { passive: false });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      hideRing();
    };
  }, [isTouchDevice, hasEnteredWorld, activeModal]);

  if (!isTouchDevice || !hasEnteredWorld || activeModal !== 'none') return null;

  return (
    <div
      className="dalat-full-viewport"
      style={{
        position: 'fixed',
        inset: 0,
        height: 'var(--dl-vh, 100vh)',
        zIndex: 25,
        pointerEvents: 'none',
        touchAction: 'none',
        fontFamily: UI_FONTS.sans,
      }}
    >
      {/* Resting Ghost Thumb Affordance Ring (Visible during initial 'move' onboarding step) */}
      {onboardingStep === 'move' && !photoModeActive && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 'calc(var(--dl-safe-left) + 14px)',
            bottom: 'calc(var(--dl-safe-bottom) + 74px)',
            width: '76px',
            height: '76px',
            borderRadius: '50%',
            border: '1.5px dashed rgba(243, 195, 130, 0.42)',
            background: 'rgba(15, 22, 34, 0.28)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: 0.72,
          }}
        >
          <div
            style={{
              width: '26px',
              height: '26px',
              borderRadius: '50%',
              background: 'rgba(243, 195, 130, 0.36)',
            }}
          />
        </div>
      )}

      {/* Active Floating Virtual Joystick Ring */}
      <div
        ref={ringRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: `${JOYSTICK_RADIUS * 2}px`,
          height: `${JOYSTICK_RADIUS * 2}px`,
          borderRadius: '50%',
          background: 'rgba(15, 22, 34, 0.42)',
          border: '1.5px solid rgba(255, 232, 204, 0.34)',
          opacity: 0,
          transition: 'opacity 140ms ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          ref={knobRef}
          style={{
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            background: 'rgba(243, 195, 130, 0.78)',
            boxShadow: '0 4px 14px rgba(0,0,0,0.4)',
          }}
        />
      </div>

      {/* Right-Thumb Ergonomic Cluster: Multi-Touch Safe (fires while Left Thumb is moving!) */}
      {!photoModeActive && (
        <div
          data-testid="mobile-thumb-cluster"
          data-ui-overlay="true"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            right: 'var(--dl-safe-right)',
            bottom:
              nearbyPrompt && !seatedBenchId && localVehicleRole === 'none'
                ? 'calc(var(--dl-safe-bottom) + 152px)'
                : 'calc(var(--dl-safe-bottom) + 72px)',
            transition: 'bottom 180ms ease',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '10px',
            pointerEvents: 'auto',
            touchAction: 'none',
          }}
        >
          {nearbyPrompt && !seatedBenchId && (
            <button
              type="button"
              aria-label={nearbyPrompt.label}
              title={nearbyPrompt.label}
              {...bindInstantTap(() => executeInteractPrompt(nearbyPrompt, net))}
              className="dalat-glass-btn"
              style={{
                ...GLASS_PILL_STYLE,
                width: '48px',
                height: '48px',
                padding: 0,
                borderRadius: '50%',
                border: `1.5px solid ${UI_COLORS.warmAmber}`,
                background: 'rgba(40, 30, 20, 0.88)',
                color: UI_COLORS.warmAmber,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 8px 22px rgba(243, 195, 130, 0.25)',
                touchAction: 'none',
              }}
            >
              <Sparkles size={20} strokeWidth={2.1} />
            </button>
          )}

          {incomingRideInvite && localVehicleRole === 'none' && (
            <button
              type="button"
              aria-label="Lên ngồi sau xe bạn bè"
              title="Lên ngồi sau xe bạn bè"
              {...bindInstantTap(() => {
                playKickstandClack();
                net.acceptScooterInvite(incomingRideInvite.scooterId);
              })}
              className="dalat-glass-btn"
              style={{
                ...GLASS_PILL_STYLE,
                width: '46px',
                height: '46px',
                padding: 0,
                borderRadius: '50%',
                border: `1.5px solid ${UI_COLORS.warmAmber}`,
                background: 'rgba(42, 30, 18, 0.92)',
                color: UI_COLORS.warmAmber,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '18px',
                touchAction: 'none',
              }}
            >
              🛵
            </button>
          )}

          {localVehicleRole === 'none' ? (
            <>
              <button
                type="button"
                aria-label="Gọi xe Super Cub 50"
                title="Gọi xe Super Cub 50"
                data-testid="mobile-scooter-summon-btn"
                {...bindInstantTap(() => {
                  playKickstandClack();
                  net.summonScooter();
                })}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '46px',
                  height: '46px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '18px',
                  touchAction: 'none',
                }}
              >
                🛵
              </button>

              <button
                type="button"
                aria-label="Nhảy"
                data-testid="mobile-jump-btn"
                {...bindInstantTap(() => {
                  useGameStore.getState().localTransient.jumpRequested = true;
                })}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '48px',
                  height: '48px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: UI_COLORS.warmAmber,
                  touchAction: 'none',
                }}
              >
                <ArrowUp size={20} />
              </button>
            </>
          ) : localVehicleRole === 'driver' ? (
            <>
              <button
                type="button"
                aria-label="Bấm còi xe"
                data-testid="mobile-scooter-horn-btn"
                {...bindInstantTap(() => {
                  playScooterHorn(1.0);
                  net.sendScooterHorn();
                })}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '44px',
                  height: '44px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '17px',
                  touchAction: 'none',
                }}
              >
                📯
              </button>

              <button
                type="button"
                aria-label="Phanh sau & Drift"
                data-testid="mobile-scooter-drift-btn"
                onTouchStart={(e) => {
                  e.stopPropagation();
                  for (let i = 0; i < e.changedTouches.length; i++) {
                    driftTouchIdsRef.current.add(e.changedTouches[i].identifier);
                  }
                  useGameStore.getState().localTransient.handbrakeHeld = true;
                }}
                onTouchEnd={(e) => {
                  e.stopPropagation();
                  for (let i = 0; i < e.changedTouches.length; i++) {
                    driftTouchIdsRef.current.delete(e.changedTouches[i].identifier);
                  }
                  if (driftTouchIdsRef.current.size === 0) {
                    useGameStore.getState().localTransient.handbrakeHeld = false;
                  }
                }}
                onTouchCancel={(e) => {
                  for (let i = 0; i < e.changedTouches.length; i++) {
                    driftTouchIdsRef.current.delete(e.changedTouches[i].identifier);
                  }
                  if (driftTouchIdsRef.current.size === 0) {
                    useGameStore.getState().localTransient.handbrakeHeld = false;
                  }
                }}
                onPointerDown={(e) => {
                  if (e.pointerType === 'touch') return;
                  useGameStore.getState().localTransient.handbrakeHeld = true;
                }}
                onPointerUp={(e) => {
                  if (e.pointerType === 'touch') return;
                  useGameStore.getState().localTransient.handbrakeHeld = false;
                }}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '46px',
                  height: '46px',
                  padding: 0,
                  borderRadius: '50%',
                  border: `1.5px solid ${UI_COLORS.warmAmber}`,
                  color: UI_COLORS.warmAmber,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '12px',
                  fontWeight: 700,
                  touchAction: 'none',
                }}
              >
                DRIFT
              </button>

              <button
                type="button"
                aria-label="Xuống xe"
                data-testid="mobile-scooter-dismount-btn"
                {...bindInstantTap(() => {
                  driftTouchIdsRef.current.clear();
                  useGameStore.getState().localTransient.handbrakeHeld = false;
                  if (localVehicleId) {
                    playKickstandClack();
                    net.interactScooter(localVehicleId, 'dismount');
                  }
                })}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '46px',
                  height: '46px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '17px',
                  touchAction: 'none',
                }}
              >
                🚶
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                aria-label="Đổi tư thế ngồi sau"
                {...bindInstantTap(() => {
                  if (localVehicleId) {
                    net.interactScooter(localVehicleId, 'toggle_pose');
                  }
                })}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '44px',
                  height: '44px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '17px',
                  touchAction: 'none',
                }}
              >
                🤍
              </button>

              <button
                type="button"
                aria-label="Xuống xe"
                {...bindInstantTap(() => {
                  if (localVehicleId) {
                    playKickstandClack();
                    net.interactScooter(localVehicleId, 'dismount');
                  }
                })}
                className="dalat-glass-btn"
                style={{
                  ...GLASS_PILL_STYLE,
                  width: '46px',
                  height: '46px',
                  padding: 0,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '17px',
                  touchAction: 'none',
                }}
              >
                🚶
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
