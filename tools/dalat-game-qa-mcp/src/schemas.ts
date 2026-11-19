import { z } from 'zod';

// =============================================================================
// PERMISSION TIERS & RESPONSE ENVELOPE SCHEMAS
// =============================================================================

export const PermissionTierSchema = z.enum([
  'read_only',
  'test_execution',
  'staging_write',
  'production_write',
]);
export type PermissionTier = z.infer<typeof PermissionTierSchema>;

export const ToolErrorObjectSchema = z.object({
  code: z.enum([
    'PERMISSION_DENIED',
    'PRODUCTION_WRITE_DISABLED',
    'AUTH_TOKEN_INVALID',
    'INVALID_INPUT',
    'DATA_SOURCE_UNAVAILABLE',
    'BROWSER_UNAVAILABLE',
    'SCENARIO_FAILED',
    'INTERNAL_ERROR',
  ]),
  message: z.string(),
});
export type ToolErrorObject = z.infer<typeof ToolErrorObjectSchema>;

export function createEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    ok: z.boolean(),
    tool: z.string(),
    permissionTier: PermissionTierSchema,
    timestamp: z.string(),
    unavailableFields: z.array(z.string()),
    data: dataSchema.nullable(),
    error: ToolErrorObjectSchema.nullable(),
  });
}

// =============================================================================
// 1. get_game_status
// =============================================================================

export const GetGameStatusInputSchema = z
  .object({
    webUrl: z.string().url().optional(),
    serverUrl: z.string().url().optional(),
    inspectBrowser: z.boolean().default(true),
    authToken: z.string().optional(),
  })
  .strict();
export type GetGameStatusInput = z.infer<typeof GetGameStatusInputSchema>;

export const GetGameStatusOutputSchema = z.object({
  server: z.object({
    url: z.string(),
    reachable: z.boolean(),
    service: z.string().nullable(),
    uptimeSec: z.number().nullable(),
    roomCount: z.number().nullable(),
    totalPlayers: z.number().nullable(),
    serverEpochMs: z.number().nullable(),
  }),
  webClient: z.object({
    url: z.string(),
    inspected: z.boolean(),
    reachable: z.boolean().nullable(),
    qaBridgeAvailable: z.boolean().nullable(),
    hasEnteredWorld: z.boolean().nullable(),
    sceneReady: z.boolean().nullable(),
    connectedToServer: z.boolean().nullable(),
    channelName: z.string().nullable(),
    consoleErrorCount: z.number().nullable(),
    pageErrorCount: z.number().nullable(),
    recentErrors: z.array(z.string()),
  }),
});
export type GetGameStatusOutput = z.infer<typeof GetGameStatusOutputSchema>;

// =============================================================================
// 2. get_scene_snapshot
// =============================================================================

export const GetSceneSnapshotInputSchema = z
  .object({
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type GetSceneSnapshotInput = z.infer<typeof GetSceneSnapshotInputSchema>;

export const GetSceneSnapshotOutputSchema = z.object({
  hasEnteredWorld: z.boolean(),
  sceneReady: z.boolean(),
  bvhReady: z.boolean(),
  qualityTier: z.string(),
  fps: z.number(),
  frameTimeMs: z.number(),
  drawCalls: z.number(),
  triangles: z.number(),
  geometries: z.number(),
  textures: z.number(),
  estimatedVramMB: z.number(),
  atmosphere: z.object({
    gameHour: z.number(),
    timeLabel: z.string(),
    phaseTitle: z.string(),
    weather: z.string(),
    weatherLabel: z.string(),
    temperatureC: z.number(),
    greenhouseGlow: z.number(),
  }),
  landmarks: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      x: z.number(),
      y: z.number(),
      z: z.number(),
      distanceMeters: z.number(),
      discovered: z.boolean(),
    })
  ),
});
export type GetSceneSnapshotOutput = z.infer<typeof GetSceneSnapshotOutputSchema>;

// =============================================================================
// 3. get_player_state
// =============================================================================

export const GetPlayerStateInputSchema = z
  .object({
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type GetPlayerStateInput = z.infer<typeof GetPlayerStateInputSchema>;

export const GetPlayerStateOutputSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  altitudeASL: z.number(),
  yaw: z.number(),
  cameraYaw: z.number(),
  cameraPitch: z.number(),
  surfaceType: z.string(),
  moving: z.boolean(),
  running: z.boolean(),
  grounded: z.boolean(),
  photoModeActive: z.boolean(),
  warmthRemainingSec: z.number(),
  heldItem: z.string().nullable(),
  activeEmote: z.string().nullable(),
  seatedBenchId: z.string().nullable(),
  vehicle: z.object({
    localVehicleId: z.string().nullable(),
    localVehicleRole: z.string(),
    scooterSpeedKmh: z.number(),
    scooterGear: z.number(),
    scooterPitchRad: z.number(),
    scooterBankRad: z.number(),
    scooterAirborne: z.boolean(),
    scooterDrifting: z.boolean(),
  }),
  discoveredLandmarks: z.array(z.string()),
});
export type GetPlayerStateOutput = z.infer<typeof GetPlayerStateOutputSchema>;

