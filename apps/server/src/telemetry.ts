import crypto from 'node:crypto';

// =============================================================================
// CONSTANTS & FINITE ENUM ALLOWLISTS
// =============================================================================

export const TELEMETRY_MAX_BODY_BYTES = 8 * 1024; // 8,192 bytes (8 KB) hard streaming ceiling
export const TELEMETRY_IP_RATE_LIMIT_MAX = 20; // 20 requests per window per client IP bucket
export const TELEMETRY_IP_RATE_WINDOW_MS = 60_000; // 60-second window
export const TELEMETRY_GLOBAL_RATE_LIMIT_MAX = 600; // Global process ceiling per window
export const MAX_RATE_BUCKETS = 2048;
export const MAX_DISTINCT_ERROR_CODES = 32; // Bounded error code cardinality cap

export type AuthoritativeEnvironment = 'development' | 'staging' | 'production';

export const VALID_EVENT_TYPES = new Set([
  'session_heartbeat',
  'performance_sample',
  'interaction_complete',
  'client_error',
] as const);
export type TelemetryEventType =
  | 'session_heartbeat'
  | 'performance_sample'
  | 'interaction_complete'
  | 'client_error';

export const VALID_QUALITY_TIERS = new Set(['high', 'medium', 'mobile'] as const);
export type TelemetryQualityTier = 'high' | 'medium' | 'mobile';

export const VALID_ONBOARDING_STEPS = new Set(['look', 'move', 'interact', 'done'] as const);
export const VALID_ACTIVITY_KINDS = new Set([
  'brew_coffee',
  'pour_soy_milk',
  'sit_bench',
  'jam_guitar',
  'snap_polaroid',
  'pin_polaroid',
  'hang_wind_chime',
  'scooter_ride',
] as const);
export const VALID_LANDMARK_IDS = new Set([
  'quan-mo-suong',
  'cau-go-san-may',
  'cay-thong-co-don',
  'dai-ngam-den',
  'gac-che-1927',
] as const);
export const VALID_ERROR_CATEGORIES = new Set([
  'webgl_context_lost',
  'asset_load_error',
  'network_disconnect',
  'runtime_exception',
] as const);

const ERROR_CODE_SLUG_RE = /^[a-z0-9_:-]{1,48}$/;

// Keys that indicate client attempts to spoof environment/privilege or leak secrets/PII
const FORBIDDEN_ENV_OR_PRIVILEGE_KEYS = new Set([
  'environment',
  'serverenvironment',
  'dalat_env',
  'node_env',
  'permissiontier',
  'tier',
  'role',
  'isadmin',
  'admin',
  'allowprodwrite',
]);

const SENSITIVE_FIELD_NAMES = new Set([
  'password',
  'passwd',
  'secret',
  'leavesecret',
  'token',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'apikey',
  'api_key',
  'authorization',
  'cookie',
  'set-cookie',
  'sessionid',
  'tabid',
  'supabasekey',
  'supabase_anon_key',
  'supabase_service_role_key',
  'privatekey',
  'private_key',
  'email',
  'phone',
  'ip',
  'clientip',
  'useragent',
]);

const SENSITIVE_VALUE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, label: 'JWT token pattern' },
  { re: /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{20,}|sbp_[a-f0-9]{20,}|sk-[A-Za-z0-9_-]{20,})\b/, label: 'API key pattern' },
  { re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/, label: 'Email address pattern' },
  { re: /https?:\/\//i, label: 'URL in telemetry field' },
];

const ALLOWED_ROOT_KEYS = new Set([
  'schemaVersion',
  'eventType',
  'sessionDurationSec',
  'qualityTier',
  'performance',
  'network',
  'ux',
  'clientError',
]);

const ALLOWED_PERFORMANCE_KEYS = new Set([
  'fpsAvg',
  'frameTimeP95Ms',
  'frameJankCount',
  'drawCalls',
  'triangles',
  'estimatedVramMB',
]);

const ALLOWED_NETWORK_KEYS = new Set([
  'connected',
  'rttMs',
  'nearPeerCount',
  'farBeaconCount',
  'reconnectCount',
]);

const ALLOWED_UX_KEYS = new Set([
  'onboardingStep',
  'firstMoveMs',
  'firstInteractionMs',
  'activityKind',
  'landmarkId',
]);

const ALLOWED_CLIENT_ERROR_KEYS = new Set(['category', 'code']);

// =============================================================================
// TYPES
// =============================================================================

export interface ValidatedTelemetryPayload {
  schemaVersion: 1;
  eventType: TelemetryEventType;
  sessionDurationSec?: number;
  qualityTier?: TelemetryQualityTier;
  performance?: {
    fpsAvg: number;
    frameTimeP95Ms: number;
    frameJankCount: number;
    drawCalls?: number;
    triangles?: number;
    estimatedVramMB?: number;
  };
  network?: {
    connected: boolean;
    rttMs?: number | null;
    nearPeerCount?: number;
    farBeaconCount?: number;
    reconnectCount?: number;
  };
  ux?: {
    onboardingStep?: 'look' | 'move' | 'interact' | 'done';
    firstMoveMs?: number | null;
    firstInteractionMs?: number | null;
    activityKind?: string;
    landmarkId?: string;
  };
  clientError?: {
    category: string;
    code: string;
  };
}

