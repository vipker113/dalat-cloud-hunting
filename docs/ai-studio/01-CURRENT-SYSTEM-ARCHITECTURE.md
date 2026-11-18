# 01 — Current System Architecture
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Status:** Verified Baseline (Read-Only Audit)

---

## 1. High-Level Monorepo & Runtime Topology

The repository at `/Users/admin/blender/dalat_cloud_hunting` is structured as a **Bun Workspaces monorepo** ([package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L1-L26)) comprising four workspaces and one standalone asset pipeline utility:

1. **`packages/protocol` (`@dalat/protocol`)**: Isomorphic, zero-dependency TypeScript package compiled directly by both client and server. Contains the deterministic $C^2$ terrain heightfield math, world landmark definitions, atmospheric phase presets, shared data models, and the custom byte-packed binary wire protocol.
2. **`apps/server` (`@dalat/server`)**: Authoritative multiplayer and HTTP REST server running on **Bun** + **Colyseus v0.18** (`:2567`), managing room state, 20 Hz simulation ticks, 12 Hz per-recipient Area-of-Interest (AOI) binary broadcasts, ambient NPC bots, and hybrid local JSON / Supabase persistence.
3. **`apps/web` (`@dalat/web`)**: Single-page 3D WebGL2 client built with **React 19**, **Vite 6**, **Three.js r187**, **`@react-three/fiber` v9**, and **Zustand v5**.
4. **`tools/dalat-game-qa-mcp` (`@dalat/game-qa-mcp`)**: Model Context Protocol (MCP) server and headless Puppeteer/Chrome golden playtest runner that drives the client via `window.__DALAT_QA__`.
5. **`tools/asset-pipeline/optimizeAssets.ts`**: Standalone CLI pipeline using `@gltf-transform/core` and `meshoptimizer` to weld, simplify, quantize, and compress `.glb` 3D assets.

```mermaid
flowchart TB
    subgraph Client["@dalat/web (Browser / WebGL2 :5173)"]
        App["App.tsx<br/>Canvas + Lifecycle"]
        Store["Zustand gameStore.ts<br/>UI, Net, Perf, UX State"]
        HUD["DiegeticHUD.tsx +<br/>MobileTouchControls.tsx"]
        World["DaLatWorldRoot.tsx<br/>Terrain, Landmarks, CloudSea, PostFX"]
        Gameplay["GameplayRoot.tsx<br/>PlayerController, SuperCub50, Crowd"]
        Audio["SoundscapeController.tsx<br/>WebAudio Procedural Synth"]
        QABridge["qaBridge.ts<br/>window.__DALAT_QA__ (DEV)"]
        MPClient["multiplayerClient.ts<br/>Colyseus SDK + NetBridge"]
    end

    subgraph Shared["@dalat/protocol (Isomorphic Shared Package)"]
        Terrain["terrain.ts<br/>900x900m C² Heightfield"]
        Landmarks["landmarks.ts<br/>9 Landmarks, 6 Scooters, Trails"]
        Atmo["atmosphere.ts<br/>6 Cycle Phases + Shader Colors"]
        Wire["wire.ts<br/>11B Client Move / AOI Binary Snapshot"]
    end

    subgraph Server["@dalat/server (Bun + Colyseus :2567)"]
        HTTP["index.ts<br/>REST: /health, /api/channels, /api/world-memory"]
        Room["CloudHuntingRoom.ts<br/>20Hz Sim / 12Hz AOI Broadcast"]
        Schema["schema.ts<br/>Colyseus v5 State Schema"]
        Hikers["ambientHikers.ts<br/>5 Server NPC Trail Bots"]
        Persist["persistence.ts<br/>world_memory.json + Supabase Mirror"]
    end

    subgraph QA["@dalat/game-qa-mcp (Node/Bun Tooling)"]
        MCP["src/index.ts<br/>8 MCP Tools via Puppeteer"]
        Golden["runGoldenPlaytest.ts<br/>Automated E2E Verification"]
    end

    Gameplay --> Terrain
    World --> Terrain
    World --> Landmarks
    World --> Atmo
    Room --> Terrain
    Room --> Landmarks
    Room --> Atmo
    MPClient <-->|"WS :2567<br/>Binary 0x01/0x02 + Schema"| Room
    MPClient <-->|"HTTP REST<br/>/api/channels, /api/world-memory"| HTTP
    Room --> Schema
    Room --> Hikers
    Room --> Persist
    MCP -->|"CDP / Puppeteer"| QABridge
    Golden -->|"CDP / Puppeteer"| QABridge
```

---

## 2. Frontend & 3D Game Engine Architecture (`apps/web`)

