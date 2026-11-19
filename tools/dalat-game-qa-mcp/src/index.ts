import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Browser, chromium, Page } from 'playwright-core';
import { z } from 'zod';
import {
  BrowserDiagnostics,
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
} from './opsTools';
import { authorizeMcpToolCall } from './permissions';
import {
  CaptureGameSnapshotInputSchema,
  GetAssetReportInputSchema,
  GetGameStatusInputSchema,
  GetInteractionStateInputSchema,
  GetMultiplayerRoomsInputSchema,
  GetNetworkMetricsInputSchema,
  GetPerformanceMetricsInputSchema,
  GetPlayerStateInputSchema,
  GetSceneSnapshotInputSchema,
  RunGameScenarioInputSchema,
} from './schemas';

const WORKSPACE_ROOT = path.resolve(import.meta.dir, '../../..');
const DEFAULT_GAME_URL = process.env.GAME_URL || 'http://localhost:5173';
const DEFAULT_SERVER_URL = process.env.SERVER_URL || 'http://localhost:2567';
const DEFAULT_MODELS_DIR = path.join(WORKSPACE_ROOT, 'apps/web/public/assets/models');
const DEFAULT_SCREENSHOT_DIR = path.join(
  WORKSPACE_ROOT,
  'tools/dalat-game-qa-mcp/screenshots'
);

export function resolveChromeExecutablePath(
  env: Record<string, string | undefined> = process.env
): string {
  const candidates = [
    env.CHROME_PATH,
    env.PUPPETEER_EXECUTABLE_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ].filter((c): c is string => Boolean(c && c.trim()));

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0] || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}

let browser: Browser | null = null;
let page: Page | null = null;
let currentPageUrl = '';
const diagnostics: BrowserDiagnostics = {
  consoleErrors: [],
  pageErrors: [],
};

export async function ensureGamePage(
  url = DEFAULT_GAME_URL
): Promise<{ page: Page; diagnostics: BrowserDiagnostics }> {
  if (!browser) {
    const isMac = process.platform === 'darwin';
    browser = await chromium.launch({
      executablePath: resolveChromeExecutablePath(),
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--use-gl=angle',
        isMac ? '--use-angle=metal' : '--use-angle=swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });
  }
  if (!page || page.isClosed()) {
    diagnostics.consoleErrors.length = 0;
    diagnostics.pageErrors.length = 0;
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1.5,
    });
    page = await ctx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        diagnostics.consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      diagnostics.pageErrors.push(err.message);
    });
    currentPageUrl = url;
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => Boolean((window as unknown as { __DALAT_QA__?: unknown }).__DALAT_QA__),
      { timeout: 15000 }
    );
  } else if (url && url !== currentPageUrl) {
    currentPageUrl = url;
    await page.goto(url, { waitUntil: 'networkidle' });
  }
  return { page, diagnostics };
}

export async function closeBrowserIfOpen(): Promise<void> {
  if (browser) {
    await browser.close().catch(() => {});
    browser = null;
    page = null;
    currentPageUrl = '';
  }
}

export function createDefaultOpsContext(
  env: Record<string, string | undefined> = process.env
): OpsRuntimeContext {
  return {
    defaultWebUrl: env.GAME_URL || DEFAULT_GAME_URL,
    defaultServerUrl: env.SERVER_URL || DEFAULT_SERVER_URL,
    modelsDir: env.DALAT_MODELS_DIR || DEFAULT_MODELS_DIR,
    screenshotDir: env.DALAT_SCREENSHOT_DIR || DEFAULT_SCREENSHOT_DIR,
    env,
    fetchFn: fetch,
    getPage: (webUrl) => ensureGamePage(webUrl || env.GAME_URL || DEFAULT_GAME_URL),
    getActivePageIfOpen: () => (page && !page.isClosed() ? { page, diagnostics } : null),
  };
}

