import { beforeEach, describe, expect, test } from 'bun:test';
import {
  authorizeTelemetryIngestion,
  extractTrustedClientIp,
  handleTelemetryIngestRequest,
  MAX_DISTINCT_ERROR_CODES,
  readBoundedJsonStream,
  resolveAuthoritativeServerEnvironment,
  TELEMETRY_IP_RATE_LIMIT_MAX,
  TELEMETRY_MAX_BODY_BYTES,
   TelemetryCollectorStore,
  validateTelemetryPayload,
} from '../telemetry';

const LIVE_SERVER_URL = process.env.SERVER_URL || 'http://localhost:2567';

function makeTelemetryRequest(
  body: unknown,
  headers: Record<string, string> = {},
  url = 'http://localhost:2567/api/telemetry'
): Request {
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: rawBody,
  });
}

describe('Phase 2D.2 — Secure Telemetry Ingestion Unit & Live HTTP Integration Suite', () => {
  let store: TelemetryCollectorStore;

  beforeEach(() => {
    store = new TelemetryCollectorStore();
  });

  // ===========================================================================
  // 1. VALID TELEMETRY EVENT ACCEPTANCE & AGGREGATION
  // ===========================================================================
  describe('1. Valid Telemetry Event Acceptance', () => {
    test('accepts valid performance_sample, interaction_complete, and client_error payloads (202 Accepted)', async () => {
      const env = { DALAT_ENV: 'development', NODE_ENV: 'development' };

      const perfReq = makeTelemetryRequest({
        schemaVersion: 1,
        eventType: 'performance_sample',
        sessionDurationSec: 125.4,
        qualityTier: 'high',
        performance: {
          fpsAvg: 58.6,
          frameTimeP95Ms: 19.4,
          frameJankCount: 1,
          drawCalls: 138,
          triangles: 245000,
          estimatedVramMB: 48.5,
        },
        network: {
          connected: true,
          rttMs: 24.5,
          nearPeerCount: 4,
          farBeaconCount: 3,
          reconnectCount: 0,
        },
      });

      const res1 = await handleTelemetryIngestRequest(perfReq, { store, env });
      expect(res1.status).toBe(202);
      const body1 = (await res1.json()) as Record<string, unknown>;
      expect(body1.ok).toBe(true);
      expect(body1.environment).toBe('development');

      const uxReq = makeTelemetryRequest({
        schemaVersion: 1,
        eventType: 'interaction_complete',
        ux: {
          onboardingStep: 'done',
          firstMoveMs: 2100,
          firstInteractionMs: 14500,
          activityKind: 'brew_coffee',
          landmarkId: 'quan-mo-suong',
        },
      });
      const res2 = await handleTelemetryIngestRequest(uxReq, { store, env });
      expect(res2.status).toBe(202);

      const errReq = makeTelemetryRequest({
        schemaVersion: 1,
        eventType: 'client_error',
        clientError: {
          category: 'webgl_context_lost',
          code: 'webgl_lost_after_resize',
        },
      });
      const res3 = await handleTelemetryIngestRequest(errReq, { store, env });
      expect(res3.status).toBe(202);

      const snap = store.getSnapshot();
      expect(snap.totalEventsIngested).toBe(3);
      expect(snap.totalRejectedPayloads).toBe(0);
      expect(snap.qualityTierCounts.high).toBe(1);
      expect(snap.performance.fpsCount).toBe(1);
      expect(snap.performance.totalFrameJankCount).toBe(1);
      expect(snap.activityCounts.brew_coffee).toBe(1);
      expect(snap.landmarkVisitCounts['quan-mo-suong']).toBe(1);
      expect(snap.errorCountsByCategory.webgl_context_lost).toBe(1);
      expect(snap.errorCountsByCode.webgl_lost_after_resize).toBe(1);
    });
  });

  // ===========================================================================
  // 2. INVALID EVENT NAMES & UNKNOWN PROPERTIES REJECTION
  // ===========================================================================
  describe('2. Invalid Event Names & Unknown Properties Rejection', () => {
    test('rejects invalid eventType and unknown properties at root or nested levels', async () => {
      const invalidCases = [
        { schemaVersion: 1, eventType: 'custom_arbitrary_event' },
        { schemaVersion: 2, eventType: 'session_heartbeat' },
        { schemaVersion: 1, eventType: 'session_heartbeat', unknownRootProp: 'foo' },
        {
          schemaVersion: 1,
          eventType: 'performance_sample',
          performance: { fpsAvg: 60, frameTimeP95Ms: 16.6, frameJankCount: 0, extraPerfField: 1 },
        },
        {
          schemaVersion: 1,
          eventType: 'session_heartbeat',
          network: { connected: true, extraNetField: 'bar' },
        },
        {
          schemaVersion: 1,
          eventType: 'interaction_complete',
          ux: { activityKind: 'brew_coffee', extraUxField: true },
        },
        {
          schemaVersion: 1,
          eventType: 'client_error',
          clientError: { category: 'runtime_exception', code: 'err_01', stackTrace: 'at foo.ts:1' },
        },
      ];

      for (const payload of invalidCases) {
        const res = await handleTelemetryIngestRequest(makeTelemetryRequest(payload), { store });
        expect(res.status).toBe(400);
        const json = (await res.json()) as Record<string, unknown>;
        expect(json.ok).toBe(false);
      }
      expect(store.getSnapshot().totalEventsIngested).toBe(0);
      expect(store.getSnapshot().totalRejectedPayloads).toBe(invalidCases.length);
    });
  });

  // ===========================================================================
  // 3. SENSITIVE-FIELD & PII REJECTION
  // ===========================================================================
  describe('3. Sensitive-Field & PII Value Rejection', () => {
    test('rejects sensitive field names at any nesting depth', () => {
      const sensitiveKeys = [
        'password',
        'secret',
        'leaveSecret',
        'token',
        'authToken',
        'apiKey',
        'authorization',
        'cookie',
        'sessionId',
        'tabId',
        'supabaseKey',
        'private_key',
        'email',
        'phone',
        'ip',
        'clientIp',
      ];

      for (const key of sensitiveKeys) {
        const topLevel = validateTelemetryPayload({
          schemaVersion: 1,
          eventType: 'session_heartbeat',
          [key]: 'val',
        });
        expect(topLevel.ok).toBe(false);
        expect(topLevel.errorCode).toBe('SENSITIVE_FIELD_REJECTED');

        const nested = validateTelemetryPayload({
          schemaVersion: 1,
          eventType: 'session_heartbeat',
          ux: { [key]: 'val' },
        });
        expect(nested.ok).toBe(false);
        expect(nested.errorCode).toBe('SENSITIVE_FIELD_REJECTED');
      }
    });

    test('rejects string values containing JWTs, API keys, emails, or URLs', () => {
      const jwtPayload = validateTelemetryPayload({
        schemaVersion: 1,
        eventType: 'client_error',
        clientError: {
          category: 'runtime_exception',
          code: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0',
        },
      });
      expect(jwtPayload.ok).toBe(false);
      expect(jwtPayload.errorCode).toBe('SENSITIVE_FIELD_REJECTED');

      const emailPayload = validateTelemetryPayload({
        schemaVersion: 1,
        eventType: 'client_error',
        clientError: {
          category: 'runtime_exception',
          code: 'player_test@example.com',
        },
      });
      expect(emailPayload.ok).toBe(false);
      expect(emailPayload.errorCode).toBe('SENSITIVE_FIELD_REJECTED');

      const urlPayload = validateTelemetryPayload({
        schemaVersion: 1,
        eventType: 'client_error',
        clientError: {
          category: 'asset_load_error',
          code: 'https://dalat-cloud-hunting.vercel.app/models/x.glb',
        },
      });
      expect(urlPayload.ok).toBe(false);
      expect(urlPayload.errorCode).toBe('SENSITIVE_FIELD_REJECTED');
    });
  });

  // ===========================================================================
  // 4. CLIENT-SUPPLIED ENVIRONMENT / PRIVILEGE REJECTION & SERVER FAIL-CLOSED ENV
  // ===========================================================================
  describe('4. Environment Authority & Client Spoofing Rejection', () => {
    test('rejects client-supplied environment, permissionTier, role, or isAdmin fields', async () => {
      const spoofPayloads = [
        { schemaVersion: 1, eventType: 'session_heartbeat', environment: 'production' },
        { schemaVersion: 1, eventType: 'session_heartbeat', serverEnvironment: 'staging' },
        { schemaVersion: 1, eventType: 'session_heartbeat', permissionTier: 'production_write' },
        { schemaVersion: 1, eventType: 'session_heartbeat', isAdmin: true },
        { schemaVersion: 1, eventType: 'session_heartbeat', ux: { role: 'admin' } },
      ];

      for (const p of spoofPayloads) {
        const res = await handleTelemetryIngestRequest(makeTelemetryRequest(p), { store });
        expect(res.status).toBe(400);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.error).toBe('CLIENT_ENV_SPOOF_REJECTED');
      }
    });

    test('fails closed (503) when server DALAT_ENV / NODE_ENV is unknown or ambiguous', async () => {
      expect(resolveAuthoritativeServerEnvironment({ DALAT_ENV: 'unknown_env' }).ok).toBe(false);
      expect(
        resolveAuthoritativeServerEnvironment({
          DALAT_ENV: 'development',
          NODE_ENV: 'production',
        }).ok
      ).toBe(false);
      expect(resolveAuthoritativeServerEnvironment({ NODE_ENV: 'weird_env' }).ok).toBe(false);

      const req = makeTelemetryRequest({
        schemaVersion: 1,
        eventType: 'session_heartbeat',
      });
      const res = await handleTelemetryIngestRequest(req, {
        store,
        env: { DALAT_ENV: 'development', NODE_ENV: 'production' },
      });
      expect(res.status).toBe(503);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe('SERVER_ENV_MISCONFIGURED');
    });
  });

  // ===========================================================================
  // 5. MALFORMED JSON, 8 KB BODY LIMIT & STREAMING ABORT VERIFICATION
  // ===========================================================================
  describe('5. Malformed JSON & Streaming 8 KB Body Limit Enforcement', () => {
    test('rejects empty body and malformed JSON with 400 Bad Request', async () => {
      const emptyReq = new Request('http://localhost:2567/api/telemetry', {
        method: 'POST',
        body: '',
      });
      const resEmpty = await handleTelemetryIngestRequest(emptyReq, { store });
      expect(resEmpty.status).toBe(400);

      const badJsonReq = makeTelemetryRequest('{malformed json:');
      const resBad = await handleTelemetryIngestRequest(badJsonReq, { store });
      expect(resBad.status).toBe(400);
      const bodyBad = (await resBad.json()) as Record<string, unknown>;
      expect(bodyBad.error).toBe('MALFORMED_JSON');
    });

    test('rejects bodies larger than 8 KB (8,192 bytes) with 413 Payload Too Large', async () => {
      const oversizedString = JSON.stringify({
        schemaVersion: 1,
        eventType: 'session_heartbeat',
        padding: 'x'.repeat(TELEMETRY_MAX_BODY_BYTES + 100),
      });
      const req = makeTelemetryRequest(oversizedString);
      const res = await handleTelemetryIngestRequest(req, { store });
      expect(res.status).toBe(413);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe('PAYLOAD_TOO_LARGE');
      expect(body.maxBytes).toBe(8192);
    });

    test('aborts chunked/streamed oversized request during streaming WITHOUT buffering remaining chunks', async () => {
      // Create a 100-chunk stream (2,048 bytes per chunk = 200 KB total) WITH NO Content-Length header
      let chunksPulledByServer = 0;
      const chunkBytes = new Uint8Array(2048).fill(0x61); // 'a'

      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulledByServer += 1;
          if (chunksPulledByServer > 100) {
            controller.close();
            return;
          }
          controller.enqueue(chunkBytes);
        },
      });

      const streamedReq = new Request('http://localhost:2567/api/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: stream,
        // @ts-expect-error standard duplex option for streaming Request bodies
        duplex: 'half',
      });

      const streamRes = await readBoundedJsonStream(streamedReq, TELEMETRY_MAX_BODY_BYTES);
      expect(streamRes.ok).toBe(false);
      expect(streamRes.status).toBe(413);
      expect(streamRes.error).toBe('PAYLOAD_TOO_LARGE');
      // 4 chunks = 8,192 bytes; 5th chunk = 10,240 bytes (> 8,192) -> aborts immediately on chunk 5!
      expect(streamRes.chunksRead).toBe(5);
      // Verify remaining 90+ chunks (~190 KB) were NEVER pulled or buffered into memory
      expect(chunksPulledByServer).toBeLessThanOrEqual(6);
    });
  });

  // ===========================================================================
  // 6. INGESTION KEY POLICY (PUBLIC VS. KEY_REQUIRED)
  // ===========================================================================
  describe('6. Public vs. Key-Required Ingestion Policy', () => {
    test('allows unauthenticated ingestion in default public mode when no key is configured', () => {
      const req = makeTelemetryRequest({ schemaVersion: 1, eventType: 'session_heartbeat' });
      const res = authorizeTelemetryIngestion(req, { DALAT_TELEMETRY_AUTH_MODE: 'public' });
      expect(res.ok).toBe(true);
    });

    test('enforces X-Dalat-Telemetry-Key when key_required mode or DALAT_TELEMETRY_INGEST_KEY is configured', async () => {
      const validKey = 'telemetry-secret-key-2026-dalat';
      const keyRequiredEnv = {
        DALAT_ENV: 'staging',
        DALAT_TELEMETRY_AUTH_MODE: 'key_required',
        DALAT_TELEMETRY_INGEST_KEY: validKey,
      };

      // 1. Missing key header -> 401
      const reqMissing = makeTelemetryRequest({
        schemaVersion: 1,
        eventType: 'session_heartbeat',
      });
      const resMissing = await handleTelemetryIngestRequest(reqMissing, {
        store,
        env: keyRequiredEnv,
      });
      expect(resMissing.status).toBe(401);

      // 2. Wrong key header -> 401
      const reqWrong = makeTelemetryRequest(
        { schemaVersion: 1, eventType: 'session_heartbeat' },
        { 'X-Dalat-Telemetry-Key': 'wrong-key-1234567890' }
      );
      const resWrong = await handleTelemetryIngestRequest(reqWrong, {
        store,
        env: keyRequiredEnv,
      });
      expect(resWrong.status).toBe(401);

      // 3. Correct key header -> 202
      const reqValid = makeTelemetryRequest(
        { schemaVersion: 1, eventType: 'session_heartbeat' },
        { 'X-Dalat-Telemetry-Key': validKey }
      );
      const resValid = await handleTelemetryIngestRequest(reqValid, {
        store,
        env: keyRequiredEnv,
      });
      expect(resValid.status).toBe(202);

      // 4. key_required mode with missing server secret fails closed -> 503
      const misconfiguredEnv = {
        DALAT_ENV: 'staging',
        DALAT_TELEMETRY_AUTH_MODE: 'key_required',
        DALAT_TELEMETRY_INGEST_KEY: '',
      };
      const resMisconfig = await handleTelemetryIngestRequest(reqValid, {
        store,
        env: misconfiguredEnv,
      });
      expect(resMisconfig.status).toBe(503);
    });
  });

  // ===========================================================================
  // 7. IP RATE LIMITING & SPOOFED FORWARDED HEADER PROTECTION
  // ===========================================================================
  describe('7. IP Rate Limiting & Spoofed X-Forwarded-For Protection', () => {
    test('ignores spoofed X-Forwarded-For headers when DALAT_TRUST_PROXY is false (default)', async () => {
      const env = { DALAT_ENV: 'development', DALAT_TRUST_PROXY: 'false' };

      // Attacker sends 20 requests rotating a fake X-Forwarded-For IP on every single request
      for (let i = 1; i <= TELEMETRY_IP_RATE_LIMIT_MAX; i++) {
        const req = makeTelemetryRequest(
          { schemaVersion: 1, eventType: 'session_heartbeat' },
          {
            'X-Forwarded-For': `203.0.113.${i}`,
            'CF-Connecting-IP': `198.51.100.${i}`,
          }
        );
        const res = await handleTelemetryIngestRequest(req, { store, env });
        expect(res.status).toBe(202);
      }

      // 21st request with a brand-new fake X-Forwarded-For IP MUST still be blocked with 429!
      const spoofed21 = makeTelemetryRequest(
        { schemaVersion: 1, eventType: 'session_heartbeat' },
        { 'X-Forwarded-For': '203.0.113.250' }
      );
      const res21 = await handleTelemetryIngestRequest(spoofed21, { store, env });
      expect(res21.status).toBe(429);
      expect(res21.headers.get('retry-after')).toBeDefined();
      const body21 = (await res21.json()) as Record<string, unknown>;
      expect(body21.error).toBe('RATE_LIMIT_EXCEEDED');
    });

    test('uses rightmost trusted proxy hop in render mode and ignores attacker-prepended leftmost hop', () => {
      const renderEnv = { DALAT_TRUST_PROXY: 'render' };
      const req1 = makeTelemetryRequest(
        { schemaVersion: 1, eventType: 'session_heartbeat' },
        { 'X-Forwarded-For': '1.2.3.4, 198.51.100.77' }
      );
      const req2 = makeTelemetryRequest(
        { schemaVersion: 1, eventType: 'session_heartbeat' },
        { 'X-Forwarded-For': '9.9.9.9, 198.51.100.77' }
      );
      // Both map to the exact same rightmost hop (198.51.100.77) despite spoofed leftmost hop
      expect(extractTrustedClientIp(req1, renderEnv)).toBe('proxy:198.51.100.77');
      expect(extractTrustedClientIp(req2, renderEnv)).toBe('proxy:198.51.100.77');
    });
  });

  // ===========================================================================
  // 8. HIGH-CARDINALITY REJECTION & FAULT ISOLATION
  // ===========================================================================
  describe('8. High-Cardinality Protection & Fault Isolation', () => {
    test('rejects high-cardinality activityKind, landmarkId, and free-text clientError.code', () => {
      const badActivity = validateTelemetryPayload({
        schemaVersion: 1,
        eventType: 'interaction_complete',
        ux: { activityKind: `custom_activity_${Date.now()}` },
      });
      expect(badActivity.ok).toBe(false);
      expect(badActivity.errorCode).toBe('HIGH_CARDINALITY_REJECTED');

      const badLandmark = validateTelemetryPayload({
        schemaVersion: 1,
        eventType: 'interaction_complete',
        ux: { landmarkId: 'arbitrary-landmark-999' },
      });
      expect(badLandmark.ok).toBe(false);
      expect(badLandmark.errorCode).toBe('HIGH_CARDINALITY_REJECTED');

      const badErrorCode = validateTelemetryPayload({
        schemaVersion: 1,
        eventType: 'client_error',
        clientError: {
          category: 'runtime_exception',
          code: 'TypeError: Cannot read properties of undefined (reading x)',
        },
      });
      expect(badErrorCode.ok).toBe(false);
      expect(badErrorCode.errorCode).toBe('HIGH_CARDINALITY_REJECTED');
    });

    test('bounds distinct clientError.code slots to MAX_DISTINCT_ERROR_CODES (32) with _overflow_other bucket', () => {
      for (let i = 0; i < MAX_DISTINCT_ERROR_CODES + 15; i++) {
        store.ingestValidatedPayload({
          schemaVersion: 1,
          eventType: 'client_error',
          clientError: {
            category: 'runtime_exception',
            code: `err_code_${i}`,
          },
        });
      }
      const snap = store.getSnapshot();
      // 32 distinct slots + 1 '_overflow_other' slot = 33 max keys
      expect(Object.keys(snap.errorCountsByCode).length).toBe(MAX_DISTINCT_ERROR_CODES + 1);
      expect(snap.errorCountsByCode._overflow_other).toBe(15);
    });

    test('isolates internal telemetry faults (500) without crashing or leaking stack traces', async () => {
      const req = makeTelemetryRequest({ schemaVersion: 1, eventType: 'session_heartbeat' });
      const res = await handleTelemetryIngestRequest(req, {
        store,
        onInternalInjectFault: () => {
          throw new Error('SIMULATED_INTERNAL_DB_SECRET_FAILURE');
        },
      });
      expect(res.status).toBe(500);
      const text = await res.text();
      expect(text).toContain('TELEMETRY_INTERNAL_ERROR');
      expect(text).not.toContain('SIMULATED_INTERNAL_DB_SECRET_FAILURE');
    });
  });

  // ===========================================================================
  // 9. LIVE HTTP SERVER INTEGRATION & EXISTING ROUTE REGRESSION (:2567)
  // ===========================================================================
  describe('9. Live Server HTTP Integration & Existing Route Regression (:2567)', () => {
    test('OPTIONS /api/telemetry returns 204 with CORS headers including X-Dalat-Telemetry-Key', async () => {
      const res = await fetch(`${LIVE_SERVER_URL}/api/telemetry`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
      expect(res.headers.get('access-control-allow-headers')).toContain('X-Dalat-Telemetry-Key');
    });

    test('POST /api/telemetry on live server accepts valid telemetry (202) and rejects >8KB payload (413)', async () => {
      const validRes = await fetch(`${LIVE_SERVER_URL}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schemaVersion: 1,
          eventType: 'session_heartbeat',
          sessionDurationSec: 42,
          qualityTier: 'high',
        }),
      });
      expect(validRes.status).toBe(202);
      const validJson = (await validRes.json()) as Record<string, unknown>;
      expect(validJson.ok).toBe(true);

      const largeRes = await fetch(`${LIVE_SERVER_URL}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schemaVersion: 1,
          eventType: 'session_heartbeat',
          pad: 'a'.repeat(9000),
        }),
      });
      expect(largeRes.status).toBe(413);
    });

    test('Existing routes (/health, /api/channels, /api/resolve-room) remain 100% functional', async () => {
      const healthRes = await fetch(`${LIVE_SERVER_URL}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      expect(healthJson.ok).toBe(true);
      expect(healthJson.service).toBe('dalat-cloud-hunting-server');

      const channelsRes = await fetch(`${LIVE_SERVER_URL}/api/channels`);
      expect(channelsRes.status).toBe(200);
      const channelsJson = (await channelsRes.json()) as unknown[];
      expect(Array.isArray(channelsJson)).toBe(true);
      expect(channelsJson.length).toBeGreaterThanOrEqual(1);

      const resolveRes = await fetch(`${LIVE_SERVER_URL}/api/resolve-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferredRoomCode: 'MAY-01', reserveSeat: false }),
      });
      expect(resolveRes.status).toBe(200);
      const resolveJson = (await resolveRes.json()) as Record<string, unknown>;
      expect(resolveJson.roomCode).toBe('MAY-01');
    });
  });
});
