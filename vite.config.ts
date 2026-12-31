import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Relative paths, so the site also works in a folder such as GitHub Pages' /<repository>/.
  base: './',
  // Workers, textures and widgets that Cesium loads at run time (see scripts/copy-cesium.mjs).
  define: { CESIUM_BASE_URL: JSON.stringify('./cesium/') },
  server: { port: 5173, strictPort: true },
  build: { chunkSizeWarningLimit: 6000, license: { fileName: 'licenses.md' } },
});