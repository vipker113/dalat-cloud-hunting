# `@dalat/server` — Multiplayer & Backend Engineering Rules (`apps/server/AGENTS.md`)

All agents modifying files inside `apps/server/` must adhere to these authoritative server rules in addition to the root `AGENTS.md`.

---

## 1. Risk Classification & Scope

- Modifications to `apps/server/src/schema.ts`, `apps/server/src/persistence.ts`, or REST/WebSocket security boundaries in `apps/server/src/index.ts` and `apps/server/src/CloudHuntingRoom.ts` are **LEVEL 3 (High Risk)** and require **Human Product Owner approval** before merge.

---

## 2. Simulation Loop & Binary Snapshot Performance

1. **Non-Blocking 20 Hz Simulation Tick (`SIM_STEP_MS = 50ms`)**:
   - `stepSimulation` in `CloudHuntingRoom.ts` must execute in `< 4.0ms` P95 with 32 active clients and 5 ambient hiker bots (`ambientHikers.ts`).
   - NEVER perform synchronous filesystem I/O (`fs.writeFileSync`, `fs.readFileSync`) inside the 20 Hz simulation loop or 12 Hz snapshot loop. Persistence writes (`persistence.ts`) must be debounced and asynchronous.
2. **12 Hz Binary AOI Broadcast (`SNAPSHOT_INTERVAL_MS = 83ms`)**:
   - Always use pre-allocated scratch buffers (`encodeServerSnapshotInto` in `@dalat/protocol`) when broadcasting `OP_SERVER_SNAPSHOT` (`0x02`) packets.
   - Maintain the two-tier Area-of-Interest radii: Near Tier (`< 58m`, max `20` peers, `12 bytes/peer`) and Far Tier (`58m..240m`, max `32` peers, `8 bytes/peer`).

---

## 3. Server Authority, Input Validation & Rate Limiting

1. **Wall-Clock Token Bucket Speed Enforcer**:
   - Validate all incoming `OP_CLIENT_MOVE` (`0x01`) packets against real wall-clock delta (`maxSpeed = 9.5 m/s` on foot, `26.5 m/s` on a scooter, `maxSlack = 24.0m` burst buffer) and analytical terrain bounds (`[terrainY - 1.5, terrainY + 28.0]`).
2. **Untrusted Client Payload Sanitization**:
   - Sanitize all text inputs (`sanitizeText`) and enforce strict length caps (`displayName <= 24`, `caption <= 80`, `wish <= 140`).
   - Enforce per-socket cooldowns and payload size validation on `polaroid_pin` / `share_polaroid` (`MAX_IMAGE_DATA_LEN = 650,000`, valid image data URI prefix) and `windchime_add`.
3. **Telemetry & Metrics Safety (`/api/telemetry`, `/api/metrics`)**:
   - Validate all incoming telemetry payloads with strict schema bounds (`<= 16 KB`), enforce IP rate-limiting, never store PII (IPs, emails, real names), and protect internal metrics from unauthenticated mutation.
