# 14 — Performance Benchmark Methodology & Production Observability Specification
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Phase:** Phase 2 — Checkpoint 2C Hardening & Observability Design  
**Status:** Benchmark Methodology Active in `dalat-game-ops-mcp`; Production Observability Interface is **Design-Only** (Scheduled for Checkpoint 2D)

---

## 1. Performance Benchmark Reliability & Methodology

To ensure that performance measurements collected by `dalat-game-ops-mcp` (`get_performance_metrics` and `run_game_scenario` with `benchmark_fixed_dawn_bridge`) are scientifically repeatable and never fabricated, all sampling follows this specification.

### 1.1 FPS Sampling & Frame-Time Measurement Methodology
Implemented in [apps/web/src/qa/qaBridge.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/qa/qaBridge.ts#L481-L516) (`measureFps`) and exposed via [tools/dalat-game-qa-mcp/src/opsTools.ts](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/src/opsTools.ts):

1. **Monotonic Frame-Delta Collection**:
   - Uses `requestAnimationFrame(sample)` paired with high-resolution `performance.now()` timestamps (`dt = now - last` in milliseconds).
   - Filters out non-render intervals (`dt <= 0` synchronous callbacks or `dt >= 250ms` browser tab-suspension pauses) so OS window switches do not corrupt frame-time statistics, while separately tracking long frames (`dt > 50ms`) in `uxMetrics.frameJankCount`.
2. **Average FPS (`fpsAvg`) Calculation**:
   $$\text{avgDt} = \frac{1}{N}\sum_{i=1}^{N} \Delta t_i, \quad \text{fpsAvg} = \text{round}_{0.1}\left(\frac{1000}{\max(1, \text{avgDt})}\right)$$
3. **95th Percentile Frame Time (`frameTimeMsP95`) & `fpsP95` Calculation**:
   - Frame deltas are sorted in ascending order: $D_{\text{sorted}} = [\Delta t_{(1)} \le \Delta t_{(2)} \le \dots \le \Delta t_{(N)}]$.
   - The 95th percentile slow frame delta is selected at index $k = \min(N - 1, \lfloor 0.95 \cdot N \rfloor)$:
     $$\text{frameTimeMsP95} = \text{round}_{0.01}(D_{\text{sorted}}[k]), \quad \text{fpsP95} = \text{round}_{0.1}\left(\frac{1000}{\max(1, D_{\text{sorted}}[k])}\right)$$
   - Minimum FPS (`fpsMin`) is derived from the worst frame delta $D_{\text{sorted}}[N - 1]$.
4. **Synchronous WebGL Renderer Counters**:
   - At the completion of the sampling window, `readRendererMetrics()` reads live Three.js `WebGLRenderer.info` and `sceneRenderStats`:
     - `drawCalls` (`info.render.calls`)
     - `triangles` (`info.render.triangles`)
     - `geometries` (`info.memory.geometries`)
     - `textures` (`info.memory.textures`)
     - `jsHeapUsedMB` (`performance.memory.usedJSHeapSize / 1048576` when exposed by Chromium V8; explicitly `null` and listed in `unavailableFields` when unsupported).

### 1.2 Sampling Duration & Warm-Up Requirements
- **Allowed Sampling Window**: `200ms` minimum to `10,000ms` maximum (`1,000ms` default for interactive probes; `1,500ms` for automated repeatable benchmark runs).
- **Mandatory Warm-Up Window (`>= 500ms` / `~30 frames`)**:
  - Before recording `frameDeltas` in a benchmark scenario, the client MUST render for at least `500ms` after any viewport resize, quality tier switch, landmark teleport, or atmosphere override.
  - This warm-up eliminates one-time GPU shader compilation spikes (`CloudRaymarchPass`, `AtmosphericPostPass`), `MeshBVH` spatial cache cold starts, and camera spring transitions.

### 1.3 Browser & Hardware Limitations (Honest Disclosure)
1. **GPU Backend Variance (`Metal` vs. `SwiftShader`)**:
   - On macOS with Apple Silicon (`--use-gl=angle --use-angle=metal`), headless Chromium uses hardware-accelerated Metal and achieves `50–60 FPS`.
   - On headless Linux CI containers without a physical GPU (`--use-angle=swiftshader`), CPU software rasterization of volumetric cloud raymarching yields lower FPS (`15–35 FPS`).
   - **Rule**: Cross-run regression comparisons must compare runs from the same GPU backend, whereas `renderer.drawCalls`, `renderer.triangles`, and `renderer.geometries` are hardware-independent and deterministic across all platforms.
2. **Vsync Frame Cap**:
   - Headless Chromium caps `requestAnimationFrame` at `60 Hz` (`16.67ms`). Improvements to a scene already running at `60 FPS` are observed through `frameTimeMsP95`, `drawCalls`, and `triangles` rather than `fpsAvg > 60`.
3. **Non-Standard `performance.memory`**:
   - `performance.memory` is a Chromium-only API and may return `undefined` depending on browser flags. When absent, `memory.jsHeapUsedMB` is reported as `null` and `'memory.jsHeapUsedMB'` is added to `unavailableFields`.

### 1.4 Repeatable Benchmark Scenario (`benchmark_fixed_dawn_bridge`)
Implemented as a dedicated scenario in `run_game_scenario` (`opsTools.ts`):
- **Fixed Viewport**: `1280 × 720`
- **Fixed Quality Tier**: `'medium'` (locked via `setQualityTier('medium', false)` so the Adaptive Quality Governor cannot auto-switch tiers during measurement)
- **Fixed Game State**:
  - Player entered world (`hasEnteredWorld = true`)
  - Teleported to `cau-go-san-may` (`Cầu Gỗ Săn Mây`)
  - Atmosphere locked to `gameHour = 5.75` (`05:45`), `weather = 'golden_cloud_sea'`
- **Warm-Up**: `500ms` post-teleport settle delay
- **Sampling Window**: Two consecutive `800ms` measurement passes (`pass1`, `pass2`) to verify intra-run repeatability:
  - Asserts `samples > 10` on both passes
  - Asserts deterministic scene geometry (`pass1.geometries === pass2.geometries`, `Math.abs(pass1.drawCalls - pass2.drawCalls) <= 3`)
  - Restores default `1440 × 900` viewport and `'high'` quality tier on completion.

---

## 2. Production & Staging Observability Interface (Design Only)

> [!IMPORTANT]
> **Security Rule**: The development QA bridge (`window.__DALAT_QA__` in [App.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/App.tsx#L14-L16)) is compiled **exclusively** for local development (`if (import.meta.env.DEV)`). It must **NEVER** be exposed in production client bundles because it contains mutating hooks (`teleportPlayer`, `triggerInteraction`, `setWorldAtmosphere`).

### 2.1 Architecture for Staging & Production Observability (Target for Checkpoint 2D)

Instead of exposing browser-side `window.__DALAT_QA__` in production, staging and production observability is provided through a dedicated, server-side **Read-Only Observability Interface** on `@dalat/server`:

```mermaid
flowchart LR
    Client["Production Web Client (@dalat/web)<br/>window.__DALAT_QA__ = undefined<br/>Flushes sanitized POST /api/telemetry"]
    Server["Colyseus Server (@dalat/server)<br/>Validates, Rate-Limits & Aggregates"]
    Metrics["GET /api/metrics<br/>Read-Only • Bearer Token Auth • Environment-Scoped"]
    MCP["dalat-game-ops-mcp (read_only)<br/>Reads /health, /api/channels & /api/metrics"]

    Client -->|"POST /api/telemetry (<= 8 KB, Rate-Limited)"| Server
    Server --> Metrics
    MCP -->|"Authorization: Bearer <OBSERVABILITY_TOKEN>"| Metrics
```

### 2.2 Five Mandatory Security Properties of the Observability Interface

1. **Strictly Read-Only**:
   - The observability read endpoint (`GET /api/metrics`) accepts only `GET` requests and has zero code paths capable of mutating room state, teleporting players, changing weather, or modifying `world_memory.json`.
2. **Authenticated (`Authorization: Bearer <DALAT_METRICS_READ_TOKEN>`)**:
   - In `staging` and `production` (`NODE_ENV === 'production'` or `DALAT_ENV !== 'development'`), `GET /api/metrics` requires an `Authorization: Bearer <token>` header verified via constant-time comparison (`crypto.timingSafeEqual`). Unauthenticated requests receive `401 Unauthorized`.
3. **Environment-Scoped**:
   - Every response includes `environment: 'development' | 'staging' | 'production'`, and tokens are scoped per environment (`DALAT_STAGING_METRICS_TOKEN` !== `DALAT_PROD_METRICS_TOKEN`). Staging credentials can never authenticate against production.
4. **Limited to Approved Aggregated Telemetry (Zero PII / Zero Secrets)**:
   - Exposes only aggregated operational counters and histograms:
     - Server uptime, process memory (`rssMB`, `heapUsedMB`), active room count, human CCU, ambient bot count.
     - Rolling client performance aggregates (`fpsAvg`, `frameTimeP95Ms`, `drawCallsAvg`, `qualityTierDistribution`).
     - Aggregated UX funnel counters (`worldEntries`, `scooterRides`, `coffeeBrews`, `polaroidsPinned`, `windChimesAdded`, `clientErrors`).
   - Never exposes player IP addresses, session tokens, `leaveSecret` values, or raw chat messages.
5. **Separated from Debug & Gameplay Mutation Tools**:
   - `dalat-game-ops-mcp` enforces `isProductionTargetUrl(url)` in `permissions.ts`, blocking all mutating tools (`run_game_scenario`, `teleport_player`, `trigger_interaction`, `set_world_atmosphere`, and mutating `capture_game_snapshot`) whenever a target URL points to staging or production under default tiers.
