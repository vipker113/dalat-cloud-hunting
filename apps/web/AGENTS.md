# `@dalat/web` — Frontend, WebGL2 & Gameplay Engineering Rules (`apps/web/AGENTS.md`)

All agents modifying files inside `apps/web/` must adhere to these domain-specific engineering rules in addition to the root `AGENTS.md`.

---

## 1. 60 Hz Render Loop & Zero-Allocation Discipline

1. **Zero Heap Allocations in `useFrame`**:
   - NEVER instantiate `new THREE.Vector3()`, `new THREE.Matrix4()`, `new THREE.Quaternion()`, `new THREE.Euler()`, `new THREE.Color()`, or array literals/closures inside `useFrame` callbacks (`PlayerController.tsx`, `SuperCub50Vehicle.tsx`, `PeerCrowdRenderer.tsx`, `DaLatWorldRoot.tsx`).
   - Pre-allocate module-scope scratch objects (e.g., `_tmpVec`, `_downRay`, `_mat4`) and mutate them in place.
2. **Frame-Rate-Independent Smoothing**:
   - Always use exponential decay `1 - Math.exp(-lambda * dt)` (with `Math.min(dt, 0.05)` clamp) for camera tracking, vehicle `bankRoll` damping (`scooterPhysics.ts`), and avatar IK blending.
   - NEVER use positive exponents `Math.exp(+lambda * dt)` or unclamped linear `dt * speed` interpolation that can explode on frame spikes.
3. **Single Clock Read Per Frame**:
   - Do not call `THREE.Clock.getElapsedTime()` multiple times expecting independent deltas; use `state.clock.elapsedTime` or `performance.now()` deltas passed cleanly to helper functions.

---

## 2. BVH Physics, Terrain & Vehicle Rules

1. **Dual Collider Registration (`colliderRegistry.ts`)**:
   - Walkable ground and bridge decks must be registered in `floorCollider`.
   - Solid walls, railings, café structures, and tree trunks must be registered in `obstacleCollider` with a valid `MeshBVH` (`boundsTree`).
2. **Honda Super Cub 50 (`49-AA`) & Server Authority Parity**:
   - Maximum flat speed (`16.8 m/s` / `60.5 km/h`) and downhill speed (`19.5 m/s` / `70.2 km/h`) in `scooterPhysics.ts` must remain within the server's token-bucket ceiling (`26.5 m/s`, `maxSlack = 24.0m` in `apps/server/src/CloudHuntingRoom.ts`).
   - Do not spawn dynamic `<pointLight>` instances per peer vehicle; use the single pooled fleet `<pointLight>` in `SuperCub50Vehicle.tsx` to avoid WebGL shader recompilation stalls.

---

## 3. Diegetic UI, Vietnamese Input & Mobile Multi-Touch Rules

1. **React 19 Passive Touch Listener Compliance (`MobileTouchControls.tsx`)**:
   - NEVER call `e.preventDefault()` inside React JSX `onTouchStart`, `onTouchMove`, or `onTouchEnd` props (React 19 attaches root touch listeners with `{ passive: true }`, which logs browser console errors).
   - Call `e.preventDefault()` ONLY inside native `window.addEventListener('touchstart' | 'touchmove', handler, { passive: false })` when `e.cancelable` is true, and rely on CSS `touch-action: none` on interactive buttons/canvas.
2. **Multi-Touch Per-Finger Identifier Isolation**:
   - Track left-thumb movement (`moveId`), right-thumb camera look (`lookId`), right-zone pinch (`pinchIdA`, `pinchIdB`), and drift hold (`driftTouchIdsRef`) by `Touch.identifier` so two simultaneous fingers never cancel or ping-pong each other.
3. **Vietnamese IME Protection (`PlayerController.tsx`)**:
   - Preserve key-release reconciliation for Windows EVKey/UniKey (`e.key === 'Process'` / `keyCode === 229`) and macOS Telex (`ă`, `â`, `ê`, `ô`, `ơ`, `ư`, `đ`) so `WASD` movement keys never stick during IME composition.
4. **Viewport Budgets**:
   - All HUD overlays (`DiegeticHUD.tsx`) must maintain `0` horizontal/vertical overflow and `0` badge collisions across `1440×900` (Desktop), `390×844` (Mobile), and `320×568` (Compact Mobile).
