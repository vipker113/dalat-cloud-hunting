# 15 — Phase 2D.1: Telemetry, Metrics & Polaroid Architecture Audit & API Contracts
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Branch:** `feat/phase2-studio-guardrails`  
**Phase:** Checkpoint 2D — Phase 2D.1 (Read-Only Architecture Audit & Contract Design)

---

## 1. Audit of Existing Server, Persistence & Polaroid Architecture

### 1.1 HTTP Router & Endpoint Architecture (`apps/server/src/index.ts`)
- **Framework & Transport**: `@colyseus/core` `Server` + `@colyseus/bun-websockets` (`BunWebSockets` with `maxPayloadLength: 2 * 1024 * 1024` at [apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L358-L360)).
- **Routing Mechanism**:
  - Uses `createEndpoint(path, { method }, handler)` and `createRouter({ ... }, { openapi: { disabled: true } })` ([apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L464-L473)).
  - Wraps `transport.bindRouter` ([apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L411-L457)) where `isBackendApiRoute(pathname)` routes `/health`, `/__healthcheck`, `/api/*`, and `/matchmake/*` to the Colyseus router (and handles `OPTIONS` CORS preflight automatically), while non-API `GET`/`HEAD` requests fall back to `serveStaticWebAsset`.
- **Existing Endpoints**:
  1. `GET /health` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L240-L255)): Public liveness probe returning `{ ok, service, uptimeSec, roomCount, totalPlayers, serverEpochMs }`.
  2. `GET /api/channels` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L257-L265)): Public shard list returning `RoomChannelSummary[]`.
  3. `POST /api/resolve-room` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L267-L281)): Rate-limited (`35 req / 10s / IP`) room matchmaking.
  4. `POST /api/join-channel` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L283-L303)): Rate-limited (`25 req / 10s / IP`) channel switch.
  5. `POST /api/leave-tab` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L305-L356)): Rate-limited (`30 req / 10s / IP`) ghost-session eviction authenticated by per-tab `leaveSecret` (`>= 12` chars).
- **Current `/api/telemetry` and `/api/metrics` Status**:
  - **Not yet implemented.** Neither endpoint exists in `apps/server/src/index.ts`.

