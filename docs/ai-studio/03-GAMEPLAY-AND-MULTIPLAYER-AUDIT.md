# 03 — Gameplay and Multiplayer Technical Audit
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Status:** Verified Codebase Audit (`packages/protocol`, `apps/web`, `apps/server`)

---

## 1. Gameplay Systems Audit

### 1.1 World Topology & Landmarks (`packages/protocol/src/landmarks.ts`)
- **World Extent**: `900m × 900m` (`[-450, +450]` on X/Z), representing `1,450m–1,650m` ASL in Đà Lạt ([terrain.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/terrain.ts#L10-L15)).
- **9 Curated Landmarks (`LANDMARKS`)**:
  1. `wooden_bridge` — **Cầu Gỗ Săn Mây — Đỉnh Đồi Cầu Đất** `(0, 0)`, elevation `~44.95m`, radius `18m`.
  2. `pine_whisper_camp` — **Trại Thông Reo & Lửa Trại Bình Minh** `(-26, -24)`, radius `14m`.
  3. `tiem_ca_phe_in_the_forest` — **Tiệm Cà Phê Túi Mơ To & Đồi Chè** `(34, -22)`, radius `16m`.
  4. `wind_chime_pavilion` — **Lầu Chuông Gió Cầu Nguyện** `(20, 26)`, radius `12m`.
  5. `secret_cliff_lookout` — **Mỏm Đá Săn Mây Bí Mật** `(-58, 42)`, radius `14m`.
  6. `blooming_hydrangea_garden` — **Thung Lũng Cẩm Tú Cầu & Dã Quỳ** `(-82, -55)`, radius `28m`.
  7. `old_pine_church` — **Nhà Thờ Gỗ Cổ Đồi Thông** `(115, -88)`, radius `32m`.
  8. `ho_xuan_huong_dock` — **Bến Thuyền Hồ Xuân Hương Mờ Sương** `(-85, 110)`, radius `48m`.
  9. `thung_lung_tinh_yeu_ridge` — **Đỉnh Gió Thung Lũng Tình Yêu** `(185, 145)`, radius `38m`.
- **10 Interactive Benches (`WORLD_BENCHES`)** and **3 Hiking Trails (`HIKING_TRAILS`)** with wayfinding signposts.

### 1.2 Character Controller & BVH Collision (`apps/web/src/gameplay/PlayerController.tsx`)
- **Movement Modes**:
  - **On-Foot**: Walk (`6.5 m/s`), Sprint (`11.2 m/s`), Jump (`vy = 8.4 m/s`, `GRAVITY = 20.0 m/s²`), and Water Wading in Hồ Xuân Hương (`waterDepth > 0.35m` triggers buoyancy damping and ripple audio).
  - **BVH Ground & Obstacle Resolution**:
    - Casts a vertical ray (`_downRay`) from `y + 3.0m` down `8.0m` against `colliderRegistry.floorCollider` (`firstHitOnly = true`), falling back to analytical `sampleTerrainHeight(x, z)` if outside mesh bounds.
    - Casts a horizontal bounding sphere (`RADIUS = 0.42m`) against `colliderRegistry.obstacleCollider.geometry.boundsTree.shapecast` ([PlayerController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/PlayerController.tsx#L39-L97)) to slide smoothly along walls, railings, and tree trunks.
  - **Input Robustness**:
    - Handles Vietnamese IME composition quirks (`e.key === 'Process'` / `e.keyCode === 229` on Windows EVKey/UniKey and macOS Telex `'ă'` keyup) by reconciling pressed movement keys on `compositionend` and non-ASCII key events ([PlayerController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/PlayerController.tsx#L204-L234)).
    - Supports multi-touch mobile operation via per-finger `Touch.identifier` tracking (`moveId`, `lookId`) in [MobileTouchControls.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/ui/MobileTouchControls.tsx#L28-L169) and Canvas pinch-zoom guardrails.

### 1.3 Two-Seater Vintage Honda Super Cub 50 (`49-AA`) System
- **Fleet Definition**: 6 shared scooters (`scooter_bridge`, `scooter_cafe`, `scooter_camp`, `scooter_church`, `scooter_lake`, `scooter_valley`) defined in `WORLD_SCOOTERS` ([landmarks.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/landmarks.ts#L198-L249)), plus instant Roadside Summon (`[G]` key -> `scooter_summon` message).
- **Ballistic & Grade Physics ([scooterPhysics.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/scooterPhysics.ts#L1-L240))**:
  - Top flat speed: `16.8 m/s` (`60.5 km/h`), steep downhill gravity assist up to `19.5 m/s` (`70.2 km/h`).
  - Uphill grade resistance (`GRAVITY * sin(pitch) * 0.72`) and automatic 4-speed rotary gear computation (`getScooterGear`: Gears `1..4`).
  - **Crest Launch & Airborne Jump**: Launches into ballistic flight (`grounded = false`) when `speed >= 7.0 m/s` and `terrainDropRate - vy > 1.15 m/s`, with solid downhill touchdown check (`vy <= vFwd * tan(newTerrainPitch) + 0.6`).
  - **Exponential Bank Roll Damping**: `bankRoll` blends smoothly via `1 - Math.exp(-bankLambda * dt)` and is clamped to `[-0.38, 0.38]` rad (`±21.8°`) to prevent frame-spike oscillation.
  - **Tandem Passenger Riding**: A second player can press `[F]` near an occupied scooter (`scooter_mount` with `seat: 'passenger'`) to ride on the rear pillion seat, hold the driver's waist (`HighlandAvatar.tsx`), and use first-person Polaroid Photo Mode (`[P]`) while moving.

### 1.4 Social & Cozy Interactions (`apps/web/src/gameplay/interactions.ts`)
- **Priority Proximity Selector (`computeNearestInteraction`)**: Evaluates proximity to scooters (`3.8m`), unoccupied benches (`2.6m`), Phin Coffee counter (`5.5m`), Campfire (`5.5m`), Wind Chime pavilion (`5.5m`), Golden Cloud Orbs (`3.2m`), and landmark check-in zones.
- **Persistent World Memories**:
  - **3D Polaroid Camera (`[P]`)**: Captures live WebGL canvas, downscales to `480 × 360` JPEG (`0.78` quality), wraps in a vintage captioned frame, and pins to the 3D world (`PolaroidGallery3D.tsx`) + server storage.
  - **Wind Chime Wishes**: Players hang 140-character wishes at Lầu Chuông Gió (`WindChimePavilion3D.tsx`), rendered as physical 3D wooden tags swaying in the wind.

---

## 2. Multiplayer & Network Architecture Audit

### 2.1 Hybrid Synchronization Model (`@colyseus/schema` + Custom Binary Wire)
The game deliberately splits synchronization into two channels over the same Colyseus WebSocket connection:

| Channel | Technology | Cadence | Payload & Responsibility | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **Low-Frequency State Schema** | `@colyseus/schema` v5 | Event-driven delta patches | Player join/leave, displayName, avatarId, coatColor, accessoryId, activeActivity, emoteId, activeBenchId, ridingScooterId, ridingRole, `ScooterSchema` ownership, `occupiedBenches`, and `worldClockSec` / `atmospherePhase`. | [apps/server/src/schema.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/schema.ts#L1-L72) |
| **High-Frequency Pose & AOI Stream** | Custom Binary Protocol (`wire.ts`) | Client → Server: `12 Hz` (`83ms`)<br/>Server → Client: `12 Hz` (`83ms`) | Compact quantized positions, velocities, yaw, and motion flags with per-client Area-of-Interest filtering. | [packages/protocol/src/wire.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/wire.ts#L1-L250) |

### 2.2 Binary Wire Protocol Specification (`packages/protocol/src/wire.ts`)
- **`OP_CLIENT_MOVE` (`0x01`, `11 bytes` fixed)**:
  - `uint8` opcode (`1B`) + `int16` `qx, qy, qz` (`6B`, quantized `2 cm` precision across `±655m`) + `int8` `qvx, qvz` (`2B`, `0.1 m/s` precision) + `uint8` `qYaw` (`1B`, `~1.4°` precision) + `uint8` `flags` (`1B`: ` running | grounded | sitting | lanternLit | scooterRiding`).
- **`OP_SERVER_SNAPSHOT` (`0x02`, `6 + 12*N + 8*M bytes`, max `496 bytes`)**:
  - Header (`6B`): `opcode` (`1B`), `serverTick` (`uint16`), `worldTimeDeciSec` (`uint16`), `nearCount` (`uint8`, max `20`), `farCount` (`uint8`, max `32`).
  - **Near Tier (`< 58m`, `12B` per peer)**: `netId` (`uint16`), `qx, qy, qz` (`6B`), `qvx, qvz` (`2B`), `qYaw` (`1B`), `flags` (`1B`) → drives **Cubic Hermite Spline Interpolation** (`evalHermite` in `netBridge.ts` with `INTERP_DELAY_MS = 120ms`).
  - **Far Tier (`58m..240m`, `8B` per peer)**: `netId` (`uint16`), `qx, qy, qz` (`6B`) → drives GPU-instanced warm lantern beacons (`PeerCrowdRenderer.tsx`).

### 2.3 Server Authority, Anti-Cheat & Concurrency Limits (`CloudHuntingRoom.ts`)
- **Room Capacity**: `maxClients = 32` per `CloudHuntingRoom` instance ([CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/CloudHuntingRoom.ts#L59)).
- **Wall-Clock Token Bucket Speed Enforcer ([CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/CloudHuntingRoom.ts#L172-L216))**:
  - Computes real wall-clock delta `dtSec` between packets, allowing `9.5 m/s` on foot or `26.5 m/s` when `ridingScooterId` is active (`maxSlack = 24.0m` burst buffer for downhill jumps and WebSocket jitter).
  - Clamps `y` to `[terrainY - 1.5, terrainY + 28.0]` and emits `pose_correct` if a client teleports beyond `moveSlack`.
- **Ambient NPC Hiker Bots ([ambientHikers.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/ambientHikers.ts#L1-L261))**:
  - Spawns 5 server-controlled NPC hikers (`Minh Đà Lạt`, `Lan Săn Mây`, `Kiên Acoustic`, `Hà Túi Mơ`, `Bách Đồi Chè`) that patrol the 3 hiking trails, pause at viewpoints, and automatically despawn when `humanCount >= 6` so real players take priority.

---

## 3. Identified Gameplay & Multiplayer Risks

| ID | Subsystem | Finding & Evidence | Severity | Recommended Studio Action |
| :--- | :--- | :--- | :--- | :--- |
| **GM-01** | Single-Node Room Registry | `activeCloudRooms` in [CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/CloudHuntingRoom.ts#L29) is an in-process JS array used by `/api/channels`. Multi-instance scaling is unsupported without Redis. | Medium | Keep single-instance vertical scaling on Bun until CCU > 250, then add `@colyseus/redis-presence`. |
| **GM-02** | Base64 Polaroid Payload Size | `addPolaroid` in [persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L118) accepts up to `650,000` chars (`~480 KB`) of unauthenticated base64 string per `share_polaroid` WS message (`rate limit` not enforced per socket). | High | Add per-client cooldown (`15s` between `share_polaroid` events) and JPEG magic-header validation in `CloudHuntingRoom.ts`. |
| **GM-03** | Megacomponent Merge Contention | `HeroLandmarks.tsx` (`1,531` lines) and `DiegeticHUD.tsx` (`1,508` lines) hold all 9 landmarks and all HUD panels in single files. | Medium | Enforce strict single-agent file locks on these files in Phase 2; split into per-landmark and per-panel modules in Phase 3. |
