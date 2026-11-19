import fs from 'node:fs';
import type { Page } from 'playwright-core';
import { z } from 'zod';
import { scanModelsDirectory } from './glbInspector';
import {
  authorizeMcpToolCall,
  detectPrivilegeEscalationInput,
  resolveConfiguredPermissionTier,
} from './permissions';
import {
  prepareSafeSnapshotPaths,
  validateAndWriteSnapshotFiles,
} from './snapshotStorage';
import {
  CaptureGameSnapshotInputSchema,
  CaptureGameSnapshotOutput,
  CaptureGameSnapshotOutputSchema,
  createEnvelopeSchema,
  GetAssetReportInputSchema,
  GetAssetReportOutput,
  GetAssetReportOutputSchema,
  GetGameStatusInputSchema,
  GetGameStatusOutput,
  GetGameStatusOutputSchema,
  GetInteractionStateInputSchema,
  GetInteractionStateOutput,
  GetInteractionStateOutputSchema,
  GetMultiplayerRoomsInputSchema,
  GetMultiplayerRoomsOutput,
  GetMultiplayerRoomsOutputSchema,
  GetNetworkMetricsInputSchema,
  GetNetworkMetricsOutput,
  GetNetworkMetricsOutputSchema,
  GetPerformanceMetricsInputSchema,
  GetPerformanceMetricsOutput,
  GetPerformanceMetricsOutputSchema,
  GetPlayerStateInputSchema,
  GetPlayerStateOutput,
  GetPlayerStateOutputSchema,
  GetSceneSnapshotInputSchema,
  GetSceneSnapshotOutput,
  GetSceneSnapshotOutputSchema,
  PermissionTier,
  RunGameScenarioInputSchema,
  RunGameScenarioOutput,
  RunGameScenarioOutputSchema,
  ToolErrorObject,
} from './schemas';

export interface BrowserDiagnostics {
  consoleErrors: string[];
  pageErrors: string[];
}

export interface OpsRuntimeContext {
  defaultWebUrl: string;
  defaultServerUrl: string;
  modelsDir: string;
  screenshotDir: string;
  env: Record<string, string | undefined>;
  fetchFn: typeof fetch;
  getPage: (webUrl?: string) => Promise<{ page: Page; diagnostics: BrowserDiagnostics }>;
  getActivePageIfOpen: () => { page: Page; diagnostics: BrowserDiagnostics } | null;
}

export interface ToolResultEnvelope<T> {
  ok: boolean;
  tool: string;
  permissionTier: PermissionTier;
  timestamp: string;
  unavailableFields: string[];
  data: T | null;
  error: ToolErrorObject | null;
}

function buildSuccessEnvelope<T>(
  tool: string,
  tier: PermissionTier,
  data: T,
  dataSchema: z.ZodType<T>,
  unavailableFields: string[] = []
): ToolResultEnvelope<T> {
  const validatedData = dataSchema.parse(data);
  const envelopeSchema = createEnvelopeSchema(dataSchema);
  const parsed = envelopeSchema.parse({
    ok: true,
    tool,
    permissionTier: tier,
    timestamp: new Date().toISOString(),
    unavailableFields,
    data: validatedData,
    error: null,
  });
  return {
    ...parsed,
    data: (parsed.data ?? null) as T | null,
  };
}

function buildErrorEnvelope<T>(
  tool: string,
  tier: PermissionTier,
  error: ToolErrorObject,
  dataSchema: z.ZodType<T>,
  unavailableFields: string[] = []
): ToolResultEnvelope<T> {
  const envelopeSchema = createEnvelopeSchema(dataSchema);
  const parsed = envelopeSchema.parse({
    ok: false,
    tool,
    permissionTier: tier,
    timestamp: new Date().toISOString(),
    unavailableFields,
    data: null,
    error,
  });
  return {
    ...parsed,
    data: null,
  };
}

async function fetchJsonWithTimeout<T>(
  fetchFn: typeof fetch,
  url: string,
  timeoutMs = 3500
): Promise<{ ok: boolean; status: number; data: T | null; latencyMs: number }> {
  const start = performance.now();
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, latencyMs };
    }
    const json = (await res.json()) as T;
    return { ok: true, status: res.status, data: json, latencyMs };
  } catch {
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return { ok: false, status: 0, data: null, latencyMs };
  }
}

function checkInputPrivilegeEscalation<T>(
  toolName: string,
  rawInput: unknown,
  tier: PermissionTier,
  dataSchema: z.ZodType<T>
): ToolResultEnvelope<T> | null {
  const forbiddenKey = detectPrivilegeEscalationInput(rawInput);
  if (forbiddenKey) {
    return buildErrorEnvelope(
      toolName,
      tier,
      {
        code: 'PERMISSION_DENIED',
        message: `Tool '${toolName}' denied: privilege escalation or path override field '${forbiddenKey}' in tool input is prohibited.`,
      },
      dataSchema
    );
  }
  return null;
}

// =============================================================================
// 1. get_game_status
// =============================================================================