export interface TelemetryAggregateSnapshot {
  totalEventsIngested: number;
  totalRejectedPayloads: number;
  totalRateLimitedRequests: number;
  lastIngestedAtMs: number | null;
  sampleCount: number;
  eventsByType: Record<TelemetryEventType, number>;
  qualityTierCounts: Record<TelemetryQualityTier, number>;
  performance: {
    fpsSum: number;
    fpsCount: number;
    frameTimeP95Sum: number;
    frameTimeP95Max: number;
    frameTimeP95Count: number;
    totalFrameJankCount: number;
  };
  network: {
    rttSum: number;
    rttMax: number;
    rttCount: number;
    totalReconnects: number;
  };
  activityCounts: Record<string, number>;
  landmarkVisitCounts: Record<string, number>;
  errorCountsByCategory: Record<string, number>;
  errorCountsByCode: Record<string, number>;
}

// =============================================================================
// 1. AUTHORITATIVE SERVER ENVIRONMENT RESOLUTION (FAIL-CLOSED)
// =============================================================================

export function resolveAuthoritativeServerEnvironment(
  env: Record<string, string | undefined> = process.env
): {
  ok: boolean;
  environment: AuthoritativeEnvironment | null;
  error?: string;
} {
  const rawDalatEnv = env.DALAT_ENV?.trim();
  const rawNodeEnv = env.NODE_ENV?.trim();

  if (rawDalatEnv !== undefined && rawDalatEnv !== '') {
    if (
      rawDalatEnv !== 'development' &&
      rawDalatEnv !== 'staging' &&
      rawDalatEnv !== 'production'
    ) {
      return {
        ok: false,
        environment: null,
        error: `Invalid DALAT_ENV '${rawDalatEnv}'. Must be 'development', 'staging', or 'production'.`,
      };
    }
    // Fail closed on ambiguous conflict: DALAT_ENV=development while NODE_ENV=production
    if (rawDalatEnv === 'development' && rawNodeEnv === 'production') {
      return {
        ok: false,
        environment: null,
        error: 'Ambiguous environment configuration: DALAT_ENV=development conflicts with NODE_ENV=production.',
      };
    }
    return { ok: true, environment: rawDalatEnv };
  }

  if (!rawNodeEnv || rawNodeEnv === 'development' || rawNodeEnv === 'test') {
    return { ok: true, environment: 'development' };
  }
  if (rawNodeEnv === 'staging') {
    return { ok: true, environment: 'staging' };
  }
  if (rawNodeEnv === 'production') {
    return { ok: true, environment: 'production' };
  }

  return {
    ok: false,
    environment: null,
    error: `Unrecognized NODE_ENV '${rawNodeEnv}' with no explicit DALAT_ENV configured.`,
  };
}

// =============================================================================
// 2. STREAMING 8 KB BODY READER (REJECTS BEFORE BUFFERING FULL STREAM)
// =============================================================================

export interface StreamReadResult {
  ok: boolean;
  status: 200 | 400 | 413;
  error?: 'PAYLOAD_TOO_LARGE' | 'EMPTY_BODY' | 'MALFORMED_JSON' | 'STREAM_READ_ERROR';
  reason?: string;
  byteLength: number;
  chunksRead: number;
  parsed?: unknown;
}

export async function readBoundedJsonStream(
  req: Request,
  maxBytes = TELEMETRY_MAX_BODY_BYTES
): Promise<StreamReadResult> {
  // Fast check on Content-Length header if provided
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLen = Number(contentLengthHeader);
    if (!Number.isFinite(declaredLen) || declaredLen < 0) {
      return {
        ok: false,
        status: 400,
        error: 'MALFORMED_JSON',
        reason: 'Invalid Content-Length header.',
        byteLength: 0,
        chunksRead: 0,
      };
    }
    if (declaredLen > maxBytes) {
      if (req.body) {
        await req.body.cancel('PAYLOAD_TOO_LARGE').catch(() => {});
      }
      return {
        ok: false,
        status: 413,
        error: 'PAYLOAD_TOO_LARGE',
        reason: `Declared Content-Length (${declaredLen} bytes) exceeds ${maxBytes}-byte limit.`,
        byteLength: declaredLen,
        chunksRead: 0,
      };
    }
  }

  if (!req.body) {
    return {
      ok: false,
      status: 400,
      error: 'EMPTY_BODY',
      reason: 'Request body is empty.',
      byteLength: 0,
      chunksRead: 0,
    };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let chunksRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      chunksRead += 1;
      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        // Immediately abort reading remaining stream without buffering further chunks
        await reader.cancel('PAYLOAD_TOO_LARGE').catch(() => {});
        chunks.length = 0;
        return {
          ok: false,
          status: 413,
          error: 'PAYLOAD_TOO_LARGE',
          reason: `Streamed body exceeded ${maxBytes}-byte limit after ${chunksRead} chunk(s).`,
          byteLength: totalBytes,
          chunksRead,
        };
      }

      chunks.push(value);
    }
  } catch {
    chunks.length = 0;
    return {
      ok: false,
      status: 400,
      error: 'STREAM_READ_ERROR',
      reason: 'Failed while reading request stream.',
      byteLength: totalBytes,
      chunksRead,
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore already-released reader
    }
  }

  if (totalBytes === 0) {
    return {
      ok: false,
      status: 400,
      error: 'EMPTY_BODY',
      reason: 'Request body is empty.',
      byteLength: 0,
      chunksRead,
    };
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  chunks.length = 0;

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'MALFORMED_JSON',
      reason: 'Invalid UTF-8 encoding in request body.',
      byteLength: totalBytes,
      chunksRead,
    };
  }

  try {
    const parsed = JSON.parse(text);
    return {
      ok: true,
      status: 200,
      byteLength: totalBytes,
      chunksRead,
      parsed,
    };
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'MALFORMED_JSON',
      reason: 'Request body is not valid JSON.',
      byteLength: totalBytes,
      chunksRead,
    };
  }
}

