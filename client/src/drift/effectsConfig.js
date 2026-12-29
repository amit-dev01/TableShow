// Centralized on/off switches for every PDF graphics pass (Setup Prompt rule:
// "Put each effect behind its own on and off switch").
// All verified passes default ON for play; toggle any pass live in the GFX panel or via window.__DRIFT_DEBUG__.

export const DEFAULT_EFFECTS = {
  // Pass 1: Real 3D Blender 5.3 models & bevels
  blenderModels: true,
  // Pass 2: PBR textures, roughness breakup, decals, Fresnel glass, clearcoat car paint
  pbrTextures: true,
  roughnessBreakup: true,
  decals: true,
  // Pass 3: Night HDRI, pooled streetlamps, headlights, shadows, contact AO, hero rim
  nightLights: true,
  hdri: true,
  shadows: true,
  contactAo: true,
  heroRim: true,
  // Pass 4: Instanced rain, wet puddle Fresnel reflections, drift smoke & spray
  rain: true,
  wetRoad: true,
  smokeSpray: true,
  // Pass 5: Volumetric headlight cones/fog, speed streaks, bloom, film grade
  volumetricFog: true,
  motionBlur: true,
  bloom: true,
  filmGrade: true,
  toneMapping: 'aces', // 'aces' | 'agx'
  // Pass 6: Regional set dressing, sagging catenary wires, camera shake, FOV kick
  setDressing: true,
  wires: true,
  cameraShake: true,
  fovKick: true,
  // Pass 7: Layered Web Audio & Prompt 10 silhouette debug check
  audio: true,
  silhouetteMode: false,
  // Lighting preset (Prompt 27)
  timePreset: 'night', // 'night' | 'dusk' | 'golden' | 'overcast'
  fogDensity: 0.028,
  shakeScale: 1.0,
};

export const EFFECT_LABELS = [
  { key: 'blenderModels', label: 'Pass 1 · Blender GLB Models' },
  { key: 'silhouetteMode', label: 'Prompt 10 · Silhouette Check' },
  { key: 'pbrTextures', label: 'Pass 2 · PBR Textures' },
  { key: 'roughnessBreakup', label: 'Pass 2 · Roughness Breakup' },
  { key: 'decals', label: 'Pass 2 · Road Decals' },
  { key: 'hdri', label: 'Pass 3 · Night HDRI' },
  { key: 'nightLights', label: 'Pass 3 · Pooled Streetlamps' },
  { key: 'shadows', label: 'Pass 3 · Real Shadows' },
  { key: 'contactAo', label: 'Pass 3 · Contact AO' },
  { key: 'heroRim', label: 'Pass 3 · Hero Rim Light' },
  { key: 'rain', label: 'Pass 4 · GPU Rain & Splashes' },
  { key: 'wetRoad', label: 'Pass 4 · Wet Puddle Reflections' },
  { key: 'smokeSpray', label: 'Pass 4 · Drift Smoke & Spray' },
  { key: 'volumetricFog', label: 'Pass 5 · Volumetric Fog' },
  { key: 'motionBlur', label: 'Pass 5 · Motion Blur / Speed' },
  { key: 'bloom', label: 'Pass 5 · Bloom' },
  { key: 'filmGrade', label: 'Pass 5 · Film Colour Grade' },
  { key: 'setDressing', label: 'Pass 6 · Set Dressing' },
  { key: 'wires', label: 'Pass 6 · Catenary Wires' },
  { key: 'cameraShake', label: 'Pass 6 · Trauma Shake' },
  { key: 'fovKick', label: 'Pass 6 · FOV Speed Kick' },
  { key: 'audio', label: 'Pass 7 · Layered Audio' },
];