export async function executeGetGameStatus(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetGameStatusOutput>> {
  const toolName = 'get_game_status';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(toolName, rawInput, tier, GetGameStatusOutputSchema);
  if (escErr) return escErr;

  const parsedInput = GetGameStatusInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetGameStatusOutputSchema
    );
  }

  const input = parsedInput.data;
  const webUrl = input.webUrl || ctx.defaultWebUrl;
  const serverUrl = (input.serverUrl || ctx.defaultServerUrl).replace(/\/$/, '');

  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [webUrl, serverUrl],
      providedAuthToken: input.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(toolName, auth.effectiveTier, auth.error!, GetGameStatusOutputSchema);
  }

  const unavailableFields: string[] = [];

  // 1. Probe Colyseus /health
  const healthProbe = await fetchJsonWithTimeout<{
    ok?: boolean;
    service?: string;
    uptimeSec?: number;
    roomCount?: number;
    totalPlayers?: number;
    serverEpochMs?: number;
  }>(ctx.fetchFn, `${serverUrl}/health`);

  if (!healthProbe.ok || !healthProbe.data) {
    unavailableFields.push(
      'server.service',
      'server.uptimeSec',
      'server.roomCount',
      'server.totalPlayers',
      'server.serverEpochMs'
    );
  }

  // 2. Optionally inspect browser runtime
  let webClient: GetGameStatusOutput['webClient'] = {
    url: webUrl,
    inspected: false,
    reachable: null,
    qaBridgeAvailable: null,
    hasEnteredWorld: null,
    sceneReady: null,
    connectedToServer: null,
    channelName: null,
    consoleErrorCount: null,
    pageErrorCount: null,
    recentErrors: [],
  };

  if (input.inspectBrowser) {
    try {
      const { page, diagnostics } = await ctx.getPage(webUrl);
      const snapshot = await page.evaluate(() => {
        const qa = (window as unknown as { __DALAT_QA__?: { getSceneSnapshot?: () => Record<string, unknown>; inspectScene?: () => Record<string, unknown> } }).__DALAT_QA__;
        if (!qa) return { qaBridgeAvailable: false };
        const snap = qa.getSceneSnapshot ? qa.getSceneSnapshot() : qa.inspectScene ? qa.inspectScene() : {};
        return {
          qaBridgeAvailable: true,
          hasEnteredWorld: typeof snap.hasEnteredWorld === 'boolean' ? snap.hasEnteredWorld : null,
          sceneReady: typeof snap.sceneReady === 'boolean' ? snap.sceneReady : null,
          connected: typeof snap.connected === 'boolean' ? snap.connected : null,
          channelName: typeof snap.channelName === 'string' ? snap.channelName : null,
        };
      });

      if (!snapshot.qaBridgeAvailable) {
        unavailableFields.push(
          'webClient.hasEnteredWorld',
          'webClient.sceneReady',
          'webClient.connectedToServer',
          'webClient.channelName'
        );
      }

      webClient = {
        url: webUrl,
        inspected: true,
        reachable: true,
        qaBridgeAvailable: Boolean(snapshot.qaBridgeAvailable),
        hasEnteredWorld: snapshot.qaBridgeAvailable ? (snapshot.hasEnteredWorld ?? null) : null,
        sceneReady: snapshot.qaBridgeAvailable ? (snapshot.sceneReady ?? null) : null,
        connectedToServer: snapshot.qaBridgeAvailable ? (snapshot.connected ?? null) : null,
        channelName: snapshot.qaBridgeAvailable ? (snapshot.channelName ?? null) : null,
        consoleErrorCount: diagnostics.consoleErrors.length,
        pageErrorCount: diagnostics.pageErrors.length,
        recentErrors: [...diagnostics.consoleErrors, ...diagnostics.pageErrors].slice(-10),
      };
    } catch {
      unavailableFields.push(
        'webClient.qaBridgeAvailable',
        'webClient.hasEnteredWorld',
        'webClient.sceneReady',
        'webClient.connectedToServer',
        'webClient.channelName',
        'webClient.consoleErrorCount',
        'webClient.pageErrorCount'
      );
      webClient = {
        url: webUrl,
        inspected: true,
        reachable: false,
        qaBridgeAvailable: null,
        hasEnteredWorld: null,
        sceneReady: null,
        connectedToServer: null,
        channelName: null,
        consoleErrorCount: null,
        pageErrorCount: null,
        recentErrors: [],
      };
    }
  } else {
    unavailableFields.push(
      'webClient.reachable',
      'webClient.qaBridgeAvailable',
      'webClient.hasEnteredWorld',
      'webClient.sceneReady',
      'webClient.connectedToServer',
      'webClient.channelName',
      'webClient.consoleErrorCount',
      'webClient.pageErrorCount'
    );
  }

  return buildSuccessEnvelope(
    toolName,
    auth.effectiveTier,
    {
      server: {
        url: serverUrl,
        reachable: healthProbe.ok,
        service: healthProbe.data?.service ?? null,
        uptimeSec: typeof healthProbe.data?.uptimeSec === 'number' ? healthProbe.data.uptimeSec : null,
        roomCount: typeof healthProbe.data?.roomCount === 'number' ? healthProbe.data.roomCount : null,
        totalPlayers:
          typeof healthProbe.data?.totalPlayers === 'number' ? healthProbe.data.totalPlayers : null,
        serverEpochMs:
          typeof healthProbe.data?.serverEpochMs === 'number' ? healthProbe.data.serverEpochMs : null,
      },
      webClient,
    },
    GetGameStatusOutputSchema,
    unavailableFields
  );
}

// =============================================================================
// 2. get_scene_snapshot
// =============================================================================

export async function executeGetSceneSnapshot(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetSceneSnapshotOutput>> {
  const toolName = 'get_scene_snapshot';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    GetSceneSnapshotOutputSchema
  );
  if (escErr) return escErr;

  const parsedInput = GetSceneSnapshotInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetSceneSnapshotOutputSchema
    );
  }

  const webUrl = parsedInput.data.webUrl || ctx.defaultWebUrl;
  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [webUrl],
      providedAuthToken: parsedInput.data.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(toolName, auth.effectiveTier, auth.error!, GetSceneSnapshotOutputSchema);
  }

  try {
    const { page } = await ctx.getPage(webUrl);
    const rawSnap = await page.evaluate(() => {
      const qa = (window as unknown as { __DALAT_QA__?: { getSceneSnapshot?: () => Record<string, unknown> } }).__DALAT_QA__;
      if (!qa || typeof qa.getSceneSnapshot !== 'function') return null;
      return qa.getSceneSnapshot();
    });

    if (!rawSnap) {
      return buildErrorEnvelope(
        toolName,
        auth.effectiveTier,
        {
          code: 'DATA_SOURCE_UNAVAILABLE',
          message: 'window.__DALAT_QA__.getSceneSnapshot is unavailable on the target web client.',
        },
        GetSceneSnapshotOutputSchema,
        ['window.__DALAT_QA__.getSceneSnapshot']
      );
    }

    return buildSuccessEnvelope(
      toolName,
      auth.effectiveTier,
      rawSnap as unknown as GetSceneSnapshotOutput,
      GetSceneSnapshotOutputSchema
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      { code: 'BROWSER_UNAVAILABLE', message: `Failed to inspect scene snapshot: ${msg}` },
      GetSceneSnapshotOutputSchema
    );
  }
}

