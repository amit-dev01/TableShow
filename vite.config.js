import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/socket.io': { target: 'http://127.0.0.1:3000', ws: true },
      '/neon-kaido': { target: 'http://127.0.0.1:3000' },
      '/models/buildings': { target: 'http://127.0.0.1:3000' },
      '/models/crowd': { target: 'http://127.0.0.1:3000' },
      '/models/landmarks': { target: 'http://127.0.0.1:3000' },
      '/models/signage': { target: 'http://127.0.0.1:3000' },
      '/models/vehicles': { target: 'http://127.0.0.1:3000' },
      '/textures/buildings': { target: 'http://127.0.0.1:3000' },
      '/textures/crowd': { target: 'http://127.0.0.1:3000' },
      '/textures/ground': { target: 'http://127.0.0.1:3000' },
      '/textures/landmarks': { target: 'http://127.0.0.1:3000' },
      '/textures/player': { target: 'http://127.0.0.1:3000' },
      '/textures/signage': { target: 'http://127.0.0.1:3000' },
    },
  },
});
