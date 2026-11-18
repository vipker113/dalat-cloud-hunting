# 06 — MCP Architecture (`dalat-game-ops-mcp`)
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Baseline Inspected:** [tools/dalat-game-qa-mcp/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/src/index.ts#L1-L320) & [apps/web/src/qa/qaBridge.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/qa/qaBridge.ts#L1-L157)

---

## 1. Audit of Existing Prototype vs. Studio Requirements

### What Exists Today (`tools/dalat-game-qa-mcp`)
The repository already contains a working prototype MCP server (`@dalat/game-qa-mcp`) using `@modelcontextprotocol/sdk` (`^1.0.4`), `puppeteer-core` (`^24.0.0`), and `zod` (`^3.24.1`) over `StdioServerTransport`, interfacing with `window.__DALAT_QA__` ([qaBridge.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/qa/qaBridge.ts#L1-L157)) and `window.__DALAT_DEBUG__` ([DaLatWorldRoot.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldRoot.tsx#L39-L48)).

### Five Limitations Found in the Existing Prototype
1. **Hardcoded macOS Chrome Path**: Line 13 of `tools/dalat-game-qa-mcp/src/index.ts` hardcodes `CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'`, which fails on Linux GitHub Actions runners.
2. **Dev-Only Instrumentation Gate**: `App.tsx` (lines `67–71`) only loads `qaBridge.ts` when `import.meta.env.DEV` is true, blinding the MCP server on staging or preview deployments.
3. **Missing Renderer & Scene Graph Telemetry**: `window.__DALAT_DEBUG__.renderer` (`THREE.WebGLRenderer`) is already attached to `window` in `DaLatWorldRoot.tsx`, but `qaBridge.ts` does not read `renderer.info.render` (`calls`, `triangles`, `lines`, `points`) or `renderer.info.memory` (`geometries`, `textures`).
4. **Missing Vehicle & Tandem Riding State**: `QaRuntimeState` (`qaBridge.ts` lines `9–46`) was written before the 2-seater Honda Super Cub 50 (`ridingScooterId`, `ridingRole`, `scooterSpeedKmh`, `scooterGear`, `scooters[]`) was added.
5. **No Permission Tier Enforcement**: All tools are currently exposed unconditionally without separating `read_only`, `test_execution`, `staging_write`, and `production_write`.

---

## 2. Target `dalat-game-ops-mcp` Architecture

```mermaid
flowchart LR
    subgraph Agents["AI Studio Agents"]
        Orch["Orchestrator / Analyst<br/>(TIER: read_only)"]
        QAAgent["QA / Perf / Dev Agents<br/>(TIER: test_execution / staging_write)"]
    end

    subgraph MCPServer["dalat-game-ops-mcp (Stdio MCP Server)"]
        RBAC["Permission Gate<br/>DALAT_MCP_PERMISSION_TIER"]
        Tools["10 Strongly-Typed Tools<br/>(Zod Input/Output Schemas)"]
    end

    subgraph RuntimeTargets["Game Runtime Data Sources"]
        Puppeteer["Headless WebGL2 Chrome (Puppeteer)<br/>window.__DALAT_QA__ + __DALAT_DEBUG__"]
        ColyseusREST["Colyseus HTTP API (:2567)<br/>/health, /api/channels, /api/metrics, /api/world-memory"]
        AssetFS["Filesystem & gltf-transform<br/>apps/web/public/models/*.glb"]
    end

    Orch --> RBAC
    QAAgent --> RBAC
    RBAC --> Tools
    Tools -->|"DOM & WebGL2 Eval"| Puppeteer
    Tools -->|"HTTP Fetch"| ColyseusREST
    Tools -->|"Static Binary Inspection"| AssetFS
```

### 2.1 Safe Runtime Instrumentation API (`window.__DALAT_QA__` v2)
To expose runtime state safely across local dev, CI, and staging without opening cheat vectors in production:
- **Activation Gate in `App.tsx`**:
  ```ts
  if (
    import.meta.env.DEV ||
    import.meta.env.VITE_ENABLE_QA_BRIDGE === 'true' ||
    new URLSearchParams(window.location.search).get('qa_token') === import.meta.env.VITE_QA_BRIDGE_TOKEN
  ) {
    import('./qa/qaBridge').then((m) => m.registerQaBridge());
  }
  ```
- **Read-Only vs. Mutating Methods**:
  - In `read_only` mode, `window.__DALAT_QA__` exposes only state getters (`getState()`, `getSceneMetrics()`, `getNetworkMetrics()`).
  - Mutating methods (`teleport()`, `setAtmospherePhase()`, `triggerNearestInteraction()`, `mountScooter()`, `driveScooterInput()`) check that `connectionStatus === 'offline-solo'` or the connected server room is flagged `isTestChannel: true` (`channelName.startsWith('QA-Test')`).

---

## 3. Four-Tier Permission Model

Configured via environment variable `DALAT_MCP_PERMISSION_TIER` in `.agents/plugins/dalat-studio-ops/mcp_config.json` (defaults to `read_only` unless explicitly elevated for test runners):

| Permission Tier | Allowed Operations | Blocked Operations | Default Assigned Agents |
| :--- | :--- | :--- | :--- |
| **`read_only`** | Query `/health`, `/api/channels`, `/api/world-memory`, inspect `.glb` assets on disk, read `window.__DALAT_QA__.getState()`, capture passive screenshots. | Teleporting on public rooms, spawning bot swarms, mutating world memory, modifying staging/prod state. | `dalat-orchestrator`, `dalat-game-designer`, `dalat-product-analyst` |
| **`test_execution`** | Everything in `read_only` + launch local/CI headless browser, run `run_game_scenario` on local `:5173`/`:2567` or isolated `QA-Test-*` channel, spawn local bot swarms (`<= 32` bots). | Writing to staging/production Supabase tables or public player channels. | `dalat-qa-engineer`, `dalat-perf-engineer`, `dalat-game-dev`, `dalat-env-artist`, `dalat-ux-designer`, `dalat-backend-eng` |
| **`staging_write`** | Everything in `test_execution` + run smoke playtests and seed test world memories against the **staging** environment (`staging.dalat-cloud-hunting`). | Any write, bot swarm, or state mutation against **production**. | `dalat-qa-engineer` (CI Staging Gate only) |
| **`production_write`** | **DISABLED BY DEFAULT (`DALAT_ALLOW_PROD_WRITE=false` hardcoded guard).** Cannot be enabled by any agent; requires manual human environment override + `.agents/hooks.json` approval. | Blocked by default in code and in `.agents/hooks.json`. | **None (Human Owner Emergency Only)** |

---

## 4. Complete Specification of the 10 MCP Tools

---

### Tool 1: `get_game_status`
- **Purpose**: Probe overall liveness of the web client (`:5173` / staging / prod URL), Colyseus server (`:2567/health`), active world clock, and browser console/page health.
- **Permission Level**: `read_only`
- **Data Source**: `GET <serverUrl>/health` + `window.__DALAT_QA__.getState()`
- **Requires New Game Instrumentation API?**: No (uses existing `/health` and `qaBridge.ts`).
- **Input Schema (Zod)**:
  ```ts
  z.object({
    webUrl: z.string().url().default('http://localhost:5173'),
    serverUrl: z.string().url().default('http://localhost:2567'),
    ensureBrowserLaunched: z.boolean().default(true)
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    serverReachable: z.boolean(),
    serverUptimeSec: z.number().nullable(),
    webReachable: z.boolean(),
    webglContextAlive: z.boolean(),
    isTitleCardVisible: z.boolean(),
    connectionStatus: z.enum(['connecting', 'connected', 'reconnecting', 'offline-solo']),
    atmospherePhase: z.string(),
    worldClockSec: z.number(),
    consoleErrorCount: z.number(),
    pageErrorCount: z.number(),
    recentErrors: z.array(z.string())
  })
  ```
- **Failure Handling**: Never throws on unreachable server/client; returns `serverReachable: false` or `webReachable: false` with diagnostic error string so agents can distinguish server crash from WebGL context loss.

---

### Tool 2: `get_scene_snapshot`
- **Purpose**: Inspect the live Three.js scene graph, active terrain tiles (`4×4` grid), BVH collider readiness (`floorCollider`, `obstacleCollider`), lighting/fog uniforms, and visible landmarks.
- **Permission Level**: `read_only`
- **Data Source**: `window.__DALAT_DEBUG__.scene` + `window.__DALAT_DEBUG__.renderer` + `colliderRegistry`
- **Requires New Game Instrumentation API?**: Yes — lightweight extension to `qaBridge.ts` reading `window.__DALAT_DEBUG__.scene` and `colliderRegistry`.
- **Input Schema (Zod)**:
  ```ts
  z.object({
    includeLandmarkDistances: z.boolean().default(true)
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    totalSceneObjects: z.number(),
    meshCount: z.number(),
    instancedMeshCount: z.number(),
    activePointLights: z.number(),
    bvhColliders: z.object({
      floorReady: z.boolean(),
      obstacleReady: z.boolean()
    }),
    atmosphere: z.object({
      phase: z.string(),
      cycleTimeSec: z.number(),
      cloudTopY: z.number(),
      sunElevation: z.number(),
      searchlightEnabled: z.boolean()
    }),
    landmarks: z.array(z.object({
      id: z.string(),
      name: z.string(),
      distanceMeters: z.number(),
      visited: z.boolean()
    }))
  })
  ```
- **Failure Handling**: If `window.__DALAT_DEBUG__.scene` is not yet mounted (still on loading screen), waits up to `3,000ms` with `250ms` polling before returning `SCENE_NOT_MOUNTED`.

---

### Tool 3: `get_player_state`
- **Purpose**: Retrieve full local player pose, movement velocity, ground/water contact, active cozy activity, and 2-seater Honda Super Cub 50 driving/passenger state.
- **Permission Level**: `read_only`
- **Data Source**: `window.__DALAT_QA__.getState()` + `useGameStore.getState()` + `netBridge.scooters`
- **Requires New Game Instrumentation API?**: Minor extension to `qaBridge.ts` to include `ridingScooterId`, `ridingRole`, `scooterSpeedKmh`, `scooterGear`, and `isAirborne`.
- **Input Schema (Zod)**: `z.object({})`
- **Output Schema**:
  ```ts
  z.object({
    position: z.object({ x: z.number(), y: z.number(), z: z.number(), elevationMeters: z.number() }),
    terrainHeightAtPlayer: z.number(),
    heightAboveGround: z.number(),
    cameraAngles: z.object({ yaw: z.number(), pitch: z.number(), distance: z.number() }),
    movementMode: z.enum(['foot', 'scooter_driver', 'scooter_passenger', 'sitting_bench']),
    activeActivity: z.enum(['idle', 'sitting', 'sipping_coffee', 'playing_guitar', 'hanging_wish', 'taking_photo', 'riding_scooter']),
    activeBenchId: z.string().nullable(),
    scooterState: z.object({
      ridingScooterId: z.string().nullable(),
      ridingRole: z.enum(['driver', 'passenger']).nullable(),
      speedKmh: z.number(),
      gear: z.number(),
      headlightOn: z.boolean()
    }),
    visitedLandmarks: z.array(z.string()),
    collectedOrbCount: z.number()
  })
  ```
- **Failure Handling**: Returns structured error code `QA_BRIDGE_UNAVAILABLE` if invoked against a build without `__DALAT_QA__`.

---

### Tool 4: `get_performance_metrics`
- **Purpose**: Sample real-time WebGL2 rendering performance, frame-time percentiles, jank spikes (`dt > 50ms`), GPU draw calls/triangles, and JS heap memory.
- **Permission Level**: `read_only`
- **Data Source**: `useGameStore.getState().perfMetrics` + `useGameStore.getState().uxMetrics` + `window.__DALAT_DEBUG__.renderer.info` + `performance.memory`
- **Requires New Game Instrumentation API?**: Yes — add `getRendererInfo()` on `qaBridge.ts` reading `window.__DALAT_DEBUG__.renderer.info`.
- **Input Schema (Zod)**:
  ```ts
  z.object({
    sampleWindowMs: z.number().min(200).max(10000).default(2000)
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    avgFps: z.number(),
    minFps: z.number(),
    p95FrameTimeMs: z.number(),
    frameJankCount: z.number(),
    qualityTier: z.enum(['high', 'medium', 'mobile']),
    renderer: z.object({
      drawCalls: z.number(),
      triangles: z.number(),
      geometries: z.number(),
      textures: z.number(),
      programs: z.number()
    }),
    memory: z.object({
      jsHeapUsedMb: z.number().nullable(),
      jsHeapTotalMb: z.number().nullable()
    })
  })
  ```
- **Failure Handling**: Gracefully sets `jsHeapUsedMb: null` on browsers that do not expose non-standard `performance.memory`.

---

### Tool 5: `get_asset_report`
- **Purpose**: Audit all `.glb` 3D models and static assets in `apps/web/public/models/` alongside runtime network resource loading timings (`performance.getEntriesByType('resource')`).
- **Permission Level**: `read_only`
- **Data Source**: Filesystem (`apps/web/public/models/**/*.glb`) + `@gltf-transform/core` `NodeIO` + Browser Resource Timing API.
- **Requires New Game Instrumentation API?**: No.
- **Input Schema (Zod)**:
  ```ts
  z.object({
    checkRuntimeLoadTimings: z.boolean().default(true)
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    totalGlbCount: z.number(),
    totalSizeBytes: z.number(),
    withinBudget: z.boolean(),
    assets: z.array(z.object({
      relativePath: z.string(),
      sizeBytes: z.number(),
      sizeKb: z.number(),
      meshCount: z.number(),
      vertexCount: z.number(),
      triangleCount: z.number(),
      meshoptCompressed: z.boolean(),
      loadDurationMs: z.number().nullable(),
      budgetStatus: z.enum(['ok', 'warning', 'over_budget'])
    }))
  })
  ```
- **Failure Handling**: Flags corrupt or missing `.glb` files with `budgetStatus: 'over_budget'` and detailed parser error message.

---

### Tool 6: `get_interaction_state`
- **Purpose**: Inspect the proximity interaction resolver (`computeNearestInteraction`), nearby benches, nearby scooters (`driverName`, `passengerName`, distance), and active UI modals (`isPhotoMode`, `isWishModalOpen`, `isWorldMapOpen`, `isChannelModalOpen`).
- **Permission Level**: `read_only`
- **Data Source**: `window.__DALAT_QA__.getState()` + `netBridge.scooters` + `netBridge.occupiedBenches`
- **Requires New Game Instrumentation API?**: Minor extension to `qaBridge.ts` to serialize `netBridge.scooters` and modal flags.
- **Input Schema (Zod)**: `z.object({})`
- **Output Schema**:
  ```ts
  z.object({
    nearestInteraction: z.object({
      kind: z.string(),
      targetId: z.string(),
      label: z.string(),
      sublabel: z.string(),
      actionKey: z.string(),
      distance: z.number()
    }).nullable(),
    modals: z.object({
      isPhotoMode: z.boolean(),
      isWishModalOpen: z.boolean(),
      isWorldMapOpen: z.boolean(),
      isChannelModalOpen: z.boolean()
    }),
    scooters: z.array(z.object({
      id: z.string(),
      label: z.string(),
      x: z.number(),
      y: z.number(),
      z: z.number(),
      speed: z.number(),
      driverSessionId: z.string(),
      driverName: z.string(),
      passengerSessionId: z.string(),
      passengerName: z.string(),
      distanceToLocalPlayer: z.number()
    })),
    occupiedBenchIds: z.array(z.string())
  })
  ```
- **Failure Handling**: Returns empty arrays if disconnected or before initial schema sync.

---

### Tool 7: `get_multiplayer_rooms`
- **Purpose**: Query the authoritative Colyseus server for all active `CloudHuntingRoom` instances, human vs. NPC bot counts, room capacity, and persistent world memory counts.
- **Permission Level**: `read_only`
- **Data Source**: `GET <serverUrl>/api/channels` + `GET <serverUrl>/api/world-memory` + proposed `GET <serverUrl>/api/metrics`
- **Requires New Game Instrumentation API?**: Uses existing `/api/channels` and `/api/world-memory`; enriched when `/api/metrics` is added in Phase 2.
- **Input Schema (Zod)**:
  ```ts
  z.object({
    serverUrl: z.string().url().default('http://localhost:2567')
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    activeRoomCount: z.number(),
    totalHumanPlayers: z.number(),
    totalAmbientBots: z.number(),
    rooms: z.array(z.object({
      roomId: z.string(),
      channelName: z.string(),
      clients: z.number(),
      maxClients: z.number(),
      atmospherePhase: z.string()
    })),
    worldMemory: z.object({
      polaroidCount: z.number(),
      windChimeCount: z.number()
    })
  })
  ```
- **Failure Handling**: Timeout after `3,000ms` via `AbortSignal.timeout(3000)` with clean `SERVER_TIMEOUT` response.

---

### Tool 8: `get_network_metrics`
- **Purpose**: Measure client-server WebSocket round-trip time (RTT), binary `OP_SERVER_SNAPSHOT` receive cadence (`packets/sec`, `bytes/sec`), near/far AOI peer counts, Hermite interpolation buffer health, and server `pose_correct` rubber-band counters.
- **Permission Level**: `read_only`
- **Data Source**: Client `multiplayerClient.ts` / `netBridge.ts` counters + Server `/api/metrics`.
- **Requires New Game Instrumentation API?**: Yes — add lightweight packet/byte counters and `ping`/`pong` RTT probe in `multiplayerClient.ts` (~25 lines).
- **Input Schema (Zod)**:
  ```ts
  z.object({
    measureWindowMs: z.number().min(500).max(5000).default(1500)
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    connectionStatus: z.string(),
    channelName: z.string(),
    rttMs: z.number().nullable(),
    snapshotHz: z.number(),
    inboundBytesPerSec: z.number(),
    outboundBytesPerSec: z.number(),
    nearPeersCount: z.number(),
    farBeaconsCount: z.number(),
    poseCorrectionsReceived: z.number(),
    reconnectAttempts: z.number()
  })
  ```
- **Failure Handling**: In `offline-solo` mode, returns `rttMs: null`, `snapshotHz: 0`, and `connectionStatus: 'offline-solo'`.

---

### Tool 9: `run_game_scenario`
- **Purpose**: Execute a deterministic, multi-step automated gameplay scenario (teleporting, driving a Super Cub 50 at 60 km/h over a crest jump, riding tandem with a bot, brewing coffee, testing mobile 2-finger touch, or spawning a bot swarm) and return structured assertions.
- **Permission Level**: `test_execution` (or `staging_write` when targeting staging `QA-Test-*` room). **Blocked in `read_only` and on production.**
- **Data Source**: Puppeteer page orchestration + `window.__DALAT_QA__` + `botSwarm.ts`.
- **Requires New Game Instrumentation API?**: Yes — adds `mountScooter()`, `driveScooterForMs()`, and `simulateMultiTouch()` helpers to `qaBridge.ts`.
- **Input Schema (Zod)**:
  ```ts
  z.object({
    scenario: z.enum([
      'onboarding_and_movement',
      'all_landmarks_tour',
      'scooter_summon_and_60kmh_jump',
      'scooter_tandem_passenger_photo',
      'cozy_activities_full_loop',
      'mobile_multitouch_2finger',
      'multiplayer_bot_swarm_stress'
    ]),
    viewport: z.object({
      width: z.number().default(1440),
      height: z.number().default(900),
      isMobile: z.boolean().default(false)
    }).optional(),
    botCount: z.number().min(0).max(30).default(0)
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    scenario: z.string(),
    passed: z.boolean(),
    durationMs: z.number(),
    assertions: z.array(z.object({
      name: z.string(),
      passed: z.boolean(),
      expected: z.string(),
      actual: z.string()
    })),
    metricsSummary: z.object({
      minFps: z.number(),
      avgFps: z.number(),
      consoleErrors: z.array(z.string()),
      pageErrors: z.array(z.string())
    }),
    screenshots: z.array(z.string())
  })
  ```
- **Failure Handling**: Always cleans up spawned bot swarm child processes in a `finally` block and captures a failure screenshot (`test-results/fail-<scenario>-<timestamp>.png`) on any failed assertion.

---

### Tool 10: `capture_game_snapshot`
- **Purpose**: Capture a high-resolution PNG screenshot paired with a synchronized JSON telemetry sidecar (`playerState`, `sceneSnapshot`, `perfMetrics`, `viewport`) for visual regression review and PR artifacts.
- **Permission Level**: `read_only` (when capturing current view without teleporting) / `test_execution` (when specifying `teleportTo` or `atmospherePhase`).
- **Data Source**: Puppeteer `page.screenshot()` + `window.__DALAT_QA__.getState()`.
- **Requires New Game Instrumentation API?**: No.
- **Input Schema (Zod)**:
  ```ts
  z.object({
    label: z.string().regex(/^[a-zA-Z0-9_-]+$/),
    viewport: z.object({
      width: z.number().default(1440),
      height: z.number().default(900)
    }).optional(),
    teleportTo: z.object({
      x: z.number(),
      z: z.number(),
      lookAtX: z.number().optional(),
      lookAtZ: z.number().optional()
    }).optional(),
    atmospherePhase: z.enum([
      'predawn_mist',
      'pink_horizon',
      'golden_cloud_sea',
      'clear_highland_morning',
      'evening_lantern_fog',
      'starry_pine_night'
    ]).optional()
  })
  ```
- **Output Schema**:
  ```ts
  z.object({
    imagePath: z.string(),
    sidecarJsonPath: z.string(),
    viewport: z.object({ width: z.number(), height: z.number() }),
    fpsAtCapture: z.number(),
    drawCallsAtCapture: z.number(),
    playerPosition: z.object({ x: z.number(), y: z.number(), z: z.number() })
  })
  ```
- **Failure Handling**: Validates `label` against path-traversal characters and waits 2 animation frames (`requestAnimationFrame`) after any resize/teleport so the post-processing composer (`CinematicPostProcessing.tsx`) renders a clean, non-blurred frame.

---

## 5. Cross-Platform Chrome Discovery (Fixing macOS Hardcode)

In `tools/dalat-game-qa-mcp/src/index.ts`, replace the hardcoded macOS Chrome string with an OS-aware resolver that works identically on macOS developer machines and Ubuntu GitHub Actions runners:

```ts
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium'
].filter(Boolean) as string[];
```
This ensures zero-config execution across local macOS sessions and Linux CI containers.
