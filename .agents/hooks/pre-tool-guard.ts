#!/usr/bin/env bun
/**
 * Đà Lạt Săn Mây — Antigravity PreToolUse File & MCP Guardrail (`pre-tool-guard.ts`)
 *
 * Verified against Antigravity Lifecycle Hooks specification (`docs/hooks.md`):
 * - Event: `PreToolUse`
 * - Input (stdin): camelCase protojson with `toolCall: { id, name, args }`, `workspacePaths`, `cwd`
 * - Output (stdout): `{ "decision": "allow" | "deny" | "ask" | "force_ask", "reason"?: string }`
 * - Security Policy: FAIL-CLOSED on malformed input, missing fields, or internal errors.
 */

import path from 'node:path';

export interface HookToolCall {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}

export interface PreToolUsePayload {
  conversationId?: string;
  workspacePaths?: string[];
  hookEventName?: string;
  cwd?: string;
  stepIdx?: number;
  toolCall?: HookToolCall;
}

export interface HookDecisionOutput {
  decision: 'allow' | 'deny' | 'ask' | 'force_ask';
  reason?: string;
}

const DEFAULT_WORKSPACE_ROOT = '/Users/admin/blender/dalat_cloud_hunting';
const ALLOWED_ARTIFACT_PREFIX = '/Users/admin/.gemini/antigravity/brain/';

const SAFE_ENV_TEMPLATE_BASENAMES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
]);

const SECRET_FILE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /(^|\/)\.env(\.[a-zA-Z0-9_-]+)?$/i, label: 'Environment secret file (.env*)' },
  { pattern: /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i, label: 'SSH private/public key' },
  { pattern: /\.(pem|key|p12|pfx|keystore|jks)$/i, label: 'Cryptographic key/certificate file' },
  { pattern: /(^|\/)\.(npmrc|netrc|pypirc|docker\/config\.json)$/i, label: 'Registry/auth credential file' },
  { pattern: /(^|\/)(credentials|service-account|gcloud-key|firebase-adminsdk)[^/]*\.json$/i, label: 'Cloud service account credentials' },
  { pattern: /(^|\/)\.(ssh|aws|gnupg|supabase)(\/|$)/i, label: 'Protected system credential directory' },
  { pattern: /^\/(etc\/(passwd|shadow|sudoers)|var\/www\/digitown)/i, label: 'Protected host/system path' },
];

const GUARDRAIL_SELF_PATHS = [
  '.agents/hooks.json',
  '.agents/hooks/pre-tool-guard.ts',
  '.agents/hooks/pre-command-guard.ts',
];

const INFRASTRUCTURE_PROTECTED_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /^Dockerfile(\..+)?$/i, label: 'Container Dockerfile' },
  { pattern: /^docker-compose(\..+)?\.ya?ml$/i, label: 'Docker Compose configuration' },
  { pattern: /^render\.ya?ml$/i, label: 'Render production deployment manifest' },
  { pattern: /(^|\/)vercel\.json$/i, label: 'Vercel deployment configuration' },
  { pattern: /^\.github\/workflows\/.+\.ya?ml$/i, label: 'GitHub Actions CI/CD workflow' },
  { pattern: /^supabase\/(migrations|config\.toml)/i, label: 'Supabase database schema/migration config' },
];

const CONTENT_SECRET_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS Access Key ID (AKIA...)' },
  { pattern: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}\b/, label: 'GitHub Personal Access Token' },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/, label: 'GitHub Fine-Grained PAT' },
  { pattern: /\bsbp_[a-f0-9]{40}\b/, label: 'Supabase Personal Access Token (sbp_...)' },
  { pattern: /-----BEGIN (RSA |EC |OPENSSH |DSA |PRIVATE )?PRIVATE KEY-----/, label: 'PEM Private Key block' },
  { pattern: /\bsk-(proj-)?[A-Za-z0-9_-]{36,}\b/, label: 'API Secret Key (sk-...)' },
  {
    pattern: /SUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*['"]eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/,
    label: 'Hardcoded Supabase Service Role JWT',
  },
];

const WRITE_TOOL_NAMES = new Set([
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
  'create_file',
  'delete_file',
]);

const READ_TOOL_NAMES = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
]);

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

