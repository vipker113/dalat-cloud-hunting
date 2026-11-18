# 09 — Monitoring, Game Telemetry & Benchmark Baselines
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Current Baseline Inspected:** [gameStore.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/store/gameStore.ts#L78-L91), [DaLatWorldRoot.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldRoot.tsx#L49-L103), [apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L39-L64)

---

## 1. Audit of Currently Available vs. Missing Telemetry

### 1.1 What Exists in Code Today
1. **In-Memory Client `perfMetrics` ([gameStore.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/store/gameStore.ts#L78-L82))**:
   - Tracks `fps`, `frameTimeMs`, and `adaptiveDpr` updated once per second inside `DaLatWorldRoot.tsx`.
2. **In-Memory Client `uxMetrics` ([gameStore.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/store/gameStore.ts#L84-L91))**:
   - Tracks `sessionStartMs`, `firstMoveMs` (onboarding movement latency), `firstInteractionMs` (Time-To-First-Interaction / TTFI), `interactionsCompleted`, `landmarksVisitedCount`, and `frameJankCount` (`dt > 50ms`).
3. **Server Liveness & Occupancy Endpoints ([apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L39-L64))**:
   - `GET /health` returns `{ status: 'ok', service: 'dalat-cloud-hunting-server', uptimeSec }`.
   - `GET /api/channels` returns active room IDs, channel names, client counts, and `atmospherePhase`.
   - `GET /api/world-memory` returns saved Polaroids (`<= 24`) and Wind Chimes (`<= 30`).

### 1.2 Critical Telemetry Gaps to Close
- **Client metrics are ephemeral**: `perfMetrics` and `uxMetrics` vanish when the tab closes; they are never flushed to the server.
- **Missing GPU & Asset Counters**: `gl.info.render.calls` (draw calls), `gl.info.render.triangles`, `gl.info.memory` (geometries/textures), and `.glb` load durations (`performance.getEntriesByType('resource')`) are not recorded.
- **Missing Network & Sync Telemetry**: Client RTT (`ms`), `OP_SERVER_SNAPSHOT` receive rate (`Hz`), reconnection count, and server `pose_correct` (anti-cheat / rubber-band triggers) are not tracked.
- **Missing Runtime Error Capture**: `window.onerror`, `unhandledrejection`, `webglcontextlost`, and GLTF loader failures are logged only to the local browser console.

---

## 2. Target Telemetry Architecture (Zero-Cost / Self-Contained Stack)

In accordance with the strict studio rule to *"prefer extending existing infrastructure over introducing unnecessary tools"* and minimize SaaS cost, telemetry is built directly onto the existing **Bun Colyseus Server (`apps/server`) + Ring-Buffered JSON / Supabase REST (`persistence.ts`)** stack:

```mermaid
flowchart LR
    subgraph WebClient["@dalat/web (Browser Client)"]
        PerfCollector["DaLatWorldRoot.tsx + gameStore.ts<br/>FPS, P95 FrameTime, Jank, DrawCalls, Triangles"]
        UXCollector["PlayerController.tsx + interactions.ts<br/>TTFI, Landmarks, Scooter Rides, Activities"]
        NetCollector["multiplayerClient.ts<br/>RTT, Snapshot Hz, Reconnects, PoseCorrects"]
        ErrCollector["App.tsx Error Boundary<br/>window.onerror, unhandledrejection, WebGL Lost"]
        Beacon["Telemetry Flush (Every 60s + visibilitychange)<br/>navigator.sendBeacon('/api/telemetry')"]
    end

    subgraph ColyseusServer["@dalat/server (:2567)"]
        Ingest["POST /api/telemetry<br/>(Zod Validated, Rate-Limited)"]
        MetricsAPI["GET /api/metrics<br/>Rolling 24h Histograms & Room Health"]
        Persist["persistence.ts<br/>telemetry_summary.json + Optional Supabase Table"]
    end

    subgraph StudioAgents["AI Studio Consumers"]
        Analyst["Product Analyst + Performance Engineer<br/>(Daily Health & Funnel Scans)"]
    end

    PerfCollector & UXCollector & NetCollector & ErrCollector --> Beacon
    Beacon -->|"POST JSON (<= 4 KB)"| Ingest
    Ingest --> Persist
    Ingest --> MetricsAPI
    MetricsAPI -->|"dalat-game-ops-mcp"| Analyst
```

---

## 3. Comprehensive Telemetry Specification (4 Pillars)

### Pillar 1: Game Performance Telemetry
| Metric Name | Unit | Collection Method in `@dalat/web` | Healthy SLA Target | Alert / Regression Threshold |
| :--- | :--- | :--- | :--- | :--- |
| `fps_avg` | `FPS` | Rolling 60s average in `DaLatWorldRoot.tsx` | `>= 55` (Desktop) / `>= 30` (Mobile) | `< 45` (Desktop) / `< 25` (Mobile) |
| `frame_time_p95_ms` | `ms` | Sorted 120-frame ring buffer (`95th` percentile of `dt * 1000`) | `<= 22.0 ms` | `> 33.3 ms` (`< 30 FPS` P95) |
| `long_frames_count` | `count/min` | Existing `uxMetrics.frameJankCount` (`dt > 50ms` after 6s warmup) | `<= 3 / min` | `> 12 / min` |
| `gpu_draw_calls` | `calls/frame` | `window.__DALAT_DEBUG__.renderer.info.render.calls` | `<= 160` (`high` tier) | `> 200` |
| `gpu_triangles` | `tris/frame` | `window.__DALAT_DEBUG__.renderer.info.render.triangles` | `<= 320,000` | `> 450,000` |
| `js_heap_used_mb` | `MB` | `performance.memory.usedJSHeapSize / 1048576` | `<= 180 MB` | `> 300 MB` or `> +15 MB/5min` |
| `asset_load_p95_ms` | `ms` | `performance.getEntriesByType('resource')` filtered for `.glb` | `<= 1,200 ms` | `> 3,000 ms` |
| `quality_downgrades` | `rate (%)` | `%` of sessions downgraded by Adaptive Quality Governor | `< 15%` on Desktop | `> 35%` on Desktop |

### Pillar 2: Multiplayer & Network Telemetry
| Metric Name | Unit | Collection Method (`@dalat/server` + `multiplayerClient.ts`) | Healthy SLA Target | Alert / Regression Threshold |
| :--- | :--- | :--- | :--- | :--- |
| `active_rooms` | `count` | `activeCloudRooms.length` in `CloudHuntingRoom.ts` | `1..10` | `0` when server is live |
| `concurrent_players` | `CCU` | Sum of human `clients.length` across all rooms | Tracked continuously | `> 28 / room` (near 32 cap) |
| `ws_rtt_p95_ms` | `ms` | Client `ping` (`t0`) → Server `pong` (`t1 - t0`) every `10s` | `<= 120 ms` (SEA region) | `> 250 ms` |
| `snapshot_receive_hz` | `Hz` | Count of `OP_SERVER_SNAPSHOT` (`0x02`) packets / sec | `11.0 .. 12.2 Hz` | `< 8.5 Hz` |
| `reconnection_rate` | `reconnects/hr` | Abnormal WS close (`code !== 1000`) triggering `reconnectTimer` | `< 2%` of sessions | `> 8%` of sessions |
| `sync_pose_corrections`| `events/min` | Server `client.send('pose_correct')` counter in `CloudHuntingRoom.ts` | `< 0.5 / min / player` | `> 3.0 / min / player` (indicates physics/server speed mismatch!) |
| `room_sim_tick_p95_ms` | `ms` | `performance.now()` around `stepSimulation(dt)` in `CloudHuntingRoom.ts` | `<= 2.5 ms` (at 50ms budget) | `> 8.0 ms` |

### Pillar 3: Player Experience (UX) & Funnel Telemetry
| Metric Name | Unit | Collection Method in `gameStore.ts` | Healthy Target | Actionable Signal |
| :--- | :--- | :--- | :--- | :--- |
| `onboarding_title_to_move_ms` | `ms` | `uxMetrics.firstMoveMs - uxMetrics.sessionStartMs` | `<= 8,000 ms` (`> 85%` completion) | High drop-off means title card or controls hint is confusing |
| `ttfi_ms` (First Interaction) | `ms` | `uxMetrics.firstInteractionMs - uxMetrics.sessionStartMs` | `<= 45,000 ms` | Players cannot find benches, scooters, or landmarks |
| `session_duration_sec` | `sec` | `(sessionEndMs - sessionStartMs) / 1000` on beacon flush | `>= 180 sec` median | Core metric for cozy world engagement |
| `interaction_failure_rate` | `%` | Failed `bench_sit` / `scooter_mount` (already occupied or out of range) | `< 5%` | Need more scooters or clearer occupied badges |
| `activity_completion_counts` | `map` | Counts per activity: `sitting`, `sipping_coffee`, `playing_guitar`, `hanging_wish`, `taking_photo`, `scooter_driver`, `scooter_passenger`, `orb_collected` | Balanced distribution | Identifies under-discovered landmarks or activities |
| `d1_return_visitor_rate` | `%` | Anonymous `localStorage` UUID (`dalat_anon_cohort_id`, zero PII) | `>= 20%` | Tracks cohort retention across releases |

### Pillar 4: Technical Health Telemetry
| Metric Name | Unit | Collection Method | Healthy SLA Target | Alert Threshold |
| :--- | :--- | :--- | :--- | :--- |
| `client_runtime_exceptions` | `count` | `window.addEventListener('error')` + `'unhandledrejection'` | `0` | `>= 1` recurring stack trace |
| `webgl_context_lost_count` | `count` | Canvas `webglcontextlost` listener in `App.tsx` (line 127) | `0` | `>= 1` (indicates GPU shader/VRAM exhaustion) |
| `asset_load_failures` | `count` | Three.js `DefaultLoadingManager.onError` | `0` | `>= 1` missing/404 `.glb` |
| `api_5xx_errors` | `count` | Express error middleware in `apps/server/src/index.ts` | `0` | `>= 1` |

---

## 4. Standardized Benchmark Scenarios & Baseline Comparison Rules

To prevent gradual performance erosion ("death by a thousand cuts"), the **Performance Engineer (`dalat-perf-engineer`)** and **CI Pipeline** run 4 deterministic benchmark scenarios via `dalat-game-ops-mcp`:

| Scenario ID | Exact Configuration & Path | Baseline Targets (`high` tier / CI SwiftShader in parens) | Regression Block Rule |
| :--- | :--- | :--- | :--- |
| **`BM-01: Dawn Cloud Bridge Overlook`** | Pos `(0, y, 12)`, LookAt `(0, y, -30)`, Phase `golden_cloud_sea`, `1440×900`, `10s` sample | `FPS >= 58` (`>= 36` CI), `DrawCalls <= 145`, `Triangles <= 280k` | Block PR if `p95FrameTimeMs` increases `> +12%` or `DrawCalls > +10` vs. `main`. |
| **`BM-02: Super Cub 50 60 km/h Ridge Descent & Jump`** | Mount `scooter_bridge`, throttle `W + Shift` along Cầu Đất → Túi Mơ To spline for `12s` | `FPS >= 55` (`>= 34` CI), `frameJankCount === 0`, `pose_correct === 0`, `maxRoll <= 0.38 rad` | Block PR on any `frameJankCount > 2`, any `pose_correct > 0`, or camera underground clip (`camera.y < terrainY + 0.35`). |
| **`BM-03: 25-Player Multiplayer Crowd at Bridge`** | Spawn `25` `botSwarm.ts` bots around `(0, 0)`, local player orbits `360°` over `15s` | `FPS >= 50` (`>= 30` CI), Server `simTickP95 <= 3.0ms`, `inboundBytesPerSec <= 3.6 KB/s` | Block PR if `inboundBytesPerSec > 4.5 KB/s` or `simTickP95 > 5.0ms`. |
| **`BM-04: Mobile 390×844 & 320×568 Multi-Touch Stress`** | Viewport `320×568` (`isMobile: true`), quality `mobile`, simultaneous 2-finger joystick + look drag | `FPS >= 45` (`>= 30` CI), `DrawCalls <= 110`, `hudOverlaps === 0`, `viewportOverflow === 0` | Block PR on `hudOverlaps > 0` or stuck touch identifiers. |