// =============================================================================
// 3. get_player_state
// =============================================================================

export async function executeGetPlayerState(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetPlayerStateOutput>> {
  const toolName = 'get_player_state';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(toolName, rawInput, tier, GetPlayerStateOutputSchema);
  if (escErr) return escErr;

  const parsedInput = GetPlayerStateInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetPlayerStateOutputSchema
    );
  }

  const webUrl = parsedInput.data.webUrl || ctx.defaultWebUrl;
  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [webUrl],
      providedAuthToken: parsedInput.data.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(toolName, auth.effectiveTier, auth.error!, GetPlayerStateOutputSchema);
  }

  try {
    const { page } = await ctx.getPage(webUrl);
    const rawPlayer = await page.evaluate(() => {
      const qa = (window as unknown as { __DALAT_QA__?: { getPlayerState?: () => Record<string, unknown> } }).__DALAT_QA__;
      if (!qa || typeof qa.getPlayerState !== 'function') return null;
      return qa.getPlayerState();
    });

    if (!rawPlayer) {
      return buildErrorEnvelope(
        toolName,
        auth.effectiveTier,
        {
          code: 'DATA_SOURCE_UNAVAILABLE',
          message: 'window.__DALAT_QA__.getPlayerState is unavailable on the target web client.',
        },
        GetPlayerStateOutputSchema,
        ['window.__DALAT_QA__.getPlayerState']
      );
    }

    const mapped: GetPlayerStateOutput = {
      x: Number(rawPlayer.x),
      y: Number(rawPlayer.y),
      z: Number(rawPlayer.z),
      altitudeASL: Number(rawPlayer.altitudeASL),
      yaw: Number(rawPlayer.yaw),
      cameraYaw: Number(rawPlayer.cameraYaw),
      cameraPitch: Number(rawPlayer.cameraPitch),
      surfaceType: String(rawPlayer.surfaceType),
      moving: Boolean(rawPlayer.moving),
      running: Boolean(rawPlayer.running),
      grounded: Boolean(rawPlayer.grounded),
      photoModeActive: Boolean(rawPlayer.photoModeActive),
      warmthRemainingSec: Number(rawPlayer.warmthRemainingSec),
      heldItem: rawPlayer.heldItem ? String(rawPlayer.heldItem) : null,
      activeEmote: rawPlayer.activeEmote ? String(rawPlayer.activeEmote) : null,
      seatedBenchId: rawPlayer.seatedBenchId ? String(rawPlayer.seatedBenchId) : null,
      vehicle: {
        localVehicleId: rawPlayer.localVehicleId ? String(rawPlayer.localVehicleId) : null,
        localVehicleRole: String(rawPlayer.localVehicleRole ?? 'none'),
        scooterSpeedKmh: Number(rawPlayer.scooterSpeedKmh ?? 0),
        scooterGear: Number(rawPlayer.scooterGear ?? 1),
        scooterPitchRad: Number(rawPlayer.scooterPitchRad ?? 0),
        scooterBankRad: Number(rawPlayer.scooterBankRad ?? 0),
        scooterAirborne: Boolean(rawPlayer.scooterAirborne),
        scooterDrifting: Boolean(rawPlayer.scooterDrifting),
      },
      discoveredLandmarks: Array.isArray(rawPlayer.discoveredLandmarks)
        ? rawPlayer.discoveredLandmarks.map(String)
        : rawPlayer.discoveredLandmarks && typeof rawPlayer.discoveredLandmarks === 'object'
          ? Object.entries(rawPlayer.discoveredLandmarks as Record<string, unknown>)
              .filter(([, v]) => Boolean(v))
              .map(([k]) => k)
          : [],
    };

    return buildSuccessEnvelope(toolName, auth.effectiveTier, mapped, GetPlayerStateOutputSchema);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      { code: 'BROWSER_UNAVAILABLE', message: `Failed to read player state: ${msg}` },
      GetPlayerStateOutputSchema
    );
  }
}

// =============================================================================
// 4. get_performance_metrics
// =============================================================================

export async function executeGetPerformanceMetrics(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetPerformanceMetricsOutput>> {
  const toolName = 'get_performance_metrics';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    GetPerformanceMetricsOutputSchema
  );
  if (escErr) return escErr;

  const parsedInput = GetPerformanceMetricsInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetPerformanceMetricsOutputSchema
    );
  }

  const { sampleWindowMs, webUrl: inputUrl, authToken } = parsedInput.data;
  const webUrl = inputUrl || ctx.defaultWebUrl;

  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [webUrl],
      providedAuthToken: authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      auth.error!,
      GetPerformanceMetricsOutputSchema
    );
  }

  try {
    const { page } = await ctx.getPage(webUrl);
    const rawPerf = await page.evaluate(async (ms: number) => {
      const qa = (window as unknown as {
        __DALAT_QA__?: {
          measureFps?: (durationMs?: number) => Promise<Record<string, unknown>>;
          getUXMetrics?: () => Record<string, unknown>;
        };
      }).__DALAT_QA__;
      if (!qa || typeof qa.measureFps !== 'function') return null;
      const fpsResult = await qa.measureFps(ms);
      const ux = typeof qa.getUXMetrics === 'function' ? qa.getUXMetrics() : null;
      const uxMetrics =
        ux && typeof ux.uxMetrics === 'object' && ux.uxMetrics !== null
          ? (ux.uxMetrics as Record<string, unknown>)
          : null;
      return {
        fpsResult,
        frameJankCount:
          uxMetrics && typeof uxMetrics.frameJankCount === 'number'
            ? uxMetrics.frameJankCount
            : null,
      };
    }, sampleWindowMs);

    if (!rawPerf) {
      return buildErrorEnvelope(
        toolName,
        auth.effectiveTier,
        {
          code: 'DATA_SOURCE_UNAVAILABLE',
          message: 'window.__DALAT_QA__.measureFps is unavailable on the target web client.',
        },
        GetPerformanceMetricsOutputSchema,
        ['window.__DALAT_QA__.measureFps']
      );
    }

    const r = rawPerf.fpsResult;
    const unavailableFields: string[] = [];
    if (r.jsHeapMB === null || r.jsHeapMB === undefined) {
      unavailableFields.push('memory.jsHeapUsedMB');
    }
    if (rawPerf.frameJankCount === null) {
      unavailableFields.push('frameJankCount');
    }

    const output: GetPerformanceMetricsOutput = {
      sampleWindowMs,
      samples: Number(r.samples ?? 0),
      fpsAvg: Number(r.fpsAvg ?? 0),
      fpsP95: Number(r.fpsP95 ?? 0),
      fpsMin: Number(r.fpsMin ?? 0),
      frameTimeMsP95: Number(r.frameTimeMsP95 ?? 0),
      frameJankCount: rawPerf.frameJankCount,
      qualityTier: String(r.qualityTier ?? 'high'),
      renderer: {
        drawCalls: Number(r.drawCalls ?? 0),
        triangles: Number(r.triangles ?? 0),
        geometries: Number(r.geometries ?? 0),
        textures: Number(r.textures ?? 0),
        estimatedVramMB: Number(r.estimatedVramMB ?? 0),
      },
      memory: {
        jsHeapUsedMB: typeof r.jsHeapMB === 'number' ? r.jsHeapMB : null,
      },
    };

    return buildSuccessEnvelope(
      toolName,
      auth.effectiveTier,
      output,
      GetPerformanceMetricsOutputSchema,
      unavailableFields
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      { code: 'BROWSER_UNAVAILABLE', message: `Failed to sample performance metrics: ${msg}` },
      GetPerformanceMetricsOutputSchema
    );
  }
}