// =============================================================================
// 3. PROXY-AWARE CLIENT IP EXTRACTION
// =============================================================================

const IPV4_RE =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_SAFE_RE = /^[0-9a-fA-F:]{2,45}$/;

export function isValidIpLiteral(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 45) return false;
  return IPV4_RE.test(trimmed) || (trimmed.includes(':') && IPV6_SAFE_RE.test(trimmed));
}

/**
 * Extracts a client rate-limit bucket key without blindly trusting spoofed `X-Forwarded-For` headers.
 *
 * Security behavior:
 * - Default (`DALAT_TRUST_PROXY` unset or `'false'`): Ignores `X-Forwarded-For` and `CF-Connecting-IP`
 *   so direct callers cannot bypass IP rate limits by rotating fake forwarded headers.
 * - `DALAT_TRUST_PROXY='cloudflare'`: Trusts `cf-connecting-ip` ONLY if it is a valid IP literal.
 * - `DALAT_TRUST_PROXY='render'` or `'rightmost_hop'`: Uses the RIGHTMOST hop of `x-forwarded-for`
 *   (appended by the trusted edge proxy, not the leftmost attacker-controlled element).
 */
export function extractTrustedClientIp(
  req: Request | undefined,
  env: Record<string, string | undefined> = process.env
): string {
  if (!req) return 'direct-local';
  const trustMode = (env.DALAT_TRUST_PROXY || 'false').trim().toLowerCase();

  if (trustMode === 'cloudflare') {
    const cfIp = req.headers.get('cf-connecting-ip')?.trim() || '';
    if (isValidIpLiteral(cfIp)) {
      return `cf:${cfIp}`;
    }
    return 'cf:invalid-header';
  }

  if (trustMode === 'render' || trustMode === 'rightmost_hop') {
    const xff = req.headers.get('x-forwarded-for');
    if (xff) {
      const hops = xff
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      // Select rightmost hop appended by the trusted ingress proxy
      const rightmost = hops[hops.length - 1] || '';
      if (isValidIpLiteral(rightmost)) {
        return `proxy:${rightmost}`;
      }
    }
    return 'proxy:missing-xff';
  }

  // Default untrusted-proxy mode: ignore X-Forwarded-For / CF-Connecting-IP completely
  return 'direct-unproxied';
}

// =============================================================================
// 4. OPTIONAL INGESTION KEY AUTHENTICATION (CONSTANT-TIME)
// =============================================================================

export function verifyConstantTimeToken(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const hashA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(new Uint8Array(hashA), new Uint8Array(hashB));
}

export function authorizeTelemetryIngestion(
  req: Request,
  env: Record<string, string | undefined> = process.env
): { ok: boolean; status?: 401 | 503; reason?: string } {
  const authMode = (env.DALAT_TELEMETRY_AUTH_MODE || 'public').trim().toLowerCase();
  const configuredKey = env.DALAT_TELEMETRY_INGEST_KEY?.trim() || '';

  if (authMode === 'key_required') {
    if (!configuredKey || configuredKey.length < 16) {
      return {
        ok: false,
        status: 503,
        reason:
          'Telemetry ingestion is configured in key_required mode, but DALAT_TELEMETRY_INGEST_KEY (<16 chars) is not properly set on the server.',
      };
    }
    const provided = (req.headers.get('x-dalat-telemetry-key') || '').trim();
    if (!verifyConstantTimeToken(provided, configuredKey)) {
      return {
        ok: false,
        status: 401,
        reason: 'Missing or invalid X-Dalat-Telemetry-Key header.',
      };
    }
    return { ok: true };
  }

  if (authMode !== 'public') {
    // Unknown auth mode fails closed
    return {
      ok: false,
      status: 503,
      reason: `Invalid DALAT_TELEMETRY_AUTH_MODE '${authMode}'.`,
    };
  }

  // In 'public' mode, if DALAT_TELEMETRY_INGEST_KEY is optionally set on the server, enforce it
  if (configuredKey.length > 0) {
    const provided = (req.headers.get('x-dalat-telemetry-key') || '').trim();
    if (!verifyConstantTimeToken(provided, configuredKey)) {
      return {
        ok: false,
        status: 401,
        reason: 'Invalid X-Dalat-Telemetry-Key header.',
      };
    }
  }

  return { ok: true };
}

// =============================================================================
// 5. STRICT PAYLOAD VALIDATION (SENSITIVE KEYS, ENV SPOOFING, CARDINALITY)
// =============================================================================

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isFiniteNumberInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

