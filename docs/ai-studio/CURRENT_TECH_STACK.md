# CURRENT TECH STACK
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Type:** Section 5 Current Tech Stack Baseline  
**Canonical Detailed Reference:** [02-CURRENT-TECH-STACK.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/02-CURRENT-TECH-STACK.md)

---

## 1. Verified Technology Matrix

| Layer | Technology | Version | Evidence |
| :--- | :--- | :--- | :--- |
| **Runtime & Workspaces** | Bun | `1.2-alpine` | [package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L4-L9), [Dockerfile](file:///Users/admin/blender/dalat_cloud_hunting/Dockerfile#L1) |
| **Language** | TypeScript | `^5.8.2` | [package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L24) |
| **Frontend Framework** | React + Vite | `19.0.0` / `^6.2.0` | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L15-L27) |
| **3D Rendering** | Three.js + `@react-three/fiber` + `@react-three/drei` | `^0.187.0` / `^9.5.0` / `^10.7.0` | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L10-L18) |
| **BVH Physics & Collision** | `three-mesh-bvh` | `^0.9.18` | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L19) |
| **Asset Compression** | `meshoptimizer` + `@gltf-transform/*` | `^0.22.0` / `^4.3.0` | [package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L18-L21) |
| **State Management** | Zustand | `^5.0.3` | [apps/web/src/store/gameStore.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/store/gameStore.ts) |
| **Multiplayer Backend** | `@colyseus/core` + `@colyseus/bun-websockets` + `@colyseus/schema` | `^0.18.27` / `^0.18.4` / `^5.0.45` | [apps/server/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/package.json#L10-L13) |
| **Persistence** | Local JSON (`world_memory.json`) + Supabase REST | `node:fs` / REST | [apps/server/src/persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L1-L215) |
| **QA & Automation** | `@modelcontextprotocol/sdk` + `puppeteer-core` + `zod` | `^1.0.4` / `^24.0.0` / `^3.24.1` | [tools/dalat-game-qa-mcp/package.json](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/package.json#L12-L16) |
| **Deployment Configs** | Vercel (Web) + Render / Docker (Server) | Static SPA / Docker `:2567` | [apps/web/vercel.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/vercel.json), [render.yaml](file:///Users/admin/blender/dalat_cloud_hunting/render.yaml) |

For the full dependency audit (including unused packages like `@supabase/supabase-js` on the client and 3D `.glb` asset sizes), see [02-CURRENT-TECH-STACK.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/02-CURRENT-TECH-STACK.md).