// =============================================================================
// 5. get_asset_report
// =============================================================================

export async function executeGetAssetReport(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetAssetReportOutput>> {
  const toolName = 'get_asset_report';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(toolName, rawInput, tier, GetAssetReportOutputSchema);
  if (escErr) return escErr;

  const parsedInput = GetAssetReportInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetAssetReportOutputSchema
    );
  }

  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: parsedInput.data.webUrl ? [parsedInput.data.webUrl] : [],
      providedAuthToken: parsedInput.data.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(toolName, auth.effectiveTier, auth.error!, GetAssetReportOutputSchema);
  }

  if (!fs.existsSync(ctx.modelsDir)) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      {
        code: 'DATA_SOURCE_UNAVAILABLE',
        message: `Models directory '${ctx.modelsDir}' does not exist.`,
      },
      GetAssetReportOutputSchema,
      ['modelsDirectory']
    );
  }

  const unavailableFields: string[] = [];
  let runtimeTimingsMap: Record<string, number> | null = null;

  if (parsedInput.data.checkRuntimeLoadTimings) {
    try {
      const { page } = await ctx.getPage(parsedInput.data.webUrl || ctx.defaultWebUrl);
      runtimeTimingsMap = await page.evaluate(() => {
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
        const out: Record<string, number> = {};
        for (const e of entries) {
          if (e.name.includes('.glb')) {
            try {
              const pathname = new URL(e.name).pathname;
              out[pathname] = Math.round(e.duration * 100) / 100;
            } catch {
              // ignore malformed URL
            }
          }
        }
        return out;
      });
    } catch {
      unavailableFields.push('assets[].loadDurationMs');
      runtimeTimingsMap = null;
    }
  } else {
    unavailableFields.push('assets[].loadDurationMs');
  }

  const scanned = scanModelsDirectory(ctx.modelsDir);
  const totalBudgetLimitBytes = 8 * 1024 * 1024; // 8 MB total .glb budget
  let totalSizeBytes = 0;
  let totalTriangles = 0;

  const assets = scanned.map((item) => {
    totalSizeBytes += item.sizeBytes;
    totalTriangles += item.triangleCount;
    const urlKey = `/assets/models/${item.relativePath}`;
    const altKey = `/models/${item.relativePath}`;
    const loadDurationMs =
      runtimeTimingsMap && typeof runtimeTimingsMap[urlKey] === 'number'
        ? runtimeTimingsMap[urlKey]
        : runtimeTimingsMap && typeof runtimeTimingsMap[altKey] === 'number'
          ? runtimeTimingsMap[altKey]
          : null;
    return {
      ...item,
      loadDurationMs,
    };
  });

  const output: GetAssetReportOutput = {
    modelsDirectory: ctx.modelsDir,
    totalGlbCount: assets.length,
    totalSizeBytes,
    totalSizeKB: Math.round((totalSizeBytes / 1024) * 100) / 100,
    totalTriangles,
    withinTotalBudget: totalSizeBytes <= totalBudgetLimitBytes,
    totalBudgetLimitBytes,
    assets,
  };

  return buildSuccessEnvelope(
    toolName,
    auth.effectiveTier,
    output,
    GetAssetReportOutputSchema,
    unavailableFields
  );
}

// =============================================================================
// 6. get_interaction_state
// =============================================================================

export async function executeGetInteractionState(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetInteractionStateOutput>> {
  const toolName = 'get_interaction_state';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    GetInteractionStateOutputSchema
  );
  if (escErr) return escErr;

  const parsedInput = GetInteractionStateInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetInteractionStateOutputSchema
    );
  }

  const webUrl = parsedInput.data.webUrl || ctx.defaultWebUrl;
  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [webUrl],
      providedAuthToken: parsedInput.data.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      auth.error!,
      GetInteractionStateOutputSchema
    );
  }

  try {
    const { page } = await ctx.getPage(webUrl);
    const rawState = await page.evaluate(() => {
      const qa = (window as unknown as {
        __DALAT_QA__?: { getInteractionState?: () => Record<string, unknown> };
      }).__DALAT_QA__;
      if (!qa || typeof qa.getInteractionState !== 'function') return null;
      return qa.getInteractionState();
    });

    if (!rawState) {
      return buildErrorEnvelope(
        toolName,
        auth.effectiveTier,
        {
          code: 'DATA_SOURCE_UNAVAILABLE',
          message: 'window.__DALAT_QA__.getInteractionState is unavailable on the target web client.',
        },
        GetInteractionStateOutputSchema,
        ['window.__DALAT_QA__.getInteractionState']
      );
    }

    return buildSuccessEnvelope(
      toolName,
      auth.effectiveTier,
      rawState as unknown as GetInteractionStateOutput,
      GetInteractionStateOutputSchema
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      { code: 'BROWSER_UNAVAILABLE', message: `Failed to read interaction state: ${msg}` },
      GetInteractionStateOutputSchema
    );
  }
}

