# CURRENT INFRASTRUCTURE
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Type:** Section 5 Current Infrastructure Baseline  
**Status:** Verified from Repository Configuration Files

---

## 1. Hosting & Deployment Topology

```mermaid
flowchart TB
    subgraph ClientInfra["Frontend Hosting (Vercel)"]
        Vercel["apps/web/vercel.json<br/>Vite Static Build (dist/)<br/>Immutable Cache for /assets/* & /models/*.glb"]
    end

    subgraph ServerInfra["Backend Hosting (Render / Docker)"]
        Docker["Dockerfile (oven/bun:1.2-alpine)<br/>Port 2567 • Healthcheck /health"]
        Render["render.yaml (plan: free)<br/>dalat-cloud-hunting-server"]
        LocalFS["Ephemeral Disk:<br/>apps/server/data/world_memory.json"]
    end

    subgraph ExternalDB["Optional External Persistence (Supabase)"]
        Supabase["Supabase REST API<br/>Tables: world_polaroids, world_wind_chimes"]
    end

    Vercel -->|"VITE_COLYSEUS_URL (WSS/HTTPS)"| Docker
    Render --> Docker
    Docker --> LocalFS
    Docker -.->|"SUPABASE_URL + SUPABASE_ANON_KEY<br/>(Optional Fire-and-Forget Mirror)"| Supabase
```

---

## 2. Infrastructure Audit by Component

| Component | File Path | Current Implementation | Risks & Limitations |
| :--- | :--- | :--- | :--- |
| **Container Image** | [Dockerfile](file:///Users/admin/blender/dalat_cloud_hunting/Dockerfile#L1-L31) | Single-stage `oven/bun:1.2-alpine` build copying `packages/protocol` and `apps/server`, running `bun install` and `CMD ["bun", "run", "apps/server/src/index.ts"]`. | Does not use `--frozen-lockfile`; copies only `protocol` and `server` (lean image). |
| **Backend PaaS** | [render.yaml](file:///Users/admin/blender/dalat_cloud_hunting/render.yaml#L1-L21) | Render web service (`runtime: docker`, `plan: free`, `healthCheckPath: /health`, `PORT: 2567`). | Render `free` tier sleeps after 15 minutes of inactivity (causing `30–50s` cold starts on initial connection) and wipes `apps/server/data/world_memory.json` on every container restart if Supabase env vars are not configured. |
| **Frontend CDN** | [apps/web/vercel.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/vercel.json#L1-L29) | Configures `bun run build`, `outputDirectory: "dist"`, `Cache-Control: public, max-age=31536000, immutable` for `/assets/*` and `/models/:path*.glb`. | No `vercel.json` at repository root; Vercel project must have Root Directory set to `apps/web` or use root workspace build commands. |
| **Environment Variables** | [apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L16-L17), [persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L31-L32), [multiplayerClient.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/network/multiplayerClient.ts#L222) | **Server**: `PORT` (default `2567`), `HOST` (default `0.0.0.0`), `SUPABASE_URL`, `SUPABASE_ANON_KEY`.<br/>**Web**: `VITE_COLYSEUS_URL` (default `ws://localhost:2567`). | No `.env.example` file exists in the repository root to document required environment variables for developers or agents. |
| **CI/CD Workflows** | `.github/` (Missing) | **None.** The `.github/` directory does not exist in the repository. | Zero automated PR checks (`typecheck`, `test`, `build`, `playtest`) run before code reaches `main`. |

See [08-CICD-AND-APPROVAL-WORKFLOW.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/08-CICD-AND-APPROVAL-WORKFLOW.md) and [11-SECURITY-AND-GOVERNANCE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/11-SECURITY-AND-GOVERNANCE.md) for the target CI/CD and environment governance design.
