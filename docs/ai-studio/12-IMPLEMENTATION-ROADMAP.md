# 12 — Phased Implementation Roadmap (Phases 1 to 5)
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Current Status:** **Phase 1 Complete** (Read-Only Repository Discovery, Technical Audit & Architecture Blueprint)

---

## 1. Roadmap Overview & Dependency Graph

The transformation of **Đà Lạt Săn Mây** into a Semi-Autonomous AI Game Studio is structured into **5 sequential, dependency-ordered phases** so that observability, deterministic safety guardrails, and automated testing are in place *before* autonomous agents are permitted to merge code or run unattended schedules.

```mermaid
flowchart LR
    P1["PHASE 1 (DONE)<br/>Discovery, Audit &<br/>Studio Blueprint"] --> P2["PHASE 2 (Days 1-3)<br/>Observability, Guardrails &<br/>dalat-game-ops-mcp v2"]
    P2 --> P3["PHASE 3 (Days 4-7)<br/>Unit/Protocol/WebGL2 Tests,<br/>CI/CD & Task Templates"]
    P3 --> P4["PHASE 4 (Days 8-11)<br/>Controlled Multi-Agent<br/>Execution & Modularization"]
    P4 --> P5["PHASE 5 (Days 12-14)<br/>Scheduled Sidecar Automations<br/>& Continuous Improvement"]
```

---

## 2. Detailed Phase Breakdown

---

### PHASE 1 — Discovery, Technical Audit & Studio Blueprint (COMPLETED)
- **Objective**: Inspect 100% of the repository (`packages/protocol`, `apps/server`, `apps/web`, `tools/dalat-game-qa-mcp`), verify Antigravity customization conventions, and produce the 20-document architecture suite in `docs/ai-studio/`.
- **Status**: **100% Complete (Read-Only compliance verified).**

---

### PHASE 2 — Observability, Guardrails & `dalat-game-ops-mcp` v2
- **Objective**: Establish deterministic safety hooks (`.agents/hooks.json`), hierarchical studio rules (`AGENTS.md`), upgrade `tools/dalat-game-qa-mcp` into the 10-tool `dalat-game-ops-mcp` server with 4-tier RBAC, and wire lightweight client/server telemetry (`/api/telemetry`, `/api/metrics`).
- **Dependencies**: Phase 1 Blueprint approval by Human Product Owner.
- **Estimated Complexity**: **Medium (`2–3 days`)**.
- **Files to Create / Modify**:
  - **Create**:
    - `AGENTS.md`, `apps/web/AGENTS.md`, `apps/server/AGENTS.md`, `packages/protocol/AGENTS.md`
    - `.agents/hooks.json`, `.agents/hooks/pre-tool-guard.ts`, `.agents/hooks/pre-command-guard.ts`
    - `.agents/plugins/dalat-studio-ops/.gemini-plugin/plugin.json`, `.agents/plugins/dalat-studio-ops/mcp_config.json`
    - `.env.example`
  - **Modify**:
    - `apps/web/src/App.tsx` (enable `qaBridge.ts` when `VITE_ENABLE_QA_BRIDGE === 'true'` or valid `?qa_token=`).
    - `apps/web/src/qa/qaBridge.ts` (add `getSceneMetrics()`, `getRendererInfo()`, `scooterState`, `scooters[]`, and `read_only` mode check).
    - `tools/dalat-game-qa-mcp/src/index.ts` (implement the 10 `dalat-game-ops-mcp` tools, cross-platform Chrome discovery, and `DALAT_MCP_PERMISSION_TIER` enforcement).
    - `apps/server/src/index.ts` & `apps/server/src/CloudHuntingRoom.ts` (add `POST /api/telemetry`, `GET /api/metrics`, per-socket `share_polaroid` cooldown, and tick P95 timing).
- **Required Tools**: `write_file`, `edit_file`, `run_command` (`bun run typecheck`).
- **Risks**: Accidental exposure of mutating QA methods in production (mitigated by strict `read_only` default and room `QA-Test-*` channel guard).
- **Acceptance Criteria & Definition of Done (DoD)**:
  1. All 10 MCP tools in `dalat-game-ops-mcp` return valid Zod-typed JSON against local `:5173`/`:2567`.
  2. `DALAT_MCP_PERMISSION_TIER=read_only` deterministically blocks `run_game_scenario` and state mutations.
  3. `.agents/hooks.json` deterministically blocks `git push origin main` and edits to `.env`.
  4. `GET http://localhost:2567/api/metrics` returns live room, tick P95, and telemetry counters.

---

### PHASE 3 — Automated Testing Pyramid, CI/CD & Task Governance
- **Objective**: Author the unit/protocol test suite (`0` → `40+` tests), upgrade `runGoldenPlaytest.ts` to cover 2-seater Honda Super Cub 50 driving/tandem/mobile multi-touch, create `.github/workflows/ci-gate.yml`, and install the 12 Antigravity skills in `.agents/skills/`.
- **Dependencies**: Phase 2 (`dalat-game-ops-mcp` v2 & telemetry endpoints).
- **Estimated Complexity**: **Medium-High (`3–4 days`)**.
- **Files to Create / Modify**:
  - **Create**:
    - `.agents/skills/<12-skill-folders>/SKILL.md` & `.agents/skills.json`
    - `packages/protocol/src/__tests__/terrain.test.ts`
    - `packages/protocol/src/__tests__/wire.test.ts`
    - `apps/web/src/gameplay/__tests__/scooterPhysics.test.ts`
    - `apps/server/src/__tests__/roomAuthority.test.ts`
    - `tools/asset-pipeline/validateAssets.ts`
    - `docs/ai-studio/baselines/perf-baseline.json`
    - `.github/workflows/ci-gate.yml`, `.github/ISSUE_TEMPLATE/studio-task.yml`, `.github/pull_request_template.md`, `.github/CODEOWNERS`
  - **Modify**:
    - `package.json` (add root scripts: `"typecheck"`, `"test"`, `"qa:assets"`, `"stress:bots:ci"`).
    - `apps/server/src/botSwarm.ts` (add `--ci --duration=20` flag that exits `0` or `1` with JSON summary).
    - `tools/dalat-game-qa-mcp/src/runGoldenPlaytest.ts` (add assertions for Super Cub 50 60 km/h crest jump, tandem passenger riding, and mobile `320×568` multi-touch).
