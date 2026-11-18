# 05 — Skills, Rules & Customizations Architecture
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Platform Standard:** Verified Google Antigravity Workspace Customizations (`.agents/`, `AGENTS.md`, `.agents/hooks.json`)

---

## 1. Antigravity Customization Conventions (Verified Ground Truth)

Based on the verified Antigravity Customization System (`agy-customizations` skill), the repository will organize all rules, skills, hooks, and plugins using native Antigravity discovery paths so they load automatically into every agent session without custom wrappers:

1. **Hierarchical Rules (`AGENTS.md`)**:
   - Antigravity discovers `AGENTS.md` (and `GEMINI.md`) files hierarchically from the repository root down to the active subdirectory (`apps/web/AGENTS.md`, `apps/server/AGENTS.md`, `packages/protocol/AGENTS.md`).
   - Standalone `AGENTS.md` files do **not** use YAML frontmatter; each file is capped at **`24 KB`** with a **`20,000` token aggregate budget**.
2. **Workspace Skills (`.agents/skills/<skill-name>/SKILL.md`)**:
   - Discovered automatically from `.agents/skills/` at the workspace root.
   - Each skill directory contains a `SKILL.md` with required YAML frontmatter (`name`, `description`) and optional `scripts/`, `references/`, or `examples/` subdirectories.
3. **Deterministic Lifecycle Hooks (`.agents/hooks.json`)**:
   - Intercepts `SessionStart`, `PreToolUse`, `PostToolUse`, and `Stop` events via synchronous command scripts reading camelCase JSON on `stdin` and emitting `{"decision": "allow" | "deny" | "ask"}` on `stdout`.
4. **Workspace Plugins (`.agents/plugins/dalat-studio-plugin/`)**:
   - Bundles the project's custom MCP server (`mcp_config.json`), skills, and subagent definitions into a toggleable unit.

---

## 2. Proposed Repository Customization Layout

```text
dalat_cloud_hunting/
├── AGENTS.md                                      # Root Studio Rules (< 12 KB): Architecture, Risk Tiers, File Locks
├── apps/
│   ├── server/
│   │   └── AGENTS.md                              # Server Rules: Colyseus 20Hz loop, 12Hz AOI, zero blocking FS in tick
│   └── web/
│       └── AGENTS.md                              # Client Rules: Zero allocs in useFrame, BVH colliders, Vietnamese copy
├── packages/
│   └── protocol/
│       └── AGENTS.md                              # Protocol Rules: Isomorphic TS, wire.ts byte alignment, L3 gate
└── .agents/
    ├── hooks.json                                 # PreToolUse & PostToolUse guardrails (block prod deploy / secret edits)
    ├── skills.json                                # Explicit enablement list for the 12 studio skills
    ├── hooks/
    │   ├── pre-tool-guard.ts                      # Blocks forbidden destructive commands & enforces file-lock manifests
    │   └── post-edit-typecheck.ts                 # Runs fast incremental tsc diagnostic check on modified workspace
    ├── plugins/
    │   └── dalat-studio-ops/
    │       ├── .gemini-plugin/
    │       │   └── plugin.json                    # Workspace plugin manifest
    │       └── mcp_config.json                    # Registers dalat-game-ops-mcp server
    └── skills/
        ├── dalat-game-audit/SKILL.md              # Skill 1: Comprehensive Game & Codebase Auditing
        ├── dalat-gameplay-design/SKILL.md         # Skill 2: Đà Lạt Cozy Gameplay & Tuning Design
        ├── dalat-game-development/SKILL.md        # Skill 3: Full-Stack Game Feature Implementation
        ├── dalat-r3f-threejs/SKILL.md             # Skill 4: Three.js / R3F Shaders, BVH & Zero-Alloc Rendering
        ├── dalat-blender-asset-pipeline/SKILL.md  # Skill 5: Blender + gltf-transform + Meshopt Pipeline
        ├── dalat-ux-evaluation/SKILL.md           # Skill 6: Diegetic Vietnamese UX, A11y & Multi-Touch Audit
        ├── dalat-browser-playtesting/SKILL.md     # Skill 7: Automated WebGL2 Browser Playtesting via MCP
        ├── dalat-multiplayer-testing/SKILL.md     # Skill 8: Colyseus Room, Binary Wire & 30-Bot Swarm Testing
        ├── dalat-performance-profiling/SKILL.md   # Skill 9: FPS, P95 Frame Jank, Draw Calls & Memory Profiling
        ├── dalat-bug-triage/SKILL.md              # Skill 10: Telemetry & Reproduction-First Bug Triage
        ├── dalat-regression-testing/SKILL.md      # Skill 11: Unit, Protocol & Golden E2E Regression Suite
        └── dalat-release-validation/SKILL.md      # Skill 12: Pre-Release Smoke, Canary & Rollback Validation
```

