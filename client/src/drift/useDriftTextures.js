import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

// Loads seamless PBR texture sets with strict Prompt 2 color-space rules:
// - Albedo / decals / signage: SRGBColorSpace
// - Normal / roughness / AO / noise masks: NoColorSpace (linear data)
// - RepeatWrapping + max renderer anisotropy.
export function useDriftTextures(cityId) {
  const { gl } = useThree();

  const bundle = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy() || 1);

    const loadTex = (url, srgb, rx = 1, ry = 1) => {
      const t = loader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = maxAniso;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };

    const roadPrefix = cityId === 'london'
      ? 'london_cobble'
      : cityId === 'tokyo'
      ? 'tokyo_road'
      : 'kolkata_road';
    const wallPrefix = `${cityId}_wall`;

    const road = {
      map: loadTex(`/textures/drift/${roadPrefix}_albedo.jpg`, true, 1, 1),
      normalMap: loadTex(`/textures/drift/${roadPrefix}_normal.jpg`, false, 1, 1),
      roughnessMap: loadTex(`/textures/drift/${roadPrefix}_rough.jpg`, false, 1, 1),
      aoMap: loadTex(`/textures/drift/${roadPrefix}_ao.jpg`, false, 1, 1),
    };

    const sidewalk = {
      map: loadTex('/textures/drift/sidewalk_albedo.jpg', true, 1, 1),
      normalMap: loadTex('/textures/drift/sidewalk_normal.jpg', false, 1, 1),
      roughnessMap: loadTex('/textures/drift/sidewalk_rough.jpg', false, 1, 1),
      aoMap: loadTex('/textures/drift/sidewalk_ao.jpg', false, 1, 1),
    };

    const wall = {
      map: loadTex(`/textures/drift/${wallPrefix}_albedo.jpg`, true, 1, 1),
      normalMap: loadTex(`/textures/drift/${wallPrefix}_normal.jpg`, false, 1, 1),
      roughnessMap: loadTex(`/textures/drift/${wallPrefix}_rough.jpg`, false, 1, 1),
      aoMap: loadTex(`/textures/drift/${wallPrefix}_ao.jpg`, false, 1, 1),
    };

    const puddleMask = loadTex('/textures/drift/puddle_noise.png', false, 0.45, 0.25);
    const decalAtlas = loadTex('/textures/drift/decal_atlas.png', true, 1, 1);
    decalAtlas.wrapS = THREE.ClampToEdgeWrapping;
    decalAtlas.wrapT = THREE.ClampToEdgeWrapping;

    const signs = [0, 1, 2, 3].map((i) => {
      const s = loadTex(`/textures/drift/sign_${cityId}_${i}.png`, true, 1, 1);
      s.wrapS = THREE.ClampToEdgeWrapping;
      s.wrapT = THREE.ClampToEdgeWrapping;
      return s;
    });

    const interior = loadTex(`/textures/drift/interior_${cityId}.png`, true, 1, 1);
    interior.wrapS = THREE.RepeatWrapping;
    interior.wrapT = THREE.RepeatWrapping;

    return { road, sidewalk, wall, puddleMask, decalAtlas, signs, interior };
  }, [gl, cityId]);

  useEffect(() => () => {
    const disposeSet = (set) => Object.values(set).forEach((t) => t && t.dispose && t.dispose());
    disposeSet(bundle.road);
    disposeSet(bundle.sidewalk);
    disposeSet(bundle.wall);
    bundle.puddleMask.dispose();
    bundle.decalAtlas.dispose();
    bundle.signs.forEach((t) => t.dispose());
    bundle.interior.dispose();
  }, [bundle]);

  return bundle;
}

// City-independent vehicle textures (Ambassador taxi lightbox + WB 04 E 1957 plate).
export function useVehicleTextures() {
  const { gl } = useThree();
  const bundle = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy() || 1);
    const loadOne = (url) => {
      const t = loader.load(url);
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = maxAniso;
      // glTF planar UVs use top-left origin, so vehicle textures must NOT flip Y.
      t.flipY = false;
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    };
    return {
      taxiSign: loadOne('/textures/drift/taxi_sign.png'),
      plateKolkata: loadOne('/textures/drift/plate_kolkata.png'),
    };
  }, [gl]);

  useEffect(() => () => {
    bundle.taxiSign.dispose();
    bundle.plateKolkata.dispose();
  }, [bundle]);

  return bundle;
}

// Soft radial contact shadow canvas texture (Prompt 23).
export function useContactShadowTexture() {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 128, 12, 64, 128, 112);
    g.addColorStop(0, 'rgba(0,0,0,0.88)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// Soft radial particle puff texture for drift smoke, mist, and lamp halos (Prompts 7, 33, 44).
export function useSoftParticleTexture() {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}
