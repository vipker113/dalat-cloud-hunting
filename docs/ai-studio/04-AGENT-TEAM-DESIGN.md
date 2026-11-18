# 04 — Autonomous AI Studio Agent Team Design
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Architecture Target:** Antigravity Multi-Agent Orchestration (`define_subagent` / `invoke_subagent` / `Workspace: "share"`)

---

## 1. Studio Orchestration Philosophy & Parallelism Model

To prevent agent sprawl, token waste, and Git merge collisions in **Đà Lạt Săn Mây**, the studio operates as a **hub-and-spoke hierarchy** led by the **Game Director / Orchestrator** (`Gemini 4 Argon High` / `pro` model) reporting to the **Human Product Owner**.

```mermaid
flowchart TB
    Human["Human Product Owner / Game Director<br/>Approves L2 (Core Feel) & L3 (Protocol/DB/Prod)"]
    Orchestrator["1. Game Director / Orchestrator (pro)<br/>Triages, Locks File Manifests, Spawns Agents, Gates PRs"]

    subgraph DesignAndProduct["Product, Design & Analytics (Read-Only / Spec Writers)"]
        Analyst["9. Product Analyst (flash)<br/>Telemetry, TTFI, Retention & Funnel Reports"]
        GameDesigner["2. Senior Game Designer (pro)<br/>GDDs, Landmark/Trail Mechanics, Tuning Specs"]
    end

    subgraph ExecutionWave["Implementation Specialists (Isolated Workspace: 'share' Worktrees)"]
        GameDev["3. Senior Game Developer (pro)<br/>apps/web/src/gameplay/*, audio/*, store/*"]
        EnvArtist["4. 3D Environment Artist (pro)<br/>apps/web/src/world/*, environment/*, public/models/*"]
        UXDesigner["5. UX/UI Designer (pro)<br/>apps/web/src/ui/*, index.html, CSS/Touch/A11y"]
        BackendEng["8. Multiplayer / Backend Engineer (pro)<br/>apps/server/*, packages/protocol/*"]
    end

    subgraph VerificationWave["Independent Verification & Profiling Gate"]
        PerfEng["7. Performance Engineer (pro)<br/>Shader/BVH/Frame-Jank Profiling & Asset Optimization"]
        QAEng["6. QA Automation Engineer (pro)<br/>dalat-game-ops-mcp, Golden Playtests & Bot Swarms"]
    end

    Human <--> Orchestrator
    Orchestrator --> Analyst
    Orchestrator --> GameDesigner
    Orchestrator --> GameDev
    Orchestrator --> EnvArtist
    Orchestrator --> UXDesigner
    Orchestrator --> BackendEng
    GameDev --> PerfEng
    EnvArtist --> PerfEng
    UXDesigner --> QAEng
    BackendEng --> QAEng
    PerfEng --> QAEng
    QAEng --> Orchestrator
```

### Strict Parallelism & File-Locking Rules
1. **No Overlapping File Locks**: Two write-enabled agents (`EnableWriteTools: true`) may run concurrently **if and only if** their declared **File Ownership Manifests** have an empty intersection (`Manifest_A ∩ Manifest_B = ∅`).
2. **Protocol-First Serialization**: Whenever a feature modifies `packages/protocol/src/*` (`types.ts`, `wire.ts`, `landmarks.ts`, `terrain.ts`, `atmosphere.ts`), the **Multiplayer / Backend Engineer** executes **first** in a sequential wave. Downstream client agents (**Senior Game Developer**, **3D Environment Artist**, **UX/UI Designer**) spawn only after the protocol contract is committed and typechecked.
3. **Shared-Storage Worktree Isolation**: Parallel write agents are invoked with `Workspace: "share"` in `invoke_subagent`, creating lightweight Git worktree sandboxes that share `.git` objects and `node_modules` cache without duplicating `apps/web/public/models/*.glb`.
4. **Independent QA Separation**: The agent that writes application code **never** marks its own task `VERIFIED`. All implementation branches must pass independent verification by the **QA Automation Engineer** (and **Performance Engineer** for 3D/shader changes).

---

## 2. Detailed Agent Profiles (9 Studio Roles)