// =============================================================================
// 7. get_multiplayer_rooms
// =============================================================================

export async function executeGetMultiplayerRooms(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetMultiplayerRoomsOutput>> {
  const toolName = 'get_multiplayer_rooms';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    GetMultiplayerRoomsOutputSchema
  );
  if (escErr) return escErr;

  const parsedInput = GetMultiplayerRoomsInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetMultiplayerRoomsOutputSchema
    );
  }

  const serverUrl = (parsedInput.data.serverUrl || ctx.defaultServerUrl).replace(/\/$/, '');
  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [serverUrl],
      providedAuthToken: parsedInput.data.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      auth.error!,
      GetMultiplayerRoomsOutputSchema
    );
  }

  const [healthRes, channelsRes] = await Promise.all([
    fetchJsonWithTimeout<{
      ok?: boolean;
      uptimeSec?: number;
      roomCount?: number;
      totalPlayers?: number;
    }>(ctx.fetchFn, `${serverUrl}/health`),
    fetchJsonWithTimeout<
      Array<{
        roomId: string;
        roomCode: string;
        channelName: string;
        playerCount: number;
        softCap: number;
        hardCap: number;
      }>
    >(ctx.fetchFn, `${serverUrl}/api/channels`),
  ]);

  if (!healthRes.ok && !channelsRes.ok) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      {
        code: 'DATA_SOURCE_UNAVAILABLE',
        message: `Colyseus server at '${serverUrl}' is unreachable (/health and /api/channels failed).`,
      },
      GetMultiplayerRoomsOutputSchema,
      ['server.health', 'server.channels']
    );
  }

  const rooms = Array.isArray(channelsRes.data) ? channelsRes.data : [];
  const totalPlayers =
    rooms.length > 0
      ? rooms.reduce((sum, r) => sum + (Number(r.playerCount) || 0), 0)
      : Number(healthRes.data?.totalPlayers ?? 0);

  // Check if an active browser page can provide polaroidCount; otherwise explicitly report worldMemory as unavailable
  const unavailableFields: string[] = [];
  let worldMemory: GetMultiplayerRoomsOutput['worldMemory'] = null;
  const openBrowser = ctx.getActivePageIfOpen();
  if (openBrowser) {
    try {
      const ux = await openBrowser.page.evaluate(() => {
        const qa = (window as unknown as { __DALAT_QA__?: { getUXMetrics?: () => Record<string, unknown> } }).__DALAT_QA__;
        return qa?.getUXMetrics ? qa.getUXMetrics() : null;
      });
      if (ux && typeof ux.polaroidCount === 'number') {
        worldMemory = {
          polaroidCount: ux.polaroidCount,
          windChimeCount: null,
        };
        unavailableFields.push('worldMemory.windChimeCount');
      } else {
        unavailableFields.push('worldMemory.polaroidCount', 'worldMemory.windChimeCount');
      }
    } catch {
      unavailableFields.push('worldMemory.polaroidCount', 'worldMemory.windChimeCount');
    }
  } else {
    unavailableFields.push('worldMemory');
  }

  return buildSuccessEnvelope(
    toolName,
    auth.effectiveTier,
    {
      serverUrl,
      serverReachable: true,
      serverUptimeSec:
        typeof healthRes.data?.uptimeSec === 'number' ? healthRes.data.uptimeSec : null,
      activeRoomCount: rooms.length,
      totalPlayers,
      rooms,
      worldMemory,
    },
    GetMultiplayerRoomsOutputSchema,
    unavailableFields
  );
}

// =============================================================================
// 8. get_network_metrics
// =============================================================================

export async function executeGetNetworkMetrics(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<GetNetworkMetricsOutput>> {
  const toolName = 'get_network_metrics';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    GetNetworkMetricsOutputSchema
  );
  if (escErr) return escErr;

  const parsedInput = GetNetworkMetricsInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      GetNetworkMetricsOutputSchema
    );
  }

  const webUrl = parsedInput.data.webUrl || ctx.defaultWebUrl;
  const serverUrl = (parsedInput.data.serverUrl || ctx.defaultServerUrl).replace(/\/$/, '');

  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'read_only',
      isMutating: false,
      targetUrls: [webUrl, serverUrl],
      providedAuthToken: parsedInput.data.authToken,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      auth.error!,
      GetNetworkMetricsOutputSchema
    );
  }

  const unavailableFields: string[] = [
    // Explicitly report unimplemented bandwidth & rubber-band counters as unavailable rather than fabricating values
    'clientNetwork.inboundBytesPerSec',
    'clientNetwork.outboundBytesPerSec',
    'clientNetwork.poseCorrectionsReceived',
  ];

  const healthProbe = await fetchJsonWithTimeout(ctx.fetchFn, `${serverUrl}/health`);
  if (!healthProbe.ok) {
    unavailableFields.push('serverProbe.httpProbeLatencyMs');
  }

  let clientNetwork: GetNetworkMetricsOutput['clientNetwork'] = null;
  if (parsedInput.data.inspectBrowser) {
    try {
      const { page } = await ctx.getPage(webUrl);
      const rawNet = await page.evaluate(() => {
        const qa = (window as unknown as {
          __DALAT_QA__?: { getNetworkStats?: () => Record<string, unknown> };
        }).__DALAT_QA__;
        if (!qa || typeof qa.getNetworkStats !== 'function') return null;
        return qa.getNetworkStats();
      });

      if (rawNet) {
        clientNetwork = {
          connected: Boolean(rawNet.connected),
          connecting: Boolean(rawNet.connecting),
          roomCode: rawNet.roomCode ? String(rawNet.roomCode) : null,
          channelName: rawNet.channelName ? String(rawNet.channelName) : null,
          roomId: rawNet.roomId ? String(rawNet.roomId) : null,
          localSessionId: rawNet.localSessionId ? String(rawNet.localSessionId) : null,
          rttMs: typeof rawNet.rttMs === 'number' ? rawNet.rttMs : null,
          nearPeerCount: Number(rawNet.peerCount ?? 0),
          farBeaconCount: Number(rawNet.farBeaconCount ?? 0),
          inboundBytesPerSec: null,
          outboundBytesPerSec: null,
          poseCorrectionsReceived: null,
        };
      } else {
        unavailableFields.push('clientNetwork');
      }
    } catch {
      unavailableFields.push('clientNetwork');
    }
  } else {
    unavailableFields.push('clientNetwork');
  }

  return buildSuccessEnvelope(
    toolName,
    auth.effectiveTier,
    {
      clientNetwork,
      serverProbe: {
        url: serverUrl,
        reachable: healthProbe.ok,
        httpProbeLatencyMs: healthProbe.ok ? healthProbe.latencyMs : null,
      },
    },
    GetNetworkMetricsOutputSchema,
    unavailableFields
  );
}