### 1.2 Existing Authentication, Environment, Logging, Storage & Rate Limiting
| Subsystem | Current Implementation & Evidence | Identified Gaps & Security Risks |
| :--- | :--- | :--- |
| **Authentication** | No HTTP Bearer-token middleware exists. Only `/api/leave-tab` checks a client-generated `leaveSecret` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L321)). | `/api/metrics` requires server-side environment-scoped Bearer token verification (`crypto.timingSafeEqual`) so staging tokens cannot read production metrics and unauthenticated callers are blocked. |
| **Environment Config** | Server reads `PORT`, `STATIC_WEB_DIR`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`. | No authoritative server-side `DALAT_ENV` (`development` \| `staging` \| `production`) resolver exists yet. Outbound `fetch` in [persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L325) does not validate `SUPABASE_URL` protocol/host or set `redirect: 'error'`. |
| **Rate Limiting** | `checkRateLimit(req, scope, maxPerWindow, windowMs)` in [index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L65-L93) uses an in-memory `rateBuckets` map (`max 2048` entries). | `parseJsonBody` ([index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L228-L238)) calls `ctx.request.text()` without checking byte length first, allowing up to `2 MB` JSON bodies on HTTP routes unless bounded by a strict streaming/byte limit (`<= 8 KB` for `/api/telemetry`). |
| **Storage** | `WorldPersistenceStore` ([persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L204-L420)) maintains `polaroids` (`<= 24`) and `windChimeNotes` (`<= 30`) in memory, flushing atomically via `.tmp` + `renameSync` every `250ms` when dirty. | Telemetry aggregation should remain in-memory with fixed-size ring buffers/counters (zero per-request disk I/O and zero unbounded map growth) so high-rate telemetry never blocks the event loop or fills disk. |

### 1.3 End-to-End Polaroid Implementation & Call-Site Audit
We audited every Polaroid call site across `@dalat/protocol`, `@dalat/server`, and `@dalat/web`:

1. **Shared Protocol Contracts ([packages/protocol/src/types.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/types.ts))**:
   - `PolaroidEntry`: `{ id, authorName, caption, landmarkId, landmarkName, weatherId, gameTimeLabel, altitudeASL, imageDataUrl, likes, createdAt }`.
   - `PolaroidPinAck`: `{ ok: boolean; polaroidId?: string; reason?: string }`.
2. **Client Call Sites**:
   - [AnalogPhotoMode.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/ui/AnalogPhotoMode.tsx#L123-L164): `handlePinToWall()` calls `await net.pinPolaroid(...)`. Expects `PolaroidPinAck`:
     - If `ack?.ok === false`, displays `ack.reason || 'Không thể ghim ảnh lúc này.'` as an error toast and keeps `hasPinned = false` so the user can retry after cooldown.
     - If `ack?.ok === true` and `ack.polaroidId` is present, updates the local Polaroid ID and sets `hasPinned = true`.
   - [multiplayerClient.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/network/multiplayerClient.ts#L1226-L1266): `pinPolaroid()` sends WebSocket message `'polaroid_pin'`, pushes a `6,000ms` timeout promise into `this.pendingPolaroidAcks`, and resolves when `'polaroid_pin_ack'` arrives ([multiplayerClient.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/network/multiplayerClient.ts#L1842-L1852)).
   - [PolaroidWallModal.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/ui/modals/PolaroidWallModal.tsx#L146-L166): `handleLike()` calls `net.likePolaroid(item.id)`, sending `'polaroid_like'`.
3. **Server Handlers & Identified Polaroid Vulnerabilities**:
   - In [CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/CloudHuntingRoom.ts#L1345-L1397):
     - **Gap 1 (Burst Flood / Gallery Wipe)**: `now - ent.lastPolaroidAtMs < 2500` only enforces a `2.5s` gap between pins. A single client can pin 24 photos (`~15.6 MB`) in 60 seconds, completely overwriting all 24 slots of the shared `world_memory.json` gallery.
     - **Gap 2 (Reconnect Cooldown Reset)**: `ent.lastPolaroidAtMs` is stored only on the per-session `HumanEntityTransform`; reconnecting with a new socket resets `lastPolaroidAtMs = 0`.
     - **Gap 3 (Permissive MIME Prefix)**: `rawImage.startsWith('data:image/')` in [persistence.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/persistence.ts#L348) allows arbitrary `data:image/svg+xml` payloads from untrusted clients. Real client canvas captures (`toDataURL`) only ever produce `data:image/webp;base64,`, `data:image/jpeg;base64,`, or `data:image/png;base64,` (while server-generated starter seeds use `makeStarterSvgDataUrl` internally).
     - **Gap 4 (`polaroid_like` Flood)**: `polaroid_like` checks `ent.likedPolaroids.has(payload.polaroidId)` but has no per-socket rate limit against rapid likes across 24 IDs in a single millisecond.

---

## 2. API Contracts, Schemas & Permission Policies

### 2.1 `POST /api/telemetry` — Secure Client Telemetry Ingestion Contract

- **Purpose**: Ingest batched, non-PII client performance, network, and UX session summaries (sent periodically or on `visibilitychange` / manual flush).
- **Public vs. Key-Gated Ingestion Policy (Zero Frontend Secrets)**:
  - **No Frontend Secrets**: Never embed a server-side secret in the frontend browser bundle (`@dalat/web`). Any token shipped to a browser client is public by definition.
  - **Intentional Public Browser Mode (`DALAT_TELEMETRY_AUTH_MODE='public'`, default)**: Browser telemetry ingestion is intentionally unauthenticated when `DALAT_TELEMETRY_INGEST_KEY` is absent; an optional `DALAT_TELEMETRY_INGEST_KEY` is **not** treated as strong authentication when absent. Instead, security relies on strict streaming `8 KB` body caps, proxy-aware rate limiting, finite enum allowlists, sensitive-field rejection, and bounded in-memory counters.
  - **Private Server-to-Server Mode (`DALAT_TELEMETRY_AUTH_MODE='key_required'`)**: For private CI/synthetic ingestion pipelines, setting `DALAT_TELEMETRY_AUTH_MODE='key_required'` requires `DALAT_TELEMETRY_INGEST_KEY` (`>= 16` chars) on the server (failing closed with `503` if missing and `401` if `X-Dalat-Telemetry-Key` fails constant-time SHA-256 `crypto.timingSafeEqual`). Unknown `DALAT_TELEMETRY_AUTH_MODE` values also fail closed (`503`).
- **Streaming Body Limit, Proxy-Aware Rate Limiting & Process-Local Scope**:
  1. **Streaming `8,192-byte` (`8 KB`) Body Limit**: Intercepted at `wrappedRouter.handler(req)` before `better-call` buffers `ctx.body`. `readBoundedJsonStream` reads `req.body.getReader()` chunk-by-chunk and cancels the stream the instant cumulative bytes exceed `8,192 bytes` (`413 Payload Too Large`), never buffering the remaining stream in memory.
  2. **Proxy-Aware Client IP Extraction (`extractTrustedClientIp`)**:
     - By default (`DALAT_TRUST_PROXY='false'` or unset), `X-Forwarded-For` and `CF-Connecting-IP` are **ignored** so direct callers cannot bypass IP rate limits by rotating spoofed forwarded headers.
     - When `DALAT_TRUST_PROXY='render'` / `'rightmost_hop'`, selects the **rightmost** hop of `X-Forwarded-For` (appended by the trusted ingress proxy, not the leftmost attacker-controlled value) and validates IPv4/IPv6 syntax.
     - When `DALAT_TRUST_PROXY='cloudflare'`, validates `CF-Connecting-IP`.
  3. **Process-Local Rate-Limiting Limitation**: The sliding-window rate limiter (`20 req / 60s / IP bucket` + `600 req / 60s` global process ceiling, capped at `2,048` active buckets) is **in-memory and process-local**. It protects a single Bun server instance from memory/CPU exhaustion, but is insufficient as a globally consistent rate limit across multiple horizontally scaled server instances without a shared external store (such as Redis or edge WAF rate limiting).
- **Authoritative Server Environment & Anti-Spoofing Rules**:
  - **Fail-Closed Server Environment (`resolveAuthoritativeServerEnvironment`)**: Derived exclusively from server-side `DALAT_ENV` / `NODE_ENV`. Any unrecognized value (e.g., `DALAT_ENV='custom'`) or ambiguous conflict (`DALAT_ENV='development'` while `NODE_ENV='production'`) fails closed with `503 SERVER_ENV_MISCONFIGURED`.
  - **Client Environment / Privilege Rejection**: Any client-supplied `environment`, `serverEnvironment`, `permissionTier`, `tier`, `role`, or `isAdmin` field is rejected with `400 CLIENT_ENV_SPOOF_REJECTED`.
  - **Sensitive-Field & High-Cardinality Rejection**: Recursively rejects any unknown keys, arrays, URLs, emails, JWTs, API keys, or sensitive field names (`password`, `token`, `secret`, `leaveSecret`, `cookie`, `authorization`, `email`, `ip`, `supabaseKey`), and caps distinct `clientError.code` slugs (`/^[a-z0-9_:-]{1,48}$/`) at `32` slots (`_overflow_other` fallback).

#### Request Payload Schema (`/api/telemetry`)
```ts
{
  schemaVersion: 1, // Fixed literal 1
  eventType: 'session_heartbeat' | 'performance_sample' | 'interaction_complete' | 'client_error',
  sessionDurationSec?: number,      // 0 .. 86400
  qualityTier?: 'high' | 'medium' | 'mobile',
  performance?: {
    fpsAvg: number,                 // 0 .. 240
    frameTimeP95Ms: number,         // 0 .. 2000
    frameJankCount: number,         // 0 .. 10000 (integer)
    drawCalls?: number,             // 0 .. 5000 (integer)
    triangles?: number,             // 0 .. 5000000 (integer)
    estimatedVramMB?: number        // 0 .. 4096
  },
  network?: {
    connected: boolean,
    rttMs?: number | null,          // 0 .. 10000
    nearPeerCount?: number,         // 0 .. 64 (integer)
    farBeaconCount?: number,        // 0 .. 64 (integer)
    reconnectCount?: number         // 0 .. 1000 (integer)
  },
  ux?: {
    onboardingStep?: 'look' | 'move' | 'interact' | 'done',
    firstMoveMs?: number | null,    // 0 .. 3600000
    firstInteractionMs?: number | null, // 0 .. 3600000
    activityKind?: 'brew_coffee' | 'pour_soy_milk' | 'sit_bench' | 'jam_guitar' | 'snap_polaroid' | 'pin_polaroid' | 'hang_wind_chime' | 'scooter_ride',
    landmarkId?: 'quan-mo-suong' | 'cau-go-san-may' | 'cay-thong-co-don' | 'dai-ngam-den' | 'gac-che-1927'
  },
  clientError?: {
    category: 'webgl_context_lost' | 'asset_load_error' | 'network_disconnect' | 'runtime_exception',
    code: string                    // /^[a-zA-Z0-9_:-]{1,48}$/ (low-cardinality code only!)
  }
}
```

#### Response Contract (`/api/telemetry`)
- `202 Accepted`: `{ ok: true, acceptedAtMs: number, environment: 'development' | 'staging' | 'production' }`
- `400 Bad Request`: `{ ok: false, error: 'INVALID_TELEMETRY_PAYLOAD', reason: string }`
- `413 Payload Too Large`: `{ ok: false, error: 'PAYLOAD_TOO_LARGE', maxBytes: 8192 }`
- `429 Too Many Requests`: `{ ok: false, error: 'RATE_LIMIT_EXCEEDED', retryAfterSec: number }`

---

### 2.2 `GET /api/metrics` — Restricted Operational Metrics Contract

- **Purpose**: Provide a read-only, environment-scoped, authenticated operational snapshot for `dalat-game-ops-mcp` and studio monitoring without exposing `window.__DALAT_QA__` in production.
- **Authentication & Environment Isolation**:
  - **Environment Resolution (`resolveServerEnvironment`)**:
    - Derived strictly from server-side `DALAT_ENV` (`'development'` | `'staging'` | `'production'`, defaulting to `'production'` when `NODE_ENV === 'production'` and `'development'` otherwise).
  - **Token Verification (`authorizeMetricsRead`)**:
    - In `'production'`: Requires `Authorization: Bearer <DALAT_PROD_METRICS_TOKEN>` (`>= 16` chars).
    - In `'staging'`: Requires `Authorization: Bearer <DALAT_STAGING_METRICS_TOKEN>` (`>= 16` chars).
    - In `'development'`: If `DALAT_DEV_METRICS_TOKEN` or `DALAT_METRICS_TOKEN` is set, requires matching Bearer token; if unset on localhost development, allows local read unless `DALAT_REQUIRE_METRICS_AUTH=true`.
    - **Cross-Environment Isolation**: If `DALAT_PROD_METRICS_TOKEN === DALAT_STAGING_METRICS_TOKEN`, or if a caller presents `DALAT_STAGING_METRICS_TOKEN` against a `'production'` server, access is deterministically rejected with `403 Forbidden` (`CROSS_ENV_TOKEN_REJECTED`).
    - All token comparisons use constant-time `crypto.timingSafeEqual` on SHA-256 digests of the tokens so token length and content are never leaked via timing side-channels.
  - **Rate Limiting**: `30 requests per 10 seconds per IP` (`429 Too Many Requests`).

#### Response Schema (`GET /api/metrics`)
```ts
{
  ok: true,
  environment: 'development' | 'staging' | 'production',
  timestamp: string,
  uptimeSec: number,
  unavailableMetrics: string[], // Explicitly lists any metric not supported by the runtime
  server: {
    activeRoomCount: number,
    totalHumanPlayers: number,
    totalAmbientBots: number,
    processMemory: {
      rssMB: number,
      heapUsedMB: number,
      heapTotalMB: number
    },
    rooms: Array<{
      roomId: string,
      roomCode: string,
      channelName: string,
      humanPlayers: number,
      ambientBots: number,
      softCap: number,
      hardCap: number,
      scooterActiveDrivers: number,
      scooterActivePassengers: number
    }>,
    worldMemory: {
      polaroidCount: number,
      windChimeCount: number
    }
  },
  telemetrySummary: {
    totalEventsIngested: number,
    totalRejectedPayloads: number,
    totalRateLimitedRequests: number,
    lastIngestedAtMs: number | null,
    sampleCount: number,
    performanceAggregates: {
      fpsAvgMean: number | null,
      frameTimeP95MeanMs: number | null,
      frameTimeP95MaxMs: number | null,
      totalFrameJankCount: number,
      qualityTierCounts: {
        high: number,
        medium: number,
        mobile: number
      }
    },
    networkAggregates: {
      rttMeanMs: number | null,
      rttMaxMs: number | null,
      totalReconnects: number
    },
    activityCounts: Record<string, number>,
    landmarkVisitCounts: Record<string, number>,
    errorCountsByCategory: Record<string, number>,
    polaroidRateLimitStats: {
      acceptedPins: number,
      throttledPins: number,
      rejectedInvalidPins: number
    }
  }
}
```

---

### 2.3 Polaroid Compatibility & Rate-Limiting Contract (Phase 2D.4)

To protect `CloudHuntingRoom` and `world_memory.json` from base64 memory/gallery flooding while preserving 100% backward compatibility with `AnalogPhotoMode.tsx`, `PolaroidWallModal.tsx`, and `multiplayerClient.ts`:

1. **Preserved Wire & ACK Contract**:
   - WebSocket message names remain `'polaroid_pin'`, `'polaroid_pin_ack'`, `'polaroid_added'`, `'polaroid_like'`, and `'polaroid_liked'`.
   - `PolaroidPinAck` shape remains `{ ok: boolean; polaroidId?: string; reason?: string }`.
2. **Two-Tier Per-Session & Per-Tab Sliding-Window Rate Limiter**:
   - **Minimum Cooldown (`POLAROID_MIN_INTERVAL_MS = 2,500ms`)**: Preserves the existing `2.5s` spacing between consecutive pins so normal single-photo pinning behaves identically.
   - **Burst Window Cap (`POLAROID_MAX_PER_WINDOW = 4` pins per `60,000ms` window per session/tabId)**: Allows a legitimate player to take and pin up to 4 Polaroids in a single minute (more than enough for normal gameplay), while blocking automated gallery-wipe floods (`> 4` pins/min returns `{ ok: false, reason: 'Bạn vừa ghim nhiều ảnh liên tiếp, vui lòng đợi ít giây rồi thử lại nhé.' }`).
   - **Like Rate Limit (`POLAROID_LIKE_MIN_INTERVAL_MS = 200ms`)**: Prevents rapid-fire socket flooding on `polaroid_like` while allowing natural human clicking across the Polaroid wall.
3. **Strict Data-URI Format Validation (`persistence.ts`)**:
   - Client uploads via `addPolaroid` must match `^data:image\/(webp|png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$` and `length <= MAX_IMAGE_DATA_LEN` (`650,000`). Arbitrary client-supplied `data:image/svg+xml` payloads are rejected to prevent stored SVG script injection (while server-internal `createSeedPolaroids()` remains unaffected).
4. **Outbound Supabase URL Validation (`persistence.ts`)**:
   - When `SUPABASE_URL` is configured, validate at startup that it uses `https:` (or `http://localhost` / `http://127.0.0.1` for local Supabase CLI) and pass `redirect: 'error'` on outbound `fetch` calls so SSRF via open redirects is impossible.

---

## 3. Sequential Execution Plan (Phases 2D.2 through 2D.6)

| Sub-Phase | Files to Create / Modify | Verification & Commit Plan |
| :--- | :--- | :--- |
| **Phase 2D.2: Secure Telemetry Ingestion** | • Create `apps/server/src/telemetry.ts` (`TelemetryStore` ring buffer, strict schema validator, sensitive-key detector, `8 KB` body reader, IP rate limiter)<br/>• Wire `POST /api/telemetry` in `apps/server/src/index.ts`<br/>• Create `apps/server/src/__tests__/telemetry.test.ts` | Run unit & HTTP integration tests covering valid payloads, oversized (`> 8 KB`) payloads, unknown/sensitive fields, spoofed `environment` fields, and `429` rate limiting. Commit on `feat/phase2-studio-guardrails`. |
| **Phase 2D.3: Restricted Metrics Endpoint** | • Implement `authorizeMetricsRead()` (constant-time SHA-256 Bearer token check, environment scoping, staging-on-prod token block) and `buildMetricsSnapshot()` in `apps/server/src/telemetry.ts`<br/>• Wire `GET /api/metrics` in `apps/server/src/index.ts`<br/>• Expand `apps/server/src/__tests__/telemetry.test.ts` | Test `401` unauthenticated, `403` staging-token-on-production, `200` authorized schema compliance, explicit `unavailableMetrics`, and zero secret leakage. Commit on `feat/phase2-studio-guardrails`. |
| **Phase 2D.4: Polaroid Compatibility & Rate Limiting** | • Harden `addPolaroid` & outbound `fetch` in `apps/server/src/persistence.ts`<br/>• Add sliding-window Polaroid pin/like rate limiter (`2.5s` spacing + `4 pins / 60s` burst cap per session & `tabId`) in `apps/server/src/CloudHuntingRoom.ts`<br/>• Create `apps/server/src/__tests__/polaroidCompatibility.test.ts` | Test normal Polaroid pinning (`ok: true, polaroidId`), burst throttling (`ok: false, reason`), recovery after cooldown window, SVG rejection, and live WebGL2 Polaroid capture compatibility. Commit on `feat/phase2-studio-guardrails`. |
| **Phase 2D.5: Performance & Reliability Benchmarks** | • Create benchmark harness `apps/server/src/__tests__/telemetryBenchmark.ts`<br/>• Measure CPU time, heap delta (`process.memoryUsage()`), event-loop / HTTP p50/p95 latency, and room simulation impact under: (1) Telemetry Disabled, (2) Normal Load (`10 req/s`), and (3) Burst Load (`200 req/s`). | Record actual hardware, Bun runtime, warm-up, sample duration, and repetitions without fabricating numbers. |
| **Phase 2D.6: Final Verification & Phase 2 Deliverables** | • Run full monorepo `typecheck`, all `bun test` suites (`guardrails`, `dalatGameOpsMcp`, `telemetry`, `polaroidCompatibility`), and `bun run build`<br/>• Update `docs/ai-studio/` with final telemetry & overhead documentation. | Commit final docs/tests on `feat/phase2-studio-guardrails` and deliver the comprehensive Phase 2 Completion Report. |