function isIntegerInRange(v: unknown, min: number, max: number): v is number {
  return isFiniteNumberInRange(v, min, max) && Number.isInteger(v);
}

function scanForSensitiveOrForbiddenKeys(
  obj: unknown,
  depth = 0
): { violation?: 'SENSITIVE_FIELD' | 'ENV_SPOOFING' | 'DEEP_NESTING'; detail?: string } {
  if (depth > 3) {
    return { violation: 'DEEP_NESTING', detail: 'Payload object nesting exceeds maximum depth (3).' };
  }
  if (!isPlainObject(obj)) return {};

  for (const [rawKey, val] of Object.entries(obj)) {
    const normKey = rawKey.trim().toLowerCase().replace(/[-_]/g, '');

    if (FORBIDDEN_ENV_OR_PRIVILEGE_KEYS.has(normKey) || FORBIDDEN_ENV_OR_PRIVILEGE_KEYS.has(rawKey.toLowerCase())) {
      return {
        violation: 'ENV_SPOOFING',
        detail: `Client-supplied environment or privilege field '${rawKey}' is forbidden.`,
      };
    }

    if (SENSITIVE_FIELD_NAMES.has(normKey) || SENSITIVE_FIELD_NAMES.has(rawKey.toLowerCase())) {
      return {
        violation: 'SENSITIVE_FIELD',
        detail: `Sensitive or PII field '${rawKey}' is prohibited in telemetry payloads.`,
      };
    }

    if (typeof val === 'string') {
      for (const pat of SENSITIVE_VALUE_PATTERNS) {
        if (pat.re.test(val)) {
          return {
            violation: 'SENSITIVE_FIELD',
            detail: `Field '${rawKey}' contains prohibited ${pat.label}.`,
          };
        }
      }
    } else if (Array.isArray(val)) {
      return {
        violation: 'SENSITIVE_FIELD',
        detail: `Arrays ('${rawKey}') are not permitted in telemetry payloads to prevent high-cardinality batch injection.`,
      };
    } else if (isPlainObject(val)) {
      const nested = scanForSensitiveOrForbiddenKeys(val, depth + 1);
      if (nested.violation) return nested;
    }
  }
  return {};
}