---

## 3. Specification of the 12 Reusable Studio Skills

---

### Skill 1: `dalat-game-audit` (Game Auditing)
- **Purpose**: Perform an evidence-backed technical and experiential audit of any subsystem in `@dalat/web`, `@dalat/server`, or `@dalat/protocol` without mutating code.
- **Inputs**: `targetSubsystem` (`rendering` | `gameplay` | `scooter` | `multiplayer` | `ui` | `persistence`), `auditDepth` (`quick` | `full`).
- **Execution Procedure**:
  1. Inspect source files in the target workspace and cross-reference shared contracts in `packages/protocol/src/`.
  2. Call `dalat-game-ops-mcp/get_game_status`, `get_scene_snapshot`, and `get_performance_metrics`.
  3. Compare runtime metrics and code patterns against studio SLAs (60 FPS desktop, `< 180` draw calls, zero `useFrame` allocations, `12 Hz` binary packet size `<= 496 B`).
- **Required Evidence**: Exact `file://` links with line numbers + runtime JSON snapshot from `dalat-game-ops-mcp`.
- **Acceptance Criteria**: Every finding must include severity (`S0..S3`), file/line citation, runtime metric proof, and concrete remediation owner.
- **Output Format**: Structured Markdown Audit Report (`docs/ai-studio/reports/audit-<subsystem>-<date>.md`).

---

### Skill 2: `dalat-gameplay-design` (Gameplay Design)
- **Purpose**: Design new landmarks, social activities, vehicle physics tuning, or seasonal Đà Lạt events that fit seamlessly into the `900m × 900m` analytical terrain.
- **Inputs**: `featureBrief`, `targetLandmarkId` (optional), `targetPlayerCount` (`1..32`).
- **Execution Procedure**:
  1. Read `packages/protocol/src/landmarks.ts`, `terrain.ts`, and `atmosphere.ts`.
  2. Query exact terrain elevation and slope via `sampleTerrainHeight(x, z)` and `sampleTerrainGradient(x, z)` for all proposed coordinates.
  3. Define interaction radius, priority in `computeNearestInteraction` (`interactions.ts`), Colyseus schema impact (`schema.ts`), and Vietnamese diegetic copy.
- **Required Evidence**: Computed terrain height/slope table proving zero floating/buried geometry and non-overlapping interaction radii.
- **Acceptance Criteria**: Complete GDD containing coordinates, state transitions, physics constants, network cost estimate (`bytes/sec`), and QA test cases.
- **Output Format**: Markdown GDD in `docs/ai-studio/designs/<feature-slug>.md`.

---

### Skill 3: `dalat-game-development` (Game Development)
- **Purpose**: Implement gameplay controllers, vehicle physics (`scooterPhysics.ts`), audio synthesizers (`highlandAudio.ts`), or interaction handlers (`interactions.ts`) with strict type safety and deterministic frame pacing.
- **Inputs**: `TaskAssignmentPacket` (owned files, design spec, acceptance criteria).
- **Execution Procedure**:
  1. Verify active Git branch/worktree and confirm target files match `ownedFiles[]`.
  2. Implement changes using frame-rate-independent exponential smoothing (`1 - Math.exp(-lambda * dt)`) and pre-allocated module-scope scratch objects.
  3. If new state needs QA inspection, expose read-only fields on `window.__DALAT_QA__.getState()` (`qaBridge.ts`).
  4. Run `bun run --cwd apps/web typecheck` and relevant `bun test` unit tests.
