# CURRENT SYSTEM ARCHITECTURE
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Type:** Section 5 Current System Baseline  
**Canonical Detailed Reference:** [01-CURRENT-SYSTEM-ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/01-CURRENT-SYSTEM-ARCHITECTURE.md)

---

## 1. System Overview

**Đà Lạt Săn Mây** is a real-time 3D multiplayer web game built inside a Bun Workspaces monorepo (`/Users/admin/blender/dalat_cloud_hunting`):

- **`@dalat/protocol` ([packages/protocol/](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/package.json))**: Shared isomorphic TypeScript library providing the analytical $C^2$ terrain heightfield (`terrain.ts`), 9 Đà Lạt landmarks & 6 scooters (`landmarks.ts`), 6-phase atmospheric lighting/cloud cycle (`atmosphere.ts`), and the custom 12 Hz binary wire protocol (`wire.ts`).
- **`@dalat/web` ([apps/web/](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json))**: React 19 + Vite 6 + Three.js r187 (`@react-three/fiber` v9) WebGL2 client featuring a 4×4 chunked terrain (`DaLatWorldTerrain.tsx`), dual `three-mesh-bvh` floor/obstacle colliders (`colliderRegistry.ts`), volumetric cloud raymarching (`CinematicPostProcessing.tsx`), rigged Ready Player Me avatars (`HighlandAvatar.tsx`), two-seater Honda Super Cub 50 physics (`scooterPhysics.ts`), procedural WebAudio synthesis (`SoundscapeController.tsx`), and a cozy Vietnamese diegetic HUD (`DiegeticHUD.tsx`).
- **`@dalat/server` ([apps/server/](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/package.json))**: Authoritative Bun + Colyseus v0.18 server (`:2567`) running a 20 Hz world simulation loop (`CloudHuntingRoom.ts`), a 12 Hz two-tier Area-of-Interest (AOI) binary snapshot broadcaster, 5 autonomous trail-hiking NPC bots (`ambientHikers.ts`), and a hybrid local JSON + Supabase REST persistence store (`persistence.ts`).
- **`@dalat/game-qa-mcp` ([tools/dalat-game-qa-mcp/](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/package.json))**: Puppeteer-backed MCP server and headless golden playtest harness interfacing with `window.__DALAT_QA__` (`apps/web/src/qa/qaBridge.ts`).

```mermaid
flowchart LR
    Browser["WebGL2 Client (@dalat/web)"] <-->|"WS Binary 0x01/0x02 (12Hz)<br/>+ Colyseus Schema v5"| Server["Colyseus Server (@dalat/server)"]
    Browser -->|"Shared Math & Wire"| Protocol["@dalat/protocol"]
    Server -->|"Shared Math & Wire"| Protocol
    Server -->|"JSON + REST"| Storage["world_memory.json / Supabase"]
    QATool["@dalat/game-qa-mcp"] -->|"Puppeteer CDP"| Browser
```

For full architectural diagrams, component breakdowns, and line-level code evidence, see [01-CURRENT-SYSTEM-ARCHITECTURE.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/01-CURRENT-SYSTEM-ARCHITECTURE.md).