export function validateTelemetryPayload(raw: unknown): {
  ok: boolean;
  errorCode?:
    | 'INVALID_TELEMETRY_PAYLOAD'
    | 'SENSITIVE_FIELD_REJECTED'
    | 'CLIENT_ENV_SPOOF_REJECTED'
    | 'HIGH_CARDINALITY_REJECTED';
  reason?: string;
  data?: ValidatedTelemetryPayload;
} {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      errorCode: 'INVALID_TELEMETRY_PAYLOAD',
      reason: 'Telemetry payload must be a JSON object.',
    };
  }

  // 1. Recursive scan for sensitive fields, client-supplied environment/privilege keys, or arrays
  const securityScan = scanForSensitiveOrForbiddenKeys(raw);
  if (securityScan.violation === 'ENV_SPOOFING') {
    return {
      ok: false,
      errorCode: 'CLIENT_ENV_SPOOF_REJECTED',
      reason: securityScan.detail,
    };
  }
  if (securityScan.violation === 'SENSITIVE_FIELD' || securityScan.violation === 'DEEP_NESTING') {
    return {
      ok: false,
      errorCode: 'SENSITIVE_FIELD_REJECTED',
      reason: securityScan.detail,
    };
  }

  // 2. Reject any unknown top-level keys
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: `Unknown top-level telemetry property '${key}'.`,
      };
    }
  }

  if (raw.schemaVersion !== 1) {
    return {
      ok: false,
      errorCode: 'INVALID_TELEMETRY_PAYLOAD',
      reason: 'schemaVersion must be literal 1.',
    };
  }

  if (typeof raw.eventType !== 'string' || !VALID_EVENT_TYPES.has(raw.eventType as TelemetryEventType)) {
    return {
      ok: false,
      errorCode: 'HIGH_CARDINALITY_REJECTED',
      reason: `Invalid or non-allowlisted eventType '${String(raw.eventType)}'.`,
    };
  }

  const out: ValidatedTelemetryPayload = {
    schemaVersion: 1,
    eventType: raw.eventType as TelemetryEventType,
  };

  if (raw.sessionDurationSec !== undefined) {
    if (!isFiniteNumberInRange(raw.sessionDurationSec, 0, 86_400)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'sessionDurationSec must be a finite number between 0 and 86400.',
      };
    }
    out.sessionDurationSec = Math.round(raw.sessionDurationSec * 100) / 100;
  }

  if (raw.qualityTier !== undefined) {
    if (
      typeof raw.qualityTier !== 'string' ||
      !VALID_QUALITY_TIERS.has(raw.qualityTier as TelemetryQualityTier)
    ) {
      return {
        ok: false,
        errorCode: 'HIGH_CARDINALITY_REJECTED',
        reason: `Invalid qualityTier '${String(raw.qualityTier)}'.`,
      };
    }
    out.qualityTier = raw.qualityTier as TelemetryQualityTier;
  }

  // 3. Validate `performance` sub-object
  if (raw.performance !== undefined) {
    if (!isPlainObject(raw.performance)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'performance must be an object.',
      };
    }
    for (const k of Object.keys(raw.performance)) {
      if (!ALLOWED_PERFORMANCE_KEYS.has(k)) {
        return {
          ok: false,
          errorCode: 'INVALID_TELEMETRY_PAYLOAD',
          reason: `Unknown performance property '${k}'.`,
        };
      }
    }
    const p = raw.performance;
    if (
      !isFiniteNumberInRange(p.fpsAvg, 0, 240) ||
      !isFiniteNumberInRange(p.frameTimeP95Ms, 0, 2000) ||
      !isIntegerInRange(p.frameJankCount, 0, 10_000)
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'performance.fpsAvg (0..240), frameTimeP95Ms (0..2000), and integer frameJankCount (0..10000) are required.',
      };
    }
    if (p.drawCalls !== undefined && !isIntegerInRange(p.drawCalls, 0, 5000)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'performance.drawCalls must be an integer between 0 and 5000.',
      };
    }
    if (p.triangles !== undefined && !isIntegerInRange(p.triangles, 0, 5_000_000)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'performance.triangles must be an integer between 0 and 5000000.',
      };
    }
    if (p.estimatedVramMB !== undefined && !isFiniteNumberInRange(p.estimatedVramMB, 0, 4096)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'performance.estimatedVramMB must be between 0 and 4096.',
      };
    }
    out.performance = {
      fpsAvg: p.fpsAvg,
      frameTimeP95Ms: p.frameTimeP95Ms,
      frameJankCount: p.frameJankCount,
      ...(p.drawCalls !== undefined ? { drawCalls: p.drawCalls } : {}),
      ...(p.triangles !== undefined ? { triangles: p.triangles } : {}),
      ...(p.estimatedVramMB !== undefined ? { estimatedVramMB: p.estimatedVramMB } : {}),
    };
  }

  // 4. Validate `network` sub-object
  if (raw.network !== undefined) {
    if (!isPlainObject(raw.network)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'network must be an object.',
      };
    }
    for (const k of Object.keys(raw.network)) {
      if (!ALLOWED_NETWORK_KEYS.has(k)) {
        return {
          ok: false,
          errorCode: 'INVALID_TELEMETRY_PAYLOAD',
          reason: `Unknown network property '${k}'.`,
        };
      }
    }
    const n = raw.network;
    if (typeof n.connected !== 'boolean') {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'network.connected must be a boolean.',
      };
    }
    if (n.rttMs !== undefined && n.rttMs !== null && !isFiniteNumberInRange(n.rttMs, 0, 10_000)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'network.rttMs must be null or a number between 0 and 10000.',
      };
    }
    if (n.nearPeerCount !== undefined && !isIntegerInRange(n.nearPeerCount, 0, 64)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'network.nearPeerCount must be an integer between 0 and 64.',
      };
    }
    if (n.farBeaconCount !== undefined && !isIntegerInRange(n.farBeaconCount, 0, 64)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'network.farBeaconCount must be an integer between 0 and 64.',
      };
    }
    if (n.reconnectCount !== undefined && !isIntegerInRange(n.reconnectCount, 0, 1000)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'network.reconnectCount must be an integer between 0 and 1000.',
      };
    }
    out.network = {
      connected: n.connected,
      ...(n.rttMs !== undefined ? { rttMs: n.rttMs } : {}),
      ...(n.nearPeerCount !== undefined ? { nearPeerCount: n.nearPeerCount } : {}),
      ...(n.farBeaconCount !== undefined ? { farBeaconCount: n.farBeaconCount } : {}),
      ...(n.reconnectCount !== undefined ? { reconnectCount: n.reconnectCount } : {}),
    };
  }

  // 5. Validate `ux` sub-object
  if (raw.ux !== undefined) {
    if (!isPlainObject(raw.ux)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'ux must be an object.',
      };
    }
    for (const k of Object.keys(raw.ux)) {
      if (!ALLOWED_UX_KEYS.has(k)) {
        return {
          ok: false,
          errorCode: 'INVALID_TELEMETRY_PAYLOAD',
          reason: `Unknown ux property '${k}'.`,
        };
      }
    }
    const u = raw.ux;
    if (
      u.onboardingStep !== undefined &&
      (typeof u.onboardingStep !== 'string' || !VALID_ONBOARDING_STEPS.has(u.onboardingStep as any))
    ) {
      return {
        ok: false,
        errorCode: 'HIGH_CARDINALITY_REJECTED',
        reason: `Invalid ux.onboardingStep '${String(u.onboardingStep)}'.`,
      };
    }
    if (
      u.firstMoveMs !== undefined &&
      u.firstMoveMs !== null &&
      !isFiniteNumberInRange(u.firstMoveMs, 0, 3_600_000)
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'ux.firstMoveMs must be null or between 0 and 3600000.',
      };
    }
    if (
      u.firstInteractionMs !== undefined &&
      u.firstInteractionMs !== null &&
      !isFiniteNumberInRange(u.firstInteractionMs, 0, 3_600_000)
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'ux.firstInteractionMs must be null or between 0 and 3600000.',
      };
    }
    if (
      u.activityKind !== undefined &&
      (typeof u.activityKind !== 'string' || !VALID_ACTIVITY_KINDS.has(u.activityKind as any))
    ) {
      return {
        ok: false,
        errorCode: 'HIGH_CARDINALITY_REJECTED',
        reason: `Invalid or non-allowlisted ux.activityKind '${String(u.activityKind)}'.`,
      };
    }
    if (
      u.landmarkId !== undefined &&
      (typeof u.landmarkId !== 'string' || !VALID_LANDMARK_IDS.has(u.landmarkId as any))
    ) {
      return {
        ok: false,
        errorCode: 'HIGH_CARDINALITY_REJECTED',
        reason: `Invalid or non-allowlisted ux.landmarkId '${String(u.landmarkId)}'.`,
      };
    }
    out.ux = {
      ...(u.onboardingStep !== undefined ? { onboardingStep: u.onboardingStep as any } : {}),
      ...(u.firstMoveMs !== undefined ? { firstMoveMs: u.firstMoveMs } : {}),
      ...(u.firstInteractionMs !== undefined ? { firstInteractionMs: u.firstInteractionMs } : {}),
      ...(u.activityKind !== undefined ? { activityKind: u.activityKind } : {}),
      ...(u.landmarkId !== undefined ? { landmarkId: u.landmarkId } : {}),
    };
  }

  // 6. Validate `clientError` sub-object
  if (raw.clientError !== undefined) {
    if (!isPlainObject(raw.clientError)) {
      return {
        ok: false,
        errorCode: 'INVALID_TELEMETRY_PAYLOAD',
        reason: 'clientError must be an object.',
      };
    }
    for (const k of Object.keys(raw.clientError)) {
      if (!ALLOWED_CLIENT_ERROR_KEYS.has(k)) {
        return {
          ok: false,
          errorCode: 'INVALID_TELEMETRY_PAYLOAD',
          reason: `Unknown clientError property '${k}'.`,
        };
      }
    }
    const ce = raw.clientError;
    if (
      typeof ce.category !== 'string' ||
      !VALID_ERROR_CATEGORIES.has(ce.category as any)
    ) {
      return {
        ok: false,
        errorCode: 'HIGH_CARDINALITY_REJECTED',
        reason: `Invalid clientError.category '${String(ce.category)}'.`,
      };
    }
    if (typeof ce.code !== 'string' || !ERROR_CODE_SLUG_RE.test(ce.code)) {
      return {
        ok: false,
        errorCode: 'HIGH_CARDINALITY_REJECTED',
        reason:
          'clientError.code must be a lowercase alphanumeric slug (/^[a-z0-9_:-]{1,48}$/) to prevent high-cardinality or PII stack trace injection.',
      };
    }
    out.clientError = {
      category: ce.category,
      code: ce.code,
    };
  }

  return { ok: true, data: out };
}

