# CURRENT GAMEPLAY SYSTEMS
**Project:** Đà Lạt Săn Mây (*Da Lat Cloud Hunting*)  
**Document Type:** Section 5 Current Gameplay Systems Baseline  
**Canonical Detailed Reference:** [03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md)

---

## 1. Implemented Gameplay Subsystems

```mermaid
flowchart TD
    Input["Desktop WASD/Mouse +<br/>Mobile 2-Finger Touch"] --> Controller["PlayerController.tsx"]
    Controller -->|"On Foot"| FootSim["BVH Raycast + Capsule Shapecast<br/>Walk 6.5m/s, Sprint 11.2m/s, Lake Wading"]
    Controller -->|"Driving Scooter"| ScooterSim["scooterPhysics.ts<br/>Honda Super Cub 50 (60.5 km/h, Airborne Jumps)"]
    Controller -->|"Riding Tandem"| PassengerSim["Passenger Lock to Driver Scooter Pose<br/>+ Free Orbit & Polaroid Camera"]
    Controller --> Prox["interactions.ts<br/>computeNearestInteraction()"]
    Prox --> Activities["Cozy Activities:<br/>1. Sit on 10 Benches<br/>2. Brew Phin Coffee<br/>3. Acoustic Campfire<br/>4. Hang Wind Chime Wish<br/>5. 3D Polaroid Snapshot<br/>6. Collect Cloud Orbs"]
```

### Summary of Active Gameplay Files
1. **Terrain & World Landmarks**: [terrain.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/terrain.ts) (`900m × 900m` $C^2$ heightfield), [landmarks.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/landmarks.ts) (9 landmarks, 10 benches, 6 vintage scooters, 3 trails), [DaLatWorldTerrain.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/DaLatWorldTerrain.tsx) (16 frustum-culled tiles + `MeshBVH`), [HeroLandmarks.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/world/HeroLandmarks.tsx).
2. **Player Movement & Camera**: [PlayerController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/PlayerController.tsx) (capsule collision via `colliderRegistry.ts`, Vietnamese IME key protection, third-person camera orbit + slope horizon compensation).
3. **2-Seater Vintage Honda Super Cub 50 (`49-AA`)**: [SuperCub50Vehicle.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/SuperCub50Vehicle.tsx) & [scooterPhysics.ts](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/scooterPhysics.ts) (`60.5 km/h` flat, `70 km/h` downhill, 4-speed rotary gears, crest jump launch, exponential roll damping, driver + tandem pillion passenger support, and `[G]` roadside summon).
4. **Character Rig & Animations**: [HighlandAvatar.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/gameplay/HighlandAvatar.tsx) (Ready Player Me `.glb` skeletal rig with procedural bone IK for walking, sitting, holding coffee, playing guitar, driving handlebars, and passenger waist-hold).
5. **Atmosphere & Audio**: [atmosphere.ts](file:///Users/admin/blender/dalat_cloud_hunting/packages/protocol/src/atmosphere.ts) (6 phases: `predawn_mist` → `pink_horizon` → `golden_cloud_sea` → `clear_highland_morning` → `evening_lantern_fog` → `starry_pine_night`), [CinematicPostProcessing.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/environment/CinematicPostProcessing.tsx), and [SoundscapeController.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/audio/SoundscapeController.tsx).
6. **Diegetic UI & Mobile Controls**: [DiegeticHUD.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/ui/DiegeticHUD.tsx) and [MobileTouchControls.tsx](file:///Users/admin/blender/dalat_cloud_hunting/apps/web/src/ui/MobileTouchControls.tsx) (dual-finger independent joystick + camera drag with `Touch.identifier` tracking).

For the complete technical audit of gameplay mechanics and edge cases, see [03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md](file:///Users/admin/blender/dalat_cloud_hunting/docs/ai-studio/03-GAMEPLAY-AND-MULTIPLAYER-AUDIT.md).
