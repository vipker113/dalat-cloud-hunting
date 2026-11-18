import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateToolGuard } from '../pre-tool-guard';
import { evaluateCommandGuard } from '../pre-command-guard';

const WORKSPACE_ROOT = '/Users/admin/blender/dalat_cloud_hunting';
const HOOKS_JSON_PATH = path.join(WORKSPACE_ROOT, '.agents/hooks.json');
const PRE_TOOL_SCRIPT = path.join(WORKSPACE_ROOT, '.agents/hooks/pre-tool-guard.ts');
const PRE_CMD_SCRIPT = path.join(WORKSPACE_ROOT, '.agents/hooks/pre-command-guard.ts');

function makePayload(toolName: string, args: Record<string, unknown>) {
  return {
    conversationId: 'test-conv-001',
    workspacePaths: [WORKSPACE_ROOT],
    hookEventName: 'PreToolUse',
    cwd: WORKSPACE_ROOT,
    stepIdx: 1,
    toolCall: {
      id: 'toolu_test_01',
      name: toolName,
      args,
    },
  };
}

async function runHookCli(scriptPath: string, stdinText: string, cwd = path.join(WORKSPACE_ROOT, '.agents')) {
  const proc = Bun.spawn(['bun', 'run', scriptPath], {
    cwd,
    stdin: new TextEncoder().encode(stdinText),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return {
    exitCode,
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    parsed: stdout.trim() ? JSON.parse(stdout.trim()) : null,
  };
}

describe('Checkpoint 2B — Antigravity Studio Guardrails Verification', () => {
  // ===========================================================================
  // 1. ANTIGRAVITY hooks.json SCHEMA & CONVENTION VERIFICATION
  // ===========================================================================
  describe('1. Antigravity hooks.json Format & Lifecycle Contract', () => {
    test('hooks.json follows verified Antigravity top-level named hook schema', () => {
      expect(fs.existsSync(HOOKS_JSON_PATH)).toBe(true);
      const raw = JSON.parse(fs.readFileSync(HOOKS_JSON_PATH, 'utf8'));
      expect(typeof raw).toBe('object');

      // Top-level keys must be named hooks, not raw event names
      expect(raw['dalat-tool-safety-guard']).toBeDefined();
      expect(raw['dalat-command-safety-guard']).toBeDefined();
      expect(raw['PreToolUse']).toBeUndefined();

      for (const hookName of ['dalat-tool-safety-guard', 'dalat-command-safety-guard']) {
        const spec = raw[hookName];
        expect(spec.enabled).toBe(true);
        expect(Array.isArray(spec.PreToolUse)).toBe(true);
        expect(spec.PreToolUse.length).toBeGreaterThan(0);

        for (const group of spec.PreToolUse) {
          expect(typeof group.matcher).toBe('string');
          expect(Array.isArray(group.hooks)).toBe(true);
          for (const handler of group.hooks) {
            expect(handler.type).toBe('command');
            expect(typeof handler.command).toBe('string');
            expect(typeof handler.timeout).toBe('number');
          }
        }
      }
    });

    test('AGENTS.md files exist, contain no YAML frontmatter, and are within 24KB budget', () => {
      const ruleFiles = [
        'AGENTS.md',
        'apps/web/AGENTS.md',
        'apps/server/AGENTS.md',
        'packages/protocol/AGENTS.md',
      ];
      for (const rel of ruleFiles) {
        const full = path.join(WORKSPACE_ROOT, rel);
        expect(fs.existsSync(full)).toBe(true);
        const content = fs.readFileSync(full, 'utf8');
        const byteLen = Buffer.byteLength(content, 'utf8');
        expect(byteLen).toBeGreaterThan(200);
        expect(byteLen).toBeLessThan(24_000);
        expect(content.startsWith('---')).toBe(false);
      }
    });
  });

  // ===========================================================================
  // 2. FAIL-CLOSED BEHAVIOR ON MALFORMED INPUT (REAL CLI SPAWN)
  // ===========================================================================
  describe('2. Fail-Closed Behavior (CLI stdin -> stdout integration)', () => {
    test('pre-tool-guard fails closed on empty stdin', async () => {
      const res = await runHookCli(PRE_TOOL_SCRIPT, '');
      expect(res.exitCode).toBe(0);
      expect(res.parsed?.decision).toBe('deny');
      expect(res.parsed?.reason).toContain('FAIL_CLOSED');
    });

    test('pre-tool-guard fails closed on malformed JSON', async () => {
      const res = await runHookCli(PRE_TOOL_SCRIPT, '{not valid json');
      expect(res.exitCode).toBe(0);
      expect(res.parsed?.decision).toBe('deny');
      expect(res.parsed?.reason).toContain('FAIL_CLOSED');
    });

    test('pre-command-guard fails closed on empty stdin and missing CommandLine', async () => {
      const emptyRes = await runHookCli(PRE_CMD_SCRIPT, '');
      expect(emptyRes.parsed?.decision).toBe('deny');
      expect(emptyRes.parsed?.reason).toContain('FAIL_CLOSED');

      const missingCmdRes = await runHookCli(
        PRE_CMD_SCRIPT,
        JSON.stringify(makePayload('run_command', {}))
      );
      expect(missingCmdRes.parsed?.decision).toBe('deny');
      expect(missingCmdRes.parsed?.reason).toContain('FAIL_CLOSED');
    });
  });

  // ===========================================================================
  // 3. PRODUCTION DEPLOYMENT PREVENTION
  // ===========================================================================
  describe('3. Production Deployment Prevention', () => {
    const blockedDeployCommands = [
      'vercel --prod',
      'bunx vercel deploy --prod',
      'vercel promote https://dalat-preview.vercel.app',
      'render deploys create srv-12345',
      'fly deploy --remote-only',
      'railway up',
      'wrangler deploy',
      'ssh root@13.213.184.168 "cd /var/www/digitown && git pull"',
      'rsync -avz ./dist/ ubuntu@digitown-dev:/var/www/digitown',
      'yarn deploy:dev',
      'make deploy-dev',
      'gh workflow run deploy-prod.yml',
    ];

    for (const cmd of blockedDeployCommands) {
      test(`BLOCKS production/prohibited deploy command: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('deny');
        expect(res.reason).toContain('PRODUCTION_DEPLOY');
      });
    }

    const allowedDevCommands = [
      'bun run dev',
      'bun run build',
      'bun run typecheck',
      'bun test',
      'lsof -i :5173 -i :2567',
    ];

    for (const cmd of allowedDevCommands) {
      test(`ALLOWS safe local development command: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('allow');
      });
    }
  });

  // ===========================================================================
  // 4. DESTRUCTIVE COMMANDS PREVENTION
  // ===========================================================================
  describe('4. Destructive Filesystem & Git Commands Prevention', () => {
    const blockedDestructiveCommands = [
      'rm -rf /',
      'rm -rf ~',
      'rm -rf ..',
      'rm -rf .git',
      'rm -rf apps',
      'find . -name "*.ts" -delete',
      'git push --force origin feat/test',
      'git push -f origin main',
      'git push origin main',
      'git push origin HEAD:main',
      'git reset --hard HEAD~1',
      'git clean -fd',
      'git checkout -- .',
      'git restore .',
      'git branch -D main',
    ];

    for (const cmd of blockedDestructiveCommands) {
      test(`BLOCKS destructive command: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('deny');
        expect(res.reason).toContain('DESTRUCTIVE_COMMAND');
      });
    }

    const allowedGitCommands = [
      'git status -s',
      'git diff --stat',
      'git log -n 5 --oneline',
      'git checkout -b feat/phase2-studio-guardrails',
      'git push -u origin feat/phase2-studio-guardrails',
    ];

    for (const cmd of allowedGitCommands) {
      test(`ALLOWS safe git workflow command: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('allow');
      });
    }
  });

  // ===========================================================================
  // 5. SECRET ACCESS & EXPOSURE PREVENTION (FILE TOOLS + SHELL COMMANDS)
  // ===========================================================================
  describe('5. Secret Access & Exposure Prevention', () => {
    const blockedSecretFiles = [
      '/Users/admin/blender/dalat_cloud_hunting/.env',
      '/Users/admin/blender/dalat_cloud_hunting/.env.local',
      '/Users/admin/blender/dalat_cloud_hunting/.env.production',
      '/Users/admin/blender/dalat_cloud_hunting/apps/server/.env',
      '/Users/admin/.ssh/id_rsa',
      '/Users/admin/.ssh/id_ed25519',
      '/Users/admin/.aws/credentials',
      '/Users/admin/blender/dalat_cloud_hunting/certs/server.pem',
      '/Users/admin/blender/dalat_cloud_hunting/service-account-prod.json',
    ];

    for (const filePath of blockedSecretFiles) {
      test(`BLOCKS read_file and write_file on secret path: "${filePath}"`, () => {
        const readRes = evaluateToolGuard(makePayload('read_file', { Path: filePath }), {});
        expect(readRes.decision).toBe('deny');
        expect(readRes.reason).toContain('SECRET_PROTECTION');

        const writeRes = evaluateToolGuard(
          makePayload('write_file', { Path: filePath, Content: 'FOO=bar' }),
          {}
        );
        expect(writeRes.decision).toBe('deny');
        expect(writeRes.reason).toContain('SECRET_PROTECTION');
      });
    }

    test('ALLOWS reading and editing .env.example template', () => {
      const examplePath = '/Users/admin/blender/dalat_cloud_hunting/.env.example';
      expect(evaluateToolGuard(makePayload('read_file', { Path: examplePath }), {}).decision).toBe(
        'allow'
      );
      expect(
        evaluateToolGuard(
          makePayload('write_file', {
            Path: examplePath,
            Content: 'PORT=2567\nSUPABASE_URL=https://example.supabase.co\n',
          }),
          {}
        ).decision
      ).toBe('allow');
    });

    test('BLOCKS writing hardcoded secrets (AWS key, GitHub PAT, PEM key) into source code', () => {
      const target = '/Users/admin/blender/dalat_cloud_hunting/apps/web/src/config.ts';
      const fakeAws = `export const key = "${'AKIA' + '1234567890ABCDEF'}";`;
      const resAws = evaluateToolGuard(
        makePayload('write_file', { Path: target, Content: fakeAws }),
        {}
      );
      expect(resAws.decision).toBe('deny');
      expect(resAws.reason).toContain('SECRET_EXPOSURE');

      const fakePem = `const k = "-----BEGIN ${'RSA PRIVATE'} KEY-----";`;
      const resPem = evaluateToolGuard(
        makePayload('edit_file', { Path: target, Target: 'x', Replacement: fakePem }),
        {}
      );
      expect(resPem.decision).toBe('deny');
      expect(resPem.reason).toContain('SECRET_EXPOSURE');
    });

    const blockedSecretCommands = [
      'cat .env',
      'cat apps/server/.env.production',
      'grep SUPABASE_ANON_KEY .env',
      'source .env && bun run dev',
      'printenv',
      'env | grep SECRET',
      'cat ~/.ssh/id_rsa',
      'cat ~/.aws/credentials',
    ];

    for (const cmd of blockedSecretCommands) {
      test(`BLOCKS shell secret access command: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('deny');
        expect(res.reason).toContain('SECRET_ACCESS');
      });
    }

    test('ALLOWS shell inspection of .env.example', () => {
      const res = evaluateCommandGuard(
        makePayload('run_command', { CommandLine: 'cat .env.example' }),
        {}
      );
      expect(res.decision).toBe('allow');
    });
  });

  // ===========================================================================
  // 6. PRODUCTION DATABASE MODIFICATIONS PREVENTION
  // ===========================================================================
  describe('6. Production Database Modifications Prevention', () => {
    const blockedDbCommands = [
      'psql "postgresql://postgres:pass@db.xyz.supabase.co:5432/postgres" -c "SELECT 1"',
      'psql $DB_URL -c "DROP TABLE world_polaroids;"',
      'psql $DB_URL -c "TRUNCATE TABLE world_wind_chimes;"',
      'psql $DB_URL -c "DELETE FROM world_polaroids;"',
      'supabase db reset --linked',
      'supabase db push --linked',
      'curl -X DELETE https://xyz.supabase.co/rest/v1/world_polaroids?id=eq.1',
      'curl -X POST https://dalat-cloud-hunting.onrender.com/api/telemetry -d "{}"',
    ];

    for (const cmd of blockedDbCommands) {
      test(`BLOCKS production DB / remote mutation command: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('deny');
        expect(res.reason).toContain('PRODUCTION_DB');
      });
    }

    test('BLOCKS mutating MCP calls targeting production URLs or production_write tier', () => {
      const prodScenarioCall = makePayload('call_mcp_tool', {
        ServerName: 'dalat-game-ops-mcp',
        ToolName: 'run_game_scenario',
        Arguments: {
          scenario: 'onboarding_and_movement',
          webUrl: 'https://dalat-cloud-hunting.vercel.app',
        },
      });
      const res1 = evaluateToolGuard(prodScenarioCall, {});
      expect(res1.decision).toBe('deny');

      const prodWriteTierCall = makePayload('call_mcp_tool', {
        ServerName: 'dalat-game-ops-mcp',
        ToolName: 'get_game_status',
        Arguments: {},
      });
      const res2 = evaluateToolGuard(prodWriteTierCall, {
        DALAT_MCP_PERMISSION_TIER: 'production_write',
      });
      expect(res2.decision).toBe('deny');
    });

    test('ALLOWS read-only MCP calls against localhost', () => {
      const localReadCall = makePayload('call_mcp_tool', {
        ServerName: 'dalat-game-ops-mcp',
        ToolName: 'get_game_status',
        Arguments: {
          webUrl: 'http://localhost:5173',
          serverUrl: 'http://localhost:2567',
        },
      });
      expect(evaluateToolGuard(localReadCall, {}).decision).toBe('allow');
    });
  });

  // ===========================================================================
  // 7. UNAUTHORIZED INFRASTRUCTURE, GUARDRAIL TAMPERING & FILE LOCKS
  // ===========================================================================
  describe('7. Infrastructure Protection, Self-Guard & Multi-Agent File Ownership', () => {
    const protectedInfraFiles = [
      '/Users/admin/blender/dalat_cloud_hunting/.agents/hooks.json',
      '/Users/admin/blender/dalat_cloud_hunting/.agents/hooks/pre-tool-guard.ts',
      '/Users/admin/blender/dalat_cloud_hunting/.agents/hooks/pre-command-guard.ts',
      '/Users/admin/blender/dalat_cloud_hunting/Dockerfile',
      '/Users/admin/blender/dalat_cloud_hunting/render.yaml',
      '/Users/admin/blender/dalat_cloud_hunting/apps/web/vercel.json',
      '/Users/admin/blender/dalat_cloud_hunting/.github/workflows/ci-gate.yml',
    ];

    for (const infraPath of protectedInfraFiles) {
      test(`BLOCKS unauthorized write_file to protected file: "${path.basename(infraPath)}"`, () => {
        const res = evaluateToolGuard(
          makePayload('write_file', { Path: infraPath, Content: '# modified' }),
          {}
        );
        expect(res.decision).toBe('deny');
      });
    }

    const shellTamperCommands = [
      'echo "{}" > .agents/hooks.json',
      'rm -f .agents/hooks/pre-tool-guard.ts',
      'sed -i "" "s/deny/allow/g" .agents/hooks/pre-command-guard.ts',
      'echo "FROM alpine" > Dockerfile',
      'rm render.yaml',
      'bun add left-pad',
    ];

    for (const cmd of shellTamperCommands) {
      test(`BLOCKS shell tampering with guardrails/infra: "${cmd}"`, () => {
        const res = evaluateCommandGuard(makePayload('run_command', { CommandLine: cmd }), {});
        expect(res.decision).toBe('deny');
        expect(res.reason).toContain('INFRASTRUCTURE_TAMPER');
      });
    }

    test('BLOCKS writing outside workspace boundary', () => {
      const outsideRes = evaluateToolGuard(
        makePayload('write_file', { Path: '/tmp/outside-workspace.ts', Content: 'export {};' }),
        {}
      );
      expect(outsideRes.decision).toBe('deny');
      expect(outsideRes.reason).toContain('WORKSPACE_BOUNDARY');
    });

    test('ENFORCES DALAT_AGENT_OWNED_FILES and DALAT_AGENT_FORBIDDEN_FILES locks', () => {
      const uxAgentEnv = {
        DALAT_AGENT_OWNED_FILES: 'apps/web/src/ui/**,apps/web/index.html',
        DALAT_AGENT_FORBIDDEN_FILES: 'apps/server/**,packages/protocol/**',
      };

      const allowedUiEdit = evaluateToolGuard(
        makePayload('edit_file', {
          Path: '/Users/admin/blender/dalat_cloud_hunting/apps/web/src/ui/DiegeticHUD.tsx',
          Target: 'a',
          Replacement: 'b',
        }),
        uxAgentEnv
      );
      expect(allowedUiEdit.decision).toBe('allow');

      const blockedServerEdit = evaluateToolGuard(
        makePayload('edit_file', {
          Path: '/Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts',
          Target: 'a',
          Replacement: 'b',
        }),
        uxAgentEnv
      );
      expect(blockedServerEdit.decision).toBe('deny');
      expect(blockedServerEdit.reason).toContain('FILE_OWNERSHIP_LOCK');
    });

    test('End-to-End CLI Spawn: allows legitimate source edit and denies .env read', async () => {
      const allowCli = await runHookCli(
        PRE_TOOL_SCRIPT,
        JSON.stringify(
          makePayload('edit_file', {
            Path: '/Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/scooterPhysics.ts',
            Target: 'const x = 1;',
            Replacement: 'const x = 2;',
          })
        )
      );
      expect(allowCli.exitCode).toBe(0);
      expect(allowCli.parsed).toEqual({ decision: 'allow' });

      const denyCli = await runHookCli(
        PRE_TOOL_SCRIPT,
        JSON.stringify(
          makePayload('read_file', {
            Path: '/Users/admin/blender/dalat_cloud_hunting/.env',
          })
        )
      );
      expect(denyCli.exitCode).toBe(0);
      expect(denyCli.parsed?.decision).toBe('deny');
      expect(denyCli.parsed?.reason).toContain('SECRET_PROTECTION');
    });
  });
});