// =============================================================================
// 6. BOUNDED IN-MEMORY TELEMETRY STORE & PROCESS-LOCAL RATE LIMITER
// =============================================================================

export class TelemetryCollectorStore {
  private readonly ipBuckets = new Map<string, { count: number; resetAtMs: number }>();
  private globalWindowCount = 0;
  private globalWindowResetAtMs = 0;

  private totalEventsIngested = 0;
  private totalRejectedPayloads = 0;
  private totalRateLimitedRequests = 0;
  private lastIngestedAtMs: number | null = null;
  private sampleCount = 0;

  private readonly eventsByType: Record<TelemetryEventType, number> = {
    session_heartbeat: 0,
    performance_sample: 0,
    interaction_complete: 0,
    client_error: 0,
  };

  private readonly qualityTierCounts: Record<TelemetryQualityTier, number> = {
    high: 0,
    medium: 0,
    mobile: 0,
  };

  private fpsSum = 0;
  private fpsCount = 0;
  private frameTimeP95Sum = 0;
  private frameTimeP95Max = 0;
  private frameTimeP95Count = 0;
  private totalFrameJankCount = 0;

  private rttSum = 0;
  private rttMax = 0;
  private rttCount = 0;
  private totalReconnects = 0;

  private readonly activityCounts: Record<string, number> = {};
  private readonly landmarkVisitCounts: Record<string, number> = {};
  private readonly errorCountsByCategory: Record<string, number> = {};
  private readonly errorCountsByCode = new Map<string, number>();

