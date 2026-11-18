# 08 — CI/CD Pipeline and Risk-Based Approval Policy
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Current State:** `.github/` directory is currently absent (`0` workflows). Deployment configs exist for Vercel ([apps/web/vercel.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/vercel.json)) and Render Docker ([Dockerfile](file:///Users/admin/blender/dalat_cloud_hunting/Dockerfile), [render.yaml](file:///Users/admin/blender/dalat_cloud_hunting/render.yaml)).

---

## 1. End-to-End CI/CD Pipeline Architecture (GitHub Actions)

Because the repository uses **Bun Workspaces** (`oven/bun:1.2`), the CI pipeline is designed around fast, cached Bun jobs running in parallel after dependency installation:

```mermaid
flowchart LR
    PR["Pull Request / Push"] --> Gate0["Job 1: Risk Classifier &<br/>Secret/Ownership Scan (15s)"]
    Gate0 --> Gate1["Job 2: Static Analysis<br/>tsc --noEmit (All 4 Workspaces) + Biome Lint (25s)"]
    Gate0 --> Gate2["Job 3: Unit & Protocol Tests<br/>bun test (terrain, wire, scooterPhysics) (15s)"]
    Gate0 --> Gate3["Job 4: 3D Asset & Bundle Budget<br/>Vite Build + .glb <= 3.5MB Audit (35s)"]
    Gate1 & Gate2 & Gate3 --> Gate4["Job 5: Multiplayer & Golden WebGL2 E2E<br/>Colyseus :2567 + 20-Bot Swarm + Headless Chrome (90s)"]
    Gate4 --> RiskRouter{"Risk Level Evaluation"}
    RiskRouter -->|"LEVEL 1 (Low Risk)<br/>+ QA Agent PASSED"| AutoMerge["Auto-Merge to main"]
    RiskRouter -->|"LEVEL 2 (Medium Risk)"| DirectorGate["Game Director + Perf Review<br/>(or Human Owner for Core Feel)"]
    RiskRouter -->|"LEVEL 3 (High Risk)"| HumanGate["Mandatory Human Product Owner<br/>GitHub Environment Approval"]
    AutoMerge & DirectorGate & HumanGate --> Staging["Deploy Staging<br/>(Vercel Preview + Render Staging)"]
    Staging --> Smoke["Post-Deploy Smoke & Canary<br/>(dalat-release-validation)"]
    Smoke -->|"PASSED + Human Prod Gate"| Prod["Production Release<br/>(Vercel Prod + Render Prod)"]
    Smoke -->|"FAILED"| Rollback["Automatic Rollback & Incident Issue"]
```

---

## 2. Detailed Evaluation of the 12 Pipeline Stages

| Stage | Tool / Command | Scope & Pass Threshold | Execution Time |
| :--- | :--- | :--- | :--- |
| **1. Secret & Ownership Scan** | `gitleaks` + `.agents/scripts/verify-ownership.ts` | `0` leaked credentials (`SUPABASE_*`, tokens); touched files match PR's declared risk tier & agent ownership manifest. | `~15s` |
| **2. Lint (`biome check`)** | `@biomejs/biome` (single fast binary for TS/React) | `0` lint errors, no unused variables, no `debugger` statements, no accidental `console.log` in 60 Hz `useFrame` loops. | `~10s` |
| **3. Typecheck** | `tsc --noEmit` across `packages/protocol`, `apps/server`, `apps/web`, `tools/dalat-game-qa-mcp` | `0` TypeScript errors across the entire monorepo. | `~20s` |
| **4. Unit Tests** | `bun test packages/protocol apps/web/src/gameplay` | 100% pass on deterministic math (`sampleTerrainHeight`, `sampleTerrainGradient`), wire quantization (`encodeClientMove`/`decodeClientMove`, `encodeServerSnapshotInto`/`decodeServerSnapshot`), and `stepScooterPhysics` (airborne launch, `bankRoll` damping, downhill touchdown). | `~10s` |
| **5. Integration Tests** | `bun test apps/server` | Spins up an in-memory `CloudHuntingRoom` instance (`:0`), verifies room join/leave, bench lock contention, scooter driver/passenger lock contention, speed token-bucket enforcement, and `world_memory.json` persistence bounds (`<= 24` Polaroids, `<= 30` Chimes). | `~15s` |
| **6. Asset Validation** | `bun run tools/asset-pipeline/validateAssets.ts` | Inspects `apps/web/public/models/**/*.glb`: verifies `EXT_meshopt_compression`, texture dimensions `<= 1024×1024`, individual prop `<= 450 KB`, character `<= 700 KB`, total `.glb` footprint `<= 3.5 MB`. | `~15s` |
| **7. E2E Browser Tests** | `bun run qa:playtest` (`runGoldenPlaytest.ts` on headless Chrome with `--use-gl=angle --use-angle=swiftshader`) | Verifies title card entry, WASD movement, all 9 landmarks, Super Cub 50 summon + 60 km/h ride, Phin coffee, campfire, wind chime wish, 3D Polaroid capture, and mobile `390×844` / `320×568` zero-overflow layout. Asserts `0` console/page errors. | `~75s` |
| **8. Multiplayer Swarm Test** | `bun run apps/server/src/botSwarm.ts --ci --bots=25 --duration=20` | Connects 25 concurrent WebSocket bots streaming `12 Hz` `OP_CLIENT_MOVE` packets; asserts `0` server exceptions, P95 room tick `< 4.0ms`, and `12 Hz` AOI snapshot delivery. | `~25s` |
| **9. Performance Benchmarks** | `dalat-game-ops-mcp/get_performance_metrics` during E2E run | Enforces `drawCalls <= 180`, `triangles <= 350,000`, `frameJankCount <= 5` (after warmup), and JS heap growth `< 10 MB`. | Piggybacks on Stage 7 |
| **10. Staging Deployment** | Vercel Preview URL + Render Staging Service | Automatically deployed on PR/merge to `staging` branch (`VITE_ENABLE_QA_BRIDGE=true` with `VITE_QA_BRIDGE_TOKEN` secret). | `~60s` |
| **11. Post-Deploy Smoke Tests** | `dalat-release-validation` skill against Staging URL | Verifies `GET /health` (`200`), `GET /api/channels` (`200`), WebSocket handshake, and live WebGL2 canvas boot. | `~30s` |
| **12. Production Release** | GitHub Environment `production` (Protected by Human Reviewer) | Deploys `apps/web` to Vercel Production and `apps/server` Docker image to Render Production, followed by a 5-minute `read_only` canary watch. | Human-gated |

---

## 3. Three-Tier Risk Classification & Approval Matrix

> [!IMPORTANT]
> **Passing CI alone never guarantees that a gameplay, shader, or protocol change is safe to ship.** Every PR is automatically classified into `LEVEL 1`, `LEVEL 2`, or `LEVEL 3` by inspecting the modified file paths in `.github/workflows/ci-gate.yml` (highest touched file tier wins).

### LEVEL 1 — LOW RISK (Auto-Merge Eligible After Verification)
- **Qualifying Scope**:
  - Documentation (`docs/**`, `README.md`, `AGENTS.md`).
  - Unit, integration, and E2E test files (`**/*.test.ts`, `**/*.spec.ts`, `tools/dalat-game-qa-mcp/**`).
  - Isolated Vietnamese copy typos, CSS spacing tweaks, or minor constants where `git diff` touches `<= 40` lines inside a single UI file (`apps/web/src/ui/**`) without changing state schemas.
- **Required Automated Checks**: All CI jobs green + independent `dalat-qa-engineer` sign-off.
- **Approval Policy**: **Autonomous Merge Allowed** by `dalat-orchestrator` (`gh pr merge --squash`) onto `staging` / `main`.

### LEVEL 2 — MEDIUM RISK (Multi-Agent + Director Gate; Human Gate for Core Feel)
- **Qualifying Scope**:
  - Gameplay controllers and vehicle physics (`apps/web/src/gameplay/**`, `scooterPhysics.ts`, `PlayerController.tsx`, `SuperCub50Vehicle.tsx`, `HighlandAvatar.tsx`).
  - 3D world geometry, shaders, lighting, and `.glb` assets (`apps/web/src/world/**`, `apps/web/src/environment/**`, `apps/web/public/models/**`).
  - Client state store & audio (`apps/web/src/store/gameStore.ts`, `apps/web/src/audio/**`).
  - Non-breaking server room logic (`apps/server/src/ambientHikers.ts`, `CloudHuntingRoom.ts` internal tuning).
- **Required Automated Checks**: All CI jobs green + Before/After Performance Benchmark Card (`dalat-perf-engineer`) + Visual Screenshot Carousel (`1440×900`, `390×844`, `320×568` from `dalat-qa-engineer`).
- **Approval Policy**:
  - **Auto-Deploy to Staging** after **Game Director (`dalat-orchestrator`) + QA + Perf Engineer** triad sign-off.
  - **Human Product Owner Approval Required** before promoting to Production if the PR alters player movement feel, camera behavior, or visual art direction.

### LEVEL 3 — HIGH RISK (Mandatory Human Product Owner Approval)
- **Qualifying Scope**:
  - Binary wire protocol & shared schemas (`packages/protocol/src/wire.ts`, `packages/protocol/src/types.ts`, `apps/server/src/schema.ts`).
  - Analytical terrain math (`packages/protocol/src/terrain.ts` — alters both client BVH and server anti-cheat height checks).
  - Persistence, database schemas, and REST API security (`apps/server/src/persistence.ts`, `apps/server/src/index.ts`).
  - CI/CD workflows, Dockerfiles, deployment manifests, and agent safety hooks (`.github/workflows/**`, `Dockerfile`, `render.yaml`, `apps/web/vercel.json`, `.agents/hooks.json`).
  - Any dependency addition/upgrade in `package.json` or `bun.lock`.
- **Required Automated Checks**: Full CI + 30-Bot Swarm Soak Test + Wire Compatibility Round-Trip Test + Security Audit.
- **Approval Policy**: **Strictly Blocked from Auto-Merge.** The Orchestrator posts a comprehensive Risk & Impact Brief and waits for explicit **Human Product Owner** approval on the GitHub PR and GitHub `production` Environment gate.

---

## 4. Automated vs. Human-Gated Action Matrix

| Studio Action | Level 1 (Low Risk) | Level 2 (Medium Risk) | Level 3 (High Risk) |
| :--- | :--- | :--- | :--- |
| Create branch & implement in worktree | Automated (Agent) | Automated (Agent) | Automated (Agent) |
| Run unit, WebGL2 E2E & bot-swarm tests | Automated (CI + QA Agent) | Automated (CI + QA Agent) | Automated (CI + QA Agent) |
| Merge PR to `staging` branch | Automated (`dalat-orchestrator`) | Automated after Triad Sign-Off (`Orchestrator + QA + Perf`) | **Human Owner Required** |
| Merge PR to `main` branch | Automated (`dalat-orchestrator`) | Automated for bugfixes; **Human Owner** for gameplay/visual feel | **Human Owner Required** |
| Deploy to Production (`Vercel` / `Render`) | Batch daily / Human 1-click | **Human Owner 1-Click Approval** | **Human Owner 1-Click Approval** |
| Automated Rollback on Canary Failure | Automated (Revert commit / Redeploy previous image) | Automated (Revert + Alert Human) | Automated (Revert + Alert Human) |
| Modify `.env`, Secrets, or Supabase Schema | **Forbidden to Agents** | **Forbidden to Agents** | **Human Owner Only** |
