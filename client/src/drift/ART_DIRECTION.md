# Nightline Drift — Art Direction & 50-Prompt Graphics Map

_Prompt 49 (art direction check) + status of every prompt in "50 prompts to make your AI game look real" (Baivab)._

## Art direction pillars

1. **Monsoon noir, not cartoon** — deep navy-blue night, warm sodium/amber street lamps,
   single saturated neon accent per city (Kolkata amber + teal, Tokyo cyan + rose, London
   cream + crimson). The car paint is the only clean, glossy object in the frame.
2. **Wet, reflective, alive** — the road mirrors the city (planar puddle reflections), rain
   streaks are thin and silky, the air has volume (fog + light shafts) and people, traffic,
   steam, leaves and dust keep the street from feeling like a diorama.
3. **Readable at 200 km/h** — the centre of the frame stays sharp (DoF on the car, radial
   blur only at the edges), HUD is corner-only, thin, high-contrast and never blooms.
4. **One look, three cities** — same lighting logic and material language; only palette,
   signage, lamps, road PBR set and building kit change.

## Runtime toggles

Every effect has its own ON/OFF switch in the in-game **GFX** panel (`effectsConfig.js`,
`DEFAULT_EFFECTS`). Nothing is baked into a single "graphics" switch, so reviewers can
compare graybox vs. full pass per prompt. `window.__DRIFT_DEBUG__.setEffects({...})`
drives the same state for scripted captures.

## Prompt-by-prompt map

