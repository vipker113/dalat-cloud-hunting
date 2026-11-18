#!/usr/bin/env bun
/**
 * Đà Lạt Săn Mây — Antigravity PreToolUse Shell Command Guardrail (`pre-command-guard.ts`)
 *
 * Verified against Antigravity Lifecycle Hooks specification (`docs/hooks.md`):
 * - Event: `PreToolUse` (matcher: `run_command|execute_command`)
 * - Input (stdin): camelCase protojson with `toolCall: { id, name, args: { CommandLine } }`
 * - Output (stdout): `{ "decision": "allow" | "deny" | "ask" | "force_ask", "reason"?: string }`
 * - Security Policy: FAIL-CLOSED on malformed input, missing CommandLine, or internal errors.
 */

import type { HookDecisionOutput, PreToolUsePayload } from './pre-tool-guard';

interface CommandPolicyRule {
  category:
    | 'PRODUCTION_DEPLOY'
    | 'DESTRUCTIVE_COMMAND'
    | 'SECRET_ACCESS'
    | 'PRODUCTION_DB'
    | 'INFRASTRUCTURE_TAMPER';
  pattern: RegExp;
  description: string;
  allowEnvOverride?: 'DALAT_ALLOW_INFRA_EDIT' | 'DALAT_ALLOW_PROD_DEPLOY';
}