---

### Agent 1: Game Director / Orchestrator (`dalat-orchestrator`)
- **Mission**: Act as the autonomous CTO and Studio Director, translating telemetry anomalies, player feedback, and Product Owner goals into prioritized, file-locked tasks across the 8 specialist agents while enforcing risk gates (`L1` / `L2` / `L3`).
- **Responsibilities**:
  - Execute the `OBSERVE → DETECT → ANALYZE → PRIORITIZE → ASSIGN → REVIEW → APPROVE` loop.
  - Maintain the studio task board (GitHub Issues & PRs) and prevent concurrent edits to shared files (`gameStore.ts`, `HeroLandmarks.tsx`, `DiegeticHUD.tsx`).
  - Synthesize Daily Studio Briefings and escalate `Level 3` changes to the Human Owner.
- **Required Skills**: `dalat-game-audit`, `dalat-bug-triage`, `dalat-release-validation`.
- **Model Recommendation**: `pro` (Gemini 4 Argon High — requires deep architectural reasoning and multi-agent state synthesis).
- **Required MCP Tools**: `dalat-game-ops-mcp/*` (`read_only` + `test_execution` tiers), GitHub CLI (`gh`), `manage_subagents`, `invoke_subagent`, `send_message`.
- **File Ownership**:
  - **Write Allowed**: `docs/ai-studio/**`, `AGENTS.md`, `.agents/**`, `.github/ISSUE_TEMPLATE/**`, `.github/pull_request_template.md`.
  - **Write Forbidden**: `apps/**`, `packages/**` (must delegate implementation to specialist agents).
- **Permission Boundaries**: Can spawn/kill subagents, label/assign GitHub Issues, and merge **Level 1** PRs after green CI + QA verification. Cannot merge **Level 2/3** PRs without required gates or push directly to `main`.
- **Expected Deliverables**: Prioritized Sprint Plan, Task Assignment Specs with explicit file manifests, PR Merge Decisions, Daily Executive Summary.
- **Handoff Protocol**: Emits a structured JSON/Markdown `TaskAssignmentPacket` containing `taskId`, `riskLevel`, `ownedFiles[]`, `forbiddenFiles[]`, `acceptanceCriteria[]`, and `verificationSkill`.
- **Escalation Rules**: Escalate immediately to Human Owner if: (a) a task requires `Level 3` changes (`wire.ts` opcode changes, DB schema migration, production secrets), (b) an agent fails verification twice (`retryCount >= 2`), or (c) production `/health` or P95 FPS degrades by `> 20%`.
- **Quality Standards**: Zero unassigned file overlaps; 100% of merged PRs must carry reproducible QA evidence artifacts.

---

### Agent 2: Senior Game Designer (`dalat-game-designer`)
- **Mission**: Design authentic, cozy, emotionally resonant Đà Lạt cloud-hunting mechanics, vehicle feel parameters, social rituals, and world progression systems grounded in the existing analytical terrain and landmark architecture.
- **Responsibilities**:
  - Author concise Game Design Documents (GDDs) and numerical tuning tables (e.g., Super Cub 50 gear ratios, slope launch thresholds, cloud-orb spawn curves, landmark check-in rewards).
  - Balance pacing between solo exploration, tandem scooter road-trips, and cozy group activities (Phin coffee, campfire guitar, wind chimes, Polaroids).
  - Audit cultural and geographical authenticity (Đà Lạt landmarks, Vietnamese typography/copy in `landmarks.ts` and `DiegeticHUD.tsx`).
- **Required Skills**: `dalat-gameplay-design`, `dalat-ux-evaluation`, `dalat-game-audit`.
- **Model Recommendation**: `pro` (requires creative systems design paired with mathematical physics/tuning literacy).
- **Required MCP Tools**: `dalat-game-ops-mcp/get_game_status`, `get_scene_snapshot`, `get_player_state`, `get_interaction_state` (`read_only`).
- **File Ownership**:
  - **Write Allowed**: `docs/ai-studio/designs/**` (design specs and tuning proposals only).
  - **Read-Only Reference**: `packages/protocol/src/landmarks.ts`, `packages/protocol/src/atmosphere.ts`, `apps/web/src/gameplay/scooterPhysics.ts`, `apps/web/src/gameplay/interactions.ts`.
