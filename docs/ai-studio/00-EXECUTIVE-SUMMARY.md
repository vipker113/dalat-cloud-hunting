# 00 — Executive Summary: Autonomous AI Game Studio Blueprint
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Repository:** `/Users/admin/blender/dalat_cloud_hunting` (`git@github.com:vipker113/dalat-cloud-hunting.git`)  
**Role:** CTO, Principal Software Architect & AI Studio Architect (Gemini 4 Argon High)  
**Phase:** Phase 1 — Repository Discovery, Technical Audit & Architecture Blueprint (Read-Only)

---

## 1. Strategic Vision & Purpose

**Đà Lạt Săn Mây** (*Da Lat Cloud Hunting*) is an online 3D multiplayer social exploration game built on a custom Bun + TypeScript monorepo combining a **React 19 + Three.js (`@react-three/fiber`) WebGL2 client** (`@dalat/web`), an **authoritative Colyseus v0.18 multiplayer server** (`@dalat/server`), and a **deterministic shared math/wire protocol package** (`@dalat/protocol`). Players explore a `900m × 900m` (`1,450m–1,650m` ASL) pine-forested Đà Lạt highland basin at dawn, ride two-seater vintage Honda Super Cub 50 (`49-AA`) scooters across steep mountain trails, hunt dynamic raymarched cloud seas, brew Phin coffee, roast acoustic campfire marshmallows, hang wind-chime wishes, and capture 3D Polaroid memories.

This blueprint defines a practical, engineering-grounded architecture to transform the repository into a **Semi-Autonomous AI Game Studio** operated by a single human **Product Owner / Game Director** and orchestrated by **Gemini 4 Argon** across specialized execution agents.

```mermaid
flowchart LR
    OBSERVE["1. OBSERVE<br/>Telemetry & Runtime Ops"] --> DETECT["2. DETECT<br/>Anomaly & Regression Scan"]
    DETECT --> ANALYZE["3. ANALYZE<br/>Root-Cause & Code Audit"]
    ANALYZE --> PRIORITIZE["4. PRIORITIZE<br/>Risk/Impact Scoring"]
    PRIORITIZE --> ASSIGN["5. ASSIGN<br/>File-Ownership Lock"]
    ASSIGN --> IMPLEMENT["6. IMPLEMENT<br/>Isolated Worktree Agent"]
    IMPLEMENT --> TEST["7. TEST<br/>Unit, Bot Swarm & WebGL2 QA"]
    TEST --> REVIEW["8. REVIEW<br/>Cross-Agent Code Audit"]
    REVIEW --> APPROVE["9. APPROVE<br/>L1 Auto / L2-L3 Human Gate"]
    APPROVE --> DEPLOY["10. DEPLOY<br/>Staging → Smoke → Prod"]
    DEPLOY --> MONITOR["11. MONITOR<br/>Canary & P95 Guardrails"]
    MONITOR --> IMPROVE["12. IMPROVE<br/>Backlog & Skill Evolution"]
    IMPROVE -.-> OBSERVE
```

---

## 2. Snapshot of Current Repository Reality

Every architectural decision in this document is grounded in verified facts from the codebase:

| Domain | Verified Implementation (Existing) | Critical Gaps & Limitations (To Solve) |
| :--- | :--- | :--- |
| **Monorepo & Build** | Bun Workspaces (`packages/protocol`, `apps/server`, `apps/web`, `tools/dalat-game-qa-mcp`), TypeScript `^5.8.2`, Vite `^6.2.0` (`package.json`). | No linter (`biome`/`eslint`), no `bun test` unit test suite (`0` test files), no root `typecheck` orchestration script. |
| **3D World & Engine** | `900m × 900m` analytical $C^2$ terrain (`packages/protocol/src/terrain.ts`), `4×4` frustum-culled terrain chunks (`DaLatWorldTerrain.tsx`), `three-mesh-bvh` dual colliders (`colliderRegistry.ts`), raymarched cloud sea + 4-pass custom `EffectComposer` (`CinematicPostProcessing.tsx`). | Single-file megacomponents (`HeroLandmarks.tsx` is `65 KB` / `1,531` lines; `DiegeticHUD.tsx` is `76 KB` / `1,508` lines), risking merge collisions if multiple agents edit landmarks or UI concurrently. |
| **Gameplay & Physics** | Capsule player controller (`PlayerController.tsx`), two-seater Honda Super Cub 50 (`SuperCub50Vehicle.tsx`, `scooterPhysics.ts`) with 60+ km/h airborne ballistic physics & tandem riding, rigged Ready Player Me avatars (`HighlandAvatar.tsx`), procedural WebAudio (`highlandAudio.ts`). | Client-driven physics with server token-bucket validation (`maxSlack = 24.0m` in `CloudHuntingRoom.ts`); passenger state recovery on sudden driver disconnect requires strict regression coverage. |
| **Multiplayer & Backend** | Colyseus `0.18.27` on Bun (`:2567`), hybrid sync: `@colyseus/schema` v5 metadata + custom `12 Hz` (`83ms`) binary wire protocol (`wire.ts`: `11-byte` client move, `12-byte` near-AOI peer, `8-byte` far-AOI beacon), 5 server-side `AmbientHikerController` bots (`ambientHikers.ts`). | Single-process in-memory room registry (`activeCloudRooms` array in `CloudHuntingRoom.ts`) without Redis Presence/Driver; `32` players/room cap; no user authentication or rate-limiting on REST endpoints. |
| **Persistence** | Local JSON store (`apps/server/data/world_memory.json`) capped at `24` Polaroids (`650 KB` base64 limit) and `30` Wind Chimes, with optional fire-and-forget REST replication to Supabase (`apps/server/src/persistence.ts`). | Ephemeral container disk on Render free tier wipes `world_memory.json` on redeploy if `SUPABASE_URL` / `SUPABASE_ANON_KEY` are unset; client `@supabase/supabase-js` dependency in `apps/web/package.json` is unused. |
| **QA & MCP Tooling** | Dev-only `window.__DALAT_QA__` bridge (`apps/web/src/qa/qaBridge.ts`), prototype 8-tool Puppeteer MCP server (`tools/dalat-game-qa-mcp/src/index.ts`), golden playtest runner (`runGoldenPlaytest.ts`), and 30-bot swarm load script (`apps/server/src/botSwarm.ts`). | `__DALAT_QA__` is compiled out in production/staging (`if (import.meta.env.DEV)`); MCP server hardcodes macOS Chrome path (`/Applications/Google Chrome.app/...`) and localhost ports (`5173`/`2567`). |
| **CI/CD & Telemetry** | `Dockerfile` (`oven/bun:1.2-alpine`), `render.yaml` (free tier), `apps/web/vercel.json`. Client tracks FPS/frameJank/TTFI in Zustand (`gameStore.ts`). | **`.github/` directory does not exist** (zero GitHub Actions workflows, zero PR gates). Client `uxMetrics` / `perfMetrics` are never sent to the server; zero external error or performance telemetry. |

---

## 3. Target Studio Architecture & Key Innovations

To operate **Đà Lạt Săn Mây** as a safe, high-velocity Semi-Autonomous AI Game Studio without over-engineering or bloating infrastructure costs, the blueprint establishes five core pillars:

1. **Antigravity-Native Customization Hierarchy (`.agents/` + `AGENTS.md`)**:
   - Uses verified Antigravity workspace conventions: hierarchical `AGENTS.md` rule files (capped under `24 KB`), `.agents/skills/<skill-name>/SKILL.md` for 12 reusable studio procedures, `.agents/hooks.json` for deterministic `PreToolUse` / `PostToolUse` safety enforcement, and `~/.gemini/config/sidecars/<id>/sidecar.json` (`"builtin": "schedule"`) for recurring autonomous studio routines.
2. **9-Agent Specialized Studio Roster with Strict File-Ownership Locks**:
   - **Game Director / Orchestrator** (`pro`) coordinates 8 domain specialists (**Senior Game Designer**, **Senior Game Developer**, **3D Environment Artist**, **UX/UI Designer**, **QA Automation Engineer**, **Performance Engineer**, **Multiplayer / Backend Engineer**, **Product Analyst**).
   - Agents execute in parallel **only** via isolated `Workspace: "share"` (Git worktree-style shared repository storage) when their file-ownership manifests are disjoint.
3. **Production-Grade `dalat-game-ops-mcp` Server**:
   - Evolves `tools/dalat-game-qa-mcp/src/index.ts` into `dalat-game-ops-mcp` exposing 10 strongly-typed Zod tools (`get_game_status`, `get_scene_snapshot`, `get_player_state`, `get_performance_metrics`, `get_asset_report`, `get_interaction_state`, `get_multiplayer_rooms`, `get_network_metrics`, `run_game_scenario`, `capture_game_snapshot`) governed by 4 strict permission tiers (`read_only`, `test_execution`, `staging_write`, and `production_write` disabled by default).
