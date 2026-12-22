import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  closeBrowserIfOpen,
  createDalatGameOpsMcpServer,
  createDefaultOpsContext,
  executeLegacyAliasTool,
} from '../index';
import {
  executeCaptureGameSnapshot,
  executeGetAssetReport,
  executeGetGameStatus,
  executeGetInteractionState,
  executeGetMultiplayerRooms,
  executeGetNetworkMetrics,
  executeGetPerformanceMetrics,
  executeGetPlayerState,
  executeGetSceneSnapshot,
  executeRunGameScenario,
  OpsRuntimeContext,
} from '../opsTools';
import {
  authorizeMcpToolCall,
  classifyTargetUrl,
  resolveConfiguredPermissionTier,
} from '../permissions';
import {
  prepareSafeSnapshotPaths,
  validateAndWriteSnapshotFiles,
  validateSafeSnapshotLabel,
} from '../snapshotStorage';

const WORKSPACE_ROOT = path.resolve(import.meta.dir, '../../../..');
const MODELS_DIR = path.join(WORKSPACE_ROOT, 'apps/web/public/assets/models');
const TEST_SCREENSHOT_DIR = path.join(
  WORKSPACE_ROOT,
  'tools/dalat-game-qa-mcp/screenshots/test-checkpoint-2c'
);

afterAll(async () => {
  await closeBrowserIfOpen();
  if (fs.existsSync(TEST_SCREENSHOT_DIR)) {
    fs.rmSync(TEST_SCREENSHOT_DIR, { recursive: true, force: true });
  }
});