- **Required Evidence**: Clean `git diff --stat`, `tsc --noEmit` exit `0`, unit test pass log.
- **Acceptance Criteria**: Zero TypeScript errors, zero new global allocations inside `useFrame`, and all unit assertions green.
- **Output Format**: Implementation Handoff Summary attached to the branch/PR.

---

### Skill 4: `dalat-r3f-threejs` (Three.js / React Three Fiber Development)
- **Purpose**: Author and modify R3F 3D components, `InstancedMesh` foliage/crowds, custom GLSL shaders (`CloudSeaSystem.tsx`, `CinematicPostProcessing.tsx`), and `three-mesh-bvh` colliders (`colliderRegistry.ts`).
- **Inputs**: Target 3D component path, visual/shader requirements, target quality tiers (`high`, `medium`, `mobile`).
- **Execution Procedure**:
  1. Ensure all static props > 8 instances use `THREE.InstancedMesh` or merged buffer geometries.
  2. Register walkable surfaces in `colliderRegistry.floorCollider` and solid barriers in `colliderRegistry.obstacleCollider` (`MeshBVH`).
  3. Scale shader raymarch steps by `qualityTier` (`high: 28`, `medium: 20`, `mobile: 12`) and dispose geometries/materials/textures on unmount.
  4. Capture visual snapshots across at least 3 atmospheric phases (`golden_cloud_sea`, `clear_highland_morning`, `starry_pine_night`) via `dalat-game-ops-mcp/capture_game_snapshot`.
- **Required Evidence**: `dalat-game-ops-mcp/get_scene_snapshot` (draw calls, triangle count, geometries) + 3 atmospheric screenshots.
- **Acceptance Criteria**: Zero WebGL shader errors, draw calls `<= 180` (`high` tier), and verified BVH collision response.
- **Output Format**: Scene & Shader Verification Card with embedded metrics and screenshot paths.

---

### Skill 5: `dalat-blender-asset-pipeline` (Blender & GLB Asset Pipeline)
- **Purpose**: Generate, inspect, decimate, and compress 3D `.glb` assets for `apps/web/public/models/` so they meet web download and GPU vertex budgets.
- **Inputs**: Source `.glb` or Blender scene, asset category (`characters` | `foliage` | `props` | `landmarks`), triangle budget.
- **Execution Procedure**:
  1. If using Blender MCP (`blender/get_scene_info`, `blender/execute_blender_code`), verify scale (`1 unit = 1 meter`), origin at ground contact point (`y = 0`), and clean normals.
  2. Run `bun run tools/asset-pipeline/optimizeAssets.ts` (welds vertices, simplifies with `MeshoptSimplifier` at `ratio: 0.75`, resizes textures to `<= 1024×1024`, quantizes, and applies `EXT_meshopt_compression`).
  3. Verify asset load time and decoded triangle count in-engine via `dalat-game-ops-mcp/get_asset_report`.
- **Required Evidence**: Before/after `.glb` file sizes, triangle counts, and in-engine render screenshot.
- **Acceptance Criteria**: Individual prop `.glb` `<= 450 KB`, character rig `.glb` `<= 700 KB`, total `apps/web/public/models/` directory `<= 3.5 MB`.
- **Output Format**: Asset Optimization Manifest table.

---

### Skill 6: `dalat-ux-evaluation` (UX, Accessibility & Mobile Multi-Touch Evaluation)
- **Purpose**: Audit and verify the diegetic Vietnamese HUD (`DiegeticHUD.tsx`), onboarding flow, and mobile multi-touch controls (`MobileTouchControls.tsx`) across desktop and mobile viewports.
- **Inputs**: Target UI flow or component, viewports (`1440×900`, `390×844`, `320×568`).
- **Execution Procedure**:
  1. Launch browser via `dalat-game-ops-mcp/run_game_scenario` across all 3 viewports.
  2. Check bounding boxes (`getBoundingClientRect()`) of all visible HUD panels to verify zero overlap and zero viewport overflow.
  3. Simulate 2-finger simultaneous touch (`Touch.identifier = 0` on joystick + `Touch.identifier = 1` on look zone + pinch gesture) and verify `moveId` and `lookId` remain isolated without camera snapping or stuck keys.
  4. Verify Vietnamese diacritics, button tap target dimensions (`>= 44×44 px` on mobile), and keyboard shortcut hints (`[E]`, `[F]`, `[G]`, `[P]`, `[M]`).
