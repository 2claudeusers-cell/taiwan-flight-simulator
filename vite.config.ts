import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Workers, textures and widgets that Cesium loads at run time (see scripts/copy-cesium.mjs).
  define: { CESIUM_BASE_URL: JSON.stringify('/cesium/') },
  server: { port: 5173, strictPort: true },
  build: { chunkSizeWarningLimit: 6000 },
});