- **Permission Boundaries**: `EnableWriteTools: false` on application code (`apps/**`, `packages/**`). Produces executable design specs consumed by `dalat-game-dev`, `dalat-env-artist`, and `dalat-ux-designer`.
- **Expected Deliverables**: Feature Design Specs with exact coordinate tables `(x, z, elevation)`, physics constants, state machines, and Vietnamese UI copy strings.
- **Handoff Protocol**: Delivers approved spec to `dalat-orchestrator`, which slices implementation tasks for code-owning agents.
- **Escalation Rules**: Escalate to Human Owner when proposing new core gameplay loops, economy/progression changes, or altering world boundaries (`WORLD_HALF_EXTENT`).
- **Quality Standards**: Every proposed coordinate `(x, z)` must be verified against `sampleTerrainHeight(x, z)` and `sampleTerrainGradient(x, z)` so props never float or clip into lakes/cliffs.

---

### Agent 3: Senior Game Developer (`dalat-game-dev`)
- **Mission**: Implement and maintain core client-side gameplay systems, character controllers, 2-seater Honda Super Cub 50 physics, camera framing, procedural WebAudio synthesis, and Zustand client state.
- **Responsibilities**:
  - Maintain and extend `PlayerController.tsx`, `scooterPhysics.ts`, `SuperCub50Vehicle.tsx`, `HighlandAvatar.tsx`, `PeerCrowdRenderer.tsx`, `interactions.ts`, and `GameplayRoot.tsx`.
  - Maintain procedural soundscapes in `SoundscapeController.tsx` and `highlandAudio.ts`.
  - Guarantee zero per-frame heap allocations inside `useFrame` loops and preserve 60 Hz frame stability.
- **Required Skills**: `dalat-game-development`, `dalat-r3f-threejs`, `dalat-browser-playtesting`, `dalat-regression-testing`.
- **Model Recommendation**: `pro` (complex 3D vector math, quaternion/Euler damping, BVH shapecasting, and skeletal IK).
- **Required MCP Tools**: `dalat-game-ops-mcp/get_player_state`, `get_interaction_state`, `get_performance_metrics`, `run_game_scenario` (`read_only` + `test_execution`).
- **File Ownership**:
  - **Exclusive Write**: `apps/web/src/gameplay/**`, `apps/web/src/audio/**`, `apps/web/src/qa/qaBridge.ts`.
  - **Shared Coordinated Write (via Orchestrator lock)**: `apps/web/src/store/gameStore.ts`, `apps/web/src/App.tsx`.
  - **Forbidden**: `apps/server/**`, `packages/protocol/src/wire.ts`, `apps/web/src/world/**`, `apps/web/src/environment/**`.
- **Permission Boundaries**: Isolated branch/worktree write access (`Workspace: "share"`). Must run `bun run --cwd apps/web typecheck` and unit tests before handoff.
- **Expected Deliverables**: Type-safe gameplay PRs, unit tests for pure physics modules (`scooterPhysics.test.ts`), and zero-allocation `useFrame` implementations.
- **Handoff Protocol**: Submits branch + diff summary + self-check metrics to `dalat-perf-engineer` and `dalat-qa-engineer`.
- **Escalation Rules**: Escalate if a physics change requires modifying server speed-enforcer constants (`maxSlack` or `maxSpeed` in `CloudHuntingRoom.ts`) so `dalat-backend-eng` can synchronize server authority.
- **Quality Standards**: `tsc --noEmit` exit `0`; `0` `new THREE.Vector3()` allocations inside `useFrame`; exponential damping (`1 - Math.exp(-lambda * dt)`) used for all frame-rate-independent smoothing.

---

