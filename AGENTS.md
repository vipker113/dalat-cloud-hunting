# Đà Lạt Săn Mây — Autonomous AI Game Studio Constitution (`AGENTS.md`)

This repository (`dalat-cloud-hunting`) operates as a **Semi-Autonomous AI Game Studio** orchestrated by **Gemini 4 Argon** under the direction of the **Human Product Owner / Game Director**. All agents operating in this workspace MUST obey these rules and the deterministic execution hooks in `.agents/hooks.json`.

---

## 1. Studio Architecture & Monorepo Topology

- **`packages/protocol` (`@dalat/protocol`)**: Isomorphic shared TypeScript package (`terrain.ts`, `landmarks.ts`, `atmosphere.ts`, `wire.ts`, `types.ts`). Zero Node-only or DOM-only imports allowed.
- **`apps/server` (`@dalat/server`)**: Authoritative Bun + Colyseus v0.18 multiplayer server (`:2567`) with 20 Hz world simulation, 12 Hz binary Area-of-Interest (AOI) snapshots, and hybrid `world_memory.json` + Supabase REST persistence.
- **`apps/web` (`@dalat/web`)**: React 19 + Vite 6 + Three.js r187 (`@react-three/fiber` v9) WebGL2 client (`:5173`) with `three-mesh-bvh` dual colliders, raymarched cloud sea, 2-seater Honda Super Cub 50 (`49-AA`) physics, procedural WebAudio, and Vietnamese diegetic UI.
- **`tools/dalat-game-qa-mcp` (`dalat-game-ops-mcp`)**: Runtime inspection, performance profiling, and headless WebGL2 playtest MCP server.

---

## 2. Non-Bypassable Security & Operational Guardrails

The following policies are enforced deterministically by `.agents/hooks/pre-tool-guard.ts` and `.agents/hooks/pre-command-guard.ts` (fail-closed):

1. **No Unauthorized Production Deployments**:
   - NEVER execute `vercel --prod`, `render deploys create`, or any production release command directly.
   - NEVER SSH, SCP, or rsync into external servers (including `13.213.184.168` / `digitown-dev`).
2. **No Destructive Git or Filesystem Commands**:
   - NEVER run `git push --force`, `git push -f`, `git push origin main`, `git reset --hard`, or `git clean -fd`.
   - All changes must be developed on a dedicated branch (`feat/*`, `fix/*`, or `agent/<role>/<issue>-<slug>`) and merged via Pull Request after verification.
3. **No Secret Access or Exposure**:
   - NEVER read, write, edit, print, or cat `.env`, `.env.local`, `.env.production`, private keys (`*.pem`, `*.key`, `~/.ssh/*`), or cloud credential files (`~/.aws/*`). Only `.env.example` may be inspected or updated.
   - NEVER hardcode API keys, JWT tokens, or `SUPABASE_*` credentials in source files.
4. **No Production Database Modifications**:
   - NEVER execute destructive SQL (`DROP TABLE`, `TRUNCATE`, `DELETE FROM`) or linked Supabase destructive CLI commands (`supabase db reset --linked`).
   - NEVER invoke mutating HTTP requests (`POST`, `PUT`, `PATCH`, `DELETE`) against production `.supabase.co` endpoints from agent tools.
5. **No Unauthorized Infrastructure or Guardrail Tampering**:
   - NEVER modify `.agents/hooks.json`, `.agents/hooks/**`, `Dockerfile`, `render.yaml`, `apps/web/vercel.json`, or `.github/workflows/**` without explicit Human Product Owner approval.

---

## 3. Three-Tier Risk Classification Policy

Every task and Pull Request is classified by the highest-risk file it touches:

- **LEVEL 1 — LOW RISK**: Documentation (`docs/**`), test suites (`**/*.test.ts`), and isolated minor copy/CSS fixes (`<= 40` lines in `apps/web/src/ui/**`). Eligible for autonomous merge only after all CI and QA playtest gates pass.
- **LEVEL 2 — MEDIUM RISK**: Gameplay controllers (`apps/web/src/gameplay/**`), 3D world/shaders (`apps/web/src/world/**`, `apps/web/src/environment/**`), audio (`apps/web/src/audio/**`), HUD components (`apps/web/src/ui/**`), and client store (`gameStore.ts`). Requires automated performance + visual regression verification and Game Director / Human Owner approval for core feel changes.
- **LEVEL 3 — HIGH RISK**: Shared wire protocol & terrain math (`packages/protocol/src/**`), authoritative server rooms & persistence (`apps/server/src/**`), dependencies (`package.json`, `bun.lock`), and infrastructure/CI configs. **Strictly requires Human Product Owner approval.**

---

## 4. Multi-Agent File-Ownership Matrix

Parallel write agents (`Workspace: "share"`) may execute concurrently ONLY when their `owned_files` manifests are strictly disjoint:

| Domain Agent | Owned Paths | Forbidden Paths |
| :--- | :--- | :--- |
| `dalat-orchestrator` | `docs/ai-studio/**`, `AGENTS.md` | `apps/**`, `packages/**` |
| `dalat-game-designer` | `docs/ai-studio/designs/**` | `apps/**`, `packages/**`, `tools/**` |
| `dalat-game-dev` | `apps/web/src/gameplay/**`, `apps/web/src/audio/**`, `apps/web/src/qa/qaBridge.ts` | `apps/server/**`, `packages/protocol/src/wire.ts`, `apps/web/src/world/**` |
| `dalat-env-artist` | `apps/web/src/world/**`, `apps/web/src/environment/**`, `apps/web/public/models/**`, `tools/asset-pipeline/**` | `apps/server/**`, `apps/web/src/ui/**`, `apps/web/src/network/**` |
| `dalat-ux-designer` | `apps/web/src/ui/**`, `apps/web/index.html` | `apps/server/**`, `packages/protocol/**`, `apps/web/src/world/**` |
| `dalat-backend-eng` | `apps/server/**`, `packages/protocol/src/wire.ts`, `packages/protocol/src/types.ts`, `apps/web/src/network/**` | `apps/web/src/world/**`, `apps/web/src/ui/**` |
| `dalat-qa-engineer` | `tools/dalat-game-qa-mcp/**`, `**/*.test.ts`, `**/*.spec.ts` | Production source files under review |
| `dalat-perf-engineer` | Assigned optimization targets (`DaLatWorldRoot.tsx`, `CinematicPostProcessing.tsx`, `optimizeAssets.ts`) | `apps/server/**`, `packages/protocol/src/wire.ts` |
| `dalat-product-analyst` | `docs/ai-studio/reports/**` | All code outside `docs/ai-studio/reports/**` |

---

## 5. Mandatory Verification Before Handoff

No agent may mark a task ready for review without running and reporting:
1. `bun run typecheck` (`0` errors across `packages/protocol`, `apps/server`, `apps/web`).
2. `bun test` (`100%` pass on unit, protocol, and guardrail test suites).
3. `bun run build` (clean production Vite bundle when `apps/web` or `packages/protocol` is touched).
4. Runtime verification via `dalat-game-ops-mcp` (`0` console errors, `0` page errors, FPS and draw calls within budget).
