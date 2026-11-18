# 07 — Task Orchestration & Git Worktree Lifecycle
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Source Control:** GitHub (`git@github.com:vipker113/dalat-cloud-hunting.git`)

---

## 1. End-to-End Task Lifecycle State Machine

Every engineering, art, design, or optimization unit of work follows an 11-state deterministic lifecycle tracked via **GitHub Issues** and **Pull Requests**:

```mermaid
stateDiagram-v2
    [*] --> DETECTED: Telemetry Alert / QA Playtest / Human Request
    DETECTED --> TRIAGED: Orchestrator classifies Type, Priority (P0-P3), Severity (S0-S3), Risk (L1-L3)
    TRIAGED --> READY: File-Ownership Manifest locked & Acceptance Criteria defined
    READY --> IN_PROGRESS: Specialist Agent spawned in isolated Worktree (Workspace: 'share')
    IN_PROGRESS --> REVIEW: Agent passes local tsc + unit tests & opens PR
    REVIEW --> IN_PROGRESS: Cross-Agent Code Audit requests changes (Retry <= 2)
    REVIEW --> QA: Code Review passed -> QA Automation Agent spawned
    QA --> IN_PROGRESS: Headless WebGL2 Playtest or Bot Swarm failed (Retry <= 2)
    QA --> CI_PASSED: Golden Playtest + Perf Benchmark + GitHub Actions green
    CI_PASSED --> APPROVAL: Risk Gate Evaluation (L1 Auto / L2 Director / L3 Human Owner)
    APPROVAL --> MERGED: Squash-merged to main & worktree cleaned up
    MERGED --> DEPLOYED: Staging/Prod deployment pipeline completes
    DEPLOYED --> VERIFIED: Post-deploy Release Validation Skill passes
    DEPLOYED --> DETECTED: Canary fails -> Auto-Rollback & Incident Issue created
    IN_PROGRESS --> ESCALATED: Retry > 2 or L3 ambiguity -> Human Product Owner
```

---

## 2. Task Taxonomy, Priority & Severity Matrices

### 2.1 Task Types (`type:*` GitHub Labels)
| Label | Description | Primary Assigned Agent | Default Risk Tier |
| :--- | :--- | :--- | :--- |
| `type:bug` | Runtime error, physics glitch, stuck key, visual artifact, or network desync. | Domain Owner (`dalat-game-dev`, `dalat-ux-designer`, `dalat-backend-eng`) | `L1` (isolated) / `L2` (core system) |
| `type:feature` | New gameplay mechanic, landmark interaction, vehicle feature, or social activity. | `dalat-game-designer` (Spec) → Domain Owner | `L2` or `L3` |
| `type:art-shader` | 3D landmark mesh, `.glb` optimization, foliage instancing, or cloud/post-FX shader. | `dalat-env-artist` | `L2` |
| `type:ux-mobile` | Diegetic HUD layout, mobile multi-touch controls, typography, or accessibility. | `dalat-ux-designer` | `L1` / `L2` |
| `type:perf` | FPS drop, P95 frame jank, draw-call reduction, BVH optimization, or memory leak. | `dalat-perf-engineer` | `L2` |
| `type:net-protocol` | Colyseus room logic, binary wire protocol (`wire.ts`), persistence, or anti-cheat. | `dalat-backend-eng` | `L3` (High Risk) |
| `type:qa-infra` | MCP tool expansion, unit/E2E test coverage, CI/CD workflow, or telemetry schema. | `dalat-qa-engineer` / `dalat-orchestrator` | `L1` (tests) / `L3` (CI workflows) |

### 2.2 Severity (`S0–S3`) & Priority (`P0–P3`) Definitions
| Severity | Definition & Concrete Game Examples | Target SLA | Priority Mapping |
| :--- | :--- | :--- | :--- |
| **`S0 — Blocker`** | Game fails to load WebGL2 canvas, Colyseus `:2567` crashes on join, data corruption in `world_memory.json`, or exponential physics NaN explosion. | Immediate hotfix (`< 1 hour`) | **`P0 — Critical`** (Preempts all active tasks) |
| **`S1 — High`** | Core mechanic broken (e.g., Super Cub 50 cannot mount/dismount, 2-finger mobile touch freezes joystick, FPS `< 25` on desktop, rubber-banding at normal speed). | Same day (`< 6 hours`) | **`P1 — High`** (Next wave execution) |
| **`S2 — Medium`** | Visual/audio regression, minor UI overlap on `320×568`, non-critical interaction misfire, or P95 frame time regression `15–25%`. | Within sprint (`< 24 hours`) | **`P2 — Normal`** (Standard daily queue) |
| **`S3 — Low`** | Polish, Vietnamese copy tweak, documentation update, or minor code refactoring. | Backlog | **`P3 — Low`** (Scheduled when queue is idle) |

---

## 3. Branch Naming & Git Worktree Strategy (`Workspace: "share"`)