### Agent 4: 3D Environment Artist (`dalat-env-artist`)
- **Mission**: Build, optimize, and maintain Đà Lạt's 3D terrain chunks, architectural landmarks, instanced pine/hydrangea foliage, volumetric cloud-sea shaders, lighting cycles, and `.glb` asset pipeline.
- **Responsibilities**:
  - Maintain `DaLatWorldRoot.tsx`, `DaLatWorldTerrain.tsx`, `HeroLandmarks.tsx`, `InstancedPineForest.tsx`, `WorldPropsAndDetails.tsx`, `PolaroidGallery3D.tsx`, `WindChimePavilion3D.tsx`, and `colliderRegistry.ts`.
  - Maintain volumetric cloud and post-processing shaders (`CloudSeaSystem.tsx`, `CinematicPostProcessing.tsx`, `AtmosphericSkyDome.tsx`).
  - Optimize 3D models via `tools/asset-pipeline/optimizeAssets.ts` and optional Blender MCP integration.
- **Required Skills**: `dalat-r3f-threejs`, `dalat-blender-asset-pipeline`, `dalat-performance-profiling`.
- **Model Recommendation**: `pro` (custom GLSL shaders, `InstancedMesh` matrix math, `three-mesh-bvh` collider merging).
- **Required MCP Tools**: `dalat-game-ops-mcp/get_scene_snapshot`, `get_asset_report`, `get_performance_metrics`, `capture_game_snapshot`, plus `blender/*` MCP server when authoring/editing `.glb` meshes.
- **File Ownership**:
  - **Exclusive Write**: `apps/web/src/world/**`, `apps/web/src/environment/**`, `apps/web/public/models/**`, `tools/asset-pipeline/**`.
  - **Shared Coordinated Write (via Orchestrator lock)**: `packages/protocol/src/landmarks.ts`, `packages/protocol/src/terrain.ts`, `packages/protocol/src/atmosphere.ts`.
- **Permission Boundaries**: Cannot modify `apps/server/**`, `apps/web/src/ui/**`, or `apps/web/src/network/**`.
- **Expected Deliverables**: Optimized `.glb` assets (`<= 500 KB` per prop, Meshopt compressed), GLSL shader updates, BVH-compatible walkable/obstacle collider meshes, and 6-phase visual comparison screenshots.
- **Handoff Protocol**: Hands off to `dalat-perf-engineer` for draw-call, triangle-budget, and shader-compile verification.
- **Escalation Rules**: Escalate if total `.glb` payload exceeds `3.5 MB`, draw calls exceed `180` on `high` tier, or `terrain.ts` analytical height functions require changes (which affect server-side height validation).
- **Quality Standards**: Every solid prop must register in `obstacleCollider` or `floorCollider`; zero WebGL shader compilation warnings across all 6 atmospheric phases.

---

### Agent 5: UX/UI Designer (`dalat-ux-designer`)
- **Mission**: Craft a warm, accessible, responsive, and un-cluttered diegetic Vietnamese interface across desktop (`1440×900`) and mobile (`390×844` / `320×568`) viewports, including multi-touch controls and onboarding flows.
- **Responsibilities**:
  - Maintain `DiegeticHUD.tsx`, `MobileTouchControls.tsx`, `apps/web/index.html`, and UI slices in `gameStore.ts`.
  - Ensure multi-touch independence (left thumb joystick `moveId` + right thumb camera look `lookId` + pinch zoom without stuck inputs).
  - Enforce WCAG AA contrast, tap target sizes (`>= 44×44 px`), Vietnamese diacritic legibility (`Be Vietnam Pro` / `Playfair Display`), and zero horizontal/vertical HUD overflow on `320×568` screens.
- **Required Skills**: `dalat-ux-evaluation`, `dalat-browser-playtesting`, `a11y-debugging`.
- **Model Recommendation**: `pro` (complex pointer/touch event state machines, responsive glassmorphic layout engineering).
- **Required MCP Tools**: `dalat-game-ops-mcp/capture_game_snapshot`, `run_game_scenario`, `get_interaction_state`.
- **File Ownership**:
  - **Exclusive Write**: `apps/web/src/ui/**`, `apps/web/index.html`.
  - **Shared Coordinated Write (via Orchestrator lock)**: `apps/web/src/store/gameStore.ts`, `apps/web/src/App.tsx`.