| # | Prompt | Where | Status |
|---|--------|-------|--------|
| 1 | Real 3D models | `DriftModels.jsx` (GLB car, buildings, street props) | Implemented (existing Blender assets, instanced) |
| 2 | Real PBR textures | `useDriftTextures.js`, `DriftStage.jsx` | Implemented (albedo/normal/rough/AO, sRGB vs linear) |
| 3 | Golden sunlight | `DriftStage.jsx` time preset `golden`, `DriftSky.jsx` | Implemented |
| 4 | Rain | `DriftAtmosphere.jsx` `WeatherSystem` | Implemented (5200 GPU streaks, splashes, storm tilt) |
| 5 | Wet road | `DriftStage.jsx` `MeshReflectorMaterial` + puddle mask | Implemented |
| 6 | Night lights | `PooledStreetLamps`, emissive windows/signs, headlights, halos | Implemented |
| 7 | Volumetric fog | `DriftPostFX.jsx` `VolumetricFogEffect` (depth ray-march, lamp scattering) + headlight cones | Implemented |
| 8 | Motion blur + DoF | `DriftPostFX.jsx` `SpeedBlurEffect` + `DepthOfField` + CSS vignette | Implemented |
| 9 | Film colour grade | `DriftPostFX.jsx` saturation/contrast/vignette/grain/CA + ACES/AgX | Implemented |
| 10 | Silhouette check | `silhouetteMode` toggle, all materials switch to flat black/white | Implemented |
| 11 | Bevels | Existing GLB meshes (beveled in Blender build scripts) | Asset-level; Blender not installed to regenerate |
| 12 | Baked high→low maps | GLB assets + baked AO maps; runtime AO from contact/SSAO | Asset-level; map baking needs Blender |
| 13 | Modular building kit | `building-{city}.glb`, instanced in `DriftModels.jsx` | Implemented (existing modules) |
| 14 | Believable characters | `DriftLife.jsx` `SidewalkCrowd` (proportions, walk cycle, idle sway, umbrellas) | Implemented (procedural figures) |
| 15 | Roughness breakup | `materialPatches.js` world-space noise modulation | Implemented |
| 16 | Dirt / wear / age | `materialPatches.js` grime rising from street + stains | Implemented |
| 17 | Decals | `DriftModels.jsx` merged decal geometry (1 draw call) | Implemented |
| 18 | Hide texture repeats | `materialPatches.js` rotated second lookup + macro value | Implemented |
| 19 | Glass | `MeshPhysicalMaterial` car glass (IOR 1.5, Fresnel, clearcoat) | Implemented |
| 20 | Car paint / metal | Clearcoat `MeshPhysicalMaterial`, metal rims/chrome | Implemented |
| 21 | HDRI IBL | `Environment files="/env/night.hdr"` | Implemented |
| 22 | Cascaded shadows | `FollowShadowLight` — hero-following high-res shadow frustum | Implemented as follow-shadow (not true CSM cascade) |
| 23 | GTAO / contact shadows | `contactTex` AO cards + `SSAO` post pass + AO maps | Implemented |
| 24 | Bounced light | Hemisphere ground bounce + `bounceLight` road fill + hero fill | Implemented |
| 25 | Three-point hero light | `BlenderCar` rim + cool fill + key (headlights/sun) | Implemented |
| 26 | Auto exposure | `AutoExposureMeter` + `ExposureEffect` (metered log-average, clamped) | Implemented |
| 27 | Day / night cycle | `dayNightCycle` toggle + `DriftSky` crossfade, 4 time presets | Implemented |
| 28 | Living sky | `DriftSky.jsx` (stars, moon/sun, clouds, city glow, lightning) | Implemented |
| 29 | Heavy storm | `storm` + `stormIntensity` + `lightning`: rain speed/tilt, splashes, thunder, flash | Implemented |
| 30 | Snow | `snow` toggle → GPU drifting flakes, muted rain, wind bed, umbrellas | Implemented |
| 31 | Grass | — | N/A: city-only racing game |
| 32 | Water | — | N/A: no ocean/river in racing scene; wet road handled by prompt 5 |
| 33 | Dust / leaves / small life | `AmbientAtmosphere` (embers, leaves, dust motes) + steam vents | Implemented |
| 34 | Set dressing | Stalls, cones, bollards, signage, tram rails | Implemented |
| 35 | Traffic & crowds | `AmbientTraffic` + `SidewalkCrowd` | Implemented |
| 36 | Signs / wires / clutter | Emissive sign planes, merged catenary wires, dressing | Implemented |
| 37 | 3-layer depth composition | Foreground car + rain, midground road/crowd/traffic, background skyline/sky/fog | Implemented by scene layout |
| 38 | Smooth chase camera | `CameraAndPerf` damped spring follow (`cameraSpring`) | Implemented |
| 39 | Speed feel | FOV kick, speed pull-back, radial blur, HUD speed streak vignette | Implemented |
| 40 | Trauma camera shake | Trauma² shake + `reducedMotion` accessibility toggle | Implemented |
| 41 | Weight / suspension | Fixed physics body pitch/roll springs, wheel spin/steer | Implemented (existing) |
| 42 | Natural character animation | Phase-offset walk cycles, bob, idle sway, umbrella tilt | Implemented |
| 43 | Impact feedback | Trauma shake, sparks, crash audio with pitch variation | Implemented |
| 44 | Fire / smoke / explosions | Drift tire smoke, wet spray, boost flames, impact sparks | Partial: combat explosions N/A; drift effects implemented |
| 45 | Clean HUD | Corner HUD, single type scale, GFX panel, loading curtain | Implemented |
| 46 | Layered audio | `audio.js` engine harmonics, screech, rain, wind, thunder, boost, impacts | Implemented (synthesised, no samples) |
| 47 | Anti-aliasing | SMAA post pass (MSAA off when SMAA on) | Implemented |
| 48 | Optimisation / quality | Instancing, merged geometry, `quality` presets (Low/Med/High), metrics | Implemented |
| 49 | Art direction check | This document | Implemented |
| 50 | Final polish / loading | `drift-extra.css` branded `.drift-loading` curtain + reset defaults | Implemented |

## Known limits

- Blender is not installed in this environment, so GLB geometry, bevels and bake passes
  (prompts 11–13) use the existing committed assets and cannot be regenerated here.
- Prompt 22 is a hero-follow shadow frustum (crisp near shadows, less shadow pop than a
  static box), not a full CSM shader cascade.
- Characters and crowd are stylised procedural figures, not sculpted/rigged humans.
- All audio is synthesised with WebAudio oscillators/noise (no external sound files).