4. **3-Tier Risk Policy & Automated Quality Gates**:
   - **Level 1 (Low Risk)**: Docs, tests, isolated CSS/tuning fixes → eligible for auto-merge only after passing Typecheck + Unit Tests + Headless WebGL2 Golden Playtest + cross-agent review.
   - **Level 2 (Medium Risk)**: Gameplay controllers (`PlayerController.tsx`, `scooterPhysics.ts`), shaders (`CloudSeaSystem.tsx`), UI components (`DiegeticHUD.tsx`) → requires automated visual/FPS diff + Game Director sign-off (or Human Owner approval for core feel changes).
   - **Level 3 (High Risk)**: Wire protocol (`packages/protocol/src/wire.ts`), Colyseus room authority (`CloudHuntingRoom.ts`), persistence/DB (`persistence.ts`), deployment/CI configs → **mandatory Human Product Owner approval**.
5. **Lightweight Zero-Cost Telemetry & Benchmark Baselines**:
   - Extends `apps/server/src/index.ts` and `apps/server/src/persistence.ts` with `/api/telemetry` (client session beacon) and `/api/metrics` (server room/RTT/memory snapshot) backed by existing Supabase / JSON storage, eliminating expensive third-party APM bills while giving the **Product Analyst** and **Performance Engineer** real P95 FPS, frame-jank, TTFI, and multiplayer desync data.

---

## 4. Document Suite Index (`docs/ai-studio/`)

### Numbered Architecture Blueprint Suite (Section 15)
- [00-EXECUTIVE-SUMMARY.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/00-EXECUTIVE-SUMMARY.md) — Executive overview, capability matrix, and studio blueprint summary.
- [01-CURRENT-SYSTEM-ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/01-CURRENT-SYSTEM-ARCHITECTURE.md) — End-to-end monorepo, rendering, BVH physics, and hybrid network architecture.
- [02-CURRENT-TECH-STACK.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/02-CURRENT-TECH-STACK.md) — Complete inventory of runtime dependencies, build pipelines, shaders, and assets.
- [03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md) — Deep audit of gameplay controllers, Super Cub 50 physics, Colyseus rooms, and wire protocol.
- [04-AGENT-TEAM-DESIGN.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/04-AGENT-TEAM-DESIGN.md) — Detailed specifications for all 9 studio agents, permissions, file locks, and handoffs.
- [05-SKILLS-ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/05-SKILLS-ARCHITECTURE.md) — Specification of 12 reusable Antigravity skills (`.agents/skills/`), rules, and hooks.
- [06-MCP-ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/06-MCP-ARCHITECTURE.md) — Full specification of `dalat-game-ops-mcp`, 10 tool schemas, RBAC tiers, and bridge security.
- [07-TASK-ORCHESTRATION.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/07-TASK-ORCHESTRATION.md) — GitHub Issues/PR state machine, worktree isolation, and retry/escalation protocols.
- [08-CICD-AND-APPROVAL-WORKFLOW.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/08-CICD-AND-APPROVAL-WORKFLOW.md) — GitHub Actions workflows, WebGL2 & bot-swarm gates, and L1/L2/L3 approval matrix.
- [09-MONITORING-AND-TELEMETRY.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/09-MONITORING-AND-TELEMETRY.md) — Telemetry pipeline, FPS/RTT/UX metrics, and reproducible benchmark baselines.
- [10-AUTOMATIONS.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/10-AUTOMATIONS.md) — 6 scheduled studio workflows using Antigravity `schedule` sidecars and GitHub Actions.
- [11-SECURITY-AND-GOVERNANCE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/11-SECURITY-AND-GOVERNANCE.md) — Secret isolation, `.agents/hooks.json` guardrails, MCP RBAC, and emergency kill-switches.
- [12-IMPLEMENTATION-ROADMAP.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/12-IMPLEMENTATION-ROADMAP.md) — Phased execution plan (Phases 1–5) with file manifests, dependencies, and DoD.
- [13-TECHNICAL-RISKS-AND-DECISIONS.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/13-TECHNICAL-RISKS-AND-DECISIONS.md) — Architectural Decision Records (ADRs), verified facts vs. assumptions, and risk register.

### Current System Baseline References (Section 5)
- [CURRENT_SYSTEM_ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/CURRENT_SYSTEM_ARCHITECTURE.md)
- [CURRENT_TECH_STACK.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/CURRENT_TECH_STACK.md)
- [CURRENT_GAMEPLAY_SYSTEMS.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/CURRENT_GAMEPLAY_SYSTEMS.md)
- [CURRENT_MULTIPLAYER_ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/CURRENT_MULTIPLAYER_ARCHITECTURE.md)
- [CURRENT_INFRASTRUCTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/CURRENT_INFRASTRUCTURE.md)
- [CURRENT_TESTING_AND_MONITORING.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/CURRENT_TESTING_AND_MONITORING.md)
