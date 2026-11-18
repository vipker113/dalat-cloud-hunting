# 02 — Current Technology Stack
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Status:** Verified Inventory from `package.json`, `tsconfig.json`, `Dockerfile`, `render.yaml`, and `vercel.json`

---

## 1. Monorepo & Runtime Foundation

| Layer | Technology | Exact Version / Config | Source File Evidence | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Package Manager & Runtime** | Bun | `1.2-alpine` (Docker) / Bun Workspaces | [package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L4-L9), [Dockerfile](file:///Users/admin/blender/dalat_cloud_hunting/Dockerfile#L1) | Active in Prod & Dev |
| **Language** | TypeScript | `^5.8.2` (`ES2022`, `bundler` moduleResolution, `strict: true`) | [package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L23-L25), [apps/web/tsconfig.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/tsconfig.json) | Active across all 4 packages |
| **Build Bundler (Web)** | Vite + `@vitejs/plugin-react` | `^6.2.0` / `^4.3.4` (`target: 'esnext'`) | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L23-L27), [apps/web/vite.config.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/vite.config.ts#L1-L26) | Active |
| **Shared Protocol Package** | `@dalat/protocol` | `0.1.0` (raw `.ts` exports via `"main": "./src/index.ts"`) | [packages/protocol/package.json](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/package.json#L1-L11) | Active |

---

## 2. Frontend & 3D Rendering Stack (`apps/web`)

| Category | Package / Subsystem | Version | Purpose & Implementation Details | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **UI Framework** | `react` / `react-dom` | `19.0.0` | Declarative component tree, HUD overlays, modal dialogs. | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L15-L16) |
| **3D Engine** | `three` | `^0.187.0` | Core WebGL2 rendering, custom GLSL shaders, `EffectComposer`, skeletal animation (`AnimationMixer`). | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L18) |
| **React 3D Scene Graph** | `@react-three/fiber` | `^9.5.0` | React reconciler for Three.js (`useFrame`, `useThree`, declarative meshes/lights). | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L11) |
| **3D Helpers & Loaders** | `@react-three/drei` | `^10.7.0` | GLTF loading (`useGLTF`) with Meshopt/Draco support. | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L10) |
| **Spatial Physics / Raycast** | `three-mesh-bvh` | `^0.9.18` | Bounding Volume Hierarchy (`MeshBVH`) for $O(\log N)$ terrain raycasting and capsule `shapecast` collision. | [DaLatWorldTerrain.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldTerrain.tsx#L4), [PlayerController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/PlayerController.tsx#L14) |
| **Mesh Decompression** | `meshoptimizer` | `^0.22.0` | Runtime `MeshoptDecoder` for compressed `.glb` character and prop assets. | [HighlandAvatar.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/HighlandAvatar.tsx#L4) |
| **State Management** | `zustand` | `^5.0.3` | Reactive client store (`useGameStore`) for atmosphere, telemetry, multiplayer UI, scooter HUD, and world memories. | [apps/web/src/store/gameStore.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/store/gameStore.ts#L1-L407) |
| **Iconography** | `lucide-react` | `^0.475.0` | Crisp SVG icons inside `DiegeticHUD.tsx` and `MobileTouchControls.tsx`. | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L13) |
| **Audio Engine** | Native WebAudio API | Browser Built-in | Zero-audio-file procedural synthesis (`OscillatorNode`, `BiquadFilterNode`, brown/pink noise buffers) for wind, acoustic guitar, Phin drip, camera shutter, and Honda Super Cub 50 4-stroke engine. | [SoundscapeController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/audio/SoundscapeController.tsx), [highlandAudio.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/audio/highlandAudio.ts) |
| **Client Networking** | `colyseus.js` | `^0.17.31` | WebSocket room matchmaking, schema state callbacks (`getStateCallbacks`), and binary message transport. | [apps/web/src/network/multiplayerClient.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/network/multiplayerClient.ts#L1-L2) |
| **Unused Client Dep** | `@supabase/supabase-js` | `^2.49.1` | Listed in `apps/web/package.json`, **not imported anywhere in `apps/web/src/`** (persistence goes via Colyseus Server REST/WS). | [apps/web/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/package.json#L12) |

---

## 3. Backend & Multiplayer Stack (`apps/server`)

| Category | Package / Subsystem | Version | Purpose & Implementation Details | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **Multiplayer Framework** | `@colyseus/core` | `^0.18.27` | Room lifecycle (`onCreate`, `onJoin`, `onLeave`, `onDispose`), matchmaking, and simulation clock. | [apps/server/package.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/package.json#L11), [CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/CloudHuntingRoom.ts#L1) |
| **WebSocket Transport** | `@colyseus/bun-websockets` | `^0.18.4` | Native Bun C++/uWebSockets transport layer plus custom HTTP route attachment (`transport.expressApp`). | [apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L2) |
| **State Serialization** | `@colyseus/schema` | `^5.0.45` | Delta-encoded schema definitions (`CloudHuntingRoomState`, `PlayerSchema`, `ScooterSchema`). | [apps/server/src/schema.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/schema.ts#L1-L72) |
| **Persistence Layer** | Local FS + Supabase REST | `node:fs` + `fetch` | Reads/writes `apps/server/data/world_memory.json` and optionally replicates via REST `POST` to Supabase (`world_polaroids`, `world_wind_chimes`). | [apps/server/src/persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L1-L215) |

---

## 4. Asset Pipeline & QA Tooling Stack (`tools/`)

| Tool / Workspace | Dependencies | Purpose | Evidence |
| :--- | :--- | :--- | :--- |
| **Asset Optimizer** (`tools/asset-pipeline/optimizeAssets.ts`) | `@gltf-transform/core` `^4.3.0`, `@gltf-transform/extensions` `^4.3.0`, `@gltf-transform/functions` `^4.3.0`, `meshoptimizer` `^0.22.0` | Welds vertices, simplifies meshes (`ratio: 0.75`), resizes textures (`max 1024×1024`), quantizes attributes, and applies `EXT_meshopt_compression`. | [package.json](file:///Users/admin/blender/dalat_cloud_hunting/package.json#L17-L22), [optimizeAssets.ts](file:///Users/admin/blender/dalat_cloud_hunting/tools/asset-pipeline/optimizeAssets.ts#L1-L74) |
| **QA MCP Server** (`tools/dalat-game-qa-mcp`) | `@modelcontextprotocol/sdk` `^1.0.4`, `puppeteer-core` `^24.0.0`, `zod` `^3.24.1` | Exposes 8 stdio MCP tools (`dalat_launch_and_inspect`, `dalat_get_runtime_state`, `dalat_teleport_and_look`, `dalat_trigger_interaction`, `dalat_set_atmosphere`, `dalat_capture_view`, `dalat_stress_bots`, `dalat_close_browser`) and runs `runGoldenPlaytest.ts`. | [tools/dalat-game-qa-mcp/package.json](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/package.json#L1-L19), [tools/dalat-game-qa-mcp/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/tools/dalat-game-qa-mcp/src/index.ts#L1-L320) |
| **3D Models on Disk** (`apps/web/public/models/`) | `.glb` binary glTF 2.0 | `characters/hiker_female.glb` (`581 KB`), `characters/hiker_male.glb` (`638 KB`), `foliage/pine_1.glb` (`191 KB`), `foliage/pine_3.glb` (`195 KB`), `props/lantern.glb` (`253 KB`), `props/scooter_vintage.glb` (`385 KB`), `props/tent.glb` (`97 KB`). Total `.glb` footprint: **`~2.34 MB`**. | `apps/web/public/models/` |

---

## 5. Hosting & Deployment Stack

| Target | Platform | Configuration File | Details & Current Limitations |
| :--- | :--- | :--- | :--- |
| **Frontend Static Hosting** | Vercel | [apps/web/vercel.json](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/vercel.json#L1-L29) | Vite build (`dist`), immutable caching (`max-age=31536000`) for `/assets/*` and `/models/*.glb`, SPA fallback rewrite to `/index.html`. |
| **Backend Container Hosting** | Render (Docker) | [Dockerfile](file:///Users/admin/blender/dalat_cloud_hunting/Dockerfile#L1-L31), [render.yaml](file:///Users/admin/blender/dalat_cloud_hunting/render.yaml#L1-L21) | `oven/bun:1.2-alpine` image on port `2567`, health check at `/health`, `plan: free`. **Limitation**: Render free plan spins down after inactivity and has ephemeral local filesystem storage. |
| **CI/CD Pipelines** | None (Currently Missing) | `.github/` does not exist | Zero automated GitHub Actions workflows exist in the repository today. |
