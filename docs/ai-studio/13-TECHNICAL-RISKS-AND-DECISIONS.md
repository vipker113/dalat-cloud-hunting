# 13 — Technical Risks, Architectural Decisions & Assumptions
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Purpose:** Distinguish verified codebase facts from architectural assumptions, record key Architectural Decision Records (ADRs), and register operational risks.

---

## 1. Verified Codebase Facts vs. Assumptions & Unavailable Information

### 1.1 Verified Facts (100% Proven from Repository Inspection)
- **Runtime & Workspaces**: Bun monorepo (`packages/protocol`, `apps/server`, `apps/web`, `tools/dalat-game-qa-mcp`), TypeScript `^5.8.2`.
- **Rendering & Physics**: React 19 + Three.js `^0.187.0` + `@react-three/fiber` `^9.5.0` + `three-mesh-bvh` `^0.9.18` dual colliders (`floorCollider`, `obstacleCollider`) over a deterministic $C^2$ `900m × 900m` heightfield (`packages/protocol/src/terrain.ts`).
- **Vehicles & Multiplayer**: 6 shared 2-seater Honda Super Cub 50 (`49-AA`) scooters (`WORLD_SCOOTERS`) with `60.5 km/h` flat / `70 km/h` downhill ballistic physics (`scooterPhysics.ts`), synchronized via Colyseus `0.18.27` schema + `12 Hz` binary wire protocol (`wire.ts`).
- **QA Prototype**: `window.__DALAT_QA__` (`apps/web/src/qa/qaBridge.ts`) and `tools/dalat-game-qa-mcp/src/index.ts` exist and work locally on macOS Chrome.
- **Uncommitted Working Tree State**: 6 files (`apps/web/index.html`, `App.tsx`, `PlayerController.tsx`, `scooterPhysics.ts`, `gameStore.ts`, `MobileTouchControls.tsx`) currently contain verified local fixes for mobile 2-finger multi-touch controls awaiting commit after Phase 1.

### 1.2 Unavailable Information & Explicit Uncertainties
1. **Live Production URLs & Cloud Credentials**:
   - While `render.yaml` (`dalat-cloud-hunting-server`) and `apps/web/vercel.json` exist in the repository, live production domain URLs, Render service IDs, and Supabase project URLs (`SUPABASE_URL`) are stored in external cloud dashboards/secrets not checked into git.
   - **Mitigation**: All scripts and MCP tools parameterize `DALAT_WEB_URL` and `DALAT_SERVER_URL` with local defaults (`http://localhost:5173` and `http://localhost:2567`).
2. **GitHub Repository Settings & Branch Protection State**:
   - `.github/` does not yet exist in the repository, and GitHub branch protection rules / Actions runners cannot be inspected offline without querying the GitHub API.
   - **Mitigation**: Phase 3 delivers self-contained `.github/workflows/ci-gate.yml` and exact `gh api` commands to configure branch protection.
3. **Render Free Plan Cold-Start & Ephemeral Disk**:
   - `render.yaml` specifies `plan: free`. If `SUPABASE_URL` / `SUPABASE_ANON_KEY` are not configured in Render's environment variables, `apps/server/data/world_memory.json` resets whenever Render spins down or redeploys the container.

---

## 2. Key Architectural Decision Records (ADRs)

### ADR-01: Evolve `tools/dalat-game-qa-mcp` In-Place into `dalat-game-ops-mcp`
- **Context**: Section 8 requires a project-specific MCP server named `dalat-game-ops-mcp` with 10 runtime inspection and scenario tools. The repo already has `tools/dalat-game-qa-mcp`.
- **Decision**: Evolve `tools/dalat-game-qa-mcp` directly (keeping backward compatibility for `runGoldenPlaytest.ts` while registering the server as `dalat-game-ops-mcp` in `.agents/plugins/dalat-studio-ops/mcp_config.json`) rather than creating a second duplicate Puppeteer MCP workspace.
- **Rationale**: Avoids dependency duplication, reuses `window.__DALAT_QA__`, and honors the rule to *"prefer extending existing infrastructure over introducing unnecessary tools."*

