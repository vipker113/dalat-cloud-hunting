# 10 — Recurring Studio Automations Design
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Platform Standard:** Verified Antigravity Background Scheduled Sidecars (`~/.gemini/config/sidecars/<id>/sidecar.json` with `"builtin": "schedule"`) + GitHub Actions Cron Workflows

---

## 1. Dual-Engine Automation Architecture (Verified Antigravity Constraints)

Per the verified Antigravity `automation` skill (`/Users/admin/.gemini/antigravity/builtin/skills/automation/SKILL.md`), scheduled Antigravity sidecars run unattended via `agentapi new-conversation` with three strict platform rules:
1. **Self-Contained Prompts**: Every scheduled sidecar starts a fresh conversation with zero memory of prior chat turns; all paths (`/Users/admin/blender/dalat_cloud_hunting`) and instructions must be self-contained.
2. **Explicit Narrow `access_grants`**: Wildcards like `command(*)` or `mcp(*)` are rejected by the sidecar validator; every command binary (`bun`, `git`, `gh`, `curl`) and MCP tool (`mcp(dalat-game-ops-mcp/get_game_status)`) must be explicitly enumerated.
3. **Human Enablement Gate**: Sidecar configs created in `~/.gemini/config/sidecars/<id>/sidecar.json` start disabled until the Human Product Owner flips the toggle in `sidecar://dashboard`.

```mermaid
flowchart TB
    subgraph Sidecars["Antigravity Scheduled Sidecars (CRON_TZ=Asia/Ho_Chi_Minh)"]
        WF1["1. Daily Game Health Check<br/>07:30 ICT Daily"]
        WF2["2. Performance Regression Scan<br/>02:00 ICT Daily + Post-Merge"]
        WF3["3. Player Experience & Funnel Review<br/>08:00 ICT Mon/Thu"]
        WF4["4. Daily Studio Planning<br/>08:30 ICT Daily"]
        WF5["5. Autonomous PR & QA Review<br/>Every 2 Hours (09:00-21:00 ICT)"]
        WF6["6. Daily Executive Summary<br/>18:00 ICT Daily"]
    end

    subgraph Targets["Targets & Outputs"]
        MCP["dalat-game-ops-mcp<br/>(Runtime, Perf, Rooms, Scenarios)"]
        GH["GitHub Issues & PRs<br/>(Task Board & Labels)"]
        Docs["docs/ai-studio/reports/<br/>(Persistent Markdown Logs)"]
    end

    WF1 & WF2 & WF3 --> MCP
    WF1 & WF2 & WF3 --> GH
    WF4 & WF5 --> GH
    WF4 & WF6 --> Docs
```

---

## 2. Detailed Specification of the 6 Recurring Workflows

---

### Workflow 1: Daily Game Health Check (`dalat-daily-health-check`)
- **Trigger & Schedule**: Daily at **07:30 ICT** (`CRON_TZ=Asia/Ho_Chi_Minh 30 7 * * *`).
- **Assigned Agent Profile**: `dalat-qa-engineer` + `dalat-orchestrator` (`read_only` + `test_execution` on local/staging).
- **Inputs**: Production & Staging URLs (`/health`, `/api/channels`, `/api/world-memory`, `/api/metrics`), local repository state.
- **Step-by-Step Procedure**:
  1. Call `dalat-game-ops-mcp/get_game_status` and `get_multiplayer_rooms` against Staging and Production URLs.
  2. Verify HTTP `200` on `/health`, check `uptimeSec`, verify `world_memory` Polaroid/Wind Chime JSON integrity, and inspect 24h error counters (`client_runtime_exceptions`, `webgl_context_lost_count`, `api_5xx_errors`).
  3. Launch a 60-second headless WebGL2 smoke check (`dalat-release-validation` skill) to confirm canvas boot, Colyseus WebSocket handshake, and `0` console errors.
- **Expected Outputs**:
  - Appends daily entry to `docs/ai-studio/reports/daily-health-log.md`.
  - If any check fails, automatically opens/updates a deduplicated `P0`/`P1` GitHub Issue labeled `type:bug`, `source:health-check`.
- **Failure Handling**: Retries network probes 3 times with `5s` exponential backoff (`5s`, `10s`, `20s`) before declaring an outage to avoid false alarms from transient Render cold-starts.
- **Human Notification Rules**: Silent in chat if `100% HEALTHY`; emits an immediate high-priority alert to the Human Owner if `/health` is unreachable after 3 retries or `webglContextAlive === false`.

---

