# `@dalat/protocol` — Shared Protocol & Math Rules (`packages/protocol/AGENTS.md`)

All agents modifying files inside `packages/protocol/` must adhere to these strict shared-contract rules in addition to the root `AGENTS.md`.

---

## 1. Level 3 (High Risk) Contract Status

- `@dalat/protocol` is imported directly by both `@dalat/web` (Browser WebGL2 client) and `@dalat/server` (Bun Colyseus backend).
- Any change to `wire.ts`, `terrain.ts`, `types.ts`, `landmarks.ts`, or `atmosphere.ts` affects both client and server simultaneously and is classified as **LEVEL 3 (High Risk)** (or **LEVEL 2** for non-breaking landmark decoration metadata).
- In multi-agent workflows, `@dalat/protocol` changes MUST be completed and typechecked in Wave 1 before any client or server agent spawns in Wave 2.

---

## 2. Strict Isomorphism & Zero External Runtime Dependencies

1. **Pure TypeScript Only**:
   - NEVER import `three`, `react`, `node:fs`, `node:crypto`, `window`, `document`, or `@colyseus/core` inside `packages/protocol/src/`.
   - All functions must run identically in Bun, Node.js, V8, and mobile WebKit.
2. **Deterministic $C^2$ Analytical Terrain (`terrain.ts`)**:
   - `sampleTerrainHeight(x, z)`, `sampleWalkableHeight(x, z)`, and `sampleTerrainGradient(x, z)` must remain 100% deterministic (`Math.sin`, `Math.cos`, `Math.exp` only—never `Math.random()`).
   - Client `MeshBVH` generation (`DaLatWorldTerrain.tsx`) and server anti-cheat elevation validation (`CloudHuntingRoom.ts`) depend on bit-identical elevation outputs.
3. **Binary Wire Protocol Compatibility (`wire.ts`)**:
   - Do not change byte offsets, endianness (`littleEndian = true`), quantization scales (`POS_SCALE = 50`, `VEL_SCALE = 10`), or packet sizes (`OP_CLIENT_MOVE = 11 bytes`, `OP_SERVER_SNAPSHOT <= 496 bytes`) without updating all round-trip unit tests and obtaining Human Product Owner sign-off.