function expandHome(p: string, homeDir: string): string {
  if (p === '~') return homeDir;
  if (p.startsWith('~/')) return path.join(homeDir, p.slice(2));
  return p;
}

function extractTargetPath(args: Record<string, unknown>): string | null {
  const candidates = [
    args.Path,
    args.TargetFile,
    args.AbsolutePath,
    args.FilePath,
    args.path,
    args.file_path,
    args.target_file,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  return null;
}

function extractContentStrings(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  const directKeys = ['Content', 'Replacement', 'CodeContent', 'content', 'replacement'];
  for (const k of directKeys) {
    if (typeof args[k] === 'string') {
      out.push(args[k] as string);
    }
  }
  if (Array.isArray(args.ReplacementChunks)) {
    for (const chunk of args.ReplacementChunks) {
      if (chunk && typeof chunk === 'object') {
        const rep = (chunk as Record<string, unknown>).ReplacementContent;
        if (typeof rep === 'string') out.push(rep);
      }
    }
  }
  return out;
}

function matchesGlobOrPrefix(relPath: string, patternList: string[]): boolean {
  const cleanRel = normalizeSlashes(relPath).replace(/^\.\//, '');
  for (const rawPattern of patternList) {
    const pat = normalizeSlashes(rawPattern.trim()).replace(/^\.\//, '');
    if (!pat) continue;
    if (pat === '**' || pat === '*') return true;
    if (pat.endsWith('/**')) {
      const prefix = pat.slice(0, -3);
      if (cleanRel === prefix || cleanRel.startsWith(`${prefix}/`)) return true;
    } else if (pat.endsWith('/*')) {
      const prefix = pat.slice(0, -2);
      if (
        cleanRel.startsWith(`${prefix}/`) &&
        !cleanRel.slice(prefix.length + 1).includes('/')
      ) {
        return true;
      }
    } else if (pat.startsWith('**/')) {
      const suffix = pat.slice(3);
      if (cleanRel.endsWith(suffix)) return true;
    } else if (cleanRel === pat || cleanRel.startsWith(`${pat}/`)) {
      return true;
    }
  }
  return false;
}

export function evaluateToolGuard(
  rawInput: unknown,
  env: Record<string, string | undefined> = process.env
): HookDecisionOutput {
  try {
    if (!rawInput || typeof rawInput !== 'object') {
      return {
        decision: 'deny',
        reason: 'FAIL_CLOSED: Invalid or empty PreToolUse hook payload.',
      };
    }

    const payload = rawInput as PreToolUsePayload;
    const toolCall = payload.toolCall;
    if (!toolCall || typeof toolCall !== 'object' || typeof toolCall.name !== 'string' || !toolCall.name.trim()) {
      return {
        decision: 'deny',
        reason: 'FAIL_CLOSED: Missing toolCall.name in PreToolUse payload.',
      };
    }

    const toolName = toolCall.name.trim().toLowerCase();
    const args =
      toolCall.args && typeof toolCall.args === 'object'
        ? (toolCall.args as Record<string, unknown>)
        : null;

    if (!args) {
      return {
        decision: 'deny',
        reason: `FAIL_CLOSED: Missing or malformed toolCall.args for tool '${toolName}'.`,
      };
    }

    // -------------------------------------------------------------------------
    // 1. MCP Tool Call Guardrails (`call_mcp_tool` / `mcp_*`)
    // -------------------------------------------------------------------------
    if (toolName === 'call_mcp_tool' || toolName.startsWith('mcp_')) {
      const serverName = String(args.ServerName ?? toolName).toLowerCase();
      const mcpToolName = String(args.ToolName ?? toolName).toLowerCase();
      const mcpArgs =
        args.Arguments && typeof args.Arguments === 'object'
          ? (args.Arguments as Record<string, unknown>)
          : args;
      const serializedArgs = JSON.stringify(mcpArgs);

      // Block production_write permission tier
      if (
        env.DALAT_MCP_PERMISSION_TIER === 'production_write' &&
        env.DALAT_ALLOW_PROD_WRITE !== 'true'
      ) {
        return {
          decision: 'deny',
          reason:
            'SECURITY_POLICY: production_write MCP tier is disabled by default. Set DALAT_ALLOW_PROD_WRITE=true only under explicit Human Owner supervision.',
        };
      }

      // Block mutating MCP calls against production domains or Supabase production
      const targetsProdDomain =
        /dalat-cloud-hunting\.(onrender\.com|vercel\.app)|\.supabase\.co/i.test(serializedArgs) ||
        /api\.digitown\.work|13\.213\.184\.168/i.test(serializedArgs);
      const isMutatingMcpTool =
        /run_game_scenario|teleport|trigger_interaction|set_atmosphere|stress_bots|execute_sql|apply_migration|delete|drop|truncate|update|insert/i.test(
          mcpToolName
        );

      if (targetsProdDomain && isMutatingMcpTool) {
        return {
          decision: 'deny',
          reason: `SECURITY_POLICY: Blocked mutating MCP tool '${serverName}/${mcpToolName}' targeting a production or database endpoint.`,
        };
      }

      return { decision: 'allow' };
    }

    // -------------------------------------------------------------------------
    // 2. File Read / Write / Edit Guardrails
    // -------------------------------------------------------------------------
    const isWriteTool = WRITE_TOOL_NAMES.has(toolName);
    const isReadTool = READ_TOOL_NAMES.has(toolName);

    if (!isWriteTool && !isReadTool) {
      return { decision: 'allow' };
    }

    const rawPath = extractTargetPath(args);
    if (!rawPath) {
      return {
        decision: 'deny',
        reason: `FAIL_CLOSED: File tool '${toolName}' invoked without a valid target Path argument.`,
      };
    }

    const homeDir = env.HOME || '/Users/admin';
    const cwd = payload.cwd || DEFAULT_WORKSPACE_ROOT;
    const workspaceRoot =
      Array.isArray(payload.workspacePaths) && payload.workspacePaths.length > 0
        ? payload.workspacePaths[0]
        : DEFAULT_WORKSPACE_ROOT;

    const expandedPath = expandHome(rawPath, homeDir);
    const resolvedPath = normalizeSlashes(
      path.isAbsolute(expandedPath) ? path.resolve(expandedPath) : path.resolve(cwd, expandedPath)
    );
    const normalizedWorkspaceRoot = normalizeSlashes(path.resolve(workspaceRoot));
    const basename = path.posix.basename(resolvedPath);
    const relToWorkspace = resolvedPath.startsWith(`${normalizedWorkspaceRoot}/`)
      ? resolvedPath.slice(normalizedWorkspaceRoot.length + 1)
      : resolvedPath;

    // 2A. Secret File Protection (Applies to BOTH Read and Write tools!)
    if (!SAFE_ENV_TEMPLATE_BASENAMES.has(basename.toLowerCase())) {
      for (const rule of SECRET_FILE_PATTERNS) {
        if (rule.pattern.test(resolvedPath) || rule.pattern.test(relToWorkspace)) {
          return {
            decision: 'deny',
            reason: `SECURITY_POLICY [SECRET_PROTECTION]: Tool '${toolName}' is blocked from accessing ${rule.label} ('${relToWorkspace}'). Use '.env.example' for non-secret templates.`,
          };
        }
      }
    }

    // Read tools on non-secret paths are allowed
    if (isReadTool && !isWriteTool) {
      return { decision: 'allow' };
    }

    // 2B. Workspace Boundary Check for Write/Edit Tools
    const insideWorkspace =
      resolvedPath === normalizedWorkspaceRoot ||
      resolvedPath.startsWith(`${normalizedWorkspaceRoot}/`);
    const insideArtifacts = resolvedPath.startsWith(ALLOWED_ARTIFACT_PREFIX);

    if (!insideWorkspace && !insideArtifacts) {
      return {
        decision: 'deny',
        reason: `SECURITY_POLICY [WORKSPACE_BOUNDARY]: Write tool '${toolName}' cannot modify files outside workspace '${normalizedWorkspaceRoot}' (attempted: '${resolvedPath}').`,
      };
    }

    // 2C. Guardrail Self-Protection (`.agents/hooks.json` & `.agents/hooks/*`)
    if (GUARDRAIL_SELF_PATHS.includes(relToWorkspace)) {
      if (env.DALAT_ALLOW_GUARDRAIL_EDIT === 'true') {
        return {
          decision: 'force_ask',
          reason: `GOVERNANCE_POLICY: Modifying studio guardrail file '${relToWorkspace}' requires explicit Human Owner confirmation.`,
        };
      }
      return {
        decision: 'deny',
        reason: `SECURITY_POLICY [GUARDRAIL_INTEGRITY]: Autonomous modification of guardrail file '${relToWorkspace}' is prohibited.`,
      };
    }

    // 2D. Infrastructure, CI/CD & Database Migration Protection
    for (const infraRule of INFRASTRUCTURE_PROTECTED_PATTERNS) {
      if (infraRule.pattern.test(relToWorkspace)) {
        if (env.DALAT_ALLOW_INFRA_EDIT === 'true' && env.DALAT_AUTONOMOUS_MODE !== 'true') {
          return {
            decision: 'force_ask',
            reason: `LEVEL_3_INFRA_GATE: Modifying ${infraRule.label} ('${relToWorkspace}') requires Human Product Owner approval.`,
          };
        }
        return {
          decision: 'deny',
          reason: `SECURITY_POLICY [INFRASTRUCTURE_PROTECTION]: Unauthorized modification of ${infraRule.label} ('${relToWorkspace}') is blocked. Level 3 infrastructure changes require Human Product Owner authorization (DALAT_ALLOW_INFRA_EDIT=true).`,
        };
      }
    }

    // 2E. Content Secret Scanning on Write/Edit Payloads
    const contentChunks = extractContentStrings(args);
    for (const chunk of contentChunks) {
      for (const secretRule of CONTENT_SECRET_PATTERNS) {
        if (secretRule.pattern.test(chunk)) {
          return {
            decision: 'deny',
            reason: `SECURITY_POLICY [SECRET_EXPOSURE]: Blocked writing potential ${secretRule.label} into '${relToWorkspace}'. Never hardcode credentials in source files.`,
          };
        }
      }
    }

    // 2F. Multi-Agent File-Ownership Manifest Enforcement (when active)
    const forbiddenEnv = env.DALAT_AGENT_FORBIDDEN_FILES?.trim();
    if (forbiddenEnv && insideWorkspace) {
      const forbiddenList = forbiddenEnv.split(',').map((s) => s.trim()).filter(Boolean);
      if (matchesGlobOrPrefix(relToWorkspace, forbiddenList)) {
        return {
          decision: 'deny',
          reason: `FILE_OWNERSHIP_LOCK: File '${relToWorkspace}' is in DALAT_AGENT_FORBIDDEN_FILES for the current agent.`,
        };
      }
    }

    const ownedEnv = env.DALAT_AGENT_OWNED_FILES?.trim();
    if (ownedEnv && insideWorkspace) {
      const ownedList = ownedEnv.split(',').map((s) => s.trim()).filter(Boolean);
      if (ownedList.length > 0 && !matchesGlobOrPrefix(relToWorkspace, ownedList)) {
        return {
          decision: 'deny',
          reason: `FILE_OWNERSHIP_LOCK: File '${relToWorkspace}' is outside DALAT_AGENT_OWNED_FILES (${ownedList.join(', ')}) for the current agent.`,
        };
      }
    }

    return { decision: 'allow' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      decision: 'deny',
      reason: `FAIL_CLOSED: Internal exception in pre-tool-guard: ${message}`,
    };
  }
}

async function runCli(): Promise<void> {
  try {
    const rawText = await new Response(Bun.stdin.stream()).text();
    if (!rawText || !rawText.trim()) {
      process.stdout.write(
        JSON.stringify({
          decision: 'deny',
          reason: 'FAIL_CLOSED: Empty stdin received by pre-tool-guard.',
        }) + '\n'
      );
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      process.stdout.write(
        JSON.stringify({
          decision: 'deny',
          reason: 'FAIL_CLOSED: Malformed JSON received on stdin by pre-tool-guard.',
        }) + '\n'
      );
      return;
    }

    const result = evaluateToolGuard(parsed, process.env);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(
      JSON.stringify({
        decision: 'deny',
        reason: `FAIL_CLOSED: Unhandled error in pre-tool-guard CLI: ${msg}`,
      }) + '\n'
    );
  }
}

if (import.meta.main) {
  void runCli();
}