// =============================================================================
// 4. get_performance_metrics
// =============================================================================

export const GetPerformanceMetricsInputSchema = z
  .object({
    sampleWindowMs: z.number().int().min(200).max(10_000).default(1000),
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type GetPerformanceMetricsInput = z.infer<typeof GetPerformanceMetricsInputSchema>;

export const GetPerformanceMetricsOutputSchema = z.object({
  sampleWindowMs: z.number(),
  samples: z.number(),
  fpsAvg: z.number(),
  fpsP95: z.number(),
  fpsMin: z.number(),
  frameTimeMsP95: z.number(),
  frameJankCount: z.number().nullable(),
  qualityTier: z.string(),
  renderer: z.object({
    drawCalls: z.number(),
    triangles: z.number(),
    geometries: z.number(),
    textures: z.number(),
    estimatedVramMB: z.number(),
  }),
  memory: z.object({
    jsHeapUsedMB: z.number().nullable(),
  }),
});
export type GetPerformanceMetricsOutput = z.infer<typeof GetPerformanceMetricsOutputSchema>;

// =============================================================================
// 5. get_asset_report
// =============================================================================

export const GetAssetReportInputSchema = z
  .object({
    checkRuntimeLoadTimings: z.boolean().default(false),
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type GetAssetReportInput = z.infer<typeof GetAssetReportInputSchema>;

export const AssetItemReportSchema = z.object({
  relativePath: z.string(),
  sizeBytes: z.number(),
  sizeKB: z.number(),
  meshCount: z.number(),
  vertexCount: z.number(),
  triangleCount: z.number(),
  textureCount: z.number(),
  meshoptCompressed: z.boolean(),
  dracoCompressed: z.boolean(),
  loadDurationMs: z.number().nullable(),
  budgetStatus: z.enum(['ok', 'warning', 'over_budget']),
});

export const GetAssetReportOutputSchema = z.object({
  modelsDirectory: z.string(),
  totalGlbCount: z.number(),
  totalSizeBytes: z.number(),
  totalSizeKB: z.number(),
  totalTriangles: z.number(),
  withinTotalBudget: z.boolean(),
  totalBudgetLimitBytes: z.number(),
  assets: z.array(AssetItemReportSchema),
});
export type GetAssetReportOutput = z.infer<typeof GetAssetReportOutputSchema>;

// =============================================================================
// 6. get_interaction_state
// =============================================================================

export const GetInteractionStateInputSchema = z
  .object({
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type GetInteractionStateInput = z.infer<typeof GetInteractionStateInputSchema>;

export const GetInteractionStateOutputSchema = z.object({
  hasEnteredWorld: z.boolean(),
  activeModal: z.string(),
  photoModeActive: z.boolean(),
  chatDrawerOpen: z.boolean(),
  seatedBenchId: z.string().nullable(),
  localVehicleId: z.string().nullable(),
  localVehicleRole: z.string(),
  heldItem: z.string().nullable(),
  activeEmote: z.string().nullable(),
  nearbyPrompt: z.record(z.unknown()).nullable(),
  nearbyPeer: z.record(z.unknown()).nullable(),
  incomingRideInvite: z.record(z.unknown()).nullable(),
  occupiedBenches: z.record(z.string()),
  scooters: z.array(
    z.object({
      scooterId: z.string(),
      kind: z.string(),
      plateLabel: z.string(),
      paintId: z.string(),
      driverSessionId: z.string(),
      passengerSessionId: z.string(),
      passengerPose: z.string(),
      headlightOn: z.boolean(),
      parkedX: z.number(),
      parkedY: z.number(),
      parkedZ: z.number(),
      distanceMeters: z.number(),
    })
  ),
});
export type GetInteractionStateOutput = z.infer<typeof GetInteractionStateOutputSchema>;

// =============================================================================
// 7. get_multiplayer_rooms
// =============================================================================

export const GetMultiplayerRoomsInputSchema = z
  .object({
    serverUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type GetMultiplayerRoomsInput = z.infer<typeof GetMultiplayerRoomsInputSchema>;

export const GetMultiplayerRoomsOutputSchema = z.object({
  serverUrl: z.string(),
  serverReachable: z.boolean(),
  serverUptimeSec: z.number().nullable(),
  activeRoomCount: z.number(),
  totalPlayers: z.number(),
  rooms: z.array(
    z.object({
      roomId: z.string(),
      roomCode: z.string(),
      channelName: z.string(),
      playerCount: z.number(),
      softCap: z.number(),
      hardCap: z.number(),
    })
  ),
  worldMemory: z
    .object({
      polaroidCount: z.number().nullable(),
      windChimeCount: z.number().nullable(),
    })
    .nullable(),
});
export type GetMultiplayerRoomsOutput = z.infer<typeof GetMultiplayerRoomsOutputSchema>;

// =============================================================================
// 8. get_network_metrics
// =============================================================================

export const GetNetworkMetricsInputSchema = z
  .object({
    webUrl: z.string().url().optional(),
    serverUrl: z.string().url().optional(),
    inspectBrowser: z.boolean().default(true),
    authToken: z.string().optional(),
  })
  .strict();
export type GetNetworkMetricsInput = z.infer<typeof GetNetworkMetricsInputSchema>;

export const GetNetworkMetricsOutputSchema = z.object({
  clientNetwork: z
    .object({
      connected: z.boolean(),
      connecting: z.boolean(),
      roomCode: z.string().nullable(),
      channelName: z.string().nullable(),
      roomId: z.string().nullable(),
      localSessionId: z.string().nullable(),
      rttMs: z.number().nullable(),
      nearPeerCount: z.number(),
      farBeaconCount: z.number(),
      inboundBytesPerSec: z.number().nullable(),
      outboundBytesPerSec: z.number().nullable(),
      poseCorrectionsReceived: z.number().nullable(),
    })
    .nullable(),
  serverProbe: z.object({
    url: z.string(),
    reachable: z.boolean(),
    httpProbeLatencyMs: z.number().nullable(),
  }),
});
export type GetNetworkMetricsOutput = z.infer<typeof GetNetworkMetricsOutputSchema>;

// =============================================================================
// 9. run_game_scenario
// =============================================================================

export const ScenarioIdSchema = z.enum([
  'smoke_status_and_world_entry',
  'landmark_teleport_and_collision_audit',
  'scooter_summon_drive_and_dismount',
  'cozy_activities_loop',
  'mobile_two_finger_multitouch',
  'benchmark_fixed_dawn_bridge',
]);
export type ScenarioId = z.infer<typeof ScenarioIdSchema>;

export const RunGameScenarioInputSchema = z
  .object({
    scenario: ScenarioIdSchema,
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type RunGameScenarioInput = z.infer<typeof RunGameScenarioInputSchema>;

export const RunGameScenarioOutputSchema = z.object({
  scenario: ScenarioIdSchema,
  passed: z.boolean(),
  durationMs: z.number(),
  assertions: z.array(
    z.object({
      name: z.string(),
      passed: z.boolean(),
      expected: z.string(),
      actual: z.string(),
    })
  ),
  consoleErrorCount: z.number(),
  pageErrorCount: z.number(),
  errors: z.array(z.string()),
});
export type RunGameScenarioOutput = z.infer<typeof RunGameScenarioOutputSchema>;

// =============================================================================
// 10. capture_game_snapshot
// =============================================================================

export const CaptureGameSnapshotInputSchema = z
  .object({
    label: z
      .string()
      .regex(
        /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/,
        'label must be 1-64 chars, start with alphanumeric, and contain only [a-zA-Z0-9_-]'
      )
      .default('snapshot'),
    viewport: z
      .object({
        width: z.number().int().min(320).max(2560),
        height: z.number().int().min(480).max(1600),
      })
      .strict()
      .optional(),
    teleportTo: z
      .object({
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
      })
      .strict()
      .optional(),
    atmosphere: z
      .object({
        gameHour: z.number().min(0).max(24).nullable().optional(),
        weather: z
          .enum([
            'golden_cloud_sea',
            'morning_mist_boil',
            'clear_highland_sun',
            'cloudy_breeze',
            'deep_evening_fog',
            'light_drizzle',
          ])
          .nullable()
          .optional(),
      })
      .strict()
      .optional(),
    webUrl: z.string().url().optional(),
    authToken: z.string().optional(),
  })
  .strict();
export type CaptureGameSnapshotInput = z.infer<typeof CaptureGameSnapshotInputSchema>;

export const CaptureGameSnapshotOutputSchema = z.object({
  label: z.string(),
  imagePath: z.string(),
  sidecarJsonPath: z.string(),
  viewport: z.object({
    width: z.number(),
    height: z.number(),
  }),
  mutatedStateBeforeCapture: z.boolean(),
  playerPosition: z.object({
    x: z.number(),
    y: z.number(),
    z: z.number(),
  }),
  fpsAtCapture: z.number(),
  drawCallsAtCapture: z.number(),
  metadata: z.object({
    environment: z.enum(['local', 'staging', 'production']),
    capturedAtIso: z.string(),
    permissionTier: PermissionTierSchema,
    targetWebUrl: z.string(),
    imageSizeBytes: z.number(),
    sha256: z.string(),
  }),
});
export type CaptureGameSnapshotOutput = z.infer<typeof CaptureGameSnapshotOutputSchema>;