// =============================================================================
// 9. run_game_scenario
// =============================================================================

export async function executeRunGameScenario(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<RunGameScenarioOutput>> {
  const toolName = 'run_game_scenario';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    RunGameScenarioOutputSchema
  );
  if (escErr) return escErr;

  const parsedInput = RunGameScenarioInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      RunGameScenarioOutputSchema
    );
  }

  const webUrl = parsedInput.data.webUrl || ctx.defaultWebUrl;
  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: 'test_execution',
      isMutating: true,
      targetUrls: [webUrl],
      providedAuthToken: parsedInput.data.authToken,
      rawInput,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      auth.error!,
      RunGameScenarioOutputSchema
    );
  }

  const startMs = performance.now();
  const scenario = parsedInput.data.scenario;
  const assertions: RunGameScenarioOutput['assertions'] = [];

  function recordAssertion(name: string, passed: boolean, expected: string, actual: string) {
    assertions.push({ name, passed, expected, actual });
  }

  try {
    const { page, diagnostics } = await ctx.getPage(webUrl);
    const errBaselineConsole = diagnostics.consoleErrors.length;
    const errBaselinePage = diagnostics.pageErrors.length;

    // Ensure world entered before running scenario
    await page.evaluate(() => {
      const qa = (window as unknown as { __DALAT_QA__?: { triggerInteraction: (a: string) => void } }).__DALAT_QA__;
      qa?.triggerInteraction('enter_world');
    });
    await page.waitForTimeout(400);

    if (scenario === 'smoke_status_and_world_entry') {
      const snap = await page.evaluate(() => (window as any).__DALAT_QA__.getSceneSnapshot());
      recordAssertion(
        'World Entered & Scene Ready',
        Boolean(snap.hasEnteredWorld && snap.sceneReady),
        'hasEnteredWorld=true, sceneReady=true',
        `hasEnteredWorld=${snap.hasEnteredWorld}, sceneReady=${snap.sceneReady}`
      );
      recordAssertion(
        'BVH World Collider Ready',
        Boolean(snap.bvhReady),
        'bvhReady=true',
        `bvhReady=${snap.bvhReady}`
      );
    } else if (scenario === 'landmark_teleport_and_collision_audit') {
      const colReport = await page.evaluate(() => {
        const qa = (window as any).__DALAT_QA__;
        qa.teleportPlayer({ landmarkId: 'cau-go-san-may' });
        return qa.inspectCollision({ sampleStep: 6 });
      });
      recordAssertion(
        'BVH Collision Audit across Landmarks & Trails',
        Boolean(colReport.pass && colReport.holesCount === 0),
        'pass=true, holesCount=0',
        `pass=${colReport.pass}, holesCount=${colReport.holesCount}, steepestDeg=${colReport.steepestTrailDeg}`
      );
    } else if (scenario === 'scooter_summon_drive_and_dismount') {
      const scooterResult = await page.evaluate(async () => {
        const qa = (window as any).__DALAT_QA__;
        qa.teleportPlayer({ position: [-45, 134.2, 45] });
        await new Promise((r) => setTimeout(r, 150));
        qa.triggerInteraction('summon_scooter');
        await new Promise((r) => setTimeout(r, 450));
        const mounted = qa.getPlayerState();
        qa.triggerInteraction('dismount_scooter');
        await new Promise((r) => setTimeout(r, 350));
        const dismounted = qa.getPlayerState();
        return {
          mountedRole: mounted.localVehicleRole,
          mountedId: mounted.localVehicleId,
          dismountedRole: dismounted.localVehicleRole,
        };
      });
      recordAssertion(
        'Scooter Summon & Mount as Driver on Open Road',
        scooterResult.mountedRole === 'driver' && Boolean(scooterResult.mountedId),
        'mountedRole=driver',
        `mountedRole=${scooterResult.mountedRole}, id=${scooterResult.mountedId}`
      );
      recordAssertion(
        'Scooter Clean Dismount',
        scooterResult.dismountedRole === 'none',
        'dismountedRole=none',
        `dismountedRole=${scooterResult.dismountedRole}`
      );
    } else if (scenario === 'cozy_activities_loop') {
      const actResult = await page.evaluate(async () => {
        const qa = (window as any).__DALAT_QA__;
        qa.triggerInteraction('brew_coffee');
        const afterCoffee = qa.getPlayerState();
        qa.triggerInteraction('sit_bench');
        await new Promise((r) => setTimeout(r, 250));
        const afterSit = qa.getPlayerState();
        qa.triggerInteraction('stand_up');
        await new Promise((r) => setTimeout(r, 200));
        const afterStand = qa.getPlayerState();
        return {
          heldItem: afterCoffee.heldItem,
          warmthSec: afterCoffee.warmthRemainingSec,
          seatedId: afterSit.seatedBenchId,
          afterStandSeatedId: afterStand.seatedBenchId,
        };
      });
      recordAssertion(
        'Phin Coffee Brew & Warmth Buff',
        actResult.heldItem === 'phin_coffee' && actResult.warmthSec > 0,
        'heldItem=phin_coffee, warmthSec > 0',
        `heldItem=${actResult.heldItem}, warmthSec=${actResult.warmthSec}`
      );
      recordAssertion(
        'Shared Bench Sit & Stand Up',
        Boolean(actResult.seatedId) && actResult.afterStandSeatedId === null,
        'seatedId!=null then null',
        `seatedId=${actResult.seatedId}, afterStand=${actResult.afterStandSeatedId}`
      );
    } else if (scenario === 'mobile_two_finger_multitouch') {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => {
        (window as any).__DALAT_QA__.triggerInteraction('set_quality', { tier: 'mobile' });
        (window as any).__DALAT_QA__.teleportPlayer({ position: [-42, 134.5, 42] });
      });
      await page.waitForTimeout(300);

      const touchResult = await page.evaluate(async () => {
        const canvas = document.querySelector('canvas')!;
        const qa = (window as any).__DALAT_QA__;
        const mkTouch = (id: number, x: number, y: number) =>
          new Touch({ identifier: id, target: canvas, clientX: x, clientY: y, pageX: x, pageY: y });

        const s0 = qa.getPlayerState();
        const t1 = mkTouch(101, 85, 680);
        const t2 = mkTouch(202, 280, 420);
        window.dispatchEvent(
          new TouchEvent('touchstart', {
            cancelable: true,
            bubbles: true,
            touches: [t1, t2],
            targetTouches: [t1, t2],
            changedTouches: [t1, t2],
          })
        );
        for (let step = 1; step <= 14; step++) {
          const t1M = mkTouch(101, 85 + step * 1.5, 680 - step * 3.5);
          const t2M = mkTouch(202, 280 + step * 4.5, 420 - step * 1.0);
          window.dispatchEvent(
            new TouchEvent('touchmove', {
              cancelable: true,
              bubbles: true,
              touches: [t1M, t2M],
              targetTouches: [t1M, t2M],
              changedTouches: [t1M, t2M],
            })
          );
          await new Promise((r) => setTimeout(r, 35));
        }
        const s1 = qa.getPlayerState();
        window.dispatchEvent(
          new TouchEvent('touchend', {
            cancelable: true,
            bubbles: true,
            touches: [],
            targetTouches: [],
            changedTouches: [t1, t2],
          })
        );
        return {
          moved: Math.hypot(Number(s1.x) - Number(s0.x), Number(s1.z) - Number(s0.z)),
          yawDelta: Math.abs(Number(s1.cameraYaw) - Number(s0.cameraYaw)),
        };
      });

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => {
        (window as any).__DALAT_QA__.triggerInteraction('set_quality', { tier: 'high' });
      });

      recordAssertion(
        'Mobile Simultaneous 2-Finger Movement & Camera Rotation',
        touchResult.moved > 0.8 && touchResult.yawDelta > 0.1,
        'moved > 0.8m && yawDelta > 0.1 rad',
        `moved=${touchResult.moved.toFixed(2)}m, yawDelta=${touchResult.yawDelta.toFixed(3)} rad`
      );
    } else if (scenario === 'benchmark_fixed_dawn_bridge') {
      // Standardized Repeatable Benchmark: Fixed 1280x720, fixed 'medium' tier, fixed landmark & atmosphere, 500ms warm-up
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => {
        const qa = (window as any).__DALAT_QA__;
        qa.triggerInteraction('dismount_scooter');
        qa.triggerInteraction('stand_up');
        qa.triggerInteraction('set_quality', { tier: 'medium' });
        qa.teleportPlayer({ landmarkId: 'cau-go-san-may' });
        qa.setWorldAtmosphere(5.75, 'golden_cloud_sea');
      });
      // Mandatory 500ms warm-up window for shader & BVH stabilization
      await page.waitForTimeout(500);

      const benchResult = await page.evaluate(async () => {
        const qa = (window as any).__DALAT_QA__;
        const pass1 = await qa.measureFps(700);
        const pass2 = await qa.measureFps(700);
        return { pass1, pass2 };
      });

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => {
        (window as any).__DALAT_QA__.triggerInteraction('set_quality', { tier: 'high' });
      });

      const p1 = benchResult.pass1;
      const p2 = benchResult.pass2;
      const geomRepeatable =
        Number(p1.geometries) > 0 && Number(p1.geometries) === Number(p2.geometries);
      const drawCallsDiff = Math.abs(Number(p1.drawCalls) - Number(p2.drawCalls));

      recordAssertion(
        'Benchmark Fixed State & Warm-Up Sample Collection',
        Number(p1.samples) >= 8 &&
          Number(p2.samples) >= 8 &&
          Number(p1.fpsAvg) > 10 &&
          Number(p2.fpsAvg) > 10,
        'samples >= 8 & fpsAvg > 10 on both passes',
        `pass1(samples=${p1.samples}, fpsAvg=${p1.fpsAvg}, p95Ms=${p1.frameTimeMsP95}), pass2(samples=${p2.samples}, fpsAvg=${p2.fpsAvg}, p95Ms=${p2.frameTimeMsP95})`
      );
      recordAssertion(
        'Benchmark Scene Geometry & Draw-Call Repeatability',
        geomRepeatable && drawCallsDiff <= 5,
        'geometries identical & drawCalls diff <= 5 across consecutive passes',
        `geometries=${p1.geometries}/${p2.geometries}, drawCalls=${p1.drawCalls}/${p2.drawCalls}`
      );
    }

    const newConsoleErrors = diagnostics.consoleErrors.slice(errBaselineConsole);
    const newPageErrors = diagnostics.pageErrors.slice(errBaselinePage);
    recordAssertion(
      'Zero New Console/Page Errors During Scenario',
      newConsoleErrors.length === 0 && newPageErrors.length === 0,
      '0 errors',
      `console=${newConsoleErrors.length}, page=${newPageErrors.length}`
    );

    const allPassed = assertions.every((a) => a.passed);
    const output: RunGameScenarioOutput = {
      scenario,
      passed: allPassed,
      durationMs: Math.round(performance.now() - startMs),
      assertions,
      consoleErrorCount: newConsoleErrors.length,
      pageErrorCount: newPageErrors.length,
      errors: [...newConsoleErrors, ...newPageErrors],
    };

    return buildSuccessEnvelope(toolName, auth.effectiveTier, output, RunGameScenarioOutputSchema);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      { code: 'SCENARIO_FAILED', message: `Scenario '${scenario}' failed: ${msg}` },
      RunGameScenarioOutputSchema
    );
  }
}

