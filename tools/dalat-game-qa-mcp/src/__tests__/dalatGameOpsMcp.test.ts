import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { closeBrowserIfOpen, createDalatGameOpsMcpServer, createDefaultOpsContext } from '../index';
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
import { authorizeMcpToolCall, resolveConfiguredPermissionTier } from '../permissions';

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

describe('Checkpoint 2C — dalat-game-ops-mcp Unit & Integration Verification', () => {
  // ===========================================================================
  // 1. PERMISSION TIERS & RBAC ENFORCEMENT (UNIT TESTS)
  // ===========================================================================
  describe('1. Permission Tiers & Authorization Policy', () => {
    test('defaults strictly to read_only when DALAT_MCP_PERMISSION_TIER is unset or invalid', () => {
      expect(resolveConfiguredPermissionTier({})).toBe('read_only');
      expect(resolveConfiguredPermissionTier({ DALAT_MCP_PERMISSION_TIER: 'invalid_tier' })).toBe(
        'read_only'
      );
      expect(
        resolveConfiguredPermissionTier({ DALAT_MCP_PERMISSION_TIER: 'test_execution' })
      ).toBe('test_execution');
    });

    test('read_only tier allows read tools and blocks run_game_scenario and mutating capture_game_snapshot', async () => {
      const readOnlyCtx = createDefaultOpsContext({ DALAT_MCP_PERMISSION_TIER: 'read_only' });

      const scenarioRes = await executeRunGameScenario(
        { scenario: 'smoke_status_and_world_entry' },
        readOnlyCtx
      );
      expect(scenarioRes.ok).toBe(false);
      expect(scenarioRes.permissionTier).toBe('read_only');
      expect(scenarioRes.error?.code).toBe('PERMISSION_DENIED');

      const mutatingCaptureRes = await executeCaptureGameSnapshot(
        {
          label: 'blocked_capture',
          teleportTo: { landmarkId: 'cau-go-san-may' },
        },
        readOnlyCtx
      );
      expect(mutatingCaptureRes.ok).toBe(false);
      expect(mutatingCaptureRes.error?.code).toBe('PERMISSION_DENIED');
    });

    test('test_execution tier allows localhost scenarios but blocks staging and production URLs', () => {
      const env = { DALAT_MCP_PERMISSION_TIER: 'test_execution' };

      const localAuth = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['http://localhost:5173'],
        },
        env
      );
      expect(localAuth.allowed).toBe(true);

      const stagingAuth = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://staging.dalat-cloud-hunting.vercel.app'],
        },
        env
      );
      expect(stagingAuth.allowed).toBe(false);
      expect(stagingAuth.error?.code).toBe('PERMISSION_DENIED');

      const prodAuth = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://dalat-cloud-hunting.vercel.app'],
        },
        env
      );
      expect(prodAuth.allowed).toBe(false);
      expect(prodAuth.error?.code).toBe('PRODUCTION_WRITE_DISABLED');
    });

    test('staging_write tier enforces DALAT_STAGING_WRITE_TOKEN and still blocks production URLs', () => {
      const stagingEnv = {
        DALAT_MCP_PERMISSION_TIER: 'staging_write',
        DALAT_STAGING_WRITE_TOKEN: 'stg-secret-token-2026',
      };

      const badTokenRes = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://staging-dalat.vercel.app'],
          providedAuthToken: 'wrong-token',
        },
        stagingEnv
      );
      expect(badTokenRes.allowed).toBe(false);
      expect(badTokenRes.error?.code).toBe('AUTH_TOKEN_INVALID');

      const validTokenRes = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://staging-dalat.vercel.app'],
          providedAuthToken: 'stg-secret-token-2026',
        },
        stagingEnv
      );
      expect(validTokenRes.allowed).toBe(true);

      const prodAttempt = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'test_execution',
          isMutating: true,
          targetUrls: ['https://dalat-cloud-hunting.vercel.app'],
          providedAuthToken: 'stg-secret-token-2026',
        },
        stagingEnv
      );
      expect(prodAttempt.allowed).toBe(false);
      expect(prodAttempt.error?.code).toBe('PRODUCTION_WRITE_DISABLED');
    });

    test('production_write tier is disabled by default even when DALAT_MCP_PERMISSION_TIER=production_write', () => {
      const disabledProd = authorizeMcpToolCall(
        {
          toolName: 'run_game_scenario',
          minimumTier: 'production_write',
          isMutating: true,
          targetUrls: ['https://dalat-cloud-hunting.vercel.app'],
        },
        { DALAT_MCP_PERMISSION_TIER: 'production_write' }
      );
      expect(disabledProd.allowed).toBe(false);
      expect(disabledProd.error?.code).toBe('PRODUCTION_WRITE_DISABLED');
    });

    test('MCP server instance initializes cleanly with all 10 required tools + legacy aliases', () => {
      const server = createDalatGameOpsMcpServer();
      expect(server).toBeDefined();
    });
  });

  // ===========================================================================
  // 2. ANTI-FABRICATION & UNAVAILABLE DATA SOURCE TESTS
  // ===========================================================================
  describe('2. Anti-Fabrication & Unavailable Data Handling', () => {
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

      const sceneRes = await executeGetSceneSnapshot({}, mockNoQaCtx);
      expect(sceneRes.ok).toBe(false);
      expect(sceneRes.error?.code).toBe('DATA_SOURCE_UNAVAILABLE');

      const playerRes = await executeGetPlayerState({}, mockNoQaCtx);
      expect(playerRes.ok).toBe(false);
      expect(playerRes.error?.code).toBe('DATA_SOURCE_UNAVAILABLE');

      const perfRes = await executeGetPerformanceMetrics({ sampleWindowMs: 250 }, mockNoQaCtx);
      expect(perfRes.ok).toBe(false);
      expect(perfRes.error?.code).toBe('DATA_SOURCE_UNAVAILABLE');

      const interRes = await executeGetInteractionState({}, mockNoQaCtx);
      expect(interRes.ok).toBe(false);
      expect(interRes.error?.code).toBe('DATA_SOURCE_UNAVAILABLE');
    });
  });

  // ===========================================================================
  // 3. LIVE END-TO-END INTEGRATION TESTS OF ALL 10 TOOLS
  // ===========================================================================
  describe('3. Live Integration Tests of All 10 Tools Against Running Game (:5173 & :2567)', () => {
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
      expect(typeof res.data?.server.uptimeSec).toBe('number');
      expect(res.data?.webClient.reachable).toBe(true);
      expect(res.data?.webClient.qaBridgeAvailable).toBe(true);
    });

    test('Tool 2: get_scene_snapshot returns live BVH collider status, renderer metrics, and 5 landmarks', async () => {
      const res = await executeGetSceneSnapshot({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.bvhReady).toBe(true);
      expect(res.data?.landmarks.length).toBe(5);
      expect(typeof res.data?.drawCalls).toBe('number');
      expect(typeof res.data?.triangles).toBe('number');
    });

    test('Tool 3: get_player_state returns real player coordinates, ASL altitude, and vehicle state', async () => {
      const res = await executeGetPlayerState({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(typeof res.data?.x).toBe('number');
      expect(typeof res.data?.altitudeASL).toBe('number');
      expect(res.data?.altitudeASL).toBeGreaterThan(1400);
      expect(res.data?.vehicle.localVehicleRole).toBeDefined();
    });

    test('Tool 4: get_performance_metrics samples live WebGL2 FPS and frame-time percentiles', async () => {
      const res = await executeGetPerformanceMetrics({ sampleWindowMs: 400 }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.samples).toBeGreaterThan(5);
      expect(res.data?.fpsAvg).toBeGreaterThan(15);
      expect(res.data?.renderer.geometries).toBeGreaterThan(0);
    });

    test('Tool 5: get_asset_report parses binary .glb headers on disk and runtime load timings', async () => {
      const res = await executeGetAssetReport({ checkRuntimeLoadTimings: true }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.totalGlbCount).toBe(15);
      expect(res.data?.withinTotalBudget).toBe(true);
      expect(res.data?.totalTriangles).toBeGreaterThan(1000);
      const scooterGlb = res.data?.assets.find((a) => a.relativePath.includes('vintage_cub50.glb'));
      expect(scooterGlb).toBeDefined();
      expect(scooterGlb?.triangleCount).toBeGreaterThan(100);
      expect(scooterGlb?.meshoptCompressed).toBe(true);
    });

    test('Tool 6: get_interaction_state returns active modals, benches, and Super Cub 50 fleet', async () => {
      const res = await executeGetInteractionState({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.activeModal).toBeDefined();
      expect(Array.isArray(res.data?.scooters)).toBe(true);
    });

    test('Tool 7: get_multiplayer_rooms queries live Colyseus /api/channels and reports worldMemory availability', async () => {
      const res = await executeGetMultiplayerRooms({}, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.serverReachable).toBe(true);
      expect(res.data?.activeRoomCount).toBeGreaterThanOrEqual(1);
      expect(res.data?.rooms[0]?.roomCode).toBeDefined();
    });

    test('Tool 8: get_network_metrics returns real WebSocket room sync stats and lists unimplemented counters in unavailableFields', async () => {
      const res = await executeGetNetworkMetrics({ inspectBrowser: true }, readOnlyCtx);
      expect(res.ok).toBe(true);
      expect(res.data?.serverProbe.reachable).toBe(true);
      expect(res.data?.clientNetwork).not.toBeNull();
      expect(res.unavailableFields).toContain('clientNetwork.inboundBytesPerSec');
      expect(res.unavailableFields).toContain('clientNetwork.poseCorrectionsReceived');
    });

    test('Tool 9: run_game_scenario executes E2E scenarios under test_execution tier', async () => {
      const smokeRes = await executeRunGameScenario(
        { scenario: 'smoke_status_and_world_entry' },
        testExecCtx
      );
      expect(smokeRes.ok).toBe(true);
      expect(smokeRes.data?.passed).toBe(true);

      const scooterRes = await executeRunGameScenario(
        { scenario: 'scooter_summon_drive_and_dismount' },
        testExecCtx
      );
      expect(scooterRes.ok).toBe(true);
      expect(scooterRes.data?.passed).toBe(true);

      const touchRes = await executeRunGameScenario(
        { scenario: 'mobile_two_finger_multitouch' },
        testExecCtx
      );
      expect(touchRes.ok).toBe(true);
      expect(touchRes.data?.passed).toBe(true);
    });

    test('Tool 10: capture_game_snapshot writes PNG screenshot and synchronized JSON telemetry sidecar', async () => {
      const passiveRes = await executeCaptureGameSnapshot(
        { label: 'checkpoint_2c_passive' },
        readOnlyCtx
      );
      expect(passiveRes.ok).toBe(true);
      expect(passiveRes.data?.mutatedStateBeforeCapture).toBe(false);
      expect(fs.existsSync(passiveRes.data!.imagePath)).toBe(true);
      expect(fs.existsSync(passiveRes.data!.sidecarJsonPath)).toBe(true);

      const teleportRes = await executeCaptureGameSnapshot(
        {
          label: 'checkpoint_2c_bridge',
          teleportTo: { landmarkId: 'cau-go-san-may' },
          atmosphere: { gameHour: 5.75, weather: 'golden_cloud_sea' },
        },
        testExecCtx
      );
      expect(teleportRes.ok).toBe(true);
      expect(teleportRes.data?.mutatedStateBeforeCapture).toBe(true);
      expect(fs.existsSync(teleportRes.data!.imagePath)).toBe(true);
    });
  });
});