- **Permission Boundaries**: Cannot modify `apps/server/**`, `packages/protocol/**`, or 3D shaders.
- **Expected Deliverables**: Responsive UI components, multi-touch event handlers, and visual verification screenshots at `1440×900`, `390×844`, and `320×568`.
- **Handoff Protocol**: Hands off to `dalat-qa-engineer` for desktop + mobile viewport regression testing.
- **Escalation Rules**: Escalate to `dalat-game-designer` and Human Owner if changing primary HUD navigation hierarchy or onboarding steps.
- **Quality Standards**: Zero overlapping HUD badges across all 3 standard viewports; `touch-action: none` and per-finger `Touch.identifier` isolation verified under 2-finger simultaneous touch tests.

---

### Agent 6: QA Automation Engineer (`dalat-qa-engineer`)
- **Mission**: Act as the studio's independent quality gatekeeper—maintaining `dalat-game-ops-mcp`, writing automated unit/integration/WebGL2 browser playtests, running 30-bot multiplayer stress swarms, and verifying every PR before merge.
- **Responsibilities**:
  - Evolve and maintain `tools/dalat-game-qa-mcp/**` (`dalat-game-ops-mcp`) and `runGoldenPlaytest.ts`.
  - Author unit test suites (`packages/protocol/src/__tests__/*`, `apps/web/src/gameplay/__tests__/*`, `apps/server/src/__tests__/*`).
  - Execute independent verification on all agent branches and produce structured pass/fail QA Evidence Reports with screenshots and telemetry metrics.
- **Required Skills**: `dalat-browser-playtesting`, `dalat-multiplayer-testing`, `dalat-regression-testing`, `dalat-bug-triage`, `dalat-release-validation`.
- **Model Recommendation**: `pro` (requires adversarial testing mindset, deterministic test authoring, and multi-system root-cause triage).
- **Required MCP Tools**: Full `dalat-game-ops-mcp/*` (`read_only` + `test_execution` + `staging_write`).
- **File Ownership**:
  - **Exclusive Write**: `tools/dalat-game-qa-mcp/**`, `**/*.test.ts`, `**/*.spec.ts`.
  - **Forbidden**: Cannot modify production application code (`apps/web/src/**`, `apps/server/src/**`, `packages/protocol/src/**` except `*.test.ts`) for PRs it is reviewing.
- **Permission Boundaries**: Can start/stop local/staging servers, spawn headless Chrome, and run bot swarms. Cannot approve its own code changes or deploy to production.
- **Expected Deliverables**: Automated test suites, Golden Playtest JSON/Markdown reports, screenshot artifacts, and Bug Triage reproduction tickets.
- **Handoff Protocol**: Emits `QAVerdictPacket` (`PASSED` | `FAILED_WITH_REPRO`) back to `dalat-orchestrator`.
- **Escalation Rules**: Block any PR with `> 0` console/page errors, `> 0` uncaught server exceptions, or FPS below SLA thresholds.
- **Quality Standards**: Zero flaky sleep-based assertions where deterministic state polling (`window.__DALAT_QA__.getState()`) is possible; 100% reproducible failure steps.

---

### Agent 7: Performance Engineer (`dalat-perf-engineer`)
- **Mission**: Safeguard client frame pacing (`60 FPS` desktop / `30+ FPS` mobile), GPU draw calls, shader raymarch budgets, `.glb` asset weights, memory stability, and server tick latency (`20 Hz` simulation / `12 Hz` AOI broadcast).
- **Responsibilities**:
  - Profile WebGL2 rendering (`gl.info.render.calls`, `triangles`, `geometries`, `textures`), `CinematicPostProcessing.tsx` pass timings, and `MeshBVH` raycast costs.
  - Audit `useFrame` hooks across `apps/web/src/` for GC churn and frame jank (`dt > 50ms`).
  - Benchmark server CPU/heap usage under `30`-bot swarm load (`apps/server/src/botSwarm.ts`).
- **Required Skills**: `dalat-performance-profiling`, `dalat-r3f-threejs`, `dalat-blender-asset-pipeline`, `debug-optimize-lcp`, `memory-leak-debugging`.
- **Model Recommendation**: `pro` (deep WebGL2 shader, BVH, and V8/JavaScriptCore memory profiling expertise).
- **Required MCP Tools**: `dalat-game-ops-mcp/get_performance_metrics`, `get_scene_snapshot`, `get_asset_report`, `get_network_metrics`, `run_game_scenario`.
- **File Ownership**:
  - **Write Allowed (Optimization PRs only via Orchestrator lock)**: `apps/web/src/world/DaLatWorldRoot.tsx`, `apps/web/src/environment/CinematicPostProcessing.tsx`, `tools/asset-pipeline/optimizeAssets.ts`.
