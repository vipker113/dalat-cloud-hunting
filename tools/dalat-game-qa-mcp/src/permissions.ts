import { PermissionTier, PermissionTierSchema, ToolErrorObject } from './schemas';

const TIER_RANK: Record<PermissionTier, number> = {
  read_only: 0,
  test_execution: 1,
  staging_write: 2,
  production_write: 3,
};

export interface ToolAccessRequirement {
  toolName: string;
  minimumTier: PermissionTier;
  isMutating: boolean;
  targetUrls?: Array<string | undefined>;
  providedAuthToken?: string;
}

export interface AuthorizationResult {
  allowed: boolean;
  effectiveTier: PermissionTier;
  error?: ToolErrorObject;
}

/**
 * Resolves the configured permission tier from environment variables.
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

export function isLocalTargetUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return true;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
  } catch {
    return false;
  }
}

export function isStagingTargetUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      host.includes('staging') ||
      host.includes('-preview') ||
      host.includes('-git-') ||
      host.startsWith('dev.')
    );
  } catch {
    return false;
  }
}

export function isProductionTargetUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  if (isLocalTargetUrl(rawUrl) || isStagingTargetUrl(rawUrl)) return false;
  return true;
}

/**
 * Enforces permission tiers, target environment boundaries, and authentication tokens
 * inside the MCP server before any tool executes.
 */
export function authorizeMcpToolCall(
  req: ToolAccessRequirement,
  env: Record<string, string | undefined> = process.env
): AuthorizationResult {
  const configuredTier = resolveConfiguredPermissionTier(env);

  // 1. Production write access is DISABLED by default even if DALAT_MCP_PERMISSION_TIER=production_write
  if (configuredTier === 'production_write' || req.minimumTier === 'production_write') {
    if (env.DALAT_ALLOW_PROD_WRITE !== 'true') {
      return {
        allowed: false,
        effectiveTier: 'read_only',
        error: {
          code: 'PRODUCTION_WRITE_DISABLED',
          message: `Tool '${req.toolName}' denied: production_write access is disabled by default (DALAT_ALLOW_PROD_WRITE !== 'true').`,
        },
      };
    }

    const expectedProdToken = env.DALAT_PROD_WRITE_TOKEN?.trim();
    const providedToken = (req.providedAuthToken || env.DALAT_MCP_AUTH_TOKEN || '').trim();
    if (!expectedProdToken || expectedProdToken.length < 16 || providedToken !== expectedProdToken) {
      return {
        allowed: false,
        effectiveTier: 'read_only',
        error: {
          code: 'AUTH_TOKEN_INVALID',
          message: `Tool '${req.toolName}' denied: production_write requires a valid DALAT_PROD_WRITE_TOKEN (>= 16 chars).`,
        },
      };
    }
  }

  // 2. Check minimum required tier against configured tier
  if (TIER_RANK[configuredTier] < TIER_RANK[req.minimumTier]) {
    return {
      allowed: false,
      effectiveTier: configuredTier,
      error: {
        code: 'PERMISSION_DENIED',
        message: `Tool '${req.toolName}' requires permission tier '${req.minimumTier}', but current server tier is '${configuredTier}'.`,
      },
    };
  }

  // 3. For mutating operations, inspect target URLs to enforce environment isolation
  if (req.isMutating) {
    const urls = (req.targetUrls || []).filter((u): u is string => Boolean(u));
    for (const url of urls) {
      if (isProductionTargetUrl(url)) {
        if (configuredTier !== 'production_write') {
          return {
            allowed: false,
            effectiveTier: configuredTier,
            error: {
              code: 'PRODUCTION_WRITE_DISABLED',
              message: `Mutating tool '${req.toolName}' cannot target non-local/production URL '${url}' under tier '${configuredTier}'.`,
            },
          };
        }
      } else if (isStagingTargetUrl(url)) {
        if (TIER_RANK[configuredTier] < TIER_RANK.staging_write) {
          return {
            allowed: false,
            effectiveTier: configuredTier,
            error: {
              code: 'PERMISSION_DENIED',
              message: `Mutating tool '${req.toolName}' targeting staging URL '${url}' requires at least 'staging_write' tier (current: '${configuredTier}').`,
            },
          };
        }
        const expectedStagingToken = env.DALAT_STAGING_WRITE_TOKEN?.trim();
        const providedToken = (req.providedAuthToken || env.DALAT_MCP_AUTH_TOKEN || '').trim();
        if (expectedStagingToken && providedToken !== expectedStagingToken) {
          return {
            allowed: false,
            effectiveTier: configuredTier,
            error: {
              code: 'AUTH_TOKEN_INVALID',
              message: `Mutating tool '${req.toolName}' targeting staging URL '${url}' requires a valid DALAT_STAGING_WRITE_TOKEN.`,
            },
          };
        }
      }
    }
  }

  return {
    allowed: true,
    effectiveTier: configuredTier,
  };
}