- **Required Evidence**: Screenshots at `1440×900`, `390×844`, and `320×568` + DOM bounding-box overlap check JSON (`overlaps: 0`).
- **Acceptance Criteria**: `0` HUD overlaps, `0` clipped text labels on `320×568`, and 100% pass on 2-finger simultaneous touch test.
- **Output Format**: UX & Multi-Touch Audit Matrix.

---

### Skill 7: `dalat-browser-playtesting` (Browser Playtesting)
- **Purpose**: Execute deterministic end-to-end gameplay scenarios in a real WebGL2 browser via `dalat-game-ops-mcp`.
- **Inputs**: `scenarioName` (`onboarding` | `landmark_tour` | `scooter_60kmh_jump` | `scooter_tandem_ride` | `cozy_activities` | `polaroid_capture` | `full_golden`).
- **Execution Procedure**:
  1. Ensure `:2567` (Colyseus) and `:5173` (Vite) are running via `get_game_status`.
  2. Run `dalat-game-ops-mcp/run_game_scenario` for the target scenario.
  3. Assert player state transitions (`position`, `ridingScooterId`, `ridingRole`, `scooterSpeedKmh`, `activeActivity`, `visitedCount`) and inspect browser console/page errors.
- **Required Evidence**: Scenario execution JSON trace + before/after screenshots + console error array (`length === 0`).
- **Acceptance Criteria**: All scenario assertions pass, `consoleErrors.length === 0`, `pageErrors.length === 0`.
- **Output Format**: Playtest Execution Report JSON & Markdown summary.

---

### Skill 8: `dalat-multiplayer-testing` (Multiplayer & Bot Swarm Testing)
- **Purpose**: Validate authoritative Colyseus state sync, `12 Hz` binary AOI filtering (`wire.ts`), two-player tandem scooter riding, bench locking, and 30-bot swarm stability.
- **Inputs**: `botCount` (default `20`, max `31`), `durationSec` (default `30`), `testTandem` (`boolean`).
- **Execution Procedure**:
  1. Spawn two independent browser contexts (Player A = Driver, Player B = Passenger) or connect `botSwarm.ts` bots.
  2. Verify binary `OP_SERVER_SNAPSHOT` (`0x02`) delivers near-tier (`< 58m`, `12B`) Hermite states and far-tier (`58m..240m`, `8B`) lantern beacons.
  3. Test seat contention (two clients requesting the same bench or scooter driver seat within `10ms` → server grants exactly one).
  4. Poll `dalat-game-ops-mcp/get_multiplayer_rooms` and `get_network_metrics` for RTT, packet rate, and `pose_correct` rubber-band counts.
- **Required Evidence**: Server room metrics JSON, client `multiplayer.nearbyCount`, and `pose_correct` count (`0` during normal 60 km/h scooter driving).
- **Acceptance Criteria**: Zero server exceptions, room tick P95 `< 4.0ms` at `30` bots, deterministic seat locking, and smooth tandem passenger synchronization.
- **Output Format**: Multiplayer Synchronization & Load Report.

---

### Skill 9: `dalat-performance-profiling` (Performance Profiling)
- **Purpose**: Measure and enforce client GPU/CPU frame budgets and server simulation budgets across standardized camera paths and crowd loads.
- **Inputs**: `benchmarkId` (`B1_dawn_bridge_solo` | `B2_scooter_60kmh_descent` | `B3_crowd_25_peers` | `B4_mobile_tier`), `durationSec` (`20`).
- **Execution Procedure**:
  1. Teleport to benchmark start coordinates and set atmosphere phase via `dalat-game-ops-mcp`.
  2. Sample `get_performance_metrics` over `20s` (`1,200` frames): collect `avgFps`, `p95FrameTimeMs`, `frameJankCount` (`dt > 50ms`), `drawCalls`, `triangles`, `jsHeapUsedMb`, and `adaptiveQualityTier`.
  3. Compare against stored baseline in `docs/ai-studio/baselines/perf-baseline.json`.