- **Required Tools**: Bun test runner (`bun test`), Puppeteer headless WebGL2 Chrome, GitHub Actions.
- **Risks**: Headless Chrome WebGL2 SwiftShader FPS variance in GitHub Actions runners (mitigated by separate CI vs. local hardware FPS thresholds while keeping draw-call and triangle budgets identical).
- **Acceptance Criteria & Definition of Done (DoD)**:
  1. `bun run typecheck` and `bun test` execute in `< 25s` with 100% pass rate across all workspaces.
  2. `bun run qa:playtest` passes 100% of golden scenarios (including Super Cub 50 + mobile multi-touch) with `0` console/page errors.
  3. `.github/workflows/ci-gate.yml` classifies PR risk levels (`L1` / `L2` / `L3`) and blocks unapproved `L3` merges.

---

### PHASE 4 — Controlled Multi-Agent Execution & Megacomponent Modularization
- **Objective**: Activate the 9-agent roster (`define_subagent` / `invoke_subagent` with `Workspace: "share"`), modularize the two high-contention files (`HeroLandmarks.tsx` and `DiegeticHUD.tsx`) so multiple agents can work in parallel without file-lock bottlenecks, and execute 3 supervised pilot sprints.
- **Dependencies**: Phase 3 (CI gates, unit tests, and skills active).
- **Estimated Complexity**: **Medium (`3–4 days`)**.
- **Files to Create / Modify**:
  - **Modularize `HeroLandmarks.tsx` (`1,531` lines)** into `apps/web/src/world/landmarks/` (`WoodenBridgeLandmark.tsx`, `PineWhisperCampLandmark.tsx`, `TuiMoToCafeLandmark.tsx`, `OldPineChurchLandmark.tsx`, `HoXuanHuongDockLandmark.tsx`, `ThungLungTinhYeuLandmark.tsx`, `HeroLandmarks.tsx` barrel).
  - **Modularize `DiegeticHUD.tsx` (`1,508` lines)** into `apps/web/src/ui/hud/` (`TopAtmosphereBar.tsx`, `ScooterDashboardHUD.tsx`, `ProximityPromptPill.tsx`, `WorldMapModal.tsx`, `PolaroidLightboxModal.tsx`, `WindChimeWishModal.tsx`, `DiegeticHUD.tsx` barrel).
- **Required Tools**: `invoke_subagent` (`Workspace: "share"`), `dalat-regression-testing`, `dalat-performance-profiling`.
- **Risks**: Visual or state regressions during component extraction (mitigated by running full `runGoldenPlaytest.ts` before/after screenshot diffs).
- **Acceptance Criteria & Definition of Done (DoD)**:
  1. No single file in `apps/web/src/world/` or `apps/web/src/ui/` exceeds `500` lines.
  2. Parallel agent wave (`dalat-env-artist` editing a landmark + `dalat-ux-designer` editing a HUD modal + `dalat-game-dev` tuning scooter physics) completes in isolated `Workspace: "share"` worktrees and merges with `0` conflicts.

---

### PHASE 5 — Scheduled Automations & Continuous Autonomous Operation
- **Objective**: Install and enable the 6 recurring Antigravity scheduled sidecars (`~/.gemini/config/sidecars/<id>/sidecar.json`), validate `Level 1` auto-merge and `Level 2/3` escalation loops over a 7-day burn-in window, and calibrate telemetry baselines.
- **Dependencies**: Phase 4 proven stable across 3 supervised pilot sprints.
- **Estimated Complexity**: **Low-Medium (`2–3 days`)**.
- **Files to Create / Modify**:
  - `~/.gemini/config/sidecars/dalat-daily-health-check/sidecar.json`
  - `~/.gemini/config/sidecars/dalat-perf-regression-scan/sidecar.json`
  - `~/.gemini/config/sidecars/dalat-ux-funnel-review/sidecar.json`
  - `~/.gemini/config/sidecars/dalat-daily-studio-planning/sidecar.json`
  - `~/.gemini/config/sidecars/dalat-pr-qa-review/sidecar.json`
  - `~/.gemini/config/sidecars/dalat-daily-executive-summary/sidecar.json`
- **Acceptance Criteria & Definition of Done (DoD)**:
  1. All 6 sidecars validate cleanly and appear in `sidecar://dashboard` for Human Product Owner toggle activation.
  2. Studio completes 7 consecutive days of automated `OBSERVE → DETECT → ANALYZE → PRIORITIZE → ASSIGN → IMPLEMENT → TEST → REVIEW → APPROVE → DEPLOY → MONITOR → IMPROVE` cycles with zero unrecovered failures.
