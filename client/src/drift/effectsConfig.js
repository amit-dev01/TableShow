// Centralized on/off switches for every PDF graphics pass (Setup Prompt rule:
// "Put each effect behind its own on and off switch").
// All verified passes default ON for play; toggle any pass live in the GFX panel or via window.__DRIFT_DEBUG__.

export const DEFAULT_EFFECTS = {
  // Pass 1: Real 3D Blender models & bevels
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
  bounceLight: true, // Prompt 24: warm road bounce fill + cool hero fill light
  ssao: true, // Prompt 23: screen-space ambient occlusion pass
  // Pass 4: Instanced rain, wet puddle Fresnel reflections, drift smoke & spray
  rain: true,
  wetRoad: true,
  smokeSpray: true,
  // Pass 5: Volumetric fog + light shafts, radial speed blur, DoF, bloom, film grade
  volumetricFog: true,
  motionBlur: true, // Prompt 8 / 39: radial speed blur + CSS speed vignette
  depthOfField: true, // Prompt 8: depth-based shallow focus around the car
  autoExposure: true, // Prompt 26: metered adaptive exposure
  bloom: true,
  filmGrade: true,
  toneMapping: 'aces', // 'aces' | 'agx'
  smaa: true, // Prompt 47: post anti-aliasing (SMAA)
  // Pass 6: Regional set dressing, sagging catenary wires, camera shake, FOV kick
  setDressing: true,
  wires: true,
  cameraShake: true,
  cameraSpring: true, // Prompt 38: damped spring chase camera
  fovKick: true,
  // Prompt 27 / 28: living sky + day-night cycle
  livingSky: true,
  dayNightCycle: false, // auto-cycles night -> golden -> dusk -> overcast every ~24s
  // Prompt 29 / 30: heavy storm & snow weather
  storm: true,
  lightning: true,
  stormIntensity: 0.65,
  snow: false,
  // Prompt 33 / 35 / 42: ambient traffic, walking crowd, dust/leaves/steam
  ambientLife: true,
  // Prompt 40: accessibility / reduced motion (limits shake, blur, lightning)
  reducedMotion: false,
  // Pass 7: Layered Web Audio & Prompt 10 silhouette debug check
  audio: true,
  silhouetteMode: false,
  // Lighting preset (Prompt 27)
  timePreset: 'night', // 'night' | 'dusk' | 'golden' | 'overcast'
  fogDensity: 0.028,
  shakeScale: 1.0,
  // Prompt 48: quality preset
  quality: 'high', // 'low' | 'medium' | 'high'
};

export const QUALITY_PRESETS = {
  low: { label: 'Low', dpr: [0.55, 0.8], shadowMap: 512, rain: 0.45, life: 0.45, ssao: false, dof: false },
  medium: { label: 'Med', dpr: [0.8, 1.25], shadowMap: 1024, rain: 0.75, life: 0.8, ssao: false, dof: true },
  high: { label: 'High', dpr: [1.0, 1.5], shadowMap: 1536, rain: 1.0, life: 1.0, ssao: true, dof: true },
};

// Quality presets switch off the most expensive passes on weaker GPUs so driving stays smooth.
// Every toggle still works on its own when the user picks a higher quality preset.
export function effectiveEffects(effects) {
  const q = effects.quality || 'high';
  if (q === 'high') return effects;
  if (q === 'medium') return effects.ssao ? { ...effects, ssao: false } : effects;
  return {
    ...effects,
    ssao: false,
    depthOfField: false,
    motionBlur: false,
    volumetricFog: false,
    autoExposure: false,
    filmGrade: false,
    smaa: false,
    heroRim: false,
    bounceLight: false,
  };
}

export function getQuality(effects) {
  return QUALITY_PRESETS[effects.quality] || QUALITY_PRESETS.high;
}

export const EFFECT_LABELS = [
  { key: 'blenderModels', label: 'Pass 1 · Blender GLB Models' },
  { key: 'silhouetteMode', label: 'Prompt 10 · Silhouette Check' },
  { key: 'pbrTextures', label: 'Pass 2 · PBR Textures' },
  { key: 'roughnessBreakup', label: 'Pass 2 · Roughness / Grime / Anti-Tile' },
  { key: 'decals', label: 'Pass 2 · Road Decals' },
  { key: 'hdri', label: 'Pass 3 · Night HDRI' },
  { key: 'nightLights', label: 'Pass 3 · Pooled Streetlamps' },
  { key: 'shadows', label: 'Pass 3 · Follow Shadows' },
  { key: 'contactAo', label: 'Pass 3 · Contact Shadows' },
  { key: 'ssao', label: 'Prompt 23 · SSAO Screen AO' },
  { key: 'heroRim', label: 'Pass 3 · 3-Point Hero Light' },
  { key: 'bounceLight', label: 'Prompt 24 · Bounce / Fill Light' },
  { key: 'livingSky', label: 'Prompt 28 · Living Sky Dome' },
  { key: 'dayNightCycle', label: 'Prompt 27 · Day / Night Cycle' },
  { key: 'rain', label: 'Pass 4 · Rain / Snow Weather' },
  { key: 'storm', label: 'Prompt 29 · Heavy Storm' },
  { key: 'lightning', label: 'Prompt 29 · Lightning & Thunder' },
  { key: 'snow', label: 'Prompt 30 · Snow Mode' },
  { key: 'wetRoad', label: 'Pass 4 · Wet Puddle Reflections' },
  { key: 'smokeSpray', label: 'Pass 4 · Drift Smoke & Spray' },
  { key: 'ambientLife', label: 'Prompts 33/35 · Crowd, Traffic & Life' },
  { key: 'volumetricFog', label: 'Pass 5 · Screen-Space Volumetric Fog' },
  { key: 'motionBlur', label: 'Pass 5 · Speed Blur / DoF' },
  { key: 'depthOfField', label: 'Prompt 8 · Depth of Field' },
  { key: 'autoExposure', label: 'Prompt 26 · Auto Exposure' },
  { key: 'bloom', label: 'Pass 5 · Bloom' },
  { key: 'filmGrade', label: 'Pass 5 · Film Colour Grade' },
  { key: 'smaa', label: 'Prompt 47 · SMAA Anti-Aliasing' },
  { key: 'setDressing', label: 'Pass 6 · Set Dressing' },
  { key: 'wires', label: 'Pass 6 · Catenary Wires' },
  { key: 'cameraSpring', label: 'Prompt 38 · Spring Chase Camera' },
  { key: 'cameraShake', label: 'Pass 6 · Trauma Shake' },
  { key: 'fovKick', label: 'Pass 6 · FOV Speed Kick' },
  { key: 'reducedMotion', label: 'Prompt 40 · Reduced Motion' },
  { key: 'audio', label: 'Pass 7 · Layered Audio' },
];