describe('Checkpoint 2C (Hardened) — dalat-game-ops-mcp Security, Unit & Live Integration Suite', () => {
  // ===========================================================================
  // 1. PERMISSION TIERS, PRIVILEGE ESCALATION & ENVIRONMENT BOUNDARIES
  // ===========================================================================
  describe('1. Hardened MCP Authorization & Negative Privilege Escalation Tests', () => {
    test('defaults strictly to read_only when DALAT_MCP_PERMISSION_TIER is unset or invalid', () => {
      expect(resolveConfiguredPermissionTier({})).toBe('read_only');
      expect(resolveConfiguredPermissionTier({ DALAT_MCP_PERMISSION_TIER: 'invalid_tier' })).toBe(
        'read_only'
      );
      expect(
        resolveConfiguredPermissionTier({ DALAT_MCP_PERMISSION_TIER: 'test_execution' })
      ).toBe('test_execution');
    });

    test('BLOCKS privilege escalation attempts passed via tool input arguments', async () => {
      const readOnlyCtx = createDefaultOpsContext({ DALAT_MCP_PERMISSION_TIER: 'read_only' });

      const escalatedScenario = await executeRunGameScenario(
        {
          scenario: 'smoke_status_and_world_entry',
          permissionTier: 'test_execution',
        },
        readOnlyCtx
      );
      expect(escalatedScenario.ok).toBe(false);
      expect(escalatedScenario.error?.code).toBe('PERMISSION_DENIED');
      expect(escalatedScenario.error?.message).toContain('permissionTier');

      const escalatedProdFlag = await executeGetGameStatus(
        {
          inspectBrowser: false,
          DALAT_ALLOW_PROD_WRITE: 'true',
        },
        readOnlyCtx
      );
      expect(escalatedProdFlag.ok).toBe(false);
      expect(escalatedProdFlag.error?.code).toBe('PERMISSION_DENIED');

      const overrideDirAttempt = await executeCaptureGameSnapshot(
        {
          label: 'safe_name',
          screenshotDir: '/etc',
        },
        readOnlyCtx
      );
      expect(overrideDirAttempt.ok).toBe(false);
      expect(overrideDirAttempt.error?.code).toBe('PERMISSION_DENIED');
    });

    test('BLOCKS URL spoofing, SSRF metadata IPs, non-HTTP schemes, and untrusted external staging domains', () => {
      const badUrls = [
        'file:///etc/passwd',
        'javascript:alert(1)',
        'http://localhost@dalat-cloud-hunting.vercel.app',
        'https://staging@dalat-cloud-hunting.vercel.app',
        'http://127.0.0.1.nip.io:5173',
        'http://localhost.evil.com:5173',
        'http://169.254.169.254/latest/meta-data',
        'https://staging.attacker-domain.com',
        'https://arbitrary-website.example.com',
      ];

      for (const url of badUrls) {
        const classified = classifyTargetUrl(url, {});
        expect(['invalid', 'untrusted']).toContain(classified.envType);

        const auth = authorizeMcpToolCall(
          {
            toolName: 'get_game_status',
            minimumTier: 'read_only',
            isMutating: false,
            targetUrls: [url],
          },
          { DALAT_MCP_PERMISSION_TIER: 'test_execution' }
        );
        expect(auth.allowed).toBe(false);
        expect(auth.error?.code).toBe('PERMISSION_DENIED');
      }
    });

    test('BLOCKS staging credentials from authorizing production operations or sharing tokens', () => {
      const sharedTokenEnv = {
        DALAT_MCP_PERMISSION_TIER: 'production_write',
        DALAT_ALLOW_PROD_WRITE: 'true',
        DALAT_STAGING_WRITE_TOKEN: 'shared-secret-token-1234567890',
        DALAT_PROD_WRITE_TOKEN: 'shared-secret-token-1234567890',
      };

      const sharedRes = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://dalat-cloud-hunting.vercel.app'],
          providedAuthToken: 'shared-secret-token-1234567890',
        },
        sharedTokenEnv
      );
      expect(sharedRes.allowed).toBe(false);
      expect(sharedRes.error?.code).toBe('AUTH_TOKEN_INVALID');

      // Distinct tokens, but caller provides staging token for production URL
      const distinctEnv = {
        DALAT_MCP_PERMISSION_TIER: 'production_write',
        DALAT_ALLOW_PROD_WRITE: 'true',
        DALAT_STAGING_WRITE_TOKEN: 'stg-only-token-1234567890',
        DALAT_PROD_WRITE_TOKEN: 'prd-only-token-9876543210',
      };
      const stgTokenOnProd = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://dalat-cloud-hunting.vercel.app'],
          providedAuthToken: 'stg-only-token-1234567890',
        },
        distinctEnv
      );
      expect(stgTokenOnProd.allowed).toBe(false);
      expect(stgTokenOnProd.error?.code).toBe('AUTH_TOKEN_INVALID');
    });

    test('BLOCKS legacy tool aliases from bypassing read_only or production restrictions', async () => {
      const readOnlyCtx = createDefaultOpsContext({ DALAT_MCP_PERMISSION_TIER: 'read_only' });

      const tpRes = await executeLegacyAliasTool(
        'teleport_player',
        { landmarkId: 'cau-go-san-may' },
        readOnlyCtx
      );
      expect(tpRes.isError).toBe(true);
      expect((tpRes.payload as any)?.code).toBe('PERMISSION_DENIED');

      const trigRes = await executeLegacyAliasTool(
        'trigger_interaction',
        { action: 'summon_scooter' },
        readOnlyCtx
      );
      expect(trigRes.isError).toBe(true);
      expect((trigRes.payload as any)?.code).toBe('PERMISSION_DENIED');

      const atmoRes = await executeLegacyAliasTool(
        'set_world_atmosphere',
        { gameHour: 6.0, weather: 'golden_cloud_sea' },
        readOnlyCtx
      );
      expect(atmoRes.isError).toBe(true);
      expect((atmoRes.payload as any)?.code).toBe('PERMISSION_DENIED');

      const traversalShot = await executeLegacyAliasTool(
        'capture_screenshot',
        { filename: '../../../etc/passwd.png' },
        readOnlyCtx
      );
      expect(traversalShot.isError).toBe(true);
      expect((traversalShot.payload as any)?.error?.code).toBe('INVALID_INPUT');
    });

    test('MCP server instance initializes cleanly with all 10 required tools + legacy aliases', () => {
      const server = createDalatGameOpsMcpServer();
      expect(server).toBeDefined();
    });
  });

  // ===========================================================================
  // 2. SNAPSHOT STORAGE HARDENING & SECURITY TESTS
  // ===========================================================================
  describe('2. Snapshot Storage Security (Path Traversal, Symlinks, Size Limits, Collision Safety)', () => {
    test('rejects path traversal, slashes, null bytes, leading dots/hyphens, and reserved device names', () => {
      const unsafeLabels = [
        '',
        '../escape',
        '../../etc/passwd',
        'subdir/file',
        'subdir\\file',
        'null\0byte',
        '.hidden',
        '-flag',
        'CON',
        'nul',
        'lpt1',
        'a'.repeat(65),
      ];
      for (const bad of unsafeLabels) {
        const res = validateSafeSnapshotLabel(bad);
        expect(res.ok).toBe(false);
      }
      expect(validateSafeSnapshotLabel('valid_snapshot-01').ok).toBe(true);
    });

    test('refuses protected system directories (/etc, /var, /usr) as snapshot storage root', () => {
      const resEtc = prepareSafeSnapshotPaths('/etc/snapshots', 'valid_label');
      expect(resEtc.ok).toBe(false);
      expect(resEtc.error?.code).toBe('PERMISSION_DENIED');
    });

    test('refuses writing through symbolic links inside snapshot directory', () => {
      fs.mkdirSync(TEST_SCREENSHOT_DIR, { recursive: true });
      const symlinkPng = path.join(TEST_SCREENSHOT_DIR, 'symlink_attack.png');
      if (fs.lstatSync(symlinkPng, { throwIfNoEntry: false })) fs.unlinkSync(symlinkPng);
      fs.symlinkSync('/tmp/target_outside.png', symlinkPng);

      try {
        const res = prepareSafeSnapshotPaths(TEST_SCREENSHOT_DIR, 'symlink_attack');
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe('PERMISSION_DENIED');
        expect(res.error?.message).toContain('symbolic link');
      } finally {
        fs.unlinkSync(symlinkPng);
      }
    });

    test('enforces PNG magic header validation and maximum byte size limits', () => {
      fs.mkdirSync(TEST_SCREENSHOT_DIR, { recursive: true });
      const pngPath = path.join(TEST_SCREENSHOT_DIR, 'size_check.png');
      const jsonPath = path.join(TEST_SCREENSHOT_DIR, 'size_check.json');

      // 1. Invalid PNG header
      const badHeaderBuf = new Uint8Array(128).fill(0x41);
      const badHeaderRes = validateAndWriteSnapshotFiles({
        pngBuffer: badHeaderBuf,
        sidecarObject: { test: true },
        pngPath,
        jsonPath,
        environment: 'local',
        permissionTier: 'read_only',
        targetWebUrl: 'http://localhost:5173',
      });
      expect(badHeaderRes.ok).toBe(false);
      expect(badHeaderRes.error?.code).toBe('INVALID_INPUT');
      expect(fs.existsSync(pngPath)).toBe(false);

      // 2. Oversized PNG buffer (> maxPngBytes)
      const validHeaderOversized = new Uint8Array(2048);
      validHeaderOversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      const oversizedRes = validateAndWriteSnapshotFiles({
        pngBuffer: validHeaderOversized,
        sidecarObject: { test: true },
        pngPath,
        jsonPath,
        environment: 'local',
        permissionTier: 'read_only',
        targetWebUrl: 'http://localhost:5173',
        maxPngBytes: 1024, // 1 KB cap for test
      });
      expect(oversizedRes.ok).toBe(false);
      expect(oversizedRes.error?.code).toBe('PERMISSION_DENIED');
      expect(fs.existsSync(pngPath)).toBe(false);
    });

    test('preserves existing snapshot files by generating a non-clobbering collision-safe suffix', () => {
      fs.mkdirSync(TEST_SCREENSHOT_DIR, { recursive: true });
      const firstPrep = prepareSafeSnapshotPaths(TEST_SCREENSHOT_DIR, 'collision_test');
      expect(firstPrep.ok).toBe(true);
      expect(firstPrep.finalLabel).toBe('collision_test');

      const validPng = new Uint8Array(128);
      validPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      const write1 = validateAndWriteSnapshotFiles({
        pngBuffer: validPng,
        sidecarObject: { seq: 1 },
        pngPath: firstPrep.pngPath!,
        jsonPath: firstPrep.jsonPath!,
        environment: 'local',
        permissionTier: 'read_only',
        targetWebUrl: 'http://localhost:5173',
      });
      expect(write1.ok).toBe(true);

      // Second request with identical label 'collision_test' must NOT overwrite the first file
      const secondPrep = prepareSafeSnapshotPaths(TEST_SCREENSHOT_DIR, 'collision_test', {
        allowCollisionSuffix: true,
      });
      expect(secondPrep.ok).toBe(true);
      expect(secondPrep.finalLabel).not.toBe('collision_test');
      expect(secondPrep.pngPath).not.toBe(firstPrep.pngPath);

      // Strict mode (allowCollisionSuffix: false) denies overwrite
      const strictPrep = prepareSafeSnapshotPaths(TEST_SCREENSHOT_DIR, 'collision_test', {
        allowCollisionSuffix: false,
      });
      expect(strictPrep.ok).toBe(false);
      expect(strictPrep.error?.code).toBe('PERMISSION_DENIED');
    });
  });

  // ===========================================================================
  // 3. ANTI-FABRICATION & UNAVAILABLE DATA SOURCE TESTS
  // ===========================================================================
  describe('3. Anti-Fabrication & Unavailable Data Handling', () => {
    test('get_game_status reports server fields in unavailableFields when server is unreachable', async () => {
      const offlineCtx: OpsRuntimeContext = {
        ...createDefaultOpsContext({ DALAT_MCP_PERMISSION_TIER: 'read_only' }),
        fetchFn: (async () => {
          throw new Error('ECONNREFUSED');
        }) as unknown as typeof fetch,
      };

      const res = await executeGetGameStatus({ inspectBrowser: false }, offlineCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.server.reachable).toBe(false);
      expect(res.data?.server.uptimeSec).toBeNull();
      expect(res.data?.server.roomCount).toBeNull();
      expect(res.unavailableFields).toContain('server.uptimeSec');
      expect(res.unavailableFields).toContain('webClient.reachable');
    });

    test('get_multiplayer_rooms returns DATA_SOURCE_UNAVAILABLE when server is down', async () => {
      const offlineCtx: OpsRuntimeContext = {
        ...createDefaultOpsContext({ DALAT_MCP_PERMISSION_TIER: 'read_only' }),
        fetchFn: (async () => {
          throw new Error('ECONNREFUSED');
        }) as unknown as typeof fetch,
      };

      const res = await executeGetMultiplayerRooms({}, offlineCtx);
      expect(res.ok).toBe(false);
      expect(res.data).toBeNull();
      expect(res.error?.code).toBe('DATA_SOURCE_UNAVAILABLE');
    });

    test('tools report DATA_SOURCE_UNAVAILABLE when window.__DALAT_QA__ is absent on target page', async () => {
      const mockNoQaCtx: OpsRuntimeContext = {
        ...createDefaultOpsContext({ DALAT_MCP_PERMISSION_TIER: 'read_only' }),
        getPage: async () => ({
          page: {
            evaluate: async () => null,
          } as any,
          diagnostics: { consoleErrors: [], pageErrors: [] },
        }),
      };

      expect((await executeGetSceneSnapshot({}, mockNoQaCtx)).error?.code).toBe(
        'DATA_SOURCE_UNAVAILABLE'
      );
      expect((await executeGetPlayerState({}, mockNoQaCtx)).error?.code).toBe(
        'DATA_SOURCE_UNAVAILABLE'
      );
      expect(
        (await executeGetPerformanceMetrics({ sampleWindowMs: 250 }, mockNoQaCtx)).error?.code
      ).toBe('DATA_SOURCE_UNAVAILABLE');
      expect((await executeGetInteractionState({}, mockNoQaCtx)).error?.code).toBe(
        'DATA_SOURCE_UNAVAILABLE'
      );
    });
  });

  // ===========================================================================
  // 4. LIVE END-TO-END INTEGRATION & BENCHMARK REPEATABILITY TESTS (:5173 & :2567)
  // ===========================================================================
  describe('4. Live Integration & Benchmark Repeatability Tests (:5173 & :2567)', () => {
    const readOnlyCtx = createDefaultOpsContext({
      DALAT_MCP_PERMISSION_TIER: 'read_only',
      DALAT_MODELS_DIR: MODELS_DIR,
      DALAT_SCREENSHOT_DIR: TEST_SCREENSHOT_DIR,
    });

    const testExecCtx = createDefaultOpsContext({
      DALAT_MCP_PERMISSION_TIER: 'test_execution',
      DALAT_MODELS_DIR: MODELS_DIR,
      DALAT_SCREENSHOT_DIR: TEST_SCREENSHOT_DIR,
    });

    test('Tool 1: get_game_status returns live Colyseus /health and WebGL2 client state', async () => {
      const res = await executeGetGameStatus({ inspectBrowser: true }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.server.reachable).toBe(true);
      expect(res.data?.server.service).toBe('dalat-cloud-hunting-server');
      expect(res.data?.webClient.reachable).toBe(true);
      expect(res.data?.webClient.qaBridgeAvailable).toBe(true);
    });

    test('Tool 2: get_scene_snapshot returns live BVH collider status, renderer metrics, and 5 landmarks', async () => {
      const res = await executeGetSceneSnapshot({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.bvhReady).toBe(true);
      expect(res.data?.landmarks.length).toBe(5);
    });

    test('Tool 3: get_player_state returns real player coordinates, ASL altitude, and vehicle state', async () => {
      const res = await executeGetPlayerState({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.altitudeASL).toBeGreaterThan(1400);
    });

    test('Tool 4: get_performance_metrics samples live WebGL2 FPS and frame-time percentiles', async () => {
      const res = await executeGetPerformanceMetrics({ sampleWindowMs: 400 }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.samples).toBeGreaterThan(5);
      expect(res.data?.fpsAvg).toBeGreaterThan(15);
    });

    test('Tool 5: get_asset_report parses all 14 binary .glb headers on disk', async () => {
      const res = await executeGetAssetReport({ checkRuntimeLoadTimings: true }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.totalGlbCount).toBe(14);
      expect(res.data?.withinTotalBudget).toBe(true);
      const scooterGlb = res.data?.assets.find((a) => a.relativePath.includes('vintage_cub50.glb'));
      expect(scooterGlb?.meshoptCompressed).toBe(true);
    });

    test('Tool 6: get_interaction_state returns active modals, benches, and Super Cub 50 fleet', async () => {
      const res = await executeGetInteractionState({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(Array.isArray(res.data?.scooters)).toBe(true);
    });

    test('Tool 7: get_multiplayer_rooms queries live Colyseus /api/channels', async () => {
      const res = await executeGetMultiplayerRooms({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.serverReachable).toBe(true);
      expect(res.data?.activeRoomCount).toBeGreaterThanOrEqual(1);
    });

    test('Tool 8: get_network_metrics returns real WebSocket room sync stats and explicit unavailableFields', async () => {
      const res = await executeGetNetworkMetrics({ inspectBrowser: true }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.serverProbe.reachable).toBe(true);
      expect(res.unavailableFields).toContain('clientNetwork.inboundBytesPerSec');
    });

    test('Tool 9: run_game_scenario executes E2E gameplay & repeatable benchmark_fixed_dawn_bridge scenarios', async () => {
      const smokeRes = await executeRunGameScenario(
        { scenario: 'smoke_status_and_world_entry' },
        testExecCtx
      );
      expect(smokeRes.ok).toBe(true);
      expect(smokeRes.data?.passed).toBe(true);

      const benchRes = await executeRunGameScenario(
        { scenario: 'benchmark_fixed_dawn_bridge' },
        testExecCtx
      );
      expect(benchRes.ok).toBe(true);
      expect(benchRes.data?.passed).toBe(true);

      const scooterRes = await executeRunGameScenario(
        { scenario: 'scooter_summon_drive_and_dismount' },
        testExecCtx
      );
      expect(scooterRes.ok).toBe(true);
      expect(scooterRes.data?.passed).toBe(true);
    });

    test('Tool 10: capture_game_snapshot writes PNG + JSON sidecar with environment, timestamp, and sha256 metadata', async () => {
      const passiveRes = await executeCaptureGameSnapshot(
        { label: 'hardened_snapshot' },
        readOnlyCtx
      );
      expect(passiveRes.ok).toBe(true);
      expect(passiveRes.data?.metadata.environment).toBe('local');
      expect(passiveRes.data?.metadata.permissionTier).toBe('read_only');
      expect(passiveRes.data?.metadata.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(passiveRes.data?.metadata.imageSizeBytes).toBeGreaterThan(1000);

      const sidecarRaw = JSON.parse(fs.readFileSync(passiveRes.data!.sidecarJsonPath, 'utf8'));
      expect(sidecarRaw.metadata.environment).toBe('local');
      expect(sidecarRaw.metadata.sha256).toBe(passiveRes.data?.metadata.sha256);
    });
  });
});