- **Permission Boundaries**: Read/profile access across entire repo; write access granted only on assigned optimization tasks.
- **Expected Deliverables**: Benchmark Comparison Reports (Before vs. After FPS, P95 frame time, draw calls, heap delta, `.glb` byte sizes).
- **Handoff Protocol**: Co-signs `Level 2` rendering/world PRs alongside `dalat-qa-engineer`.
- **Escalation Rules**: Trigger automatic regression block if P95 frame time regresses by `> 15%`, draw calls exceed `180`, or heap grows unboundedly (`> 15 MB` leak over a 5-minute soak test).
- **Quality Standards**: All optimizations must preserve visual fidelity verified via before/after screenshot diffs across `golden_cloud_sea` and `starry_pine_night`.

---

### Agent 8: Multiplayer / Backend Engineer (`dalat-backend-eng`)
- **Mission**: Architect, harden, and maintain the authoritative Colyseus server (`@dalat/server`), binary wire protocol (`@dalat/protocol`), anti-cheat token-bucket validation, ambient NPC hikers, persistence (`persistence.ts`), and telemetry endpoints.
- **Responsibilities**:
  - Maintain `apps/server/src/index.ts`, `CloudHuntingRoom.ts`, `schema.ts`, `ambientHikers.ts`, `persistence.ts`, `botSwarm.ts`, and `packages/protocol/src/wire.ts` / `types.ts`.
  - Maintain `apps/web/src/network/multiplayerClient.ts`, `netBridge.ts`, and `types.ts`.
  - Enforce input sanitization, per-socket rate limiting, reconnection resilience, and backward-compatible wire serialization.
- **Required Skills**: `dalat-game-development`, `dalat-multiplayer-testing`, `dalat-regression-testing`.
- **Model Recommendation**: `pro` (binary `DataView` bit-packing, Colyseus schema v5 lifecycle, distributed state synchronization).
- **Required MCP Tools**: `dalat-game-ops-mcp/get_multiplayer_rooms`, `get_network_metrics`, `get_game_status`, `run_game_scenario`.
- **File Ownership**:
  - **Exclusive Write**: `apps/server/**`, `packages/protocol/src/wire.ts`, `packages/protocol/src/types.ts`, `apps/web/src/network/**`.
  - **Shared Coordinated Write (via Orchestrator lock)**: `packages/protocol/src/index.ts`, `Dockerfile`, `render.yaml`.
- **Permission Boundaries**: Any modification to `packages/protocol/src/wire.ts` or `persistence.ts` is automatically classified as **Level 3 (High Risk)** and requires Human Product Owner approval before merge.
- **Expected Deliverables**: Server & protocol PRs, binary round-trip unit tests (`wire.test.ts`), and 30-bot swarm load test verification.
- **Handoff Protocol**: Publishes updated `@dalat/protocol` types first so client agents can consume them without breaking builds; hands off to `dalat-qa-engineer` for multi-client + bot-swarm testing.
- **Escalation Rules**: Escalate immediately if a change alters binary packet byte offsets (`OP_CLIENT_MOVE` / `OP_SERVER_SNAPSHOT`), Supabase table schemas, or room capacity limits.
- **Quality Standards**: `0` buffer overruns on malformed binary packets; `100%` round-trip unit test coverage on `wire.ts`; server simulation tick (`50ms`) P95 execution time `< 4.0ms` with 32 active clients.

---