### 3.1 Branch Naming Convention
All agent branches MUST follow the pattern:
```text
agent/<agent-short-id>/<issue-number>-<kebab-case-slug>
```
Examples:
- `agent/game-dev/42-scooter-passenger-dismount-guard`
- `agent/ux-designer/45-mobile-320px-hud-compact`
- `agent/backend-eng/48-polaroid-rate-limit`

### 3.2 Antigravity `Workspace: "share"` & Git Worktree Isolation
When the **Game Director / Orchestrator** spawns two or more specialist agents in parallel:
1. It invokes `invoke_subagent` with **`Workspace: "share"`** (or creates a dedicated git worktree under `.worktrees/agent-<id>-<issue>` when running CLI tasks).
2. `Workspace: "share"` shares the underlying `.git` object store and heavy static assets (`apps/web/public/models/*.glb`) without duplicating gigabytes on disk, while giving each agent an isolated working tree and index.
3. **File-Ownership Manifest Enforcement**:
   - Every task issue includes a machine-readable YAML block in its body:
     ```yaml
     studio_task:
       issue_id: 42
       owner_agent: dalat-game-dev
       risk_level: L2
       owned_files:
         - apps/web/src/gameplay/PlayerController.tsx
         - apps/web/src/gameplay/scooterPhysics.ts
         - apps/web/src/gameplay/__tests__/scooterPhysics.test.ts
       forbidden_files:
         - packages/protocol/src/wire.ts
         - apps/server/**
     ```
   - The `.agents/hooks/pre-tool-guard.ts` (`PreToolUse` hook on `write_file` / `edit_file`) verifies that the target file matches `owned_files` for the active branch, preventing accidental out-of-scope edits.

---

## 4. Standardized GitHub Issue & Pull Request Templates

### 4.1 Issue Template (`.github/ISSUE_TEMPLATE/studio-task.yml`)
Every task created by the **Orchestrator**, **QA Engineer**, or **Human Owner** must specify:
- **Title**: `[<TYPE>][<RISK: L1|L2|L3>] Concise summary`
- **Problem / Objective & Telemetry Evidence**: Exact reproduction steps, `dalat-game-ops-mcp` snapshot, or user request quote.
- **Assigned Agent & Model**: e.g., `dalat-game-dev` (`pro`).
- **File Ownership Manifest (`owned_files` / `forbidden_files`)**.
- **Required Acceptance Criteria** (measurable assertions).
- **Required Verification Skills** (e.g., `dalat-regression-testing` + `dalat-browser-playtesting`).

### 4.2 Pull Request Template (`.github/pull_request_template.md`)
Every PR opened by an execution agent must include:
```markdown
## 1. Task & Risk Classification
- **Closes Issue:** #<issue_number>
- **Author Agent:** `<agent-id>`
- **Risk Level:** `L1 (Low)` | `L2 (Medium)` | `L3 (High - Human Approval Required)`
- **Touched Files Manifest Verified:** [x] Only files in `owned_files` were modified.

## 2. Root Cause & Implementation Summary
- Detailed explanation of the change and why it is safe.

## 3. Automated Quality Gate Evidence
- [ ] `bun run typecheck` (0 errors across all 4 workspaces)
- [ ] `bun test` (Unit & Protocol tests green)
- [ ] `bun run build` (Production Vite bundle clean)
- [ ] `dalat-game-ops-mcp` Golden Playtest (`0` console errors, `0` page errors)

## 4. Performance & Visual Evidence (Required for L2/L3)
- **FPS (Before → After):** `e.g., 58.4 → 59.1 FPS`
- **Draw Calls (Before → After):** `e.g., 142 → 142`
- **Screenshots (`1440x900` / `390x844` / `320x568`):** Attached in `test-results/`

## 5. Independent Sign-Off
- **Cross-Agent Code Reviewer:** `<agent-id>`
- **QA Automation Verdict:** `PASSED` | `BLOCKED`
- **Approval Gate:** `Auto-Merge (L1)` | `Game Director (L2)` | `Human Owner (L3)`
```

---

## 5. Independent QA, Retry Policy & Deadlock Recovery

1. **Maximum 2 Automated Retries (`MAX_RETRIES = 2`)**:
   - If a PR fails `REVIEW`, `QA`, or `CI_PASSED`, the **Orchestrator** sends the exact failure log and reproduction screenshot back to the existing specialist subagent via `send_message` (preserving conversation context rather than spawning a fresh agent).
   - If the agent fails **twice** on the same task (`retryCount === 2`), the Orchestrator **halts automated retries**, transitions the issue to `status:escalated`, cleans up any runaway background processes, and notifies the **Human Product Owner** with a concise root-cause brief.
2. **Stale Lock Recovery**:
   - File locks expire automatically if an agent sub-session terminates or exceeds `30 minutes` without heartbeating progress.
