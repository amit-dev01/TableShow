import { defineConfig } from 'vite';

// Separate build config so original cybercity/vite.config.js and all game source files stay untouched.
// Built JS/CSS/WASM go to cybercity/dist under /neon-kaido/, while assets/ are served straight from
// cybercity/assets via Express (/models, /textures) with zero 275 MB duplication.
export default defineConfig({
  base: '/neon-kaido/',
  publicDir: 'assets',
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 4000,
    copyPublicDir: false,
  },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
});
