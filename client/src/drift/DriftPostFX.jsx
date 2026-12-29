import { EffectComposer, Bloom, Vignette, Noise, ChromaticAberration, HueSaturation, BrightnessContrast, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { useMemo } from 'react';

// Prompt 9 linear HDR post-process stack:
// bloom -> tone mapping (ACES vs AgX) -> saturation/contrast grade -> vignette -> grain -> subtle edge CA.
export default function DriftPostFX({ effects, city }) {
  const caOffset = useMemo(() => new THREE.Vector2(0.0008, 0.0006), []);
  const active = (effects.bloom || effects.filmGrade) && !effects.silhouetteMode;
  if (!active) return null;

  return (
    <EffectComposer multisampling={0} frameBufferType={THREE.HalfFloatType}>
      {effects.bloom && (
        <Bloom
          mipmapBlur
          luminanceThreshold={0.72}
          intensity={0.48}
          radius={0.74}
        />
      )}
      {effects.filmGrade && (
        <HueSaturation saturation={(city.grade.saturation || 1.12) - 1.0} hue={0} />
      )}
      {effects.filmGrade && (
        <BrightnessContrast brightness={0.01} contrast={0.08} />
      )}
      {effects.filmGrade && (
        <Vignette offset={0.28} darkness={0.42} />
      )}
      {effects.filmGrade && (
        <Noise opacity={0.026} />
      )}
      {effects.filmGrade && (
        <ChromaticAberration offset={caOffset} radialModulation modulationOffset={0.2} />
      )}
      <ToneMapping mode={effects.toneMapping === 'agx' ? ToneMappingMode.AGX : ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}