// =============================================================================
// 10. capture_game_snapshot
// =============================================================================

export async function executeCaptureGameSnapshot(
  rawInput: unknown,
  ctx: OpsRuntimeContext
): Promise<ToolResultEnvelope<CaptureGameSnapshotOutput>> {
  const toolName = 'capture_game_snapshot';
  const tier = resolveConfiguredPermissionTier(ctx.env);
  const escErr = checkInputPrivilegeEscalation(
    toolName,
    rawInput,
    tier,
    CaptureGameSnapshotOutputSchema
  );
  if (escErr) return escErr;

  // Validate raw label early against path traversal before schema default
  if (
    rawInput &&
    typeof rawInput === 'object' &&
    'label' in (rawInput as Record<string, unknown>)
  ) {
    const pathPrepEarly = prepareSafeSnapshotPaths(
      ctx.screenshotDir,
      (rawInput as Record<string, unknown>).label
    );
    if (!pathPrepEarly.ok) {
      return buildErrorEnvelope(
        toolName,
        tier,
        pathPrepEarly.error!,
        CaptureGameSnapshotOutputSchema
      );
    }
  }

  const parsedInput = CaptureGameSnapshotInputSchema.safeParse(rawInput ?? {});
  if (!parsedInput.success) {
    return buildErrorEnvelope(
      toolName,
      tier,
      { code: 'INVALID_INPUT', message: parsedInput.error.message },
      CaptureGameSnapshotOutputSchema
    );
  }

  const input = parsedInput.data;
  const webUrl = input.webUrl || ctx.defaultWebUrl;
  const requestsStateMutation = Boolean(input.teleportTo || input.atmosphere || input.viewport);

  const auth = authorizeMcpToolCall(
    {
      toolName,
      minimumTier: requestsStateMutation ? 'test_execution' : 'read_only',
      isMutating: requestsStateMutation,
      targetUrls: [webUrl],
      providedAuthToken: input.authToken,
      rawInput,
    },
    ctx.env
  );
  if (!auth.allowed) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      auth.error!,
      CaptureGameSnapshotOutputSchema
    );
  }

  const pathPrep = prepareSafeSnapshotPaths(ctx.screenshotDir, input.label, {
    allowCollisionSuffix: true,
  });
  if (!pathPrep.ok || !pathPrep.pngPath || !pathPrep.jsonPath || !pathPrep.finalLabel) {
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      pathPrep.error || { code: 'INVALID_INPUT', message: 'Failed to prepare safe snapshot paths.' },
      CaptureGameSnapshotOutputSchema
    );
  }

  try {
    const { page } = await ctx.getPage(webUrl);

    if (input.viewport) {
      await page.setViewportSize({ width: input.viewport.width, height: input.viewport.height });
    }
    if (input.teleportTo) {
      await page.evaluate((tp) => {
        (window as any).__DALAT_QA__?.teleportPlayer(tp);
      }, input.teleportTo);
    }
    if (input.atmosphere) {
      await page.evaluate((atmo) => {
        (window as any).__DALAT_QA__?.setWorldAtmosphere(
          atmo.gameHour ?? null,
          atmo.weather ?? null
        );
      }, input.atmosphere);
    }

    await page.waitForTimeout(300);

    const pngBuffer = await page.screenshot({ type: 'png' });

    const sidecarData = await page.evaluate(() => {
      const qa = (window as any).__DALAT_QA__;
      const player = qa?.getPlayerState ? qa.getPlayerState() : { x: 0, y: 0, z: 0 };
      const scene = qa?.getSceneSnapshot
        ? qa.getSceneSnapshot()
        : qa?.inspectScene
          ? qa.inspectScene()
          : { fps: 0, drawCalls: 0 };
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        player,
        scene,
      };
    });

    const writeRes = validateAndWriteSnapshotFiles({
      pngBuffer: new Uint8Array(pngBuffer),
      sidecarObject: sidecarData,
      pngPath: pathPrep.pngPath,
      jsonPath: pathPrep.jsonPath,
      environment: auth.targetEnvironment,
      permissionTier: auth.effectiveTier,
      targetWebUrl: webUrl,
    });

    if (!writeRes.ok || !writeRes.metadata) {
      return buildErrorEnvelope(
        toolName,
        auth.effectiveTier,
        writeRes.error!,
        CaptureGameSnapshotOutputSchema
      );
    }

    const output: CaptureGameSnapshotOutput = {
      label: pathPrep.finalLabel,
      imagePath: pathPrep.pngPath,
      sidecarJsonPath: pathPrep.jsonPath,
      viewport: sidecarData.viewport,
      mutatedStateBeforeCapture: requestsStateMutation,
      playerPosition: {
        x: Number(sidecarData.player.x ?? 0),
        y: Number(sidecarData.player.y ?? 0),
        z: Number(sidecarData.player.z ?? 0),
      },
      fpsAtCapture: Number(sidecarData.scene.fps ?? 0),
      drawCallsAtCapture: Number(sidecarData.scene.drawCalls ?? 0),
      metadata: writeRes.metadata,
    };

    return buildSuccessEnvelope(
      toolName,
      auth.effectiveTier,
      output,
      CaptureGameSnapshotOutputSchema
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return buildErrorEnvelope(
      toolName,
      auth.effectiveTier,
      { code: 'BROWSER_UNAVAILABLE', message: `Failed to capture game snapshot: ${msg}` },
      CaptureGameSnapshotOutputSchema
    );
  }
}