### Workflow 2: Performance Regression Scan (`dalat-perf-regression-scan`)
- **Trigger & Schedule**: Daily at **02:00 ICT** (`CRON_TZ=Asia/Ho_Chi_Minh 0 2 * * *`) + triggered on `main` post-merge via GitHub Actions.
- **Assigned Agent Profile**: `dalat-perf-engineer`.
- **Inputs**: Current `main` branch, `docs/ai-studio/baselines/perf-baseline.json`, and the 4 standardized benchmarks (`BM-01` through `BM-04` in `09-MONITORING-AND-TELEMETRY.md`).
- **Step-by-Step Procedure**:
  1. Start local Colyseus server (`:2567`) and Vite production preview (`bun run build && bun run preview`).
  2. Execute `BM-01` (Dawn Bridge), `BM-02` (Super Cub 50 60 km/h Descent), `BM-03` (25-Bot Crowd), and `BM-04` (Mobile `320×568`) via `dalat-game-ops-mcp/run_game_scenario` and `get_performance_metrics`.
  3. Run `dalat-game-ops-mcp/get_asset_report` to audit `.glb` file sizes and vertex counts.
  4. Compute percentage deltas against `perf-baseline.json`.
- **Expected Outputs**:
  - Writes `docs/ai-studio/reports/perf-scan-<YYYY-MM-DD>.md`.
  - If `p95FrameTimeMs` regresses by `> 12%`, `drawCalls > 180`, or heap leaks `> 10 MB`, opens a `P1` GitHub Issue (`type:perf`) bisecting the commits merged in the last 24 hours.
- **Failure Handling**: Always kills spawned preview servers and bot swarms in a trap/cleanup step (`lsof -ti :2567 | xargs kill -9`).
- **Human Notification Rules**: Notifies Human Owner only when a benchmark crosses a red SLA threshold.

---

### Workflow 3: Player Experience (UX) & Funnel Review (`dalat-ux-funnel-review`)
- **Trigger & Schedule**: Twice weekly on **Monday & Thursday at 08:00 ICT** (`CRON_TZ=Asia/Ho_Chi_Minh 0 8 * * 1,4`).
- **Assigned Agent Profile**: `dalat-product-analyst` + `dalat-ux-designer`.
- **Inputs**: Rolling 7-day `/api/metrics` telemetry summary (`onboarding_title_to_move_ms`, `ttfi_ms`, `session_duration_sec`, `activity_completion_counts`, `interaction_failure_rate`) + multi-viewport screenshots (`1440×900`, `390×844`, `320×568`).
- **Step-by-Step Procedure**:
  1. Fetch aggregated session telemetry from `/api/metrics` and `apps/server/data/telemetry_summary.json`.
  2. Compute funnel conversion rates: `Canvas Loaded → Entered World → Moved Within 10s → First Interaction Within 45s → Visited >= 2 Landmarks / Rode Scooter`.
  3. Run `dalat-ux-evaluation` skill on `1440×900`, `390×844`, and `320×568` viewports to verify zero HUD badge collisions and smooth 2-finger touch response.
- **Expected Outputs**:
  - Writes `docs/ai-studio/reports/ux-funnel-review-<YYYY-MM-DD>.md`.
  - Proposes up to 3 data-backed `type:ux-mobile` or `type:feature` issues for `dalat-orchestrator` triage.
- **Failure Handling**: If telemetry sample size `< 10` sessions in the window, supplements report with synthetic persona walkthroughs via `run_game_scenario`.
- **Human Notification Rules**: Includes top UX insight in the Monday/Thursday Daily Executive Summary.

---

### Workflow 4: Daily Studio Planning (`dalat-daily-studio-planning`)
- **Trigger & Schedule**: Daily at **08:30 ICT** (`CRON_TZ=Asia/Ho_Chi_Minh 30 8 * * *`, immediately after Health Check and UX Review).
- **Assigned Agent Profile**: `dalat-orchestrator` (`Game Director`).
- **Inputs**: Open GitHub Issues (`gh issue list`), overnight Health/Perf/UX reports, active PR queue (`gh pr list`).
- **Step-by-Step Procedure**:
  1. Deduplicate newly detected issues by root-cause file path and stack trace signature.
  2. Score and sort `DETECTED` issues into `TRIAGED` / `READY` using Priority (`P0..P3`), Severity (`S0..S3`), and Risk (`L1..L3`).
  3. Select at most **3 non-overlapping tasks** for the day's autonomous execution wave, verifying that their `owned_files` manifests have zero intersection.
  4. Spawn specialist agents (`Workspace: "share"`) for `Level 1` and `Level 2` tasks; queue `Level 3` architectural proposals for Human Product Owner sign-off.
- **Expected Outputs**:
  - Updates GitHub Issue labels/assignees and writes `docs/ai-studio/reports/daily-plan-<YYYY-MM-DD>.md`.
- **Failure Handling**: Never spawns a new agent wave if `>= 3` unmerged agent PRs are already awaiting review (prevents PR backlog pile-up).
- **Human Notification Rules**: Posts the concise daily plan and any `Level 3` approval requests for the Human Owner.

---