### ADR-02: Self-Contained Telemetry on Bun + Supabase/JSON Instead of Paid APM SaaS
- **Context**: The studio needs FPS, P95 frame time, draw calls, RTT, and UX funnel metrics (`09-MONITORING-AND-TELEMETRY.md`).
- **Decision**: Extend `apps/server/src/index.ts` with `POST /api/telemetry` and `GET /api/metrics` backed by ring-buffered JSON + optional Supabase REST mirroring (`persistence.ts`), rather than adding heavy third-party SDKs (Sentry, Datadog, PostHog) to the client bundle.
- **Rationale**: Zero monthly SaaS cost, zero extra client bundle weight, zero third-party cookie/privacy issues, and instant local/staging queryability by `dalat-game-ops-mcp`.

### ADR-03: Single-Process Colyseus with Vertical Scaling Until `CCU > 250`
- **Context**: `CloudHuntingRoom.ts` tracks rooms in an in-memory array (`activeCloudRooms`) without Redis Presence/Driver.
- **Decision**: Retain single-process Bun + uWebSockets deployment until concurrent players exceed `250 CCU` (`8` rooms × `32` players), at which point `@colyseus/redis-presence` and `@colyseus/redis-driver` will be introduced as a `Level 3` infrastructure upgrade.
- **Rationale**: A single Bun process handles `12 Hz` binary broadcasts (`encodeServerSnapshotInto` pre-allocated buffer) for `250+` clients at `< 15%` CPU; adding Redis prematurely increases operational cost and failure modes.

### ADR-04: Modularize `HeroLandmarks.tsx` and `DiegeticHUD.tsx` Before Parallel Multi-Agent Waves
- **Context**: `HeroLandmarks.tsx` (`1,531` lines) and `DiegeticHUD.tsx` (`1,508` lines) are monolithic files.
- **Decision**: Enforce single-agent file locks on both files during Phases 2–3, and split them into per-landmark (`apps/web/src/world/landmarks/*`) and per-HUD-panel (`apps/web/src/ui/hud/*`) modules at the start of Phase 4.
- **Rationale**: Eliminates Git merge conflicts when `dalat-env-artist` and `dalat-ux-designer` work on multiple features concurrently.

---

## 3. Technical & Operational Risk Register

| Risk ID | Risk Description | Likelihood | Impact | Concrete Mitigation Strategy |
| :--- | :--- | :--- | :--- | :--- |
| **R-01** | **Client-Server Physics Desync (`pose_correct` Rubber-Banding)**: Tuning `scooterPhysics.ts` top speed or jump gravity without updating `CloudHuntingRoom.ts` token bucket (`26.5 m/s`, `maxSlack = 24.0m`) causes false anti-cheat teleports. | Medium | High | Shared physics constants in `@dalat/protocol`; `BM-02` benchmark asserts `poseCorrectionsReceived === 0` during 60+ km/h downhill jumps. |
| **R-02** | **Headless CI WebGL2 Shader/FPS Variance**: Software WebGL2 (`SwiftShader`) in GitHub Actions runs slower than macOS Apple Silicon GPUs. | High | Medium | CI enforces exact deterministic budgets on `drawCalls <= 180`, `triangles <= 350k`, and `0` shader/console errors, while local/sidecar runs on Apple Silicon enforce `FPS >= 55`. |
| **R-03** | **Unauthenticated Polaroid Memory Exhaustion**: Malicious client spams `650 KB` `share_polaroid` packets over WebSocket. | Medium | High | Phase 2 adds a `15s` per-socket rate limit and strict JPEG/WebP header check in `CloudHuntingRoom.ts`. |
| **R-04** | **Agent Hallucination or Out-of-Scope File Edits**: A specialist agent edits `wire.ts` or `.env` while fixing a UI bug. | Medium | High | Blocked deterministically by `.agents/hooks/pre-tool-guard.ts` (`PreToolUse` hook) checking the active branch's `owned_files` manifest. |
| **R-05** | **Runaway Background Servers / Zombie Chrome Processes**: Failed playtest leaves `:5173`, `:2567`, or Chromium processes running. | Medium | Medium | `dalat-game-ops-mcp` tracks child PIDs and registers `process.on('exit')` / `SIGINT` cleanup hooks plus a `dalat_close_browser` watchdog timeout (`10 min`). |