function toMcpTextResponse(payload: unknown, isError = false) {
  return {
    isError,
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export async function executeLegacyAliasTool(
  aliasName:
    | 'inspect_scene'
    | 'teleport_player'
    | 'inspect_collision'
    | 'trigger_interaction'
    | 'set_world_atmosphere'
    | 'capture_screenshot'
    | 'measure_fps',
  rawArgs: Record<string, unknown>,
  ctx: OpsRuntimeContext
): Promise<{ isError: boolean; payload: unknown }> {
  if (aliasName === 'inspect_scene') {
    const res = await executeGetSceneSnapshot(rawArgs, ctx);
    return { isError: !res.ok, payload: res.ok ? res.data : res };
  }
  if (aliasName === 'measure_fps') {
    const durationMs = typeof rawArgs.durationMs === 'number' ? rawArgs.durationMs : 2000;
    const { durationMs: _ignored, ...rest } = rawArgs;
    const res = await executeGetPerformanceMetrics({ ...rest, sampleWindowMs: durationMs }, ctx);
    return { isError: !res.ok, payload: res.ok ? res.data : res };
  }
  if (aliasName === 'capture_screenshot') {
    const rawFilename = typeof rawArgs.filename === 'string' ? rawArgs.filename : 'qa_capture';
    const strippedLabel = rawFilename.replace(/\.png$/i, '');
    const { filename: _ignored, ...rest } = rawArgs;
    const res = await executeCaptureGameSnapshot({ ...rest, label: strippedLabel }, ctx);
    return {
      isError: !res.ok,
      payload: res.ok ? { savedTo: res.data?.imagePath, metadata: res.data?.metadata } : res,
    };
  }

  const isMutating =
    aliasName === 'teleport_player' ||
    aliasName === 'trigger_interaction' ||
    aliasName === 'set_world_atmosphere';
  const targetUrl =
    typeof rawArgs.webUrl === 'string' ? rawArgs.webUrl : ctx.defaultWebUrl;

  const auth = authorizeMcpToolCall(
    {
      toolName: aliasName,
      minimumTier: isMutating ? 'test_execution' : 'read_only',
      isMutating,
      targetUrls: [targetUrl],
      providedAuthToken:
        typeof rawArgs.authToken === 'string' ? rawArgs.authToken : undefined,
      rawInput: rawArgs,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return { isError: true, payload: auth.error };
  }

  const { page: p } = await ctx.getPage(targetUrl);
  if (aliasName === 'teleport_player') {
    const data = await p.evaluate(
      (opts) => (window as any).__DALAT_QA__.teleportPlayer(opts),
      rawArgs
    );
    return { isError: false, payload: data };
  }
  if (aliasName === 'inspect_collision') {
    const data = await p.evaluate(
      (opts) => (window as any).__DALAT_QA__.inspectCollision(opts),
      rawArgs
    );
    return { isError: false, payload: data };
  }
  if (aliasName === 'trigger_interaction') {
    const data = await p.evaluate(
      ({ a, pl }) => (window as any).__DALAT_QA__.triggerInteraction(a, pl),
      { a: String(rawArgs.action ?? ''), pl: (rawArgs.payload as Record<string, unknown>) || {} }
    );
    return { isError: false, payload: data };
  }
  const data = await p.evaluate(
    ({ gh, w }) => (window as any).__DALAT_QA__.setWorldAtmosphere(gh, w),
    {
      gh: typeof rawArgs.gameHour === 'number' ? rawArgs.gameHour : null,
      w: typeof rawArgs.weather === 'string' ? rawArgs.weather : null,
    }
  );
  return { isError: false, payload: data };
}

export function createDalatGameOpsMcpServer(
  ctx: OpsRuntimeContext = createDefaultOpsContext()
): McpServer {
  const server = new McpServer({
    name: 'dalat-game-ops-mcp',
    version: '0.2.0',
  });

  // ===========================================================================
  // 10 REQUIRED DALAT-GAME-OPS-MCP TOOLS
  // ===========================================================================

  server.tool(
    'get_game_status',
    'Get overall game health: Colyseus server /health, WebGL2 client reachability, QA bridge status, and console/page error counts',
    GetGameStatusInputSchema.shape,
    async (args) => {
      const res = await executeGetGameStatus(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_scene_snapshot',
    'Get live 3D scene snapshot: BVH readiness, WebGL draw calls/triangles/VRAM, atmosphere phase, and distances to all Da Lat landmarks',
    GetSceneSnapshotInputSchema.shape,
    async (args) => {
      const res = await executeGetSceneSnapshot(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_player_state',
    'Get local player coordinates, ASL altitude, surface type, warmth buff, held item, and 2-seater Super Cub 50 vehicle state',
    GetPlayerStateInputSchema.shape,
    async (args) => {
      const res = await executeGetPlayerState(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_performance_metrics',
    'Sample real-time WebGL2 FPS (avg, P95, min), P95 frame time, frame jank count, GPU draw calls/triangles/VRAM, and JS heap memory',
    GetPerformanceMetricsInputSchema.shape,
    async (args) => {
      const res = await executeGetPerformanceMetrics(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_asset_report',
    'Audit all 3D .glb models on disk (binary header, mesh/vertex/triangle counts, Meshopt compression, byte budgets) and optional browser load timings',
    GetAssetReportInputSchema.shape,
    async (args) => {
      const res = await executeGetAssetReport(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_interaction_state',
    'Get proximity interaction state, active modals, occupied benches, nearby peers, and all shared/personal Super Cub 50 scooters',
    GetInteractionStateInputSchema.shape,
    async (args) => {
      const res = await executeGetInteractionState(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_multiplayer_rooms',
    'Get active Colyseus CloudHuntingRoom instances, human occupancy, room caps, and available world memory counts',
    GetMultiplayerRoomsInputSchema.shape,
    async (args) => {
      const res = await executeGetMultiplayerRooms(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'get_network_metrics',
    'Get client WebSocket connection status, room sync metadata, RTT latency, AOI peer/beacon counts, and server HTTP probe latency',
    GetNetworkMetricsInputSchema.shape,
    async (args) => {
      const res = await executeGetNetworkMetrics(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'run_game_scenario',
    'Execute an automated E2E game scenario (smoke, landmark collision audit, scooter summon/drive/dismount, cozy activities, mobile 2-finger touch). Requires test_execution tier.',
    RunGameScenarioInputSchema.shape,
    async (args) => {
      const res = await executeRunGameScenario(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  server.tool(
    'capture_game_snapshot',
    'Capture a PNG viewport screenshot paired with a synchronized JSON telemetry sidecar. State overrides require test_execution tier.',
    CaptureGameSnapshotInputSchema.shape,
    async (args) => {
      const res = await executeCaptureGameSnapshot(args, ctx);
      return toMcpTextResponse(res, !res.ok);
    }
  );

  // ===========================================================================
  // BACKWARD-COMPATIBLE LEGACY QA TOOL ALIASES (Permission-Gated)
  // ===========================================================================

  server.tool(
    'inspect_scene',
    '[Legacy Alias] Inspect WebGL draw calls, triangles, VRAM estimate, and room sync stats',
    {},
    async (args) => {
      const res = await executeLegacyAliasTool('inspect_scene', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  server.tool(
    'teleport_player',
    '[Legacy Alias] Teleport player to a named Da Lat landmark or explicit [x, y, z] coordinates (Requires test_execution tier)',
    {
      landmarkId: z
        .enum([
          'quan-mo-suong',
          'cau-go-san-may',
          'cay-thong-co-don',
          'dai-ngam-den',
          'gac-che-1927',
        ])
        .optional(),
      position: z.tuple([z.number(), z.number(), z.number()]).optional(),
      lookAt: z.tuple([z.number(), z.number(), z.number()]).optional(),
    },
    async (args) => {
      const res = await executeLegacyAliasTool('teleport_player', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  server.tool(
    'inspect_collision',
    '[Legacy Alias] Scan three-mesh-bvh world collider across landmarks, wooden bridges, and trails for holes or steepness',
    { sampleStep: z.number().optional() },
    async (args) => {
      const res = await executeLegacyAliasTool('inspect_collision', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  server.tool(
    'trigger_interaction',
    '[Legacy Alias] Trigger an in-game Da Lat interaction (Requires test_execution tier)',
    {
      action: z.string(),
      payload: z.record(z.unknown()).optional(),
    },
    async (args) => {
      const res = await executeLegacyAliasTool('trigger_interaction', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  server.tool(
    'set_world_atmosphere',
    '[Legacy Alias] Override in-game 24h clock and Da Lat weather state (Requires test_execution tier)',
    {
      gameHour: z.number().nullable(),
      weather: z
        .enum([
          'golden_cloud_sea',
          'morning_mist_boil',
          'clear_highland_sun',
          'cloudy_breeze',
          'deep_evening_fog',
          'light_drizzle',
        ])
        .nullable(),
    },
    async (args) => {
      const res = await executeLegacyAliasTool('set_world_atmosphere', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  server.tool(
    'capture_screenshot',
    '[Legacy Alias] Capture a high-resolution PNG screenshot of the live 3D viewport',
    { filename: z.string().default('qa_capture.png') },
    async (args) => {
      const res = await executeLegacyAliasTool('capture_screenshot', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  server.tool(
    'measure_fps',
    '[Legacy Alias] Measure live WebGL FPS (avg, P95, min), frameTimeMs, drawCalls, triangles, and VRAM estimate',
    { durationMs: z.number().default(2000) },
    async (args) => {
      const res = await executeLegacyAliasTool('measure_fps', args, ctx);
      return toMcpTextResponse(res.payload, res.isError);
    }
  );

  return server;
}

async function start() {
  const server = createDalatGameOpsMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (import.meta.main) {
  start().catch((err) => {
    console.error('[dalat-game-ops-mcp] Fatal:', err);
    process.exit(1);
  });
}