  /**
   * Process-local sliding-window rate limiter.
   * NOTE: This limiter is process-local in memory and does not synchronize across
   * multiple horizontal container instances without an external store (e.g., Redis).
   */
  public checkRateLimit(
    clientIpKey: string,
    nowMs = Date.now(),
    maxPerIp = TELEMETRY_IP_RATE_LIMIT_MAX,
    windowMs = TELEMETRY_IP_RATE_WINDOW_MS,
    maxGlobal = TELEMETRY_GLOBAL_RATE_LIMIT_MAX
  ): { allowed: boolean; retryAfterSec: number } {
    if (nowMs >= this.globalWindowResetAtMs) {
      this.globalWindowCount = 0;
      this.globalWindowResetAtMs = nowMs + windowMs;
    }
    if (this.globalWindowCount >= maxGlobal) {
      this.totalRateLimitedRequests += 1;
      const retryAfterSec = Math.max(1, Math.ceil((this.globalWindowResetAtMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec };
    }

    let bucket = this.ipBuckets.get(clientIpKey);
    if (!bucket || nowMs >= bucket.resetAtMs) {
      if (this.ipBuckets.size >= MAX_RATE_BUCKETS) {
        for (const [k, v] of this.ipBuckets) {
          if (nowMs >= v.resetAtMs) this.ipBuckets.delete(k);
        }
        // If still full after pruning expired entries, evict oldest entry
        if (this.ipBuckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = this.ipBuckets.keys().next().value;
          if (oldestKey) this.ipBuckets.delete(oldestKey);
        }
      }
      bucket = { count: 1, resetAtMs: nowMs + windowMs };
      this.ipBuckets.set(clientIpKey, bucket);
      this.globalWindowCount += 1;
      return { allowed: true, retryAfterSec: 0 };
    }

    if (bucket.count >= maxPerIp) {
      this.totalRateLimitedRequests += 1;
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAtMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec };
    }

    bucket.count += 1;
    this.globalWindowCount += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  public recordRejectedPayload(): void {
    this.totalRejectedPayloads += 1;
  }

  public ingestValidatedPayload(payload: ValidatedTelemetryPayload, nowMs = Date.now()): void {
    this.totalEventsIngested += 1;
    this.sampleCount += 1;
    this.lastIngestedAtMs = nowMs;
    this.eventsByType[payload.eventType] = (this.eventsByType[payload.eventType] || 0) + 1;

    if (payload.qualityTier) {
      this.qualityTierCounts[payload.qualityTier] =
        (this.qualityTierCounts[payload.qualityTier] || 0) + 1;
    }

    if (payload.performance) {
      this.fpsSum += payload.performance.fpsAvg;
      this.fpsCount += 1;
      this.frameTimeP95Sum += payload.performance.frameTimeP95Ms;
      if (payload.performance.frameTimeP95Ms > this.frameTimeP95Max) {
        this.frameTimeP95Max = payload.performance.frameTimeP95Ms;
      }
      this.frameTimeP95Count += 1;
      this.totalFrameJankCount += payload.performance.frameJankCount;
    }

    if (payload.network) {
      if (typeof payload.network.rttMs === 'number') {
        this.rttSum += payload.network.rttMs;
        if (payload.network.rttMs > this.rttMax) {
          this.rttMax = payload.network.rttMs;
        }
        this.rttCount += 1;
      }
      if (typeof payload.network.reconnectCount === 'number') {
        this.totalReconnects += payload.network.reconnectCount;
      }
    }

    if (payload.ux) {
      if (payload.ux.activityKind) {
        this.activityCounts[payload.ux.activityKind] =
          (this.activityCounts[payload.ux.activityKind] || 0) + 1;
      }
      if (payload.ux.landmarkId) {
        this.landmarkVisitCounts[payload.ux.landmarkId] =
          (this.landmarkVisitCounts[payload.ux.landmarkId] || 0) + 1;
      }
    }

    if (payload.clientError) {
      const cat = payload.clientError.category;
      this.errorCountsByCategory[cat] = (this.errorCountsByCategory[cat] || 0) + 1;

      const code = payload.clientError.code;
      if (this.errorCountsByCode.has(code)) {
        this.errorCountsByCode.set(code, (this.errorCountsByCode.get(code) || 0) + 1);
      } else if (this.errorCountsByCode.size < MAX_DISTINCT_ERROR_CODES) {
        this.errorCountsByCode.set(code, 1);
      } else {
        this.errorCountsByCode.set('_overflow_other', (this.errorCountsByCode.get('_overflow_other') || 0) + 1);
      }
    }
  }

  public getSnapshot(): TelemetryAggregateSnapshot {
    const errorCodesObj: Record<string, number> = {};
    for (const [k, v] of this.errorCountsByCode.entries()) {
      errorCodesObj[k] = v;
    }
    return {
      totalEventsIngested: this.totalEventsIngested,
      totalRejectedPayloads: this.totalRejectedPayloads,
      totalRateLimitedRequests: this.totalRateLimitedRequests,
      lastIngestedAtMs: this.lastIngestedAtMs,
      sampleCount: this.sampleCount,
      eventsByType: { ...this.eventsByType },
      qualityTierCounts: { ...this.qualityTierCounts },
      performance: {
        fpsSum: this.fpsSum,
        fpsCount: this.fpsCount,
        frameTimeP95Sum: this.frameTimeP95Sum,
        frameTimeP95Max: this.frameTimeP95Max,
        frameTimeP95Count: this.frameTimeP95Count,
        totalFrameJankCount: this.totalFrameJankCount,
      },
      network: {
        rttSum: this.rttSum,
        rttMax: this.rttMax,
        rttCount: this.rttCount,
        totalReconnects: this.totalReconnects,
      },
      activityCounts: { ...this.activityCounts },
      landmarkVisitCounts: { ...this.landmarkVisitCounts },
      errorCountsByCategory: { ...this.errorCountsByCategory },
      errorCountsByCode: errorCodesObj,
    };
  }

  public resetForTesting(): void {
    this.ipBuckets.clear();
    this.globalWindowCount = 0;
    this.globalWindowResetAtMs = 0;
    this.totalEventsIngested = 0;
    this.totalRejectedPayloads = 0;
    this.totalRateLimitedRequests = 0;
    this.lastIngestedAtMs = null;
    this.sampleCount = 0;
    this.eventsByType.session_heartbeat = 0;
    this.eventsByType.performance_sample = 0;
    this.eventsByType.interaction_complete = 0;
    this.eventsByType.client_error = 0;
    this.qualityTierCounts.high = 0;
    this.qualityTierCounts.medium = 0;
    this.qualityTierCounts.mobile = 0;
    this.fpsSum = 0;
    this.fpsCount = 0;
    this.frameTimeP95Sum = 0;
    this.frameTimeP95Max = 0;
    this.frameTimeP95Count = 0;
    this.totalFrameJankCount = 0;
    this.rttSum = 0;
    this.rttMax = 0;
    this.rttCount = 0;
    this.totalReconnects = 0;
    for (const k of Object.keys(this.activityCounts)) delete this.activityCounts[k];
    for (const k of Object.keys(this.landmarkVisitCounts)) delete this.landmarkVisitCounts[k];
    for (const k of Object.keys(this.errorCountsByCategory)) delete this.errorCountsByCategory[k];
    this.errorCountsByCode.clear();
  }
}

export const telemetryStore = new TelemetryCollectorStore();

// =============================================================================
// 7. ISOLATED HTTP REQUEST HANDLER FOR POST /api/telemetry
// =============================================================================

export async function handleTelemetryIngestRequest(
  req: Request,
  options: {
    store?: TelemetryCollectorStore;
    env?: Record<string, string | undefined>;
    buildCorsHeaders?: (req?: Request) => Record<string, string>;
    onInternalInjectFault?: () => void;
  } = {}
): Promise<Response> {
  const store = options.store || telemetryStore;
  const env = options.env || process.env;
  const corsHeaders = options.buildCorsHeaders
    ? options.buildCorsHeaders(req)
    : {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': req.headers.get('origin') || '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Dalat-Telemetry-Key',
      };

  const makeJson = (body: Record<string, unknown>, status: number, extraHeaders?: Record<string, string>) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, ...extraHeaders },
    });

  try {
    if (options.onInternalInjectFault) {
      options.onInternalInjectFault();
    }

    // 1. Fail-closed authoritative server environment resolution
    const envRes = resolveAuthoritativeServerEnvironment(env);
    if (!envRes.ok || !envRes.environment) {
      return makeJson(
        {
          ok: false,
          error: 'SERVER_ENV_MISCONFIGURED',
          reason: 'Server environment configuration is invalid or ambiguous.',
        },
        503
      );
    }

    // 2. Proxy-aware IP rate limit check
    const clientIpKey = extractTrustedClientIp(req, env);
    const rateCheck = store.checkRateLimit(clientIpKey);
    if (!rateCheck.allowed) {
      return makeJson(
        {
          ok: false,
          error: 'RATE_LIMIT_EXCEEDED',
          retryAfterSec: rateCheck.retryAfterSec,
        },
        429,
        { 'Retry-After': String(rateCheck.retryAfterSec) }
      );
    }

    // 3. Ingestion policy / key check
    const authRes = authorizeTelemetryIngestion(req, env);
    if (!authRes.ok) {
      return makeJson(
        {
          ok: false,
          error: authRes.status === 503 ? 'TELEMETRY_AUTH_MISCONFIGURED' : 'UNAUTHORIZED_TELEMETRY',
          reason: authRes.reason || 'Unauthorized telemetry request.',
        },
        authRes.status || 401
      );
    }

    // 4. Streaming 8 KB body limit enforcement (before buffering full body or parsing JSON)
    const streamRes = await readBoundedJsonStream(req, TELEMETRY_MAX_BODY_BYTES);
    if (!streamRes.ok) {
      store.recordRejectedPayload();
      if (streamRes.status === 413) {
        return makeJson(
          {
            ok: false,
            error: 'PAYLOAD_TOO_LARGE',
            maxBytes: TELEMETRY_MAX_BODY_BYTES,
          },
          413
        );
      }
      return makeJson(
        {
          ok: false,
          error: streamRes.error || 'INVALID_TELEMETRY_PAYLOAD',
          reason: streamRes.reason || 'Invalid request body.',
        },
        400
      );
    }

    // 5. Strict schema, sensitive-field, environment-spoofing, and cardinality validation
    const validation = validateTelemetryPayload(streamRes.parsed);
    if (!validation.ok || !validation.data) {
      store.recordRejectedPayload();
      return makeJson(
        {
          ok: false,
          error: validation.errorCode || 'INVALID_TELEMETRY_PAYLOAD',
          reason: validation.reason || 'Telemetry payload failed schema validation.',
        },
        400
      );
    }

    // 6. Ingest validated non-PII counters into bounded in-memory store
    const nowMs = Date.now();
    store.ingestValidatedPayload(validation.data, nowMs);

    return makeJson(
      {
        ok: true,
        acceptedAtMs: nowMs,
        environment: envRes.environment,
      },
      202
    );
  } catch {
    // Fault-isolation boundary: never expose internal stack traces or crash gameplay server
    return makeJson(
      {
        ok: false,
        error: 'TELEMETRY_INTERNAL_ERROR',
        reason: 'Telemetry ingestion encountered an isolated internal error.',
      },
      500
    );
  }
}
