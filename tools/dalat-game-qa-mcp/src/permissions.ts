import { PermissionTier, PermissionTierSchema, ToolErrorObject } from './schemas';

const TIER_RANK: Record<PermissionTier, number> = {
  read_only: 0,
  test_execution: 1,
  staging_write: 2,
  production_write: 3,
};

const FORBIDDEN_INPUT_ESCALATION_KEYS = new Set([
  'permissiontier',
  'minimumtier',
  'effectivetier',
  'dalat_mcp_permission_tier',
  'dalat_allow_prod_write',
  'allowprodwrite',
  'bypasspermissions',
  'isadmin',
  'screenshotdir',
  'modelsdir',
  'outputdir',
  'outputpath',
  'filepath',
]);

const DEFAULT_ALLOWED_STAGING_HOSTS = [
  'staging.dalat-cloud-hunting.vercel.app',
  'dalat-cloud-hunting-staging.onrender.com',
  'staging-dalat.vercel.app',
];

const DEFAULT_ALLOWED_PROD_HOSTS = [
  'dalat-cloud-hunting.vercel.app',
  'dalat-cloud-hunting.onrender.com',
];

const SSRF_BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
]);

export type TargetEnvironment = 'local' | 'staging' | 'production' | 'untrusted' | 'invalid';

export interface ToolAccessRequirement {
  toolName: string;
  minimumTier: PermissionTier;
  isMutating: boolean;
  targetUrls?: Array<string | undefined>;
  providedAuthToken?: string;
  rawInput?: unknown;
}

export interface AuthorizationResult {
  allowed: boolean;
  effectiveTier: PermissionTier;
  targetEnvironment: 'local' | 'staging' | 'production';
  error?: ToolErrorObject;
}

/**
 * Resolves the configured permission tier from server environment variables ONLY.
 * Defaults strictly to `read_only` if unset or invalid (fail-safe).
 */
export function resolveConfiguredPermissionTier(
  env: Record<string, string | undefined> = process.env
): PermissionTier {
  const raw = env.DALAT_MCP_PERMISSION_TIER?.trim().toLowerCase();
  if (!raw) return 'read_only';
  const parsed = PermissionTierSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'read_only';
}

/**
 * Detects if a caller attempts to inject privilege-escalation or path-override fields in tool arguments.
 */
export function detectPrivilegeEscalationInput(rawInput: unknown): string | null {
  if (!rawInput || typeof rawInput !== 'object') return null;
  const queue: unknown[] = [rawInput];
  while (queue.length > 0) {
    const curr = queue.shift();
    if (!curr || typeof curr !== 'object') continue;
    for (const [k, v] of Object.entries(curr as Record<string, unknown>)) {
      const normKey = k.trim().toLowerCase();
      if (FORBIDDEN_INPUT_ESCALATION_KEYS.has(normKey)) {
        return k;
      }
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        queue.push(v);
      }
    }
  }
  return null;
}

function getAllowedHostsList(
  envValue: string | undefined,
  defaults: string[]
): Set<string> {
  const list = envValue
    ? envValue
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : defaults;
  return new Set(list);
}

/**
 * Strictly validates and classifies a target URL against allowlisted local, staging, and production hosts.
 * Blocks non-HTTP(S) schemes, embedded userinfo (`user@host`), DNS rebinding domains (`*.nip.io`),
 * cloud metadata SSRF IPs, and arbitrary unapproved external domains.
 */
export function classifyTargetUrl(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env
): { envType: TargetEnvironment; reason?: string } {
  if (!rawUrl) return { envType: 'local' };
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { envType: 'invalid', reason: `Malformed URL '${rawUrl}'.` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      envType: 'invalid',
      reason: `Disallowed URL protocol '${parsed.protocol}' in '${rawUrl}'. Only http: and https: are permitted.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      envType: 'invalid',
      reason: `Embedded URL credentials (userinfo) are prohibited in '${rawUrl}'.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    SSRF_BLOCKED_HOSTS.has(host) ||
    host.endsWith('.nip.io') ||
    host.endsWith('.sslip.io') ||
    host.endsWith('.xip.io') ||
    host.startsWith('localhost.')
  ) {
    return {
      envType: 'untrusted',
      reason: `Blocked SSRF or DNS-rebinding hostname '${host}'.`,
    };
  }

  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
    return { envType: 'local' };
  }

  const stagingHosts = getAllowedHostsList(
    env.DALAT_ALLOWED_STAGING_HOSTS,
    DEFAULT_ALLOWED_STAGING_HOSTS
  );
  if (stagingHosts.has(host)) {
    return { envType: 'staging' };
  }

  const prodHosts = getAllowedHostsList(env.DALAT_ALLOWED_PROD_HOSTS, DEFAULT_ALLOWED_PROD_HOSTS);
  if (prodHosts.has(host)) {
    return { envType: 'production' };
  }

  return {
    envType: 'untrusted',
    reason: `Hostname '${host}' is not in the allowlisted local, staging, or production origins.`,
  };
}

export function isLocalTargetUrl(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  return classifyTargetUrl(rawUrl, env).envType === 'local';
}

export function isStagingTargetUrl(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  return classifyTargetUrl(rawUrl, env).envType === 'staging';
}

export function isProductionTargetUrl(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  return classifyTargetUrl(rawUrl, env).envType === 'production';
}