### Workflow 5: PR and QA Review (`dalat-pr-qa-review`)
- **Trigger & Schedule**: Event-driven on PR creation (GitHub Actions) + recurring sweep every **2 hours between 09:00 and 21:00 ICT** (`CRON_TZ=Asia/Ho_Chi_Minh 0 9-21/2 * * *`).
- **Assigned Agent Profile**: `dalat-qa-engineer` + `dalat-orchestrator`.
- **Inputs**: Open Pull Requests in state `REVIEW` or `QA` (`gh pr list --json number,headRefName,files,labels`).
- **Step-by-Step Procedure**:
  1. Checkout the PR branch in a clean worktree and verify that modified files strictly match the issue's `owned_files` manifest.
  2. Run `dalat-regression-testing` skill (`tsc --noEmit`, `bun test`, `bun run build`, `runGoldenPlaytest.ts` + targeted `run_game_scenario`).
  3. Post structured QA Verdict comment (`PASSED` with screenshots & FPS metrics, or `CHANGES_REQUESTED` with exact failure assertion) via `gh pr comment`.
  4. If `PASSED` + CI green + `Risk === L1`, auto-merge (`gh pr merge --squash`); if `L2`/`L3`, label `status:awaiting-approval`.
- **Expected Outputs**: GitHub PR review comment with embedded metrics table + state transition label.
- **Failure Handling**: Increments `retry-1` / `retry-2` label on failure; if `retry-2` fails, labels `status:escalated` and halts further automated retries.
- **Human Notification Rules**: Alerts Human Owner when a `Level 2` (core feel) or `Level 3` PR passes QA and is ready for final human approval.

---

### Workflow 6: Daily Executive Summary (`dalat-daily-executive-summary`)
- **Trigger & Schedule**: Daily at **18:00 ICT** (`CRON_TZ=Asia/Ho_Chi_Minh 0 18 * * *`).
- **Assigned Agent Profile**: `dalat-orchestrator`.
- **Inputs**: Git commits & merged PRs from the last 24h, open escalations, `daily-health-log.md`, `perf-scan`, and telemetry KPIs.
- **Step-by-Step Procedure**:
  1. Aggregate 24-hour studio velocity: PRs merged (`L1`/`L2`/`L3`), bugs resolved, open blockers.
  2. Summarize live game KPIs: CCU peak, average FPS, P95 frame time, TTFI median, and new Polaroids/Wind Chimes created by players.
  3. List exact decisions needed from the Human Product Owner (pending `L2`/`L3` PR links, design approvals).
- **Expected Outputs**:
  - Writes `docs/ai-studio/reports/executive-summary-<YYYY-MM-DD>.md` and surfaces the digest in the Antigravity session.
- **Failure Handling**: Read-only aggregation; never blocks if optional metrics are unavailable.
- **Human Notification Rules**: Always delivered as a scannable 1-page evening briefing for the Product Owner.

---

## 3. Verified Antigravity `sidecar.json` Reference Template

Below is the exact, schema-compliant Antigravity sidecar configuration for **Workflow 1 (`dalat-daily-health-check`)** at `~/.gemini/config/sidecars/dalat-daily-health-check/sidecar.json`:

```json
{
  "id": "dalat-daily-health-check",
  "title": "Đà Lạt Săn Mây — Daily Game Health Check",
  "description": "Runs every morning at 07:30 ICT to audit Colyseus server health, WebGL2 client boot, world memory integrity, and 24h error telemetry.",
  "builtin": "schedule",
  "restart_policy": "always",
  "args": [
    "CRON_TZ=Asia/Ho_Chi_Minh 30 7 * * *",
    "agentapi",
    "new-conversation",
    "--",
    "You are the QA Automation Engineer for Đà Lạt Săn Mây (/Users/admin/blender/dalat_cloud_hunting). Follow the skill at /Users/admin/blender/dalat_cloud_hunting/.agents/skills/dalat-release-validation/SKILL.md. 1) Call dalat-game-ops-mcp get_game_status and get_multiplayer_rooms. 2) Verify 0 console/page errors and healthy FPS. 3) Append a concise dated health entry to /Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/reports/daily-health-log.md. 4) If any check fails, check gh issue list --label source:health-check to avoid duplicates and open or update a P1 bug report."
  ],
  "agent_permissions": {
    "workspace_uris": [
      "file:///Users/admin/blender/dalat_cloud_hunting"
    ],
    "access_grants": [
      "read_file(/Users/admin/blender/dalat_cloud_hunting/**)",
      "write_file(/Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/reports/**)",
      "edit_file(/Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/reports/**)",
      "command(curl)",
      "command(gh)",
      "command(git)",
      "mcp(dalat-game-ops-mcp/get_game_status)",
      "mcp(dalat-game-ops-mcp/get_multiplayer_rooms)",
      "mcp(dalat-game-ops-mcp/get_performance_metrics)",
      "mcp(dalat-game-ops-mcp/capture_game_snapshot)"
    ]
  }
}
```
*(Notice: Zero wildcard grants, explicit workspace URI, and explicit `CRON_TZ=Asia/Ho_Chi_Minh` prefix.)*
