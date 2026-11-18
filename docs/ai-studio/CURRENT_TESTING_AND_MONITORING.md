# CURRENT TESTING AND MONITORING
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Type:** Section 5 Current QA & Telemetry Baseline  
**Canonical Detailed References:** [06-MCP-ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/06-MCP-ARCHITECTURE.md), [09-MONITORING-AND-TELEMETRY.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/09-MONITORING-AND-TELEMETRY.md)

---

## 1. Existing Quality Assurance & Testing Inventory

| Test / Tool Category | Status | File Path & Implementation | Current Limitations |
| :--- | :--- | :--- | :--- |
| **Static Typechecking** | **Implemented** | `bun run --cwd apps/web typecheck` (`tsc --noEmit`) | Only defined in `apps/web/package.json`; not wired at root `package.json` across `packages/protocol` and `apps/server`. |
| **Unit & Protocol Tests** | **Missing (`0` files)** | No `*.test.ts` or `*.spec.ts` files exist in the repository. | Deterministic math (`terrain.ts`), wire quantization (`wire.ts`), and scooter physics (`scooterPhysics.ts`) have no unit test coverage yet. |
| **In-Engine QA Bridge** | **Implemented (DEV only)** | [apps/web/src/qa/qaBridge.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/qa/qaBridge.ts#L1-L157) exposes `window.__DALAT_QA__` (`getState`, `teleport`, `lookAt`, `triggerNearestInteraction`, `setAtmospherePhase`, `setSearchlight`, `togglePhotoMode`, `capturePolaroid`). | Conditionally loaded behind `if (import.meta.env.DEV)` in [App.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/App.tsx#L67-L71); unavailable in production/staging builds. |
| **Browser Playtesting MCP** | **Prototype Implemented** | [tools/dalat-game-qa-mcp/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/src/index.ts#L1-L320) exposes 8 MCP tools driving Puppeteer + WebGL2 Chrome. | Hardcodes macOS Chrome path (`/Applications/Google Chrome.app/...`) and `http://localhost:5173`; does not expose scooter physics state or Three.js renderer memory/draw-call counters. |
| **Golden E2E Playtest Suite** | **Implemented** | [tools/dalat-game-qa-mcp/src/runGoldenPlaytest.ts](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat_cloud_hunting/tools/dalat-game-qa-mcp/src/runGoldenPlaytest.ts) (`bun run qa:playtest`) spawns a 10-bot swarm, launches headless WebGL2 Chrome, tests all landmarks, interactions, atmospheres, Polaroids, and mobile `390×844` layout, asserting `0` console/page errors and `FPS >= 30`. | Not integrated into GitHub Actions CI yet; does not test the new 2-seater Honda Super Cub 50 driving & tandem riding flow. |
| **Multiplayer Bot Swarm Load Test** | **Implemented** | [apps/server/src/botSwarm.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/botSwarm.ts#L1-L169) (`bun run stress:bots`) connects `N` (default `30`) Colyseus WebSocket bots sending `12 Hz` binary `OP_CLIENT_MOVE` packets and bench/emote events. | CLI script runs indefinitely (`SIGINT` to stop) rather than exiting with a pass/fail SLA report for CI. |

---

## 2. Existing Monitoring & Telemetry Inventory

| Telemetry Domain | Existing Implementation | Gap Assessment |
| :--- | :--- | :--- |
| **Client Performance (`perfMetrics`)** | [DaLatWorldRoot.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldRoot.tsx#L49-L103) samples `fps` and `frameTimeMs` every `1.0s` into `useGameStore.getState().perfMetrics`, and runs a 120-frame Adaptive Quality Governor (`high`/`medium`/`mobile`). | Stored only in browser memory (`gameStore.ts`); `gl.info.render.calls`, `gl.info.render.triangles`, and `gl.info.memory` are not recorded or exported. |
| **Client UX & Frame Jank (`uxMetrics`)** | [gameStore.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/store/gameStore.ts#L84-L91) tracks `sessionStartMs`, `firstMoveMs`, `firstInteractionMs` (TTFI), `interactionsCompleted`, `landmarksVisitedCount`, and `frameJankCount` (`dt > 50ms`). | Never transmitted to the backend; lost when the player closes the browser tab. |
| **Server Health & Channels** | [apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L39-L64) exposes `GET /health` (`status`, `service`, `uptimeSec`), `GET /api/channels` (room list & player counts), and `GET /api/world-memory`. | Missing memory footprint (`process.memoryUsage()`), simulation tick duration P95, speed-enforcer `pose_correct` counters, and WebSocket error rates. |
| **External Observability** | None (Zero external SDKs). | Needs a lightweight `/api/telemetry` ingestion endpoint and `/api/metrics` operational snapshot so AI Studio agents can observe production and staging health without third-party SaaS lock-in. |