- **Required Evidence**: Time-series JSON metrics and baseline delta table.
- **Acceptance Criteria**: Desktop `avgFps >= 55` (CI headless WebGL2 `>= 35`), `p95FrameTimeMs <= 24ms`, `drawCalls <= 180`, memory growth `< 10 MB` after GC.
- **Output Format**: Performance Benchmark Delta Card.

---

### Skill 10: `dalat-bug-triage` (Bug Triage & Root-Cause Analysis)
- **Purpose**: Reproduce reported player bugs or telemetry anomalies, isolate the exact offending file/line, classify severity/risk, and generate an actionable fix ticket.
- **Inputs**: Bug report description, screenshot/video, or error stack trace.
- **Execution Procedure**:
  1. Reconstruct the exact world state (`position`, `atmospherePhase`, `ridingScooterId`, `viewport`) using `dalat-game-ops-mcp`.
  2. Capture `get_player_state`, `get_interaction_state`, and console logs at the moment of failure.
  3. Trace the code path across `apps/web`, `packages/protocol`, and `apps/server` to identify the root cause and classify Severity (`S0` Blocker .. `S3` Minor) and Risk Level (`L1..L3`).
- **Required Evidence**: Deterministic reproduction script/scenario that fails before the fix + exact `file://` root-cause location.
- **Acceptance Criteria**: Reproducible failure case documented and mapped to a single primary owner agent.
- **Output Format**: GitHub Issue (`type:bug`) populated with Reproduction Steps, Evidence, Root Cause, and Owned Files.

---

### Skill 11: `dalat-regression-testing` (Full Regression Testing)
- **Purpose**: Execute the complete pyramid of static checks, unit tests, protocol round-trip tests, and golden WebGL2 playtests before any PR enters review.
- **Inputs**: Target git branch / PR number.
- **Execution Procedure**:
  1. Run workspace typecheck (`tsc --noEmit` across `packages/protocol`, `apps/server`, `apps/web`, `tools/dalat-game-qa-mcp`).
  2. Run `bun test` unit & protocol suites (`terrain.test.ts`, `wire.test.ts`, `scooterPhysics.test.ts`).
  3. Run `bun run build` to verify production Vite bundle compilation.
  4. Run `bun run qa:playtest` (`runGoldenPlaytest.ts`) with headless WebGL2 Chrome + 10-bot swarm.
- **Required Evidence**: Exit codes (`0` for all 4 stages) + `test-results/golden-playtest-report.json`.
- **Acceptance Criteria**: 100% pass rate across all 4 stages with `0` console/page errors.
- **Output Format**: Regression Gate Certificate attached to PR comment.

---

### Skill 12: `dalat-release-validation` (Release & Canary Validation)
- **Purpose**: Verify staging deployments and post-deploy production health before marking a release `VERIFIED` or triggering automated rollback.
- **Inputs**: `targetEnvironment` (`staging` | `production`), `webUrl`, `serverUrl`, `expectedCommitSha`.
- **Execution Procedure**:
  1. Probe `GET <serverUrl>/health`, `GET <serverUrl>/api/channels`, and `GET <serverUrl>/api/world-memory` (assert HTTP `200`, `uptimeSec > 0`, valid JSON schema).
  2. Launch headless browser against `<webUrl>` via `dalat-game-ops-mcp` (`read_only` mode on production; `test_execution` on staging).
  3. Verify WebSocket connection (`connectionStatus === 'connected'`), FPS `>= 35`, `0` console/network errors, and intact Polaroid/Wind Chime world memory.
- **Required Evidence**: HTTP health check response, staging/prod screenshot, and network connection state.
- **Acceptance Criteria**: HTTP `200` on all endpoints, active Colyseus room join within `3.0s`, `0` runtime exceptions.
- **Output Format**: Release Validation Sign-Off Report (`VERIFIED` or `ROLLBACK_REQUIRED`).
