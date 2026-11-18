# 11 — Security, Access Control & Studio Governance
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Scope:** Secret Management, Environment Separation, `.agents/hooks.json` Guardrails, MCP RBAC, Rollback & Privacy

---

## 1. Defense-in-Depth Governance Model

Operating a semi-autonomous AI game studio safely requires **deterministic technical guardrails**—never relying solely on prompt instructions to prevent dangerous actions. Our governance model enforces boundaries across four concentric layers:

```mermaid
flowchart TB
    Layer1["Layer 1: Prompt & Rule Hierarchy<br/>Root AGENTS.md + Subdirectory AGENTS.md + Agent Role Boundaries"]
    Layer2["Layer 2: Antigravity Lifecycle Hooks (.agents/hooks.json)<br/>Synchronous PreToolUse Interceptor Blocking Secrets, Prod Deploys & Out-of-Scope Edits"]
    Layer3["Layer 3: MCP Permission Tier Gate (dalat-game-ops-mcp)<br/>read_only / test_execution / staging_write / production_write=DISABLED"]
    Layer4["Layer 4: GitHub Branch Protection & Environment Gates<br/>Required CI Checks + CODEOWNERS + Human Approval on L3 & Production"]

    Layer1 --> Layer2 --> Layer3 --> Layer4
```

---

## 2. Secret Management & Environment Separation

### 2.1 Strict Environment Isolation (`dev` vs. `staging` vs. `production`)
| Environment | Frontend URL / Config | Backend URL / Config | Storage (`persistence.ts`) | QA Bridge (`window.__DALAT_QA__`) | Agent Access Level |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`development` (Local)** | `http://localhost:5173` | `ws://localhost:2567` | Local `apps/server/data/world_memory.json` (no prod Supabase credentials) | Enabled (`import.meta.env.DEV === true`) | Full `test_execution` & branch write |
| **`staging` (Preview)** | Vercel Preview (`staging-*.vercel.app`) | Render Staging (`dalat-server-staging`) | Isolated Staging Supabase project (`world_polaroids_staging`) | Enabled **only** with `?qa_token=<VITE_QA_BRIDGE_TOKEN>` | `staging_write` (QA Agent only) |
| **`production` (Live)** | Vercel Production | Render Production | Production Supabase (`SUPABASE_URL`, `SUPABASE_SERVICE_OR_ANON_KEY`) | **Disabled (`undefined`)** — only passive `/health` & `/api/metrics` exposed | **`read_only` Only** (`production_write` disabled) |

### 2.2 Secret Protection Rules
1. **Zero Secrets in Repository**: `.env`, `.env.local`, `.env.production`, and `apps/server/data/world_memory.json` runtime snapshots are excluded via `.gitignore` and scanned on every PR by `gitleaks`.
2. **Agent Read/Write Block on `.env*`**: The `.agents/hooks.json` `PreToolUse` hook denies `read_file`, `write_file`, `edit_file`, and shell commands targeting any `.env*` file (except `.env.example`).
3. **DigiTown Global Rule Compliance**: In strict compliance with `<RULE[user_global]>`, agents are additionally blocked at the hook level from ever invoking SSH/rsync/deploy commands toward external hosts such as `13.213.184.168` (`digitown-dev`).

---

## 3. Deterministic Antigravity Guardrail Hooks (`.agents/hooks.json`)

Using the verified Antigravity Hooks specification (`PreToolUse` synchronous command reading camelCase JSON from `stdin` and outputting `{"decision": "allow" | "deny" | "ask"}` on `stdout`), `.agents/hooks.json` enforces non-bypassable rules before any tool executes:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "write_file|edit_file",
        "hooks": [
          {
            "type": "command",
            "command": "bun run /Users/admin/blender/dalat_cloud_hunting/.agents/hooks/pre-tool-guard.ts",
            "timeout": 5
          }
        ]
      },
      {
        "matcher": "run_command",
        "hooks": [
          {
            "type": "command",
            "command": "bun run /Users/admin/blender/dalat_cloud_hunting/.agents/hooks/pre-command-guard.ts",
            "timeout": 5
          }
        ]
      }
    ]
  }
}
```

### What `pre-tool-guard.ts` and `pre-command-guard.ts` Deterministically Block (`"decision": "deny"`):
1. **Protected Files without Human Escalation (`"decision": "force_ask"`)**:
   - Editing `.agents/hooks.json` or `.agents/hooks/**` (prevents an agent from disabling its own safety hooks).
   - Reading or editing `.env`, `.env.local`, `.env.production`.
2. **Destructive & Unauthorized Shell Commands (`"decision": "deny"`)**:
   - `git push --force`, `git push origin main` (direct pushes to `main` are blocked; changes must go through feature branches + PRs).
   - `rm -rf /`, `git reset --hard` on dirty untracked work without backup.
   - Direct production deployment CLI commands (`vercel --prod`, `render deploys create` on prod service).
   - Any SSH/SCP/rsync to `13.213.184.168` or `digitown-dev`.

---

## 4. Application & Network Security Hardening (`@dalat/server`)

Our audit of `apps/server/src/` identified three runtime security hardening items to execute in Phase 2:
1. **WebSocket Rate Limiting & Payload Validation (`CloudHuntingRoom.ts`)**:
   - Enforce a per-socket token bucket on high-payload messages: maximum `1` `share_polaroid` event per `15 seconds` per client (`MAX_IMAGE_DATA_LEN = 650,000`, must start with `data:image/jpeg;base64,` or `data:image/webp;base64,`), and maximum `1` `hang_wind_chime` per `10 seconds`.
2. **Strict Text Sanitization (`sanitizeText` in `CloudHuntingRoom.ts`)**:
   - `sanitizeText` already strips control characters (`[\u0000-\u001f\u007f]`) and caps lengths (`140` chars for wishes, `80` chars for Polaroid captions, `24` chars for display names). React 19 escapes all rendered text nodes by default, preventing stored XSS.
3. **CORS & Telemetry Ingestion Protection (`apps/server/src/index.ts`)**:
   - Restrict `POST /api/telemetry` payload size to `4 KB` (`express.json({ limit: '4kb' })`) and rate-limit by IP (`30 req/min/IP`) to prevent memory or disk exhaustion.

---

## 5. Rollback Procedures, Emergency Kill-Switch & Player Data Privacy

### 5.1 Emergency Studio Kill-Switch
If an autonomous workflow behaves unexpectedly:
1. **Disable Scheduled Sidecars**: Open `sidecar://dashboard` in Antigravity and toggle off `dalat-daily-*` schedules (takes effect immediately in `< 1s`).
2. **Pause GitHub Actions**: Toggle repository variable `AI_STUDIO_AUTONOMY_ENABLED=false` in GitHub Settings → Actions, which halts all auto-merge and agent workflow triggers while keeping manual CI checks active.
3. **Instant Production Rollback**:
   - **Frontend (Vercel)**: `vercel rollback` (instant atomic alias switch to previous immutable deployment in `< 2s`).
   - **Backend (Render / Docker)**: Revert merge commit on `main` or redeploy the previous `git sha` container image.

### 5.2 Player Data Privacy (Zero-PII Design)
- **Đà Lạt Săn Mây** collects **zero Personal Identifiable Information (PII)**:
  - No email, phone number, real name, GPS location, or IP address is stored in `world_memory.json` or `telemetry_summary.json`.
  - Polaroid captures render only the **in-game 3D WebGL2 canvas** (`canvas.toDataURL('image/jpeg', 0.78)`), never webcam or device photos.
  - Cohort retention uses an ephemeral, client-generated random UUID stored in `localStorage` (`dalat_anon_cohort_id`).
