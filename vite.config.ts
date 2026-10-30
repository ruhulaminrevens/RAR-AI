import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Browser bundle only. The Worker is bundled by Wrangler and serves dist/client.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    sourcemap: false,
  },
});