### 2.1 Application Entry & Canvas Pipeline
- **[App.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/App.tsx#L1-L214)**: Mounts the `<Canvas>` with a custom `THREE.WebGLRenderer` configuration (`powerPreference: 'high-performance'`, `antialias: false` because FXAA is handled in the post-processing composer, `stencil: false`, `depth: true`, `preserveDrawingBuffer: true` for Polaroid snapshots, and `ACESFilmicToneMapping` at exposure `1.02`).
- Handles WebGL context loss/restoration (`webglcontextlost` / `webglcontextrestored` on lines `127–139`), displays a title card overlay (`isTitleCardVisible`) until the player enters the world, and conditionally registers `registerQaBridge()` when `import.meta.env.DEV` is true ([App.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/App.tsx#L67-L71)).

### 2.2 Scene Graph & Adaptive Quality Governor
- **[DaLatWorldRoot.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldRoot.tsx#L1-L219)**: Orchestrates all 3D world subsystems and runs an **Adaptive Quality Governor** inside `useFrame`:
  - Samples frame times over `120` frames (`~2 seconds`) after an initial `6.0s` shader warmup grace period.
  - Automatically downgrades `qualityTier` (`high` → `medium` → `mobile`) if average FPS drops below `32 FPS` (`avgDt > 1 / 32`), adjusting DPR (`[1, 1.65]` → `[1, 1.25]` → `[0.85, 1.0]`), shadow-map resolution (`2048` → `1024`), volumetric raymarch steps, and foliage density.
  - Exposes `window.__DALAT_DEBUG__.scene` and `window.__DALAT_DEBUG__.renderer` for runtime inspection ([DaLatWorldRoot.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldRoot.tsx#L39-L48)).

### 2.3 Analytical Terrain & Dual BVH Collision Architecture
- **Shared Analytical Terrain ([packages/protocol/src/terrain.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/terrain.ts#L1-L407))**:
  - Defines a continuous $C^2$ mathematical terrain across `900m × 900m` (`WORLD_HALF_EXTENT = 450`, elevation `1,450m–1,650m` ASL, vertical relief `128m`).
  - Combines 7 Gaussian summit domes (`SUMMITS`, peaked at Cầu Gỗ Săn Mây `(0, 0)`), 8 valley basins (`BASINS`, including Hồ Xuân Hương `(-85, 110)` at water level `8.2m`), 5 Catmull-Rom road/trail splines (`ROAD_SPLINES`), terraced tea hills (`getTeaHillTerraceOffset`), and deterministic analytical gradients (`sampleTerrainGradient`).
- **Chunked Terrain Mesh & BVH Generation ([DaLatWorldTerrain.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldTerrain.tsx#L1-L580))**:
  - Splits the `900m × 900m` terrain into a `4 × 4` grid (`16` tiles, `68 × 68` subdivisions per tile) for per-tile frustum culling, plus a unified `240 × 240` physics mesh built into a `MeshBVH` (`three-mesh-bvh`).
  - Custom vertex/fragment shader injection (`onBeforeCompile`) adds procedural triplanar cliff rock, terraced tea-row micro-stripes, altitude shore wetness, and dynamic cloud-top contact glow.
- **Dual Collider Registry ([colliderRegistry.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/colliderRegistry.ts#L1-L43))**:
  - Maintains two distinct `THREE.Mesh` BVH colliders:
    1. `floorCollider`: Walkable ground + wooden bridge decks (`HeroLandmarks.tsx` merges walkable bridge deck geometry into the terrain floor collider).
    2. `obstacleCollider`: Solid architectural obstacles, railings, café walls, and pine trunks for horizontal capsule push-out without false vertical floor-snapping.

### 2.4 Volumetric Cloud Sea & Multi-Pass Post-Processing
- **[CloudSeaSystem.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/environment/CloudSeaSystem.tsx)**: Renders the signature Đà Lạt valley cloud sea with wind-advected FBM density, analytical solar scattering, and cresting wave motion controlled by `packages/protocol/src/atmosphere.ts`.
- **[CinematicPostProcessing.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/environment/CinematicPostProcessing.tsx#L1-L493)**: Implements a custom 4-stage `EffectComposer`:
  1. `CloudRaymarchPass`: Depth-aware volumetric cloud sea raymarching (`28` steps on `high`, `20` on `medium`, `12` on `mobile`) using a `DepthTexture` (`UnsignedInt248Type`).
  2. `AtmosphericPostPass`: Screen-space Ambient Occlusion (SSAO), crepuscular God Rays (`6` samples), height fog, and distance Depth-of-Field (DoF).
  3. `HalfResBloomPass`: Half-resolution warm highlight bloom.
  4. `FXAAPass`: Fast approximate anti-aliasing.

---

## 3. Gameplay, Physics & Multiplayer Architecture

### 3.1 Local Player & Vehicle Simulation (`apps/web/src/gameplay/`)
- **[PlayerController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/PlayerController.tsx)**:
  - Runs the 60 Hz character and camera simulation loop: keyboard/mouse-drag orbit + pinch-zoom + multi-touch joystick (`MobileTouchControls.tsx`), BVH downward raycasting (`_downRay`) + horizontal capsule sphere-cast (`shapecast`), smooth step-up (`0.55m`), water buoyancy wading in Hồ Xuân Hương, and dynamic third-person camera framing.
  - Delegates vehicle physics to **[scooterPhysics.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/scooterPhysics.ts)** when the player is driving one of the 6 vintage Honda Super Cub 50 (`49-AA`) scooters (`vMax = 16.8 m/s` / `60.5 km/h` on flat, `19.5 m/s` / `70 km/h` downhill, airborne ramp launch when `terrainDropRate > vy + 1.15`, exponential roll damping, and obstacle sphere-collision bounce).
- **[PeerCrowdRenderer.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/PeerCrowdRenderer.tsx)**:
  - Evaluates cubic Hermite spline interpolation (`evalHermite` in `netBridge.ts`) at `NOW - 120ms` for nearby peers (`< 58m`) and renders GPU-instanced glowing lantern beacons (`InstancedMesh`) for distant peers (`58m..240m`).

### 3.2 Authoritative Server & Hybrid Network Sync (`apps/server` + `packages/protocol`)
- **[CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/../server/src/CloudHuntingRoom.ts)**:
  - Hosted on `@colyseus/core` + `@colyseus/bun-websockets`.
  - **20 Hz Simulation Loop (`SIM_STEP_MS = 50ms`)**: Advances deterministic world time (`worldClockSec`), shifts atmospheric weather phases (`atmosphere.ts`), steps 5 server-side `AmbientHikerController` NPCs (`ambientHikers.ts`), and auto-releases idle scooters after `90s`.
  - **12 Hz Binary Snapshot Loop (`SNAPSHOT_INTERVAL_MS = 83ms`)**: Computes per-recipient two-tier Area-of-Interest (AOI) packets (`OP_SERVER_SNAPSHOT = 0x02` in `wire.ts`) containing full `12-byte` pose/velocity records for peers within `58m` (`MAX_NEAR_PEERS = 20`) and `8-byte` beacon records for peers within `58m..240m` (`MAX_FAR_PEERS = 32`).
  - **Wall-Clock Token Bucket Speed Enforcer**: Validates client `OP_CLIENT_MOVE` (`0x01`, `11 bytes`) against `maxSpeed = 9.5 m/s` on foot or `26.5 m/s` on a scooter with a `24.0m` burst allowance (`maxSlack`) before issuing a `pose_correct` rubber-band event.

---

## 4. Current Architectural Strengths vs. Structural Bottlenecks

### Verified Strengths
- **Shared Analytical Terrain (`@dalat/protocol`)**: Server and client evaluate identical terrain height (`sampleTerrainHeight`) and slope (`sampleTerrainGradient`) in $O(1)$ without loading gigabytes of heightmap textures on the backend.
- **Zero-Allocation Hot Paths**: Both `wire.ts` (`encodeServerSnapshotInto` into pre-allocated `496-byte` buffer) and `PlayerController.tsx` / `SuperCub50Vehicle.tsx` pre-allocate scratch `THREE.Vector3` / `Matrix4` instances outside `useFrame`.
- **Graceful Offline Fallback**: If the Colyseus server is unreachable, `multiplayerClient.ts` transitions cleanly to `offline-solo` mode while preserving full local gameplay and `localStorage` world memory fallback.

### Verified Structural Bottlenecks (Targeted by AI Studio Design)
1. **Single-Process Server State**: `activeCloudRooms` in `CloudHuntingRoom.ts` is an in-memory array; scaling beyond 1 container requires Colyseus Redis Presence/Driver.
2. **Monolithic UI & Landmark Files**: `DiegeticHUD.tsx` (`1,508` lines) and `HeroLandmarks.tsx` (`1,531` lines) concentrate too many responsibilities in single files, requiring strict file-lock serialization until modularized.
3. **Dev-Only QA Instrumentation**: `window.__DALAT_QA__` is disabled outside `import.meta.env.DEV`, preventing automated MCP inspection on staging previews unless gated behind a secure staging token.
4. **Missing CI/CD & Automated Regression Pipeline**: Zero `.github/workflows` exist today; all verification currently relies on manual CLI invocation.