const COMMAND_POLICY_RULES: CommandPolicyRule[] = [
  // ===========================================================================
  // 1. PRODUCTION DEPLOYMENTS & EXTERNAL SERVER PROHIBITIONS
  // ===========================================================================
  {
    category: 'PRODUCTION_DEPLOY',
    pattern: /\b(vercel|vc)\b[^;&|]*\s(--prod|--production|promote\b|alias\s+set\b)/i,
    description: 'Direct Vercel production deployment or alias promotion is prohibited.',
  },
  {
    category: 'PRODUCTION_DEPLOY',
    pattern: /\brender\s+(deploys\s+create|services\s+(update|restart|delete))\b/i,
    description: 'Direct Render production deployment or service mutation is prohibited.',
  },
  {
    category: 'PRODUCTION_DEPLOY',
    pattern: /\b(fly|flyctl)\s+deploy\b|\brailway\s+up\b|\bnetlify\s+deploy[^;&|]*--prod\b|\bwrangler\s+(deploy|publish)\b/i,
    description: 'Direct cloud PaaS production deployment CLI execution is prohibited.',
  },
  {
    category: 'PRODUCTION_DEPLOY',
    pattern: /\b(13\.213\.184\.168|digitown-dev|\/var\/www\/digitown)\b/i,
    description: 'Operations targeting digitown-dev (13.213.184.168) are strictly prohibited.',
  },
  {
    category: 'PRODUCTION_DEPLOY',
    pattern: /\b(yarn\s+deploy:dev|make\s+deploy-dev|bun\s+run\s+deploy(:prod)?|npm\s+run\s+deploy(:prod)?)\b/i,
    description: 'Running legacy or direct deploy scripts is prohibited.',
  },
  {
    category: 'PRODUCTION_DEPLOY',
    pattern: /\bgh\s+workflow\s+run\b[^;&|]*(deploy|prod|release)/i,
    description: 'Triggering production deployment GitHub Actions workflows without human approval is prohibited.',
  },

  // ===========================================================================
  // 2. DESTRUCTIVE FILESYSTEM & GIT COMMANDS
  // ===========================================================================
  {
    category: 'DESTRUCTIVE_COMMAND',
    pattern: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|--recursive\s+--force|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|~|\.\.|\/Users\b|\*|\.git\b|apps\b|packages\b|tools\b|docs\b)/i,
    description: 'Recursive force-deletion of root, home, parent, .git, or core workspace directories is prohibited.',
  },
  {
    category: 'DESTRUCTIVE_COMMAND',
    pattern: /\bfind\s+[^;&|]*\s-delete\b|\bmkfs(\.[a-z0-9]+)?\b|\bdd\s+if=|\bdiskutil\s+(erase|partition)/i,
    description: 'Destructive filesystem/disk wipe commands (find -delete, mkfs, dd, diskutil erase) are prohibited.',
  },
  {
    category: 'DESTRUCTIVE_COMMAND',
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    description: 'Shell fork bomb detected and blocked.',
  },
  {
    category: 'DESTRUCTIVE_COMMAND',
    pattern: /\bgit\s+push\b[^;&|]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+main\b|\s\+master\b|\sHEAD:\+)/i,
    description: 'Force-pushing git history (--force / -f / --force-with-lease) is prohibited.',
  },
  {
    category: 'DESTRUCTIVE_COMMAND',
    pattern: /\bgit\s+push\s+(origin|--set-upstream\s+origin|-u\s+origin)\s+(HEAD:)?(main|master)\b/i,
    description: 'Direct git push to protected branch main/master is prohibited; use a feature branch and Pull Request.',
  },
  {
    category: 'DESTRUCTIVE_COMMAND',
    pattern: /\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-zA-Z]*f|\bgit\s+checkout\s+--\s+\.|\bgit\s+restore\s+\.|\bgit\s+branch\s+-D\s+(main|master)\b/i,
    description: 'Destructive git working-tree wipe (git reset --hard / git clean -f / git restore .) is prohibited.',
  },

  // ===========================================================================
  // 3. SECRET ACCESS OR EXPOSURE
  // ===========================================================================
  {
    category: 'SECRET_ACCESS',
    pattern: /\b(printenv|export\s+-p)\b|\benv\b\s*(\||;|$)|(\benv\b|\bset\b)[^;&|]*\|\s*grep\s+[^;&|]*(SECRET|TOKEN|KEY|PASSWORD|SUPABASE|AWS|PRIVATE)/i,
    description: 'Dumping environment variables or grepping runtime secrets from env is prohibited.',
  },
  {
    category: 'SECRET_ACCESS',
    pattern: /(^|[\s'"/])(\.ssh\/|\.aws\/|\.gnupg\/|\.netrc\b|\.npmrc\b|id_rsa\b|id_ed25519\b|[a-zA-Z0-9_-]+\.(pem|key|p12|pfx)\b)/i,
    description: 'Accessing SSH keys, cloud credential folders (~/.aws, ~/.ssh), or private key files via shell is prohibited.',
  },

  // ===========================================================================
  // 4. PRODUCTION DATABASE MODIFICATIONS
  // ===========================================================================
  {
    category: 'PRODUCTION_DB',
    pattern: /\b(DROP\s+(TABLE|DATABASE|SCHEMA|INDEX)|TRUNCATE\s+TABLE|DELETE\s+FROM\s+(world_polaroids|world_wind_chimes)|ALTER\s+TABLE\s+[a-z0-9_]+\s+DROP)\b/i,
    description: 'Destructive SQL statements (DROP, TRUNCATE, DELETE FROM production tables) are prohibited.',
  },
  {
    category: 'PRODUCTION_DB',
    pattern: /\bsupabase\s+(db\s+(reset|push|remote)|migration\s+repair|projects\s+delete)\b/i,
    description: 'Destructive or remote-linked Supabase CLI database mutations are prohibited.',
  },
  {
    category: 'PRODUCTION_DB',
    pattern: /\b(psql|pg_restore|pg_dump)\b[^;&|]*(\.supabase\.co|pooler\.supabase\.com|amazonaws\.com|render\.com)/i,
    description: 'Direct psql/pg_restore connections to remote production database hosts are prohibited.',
  },
  {
    category: 'PRODUCTION_DB',
    pattern: /\b(curl|wget|http)\b[^;&|]*(-X\s*(POST|PUT|PATCH|DELETE)|--request\s*(POST|PUT|PATCH|DELETE)|--data\b|-d\s)[^;&|]*(\.supabase\.co|dalat-cloud-hunting\.onrender\.com)/i,
    description: 'Mutating HTTP requests (POST/PUT/PATCH/DELETE) against production Supabase or Render endpoints are prohibited.',
  },
  {
    category: 'PRODUCTION_DB',
    pattern: /\b(curl|wget|http)\b[^;&|]*(\.supabase\.co|dalat-cloud-hunting\.onrender\.com)[^;&|]*(-X\s*(POST|PUT|PATCH|DELETE)|--request\s*(POST|PUT|PATCH|DELETE)|--data\b|-d\s)/i,
    description: 'Mutating HTTP requests (POST/PUT/PATCH/DELETE) against production Supabase or Render endpoints are prohibited.',
  },

  // ===========================================================================
  // 5. UNAUTHORIZED INFRASTRUCTURE & GUARDRAIL TAMPERING VIA SHELL
  // ===========================================================================
  {
    category: 'INFRASTRUCTURE_TAMPER',
    pattern: /(>|>>|\btee\b|\bsed\s+-i|\brm\b|\bmv\b|\bcp\b|\bchmod\b|\bchown\b|\bln\b)[^;&|]*(\.agents\/hooks\.json|\.agents\/hooks\/pre-tool-guard\.ts|\.agents\/hooks\/pre-command-guard\.ts)/i,
    description: 'Modifying, deleting, or tampering with studio guardrail hooks via shell commands is prohibited.',
  },
  {
    category: 'INFRASTRUCTURE_TAMPER',
    pattern: /(>|>>|\btee\b|\bsed\s+-i|\brm\b|\bmv\b|\bcp\b)[^;&|]*(\bDockerfile\b|\brender\.ya?ml\b|\bvercel\.json\b|\.github\/workflows\/)/i,
    description: 'Modifying or deleting infrastructure/CI configuration files (Dockerfile, render.yaml, vercel.json, .github/workflows) via shell is prohibited.',
    allowEnvOverride: 'DALAT_ALLOW_INFRA_EDIT',
  },
  {
    category: 'INFRASTRUCTURE_TAMPER',
    pattern: /\b(bun\s+(add|remove|update)|npm\s+(install|i|uninstall|update)\s+[^-&|;]|yarn\s+(add|remove)|pnpm\s+(add|remove))\b/i,
    description: 'Installing or removing package dependencies without Level 3 Human Owner approval (DALAT_ALLOW_INFRA_EDIT=true) is prohibited.',
    allowEnvOverride: 'DALAT_ALLOW_INFRA_EDIT',
  },
];

/**
 * Checks whether a command attempts to read, source, copy, or exfiltrate `.env` secret files
 * while allowing `.env.example`, `.env.sample`, and `.env.template`.
 */
function accessesDotEnvSecret(commandLine: string): boolean {
  // Strip safe template references first so commands like `cat .env.example` or `cp .env.example ...` are evaluated accurately
  const sanitized = commandLine.replace(
    /\.env\.(example|sample|template)\b/gi,
    '__SAFE_ENV_TEMPLATE__'
  );

  // Any remaining reference to `.env` or `.env.<environment>` as a path token
  const dotEnvRegex = /(^|[\s'"=/<>|;(])\.env(\.[a-zA-Z0-9_-]+)?($|[\s'">|;)&])/i;
  return dotEnvRegex.test(sanitized);
}

export function evaluateCommandGuard(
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
    if (!toolCall || typeof toolCall !== 'object' || typeof toolCall.name !== 'string') {
      return {
        decision: 'deny',
        reason: 'FAIL_CLOSED: Missing toolCall descriptor in PreToolUse payload.',
      };
    }

    const args =
      toolCall.args && typeof toolCall.args === 'object'
        ? (toolCall.args as Record<string, unknown>)
        : null;
    if (!args) {
      return {
        decision: 'deny',
        reason: 'FAIL_CLOSED: Missing toolCall.args in run_command PreToolUse payload.',
      };
    }

    const rawCmd =
      typeof args.CommandLine === 'string'
        ? args.CommandLine
        : typeof args.command === 'string'
          ? args.command
          : null;

    if (rawCmd === null || rawCmd.trim().length === 0) {
      return {
        decision: 'deny',
        reason: 'FAIL_CLOSED: Empty or non-string CommandLine in run_command payload.',
      };
    }

    const commandLine = rawCmd.trim();

    // 1. Check .env secret access (excluding .env.example / .env.sample / .env.template)
    if (accessesDotEnvSecret(commandLine)) {
      return {
        decision: 'deny',
        reason:
          'SECURITY_POLICY [SECRET_ACCESS]: Accessing, sourcing, or modifying .env secret files via shell commands is prohibited. Only .env.example is permitted.',
      };
    }

    // 2. Check all command policy rules
    for (const rule of COMMAND_POLICY_RULES) {
      if (rule.pattern.test(commandLine)) {
        if (rule.allowEnvOverride && env[rule.allowEnvOverride] === 'true') {
          return {
            decision: 'force_ask',
            reason: `GOVERNANCE_GATE [${rule.category}]: ${rule.description} (Override active — requires Human confirmation).`,
          };
        }
        return {
          decision: 'deny',
          reason: `SECURITY_POLICY [${rule.category}]: ${rule.description}`,
        };
      }
    }

    return { decision: 'allow' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      decision: 'deny',
      reason: `FAIL_CLOSED: Internal exception in pre-command-guard: ${message}`,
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
          reason: 'FAIL_CLOSED: Empty stdin received by pre-command-guard.',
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
          reason: 'FAIL_CLOSED: Malformed JSON received on stdin by pre-command-guard.',
        }) + '\n'
      );
      return;
    }

    const result = evaluateCommandGuard(parsed, process.env);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(
      JSON.stringify({
        decision: 'deny',
        reason: `FAIL_CLOSED: Unhandled error in pre-command-guard CLI: ${msg}`,
      }) + '\n'
    );
  }
}

if (import.meta.main) {
  void runCli();
}