/**
 * Enforces permission tiers, target environment boundaries, privilege escalation prevention,
 * and cross-environment token isolation inside the MCP server before any tool executes.
 */
export function authorizeMcpToolCall(
  req: ToolAccessRequirement,
  env: Record<string, string | undefined> = process.env
): AuthorizationResult {
  const configuredTier = resolveConfiguredPermissionTier(env);

  // 0. Block any attempt to pass privilege escalation or directory override keys in tool input
  if (req.rawInput !== undefined) {
    const forbiddenKey = detectPrivilegeEscalationInput(req.rawInput);
    if (forbiddenKey) {
      return {
        allowed: false,
        effectiveTier: configuredTier,
        targetEnvironment: 'local',
        error: {
          code: 'PERMISSION_DENIED',
          message: `Tool '${req.toolName}' denied: privilege escalation or path override field '${forbiddenKey}' in tool input is prohibited.`,
        },
      };
    }
  }

  // 1. Validate all target URLs (both read and write tools must target allowlisted origins only)
  const urls = (req.targetUrls || []).filter((u): u is string => Boolean(u));
  let highestTargetEnv: 'local' | 'staging' | 'production' = 'local';

  for (const url of urls) {
    const classified = classifyTargetUrl(url, env);
    if (classified.envType === 'invalid' || classified.envType === 'untrusted') {
      return {
        allowed: false,
        effectiveTier: configuredTier,
        targetEnvironment: 'local',
        error: {
          code: 'PERMISSION_DENIED',
          message: `Tool '${req.toolName}' denied target URL '${url}': ${classified.reason}`,
        },
      };
    }
    if (classified.envType === 'production') {
      highestTargetEnv = 'production';
    } else if (classified.envType === 'staging' && highestTargetEnv === 'local') {
      highestTargetEnv = 'staging';
    }
  }

  // 2. Production write access is DISABLED by default even if DALAT_MCP_PERMISSION_TIER=production_write
  const requiresProdWrite =
    configuredTier === 'production_write' ||
    req.minimumTier === 'production_write' ||
    (req.isMutating && highestTargetEnv === 'production');

  if (requiresProdWrite) {
    if (configuredTier !== 'production_write' || env.DALAT_ALLOW_PROD_WRITE !== 'true') {
      return {
        allowed: false,
        effectiveTier: configuredTier === 'production_write' ? 'read_only' : configuredTier,
        targetEnvironment: highestTargetEnv,
        error: {
          code: 'PRODUCTION_WRITE_DISABLED',
          message: `Tool '${req.toolName}' denied: production write operations are disabled by default.`,
        },
      };
    }

    const expectedProdToken = env.DALAT_PROD_WRITE_TOKEN?.trim() || '';
    const stagingToken = env.DALAT_STAGING_WRITE_TOKEN?.trim() || '';
    const providedToken = (req.providedAuthToken || env.DALAT_MCP_AUTH_TOKEN || '').trim();

    // Prevent staging credentials from ever authorizing production operations
    if (
      !expectedProdToken ||
      expectedProdToken.length < 16 ||
      (stagingToken && expectedProdToken === stagingToken) ||
      (stagingToken && providedToken === stagingToken) ||
      providedToken !== expectedProdToken
    ) {
      return {
        allowed: false,
        effectiveTier: 'read_only',
        targetEnvironment: highestTargetEnv,
        error: {
          code: 'AUTH_TOKEN_INVALID',
          message: `Tool '${req.toolName}' denied: production_write requires a dedicated, valid DALAT_PROD_WRITE_TOKEN (staging tokens cannot authorize production operations).`,
        },
      };
    }
  }

  // 3. Check minimum required tier against configured server tier
  if (TIER_RANK[configuredTier] < TIER_RANK[req.minimumTier]) {
    return {
      allowed: false,
      effectiveTier: configuredTier,
      targetEnvironment: highestTargetEnv,
      error: {
        code: 'PERMISSION_DENIED',
        message: `Tool '${req.toolName}' requires permission tier '${req.minimumTier}', but current server tier is '${configuredTier}'.`,
      },
    };
  }

  // 4. For mutating operations targeting staging, require staging_write + valid staging token
  if (req.isMutating && highestTargetEnv === 'staging') {
    if (TIER_RANK[configuredTier] < TIER_RANK.staging_write) {
      return {
        allowed: false,
        effectiveTier: configuredTier,
        targetEnvironment: 'staging',
        error: {
          code: 'PERMISSION_DENIED',
          message: `Mutating tool '${req.toolName}' targeting staging requires at least 'staging_write' tier (current: '${configuredTier}').`,
        },
      };
    }
    const expectedStagingToken = env.DALAT_STAGING_WRITE_TOKEN?.trim();
    const providedToken = (req.providedAuthToken || env.DALAT_MCP_AUTH_TOKEN || '').trim();
    if (!expectedStagingToken || providedToken !== expectedStagingToken) {
      return {
        allowed: false,
        effectiveTier: configuredTier,
        targetEnvironment: 'staging',
        error: {
          code: 'AUTH_TOKEN_INVALID',
          message: `Mutating tool '${req.toolName}' targeting staging requires a valid DALAT_STAGING_WRITE_TOKEN.`,
        },
      };
    }
  }

  return {
    allowed: true,
    effectiveTier: configuredTier,
    targetEnvironment: highestTargetEnv,
  };
}
