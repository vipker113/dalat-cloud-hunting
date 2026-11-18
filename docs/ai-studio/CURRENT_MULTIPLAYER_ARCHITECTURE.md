# CURRENT MULTIPLAYER ARCHITECTURE
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Type:** Section 5 Current Multiplayer Architecture Baseline  
**Canonical Detailed Reference:** [03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md)

---

## 1. Hybrid Colyseus + Binary Wire Architecture

```mermaid
sequenceDiagram
    participant C1 as Client A (Driver/Hiker)
    participant S as CloudHuntingRoom (:2567)
    participant C2 as Client B (Peer / Passenger)

    C1->>S: WS Join ("cloud_hunting", {displayName, avatarId, channel})
    S-->>C1: Colyseus Schema Patch (Players, Scooters, Benches, Clock)
    S-->>C1: "world_memory_init" (24 Polaroids, 30 Wind Chimes)
    loop Every 83ms (12 Hz Client Send)
        C1->>S: Binary OP_CLIENT_MOVE (0x01, 11 bytes)
        Note over S: Wall-Clock Token Bucket Check<br/>(9.5m/s foot / 26.5m/s scooter, 24m slack)
    end
    loop Every 83ms (12 Hz Server AOI Broadcast)
        S->>C2: Binary OP_SERVER_SNAPSHOT (0x02)<br/>Near (<58m, 12B Hermite) + Far (58..240m, 8B Beacon)
        Note over C2: PeerCrowdRenderer.tsx<br/>Evaluates Hermite Spline at NOW - 120ms
    end
```

### Key Architectural Facts
1. **Room Management ([CloudHuntingRoom.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/CloudHuntingRoom.ts))**:
   - Up to `32` concurrent clients per room (`maxClients = 32`), partitioned by `channelName` (`filterBy(['channelName'])`, e.g., `Sương Sớm #1`, `Đồi Chè #2`, `Lửa Trại #3`).
   - Exposes active channel occupancy via `GET /api/channels` ([apps/server/src/index.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/server/src/index.ts#L50-L53)).
2. **Binary Wire Protocol ([packages/protocol/src/wire.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/wire.ts))**:
   - `OP_CLIENT_MOVE` (`0x01`): `11 bytes` (`uint8` opcode + `int16×3` position + `int8×2` velocity + `uint8` yaw + `uint8` motion flags).
   - `OP_SERVER_SNAPSHOT` (`0x02`): `6-byte` header + `12 bytes × nearCount` (`< 58m`, max `20`) + `8 bytes × farCount` (`58m..240m`, max `32`). Encoded into a pre-allocated `496-byte` `Uint8Array` (`encodeServerSnapshotInto`) for zero GC pressure.
3. **Server Authority & Reconnection Behavior**:
   - Authoritative seat and vehicle locking (`bench_sit`, `scooter_mount`, `scooter_summon`) with automatic cleanup on `onLeave` and `90s` idle scooter timeout (`SCOOTER_IDLE_TIMEOUT_MS = 90_000`).
   - Client [multiplayerClient.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/network/multiplayerClient.ts#L316-L335) implements automatic `3.5s` reconnection backoff on abnormal WebSocket close (`code !== 1000`), seamlessly falling back to `offline-solo` mode while retrying.
4. **Concurrency & Scaling Limitations**:
   - In-memory `activeCloudRooms` registry limits the server to a single Bun process until Colyseus Redis Presence/Driver is introduced.
   - `share_polaroid` accepts up to `650 KB` base64 strings over WebSocket and requires per-socket rate limiting.

See [03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md) for the complete protocol bit-layout and security analysis.