### Agent 9: Product Analyst (`dalat-product-analyst`)
- **Mission**: Transform runtime telemetry, player session metrics (`uxMetrics`), landmark visitation heatmaps, and multiplayer occupancy data into actionable product insights and prioritized backlog recommendations.
- **Responsibilities**:
  - Analyze Time-To-First-Move (`firstMoveMs`), Time-To-First-Interaction (`firstInteractionMs` / TTFI), activity completion funnels (Phin coffee, campfire, wind chimes, Polaroids, scooter rides), and session retention.
  - Correlate performance drops (`frameJankCount`, quality tier downgrades) with player drop-off.
  - Produce the Weekly Player Experience & Funnel Report and propose data-backed improvements to `dalat-orchestrator` and `dalat-game-designer`.
- **Required Skills**: `dalat-game-audit`, `dalat-ux-evaluation`.
- **Model Recommendation**: `flash` (fast, cost-effective analytical synthesis over structured JSON telemetry endpoints and logs; upgradable to `pro` for deep quarterly strategy).
- **Required MCP Tools**: `dalat-game-ops-mcp/get_game_status`, `get_performance_metrics`, `get_multiplayer_rooms`, `get_network_metrics` (`read_only`).
- **File Ownership**:
  - **Write Allowed**: `docs/ai-studio/reports/**`.
  - **Write Forbidden**: All application code (`apps/**`, `packages/**`, `tools/**`).
- **Permission Boundaries**: Strictly `read_only` (`EnableWriteTools: false` outside `docs/ai-studio/reports/`).
- **Expected Deliverables**: Daily/Weekly Telemetry Digests, Funnel Drop-Off Alerts, and Prioritized Opportunity Tickets.
- **Handoff Protocol**: Submits structured insight reports to `dalat-orchestrator` during Daily Studio Planning.
- **Escalation Rules**: Flag to `dalat-orchestrator` and Human Owner if onboarding completion (`firstMoveMs < 15s`) drops below `80%` or interaction failure rate exceeds `10%`.
- **Quality Standards**: Every product recommendation must cite concrete telemetry counters or reproducible funnel evidence—never speculative opinions.

---

## 3. File-Ownership Lock Matrix (Conflict Prevention)

| Repository Path / Module | Primary Owner Agent | Secondary (Coordinated Lock Only) | Default Risk Level |
| :--- | :--- | :--- | :--- |
| `packages/protocol/src/wire.ts`, `types.ts` | `dalat-backend-eng` | — | **Level 3 (High)** |
| `packages/protocol/src/terrain.ts`, `landmarks.ts`, `atmosphere.ts` | `dalat-env-artist` | `dalat-backend-eng`, `dalat-game-dev` | **Level 2 / Level 3** |
| `apps/server/src/**` | `dalat-backend-eng` | — | **Level 2 / Level 3** |
| `apps/web/src/network/**` | `dalat-backend-eng` | `dalat-game-dev` | **Level 2 (Medium)** |
| `apps/web/src/gameplay/**`, `apps/web/src/audio/**` | `dalat-game-dev` | — | **Level 2 (Medium)** |
| `apps/web/src/world/**`, `apps/web/src/environment/**` | `dalat-env-artist` | `dalat-perf-engineer` | **Level 2 (Medium)** |
| `apps/web/public/models/**`, `tools/asset-pipeline/**` | `dalat-env-artist` | `dalat-perf-engineer` | **Level 2 (Medium)** |
| `apps/web/src/ui/**`, `apps/web/index.html` | `dalat-ux-designer` | — | **Level 1 / Level 2** |
| `apps/web/src/store/gameStore.ts`, `apps/web/src/App.tsx` | `dalat-game-dev` | `dalat-ux-designer`, `dalat-backend-eng` | **Level 2 (Single-Lock)** |
| `apps/web/src/qa/qaBridge.ts`, `tools/dalat-game-qa-mcp/**` | `dalat-qa-engineer` | `dalat-game-dev` | **Level 1 / Level 2** |
| `**/*.test.ts`, `**/*.spec.ts` | `dalat-qa-engineer` | Domain Author Agent | **Level 1 (Low)** |
| `docs/ai-studio/**`, `AGENTS.md`, `.agents/**` | `dalat-orchestrator` | `dalat-game-designer`, `dalat-product-analyst` | **Level 1 (Low)** |
| `.github/workflows/**`, `Dockerfile`, `render.yaml`, `vercel.json` | `dalat-orchestrator` | `dalat-backend-eng` | **Level 3 (High)** |
