import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { CONTENT_SECURITY_POLICY } from './worker/src/http';

/**
 * Emits dist/client/sw.js from web/sw-template.js with the exact list of public
 * build files to precache and a content-derived version (a new build => a new
 * service worker => the in-app update notice).
 */
function serviceWorker(): Plugin {
  return {
    name: 'rar-ai-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      // Document parsers (T80) load only when a file is attached: not precached, so installing the
      // app does not download ~0.8 MB the owner may never use.
      const lazyParser = (f: string) => {
        const out = bundle[f];
        return (
          out?.type === 'chunk' &&
          out.isDynamicEntry &&
          out.moduleIds.some((id) => /node_modules\/(pdfjs-dist|mammoth|read-excel-file)\//.test(id))
        );
      };
      const files = Object.keys(bundle)
        .filter((f) => /^assets\/.+\.(js|css)$/.test(f) && !lazyParser(f))
        .map((f) => `/${f}`)
        .sort();
      const precache = [
        '/index.html',
        '/manifest.webmanifest',
        '/icons/robot-192.png',
        '/icons/robot-512.png',
        '/icons/robot-maskable-512.png',
        ...files,
      ];
      const version = createHash('sha256').update(JSON.stringify(precache)).digest('hex').slice(0, 16);
      const template = readFileSync(new URL('./web/sw-template.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache)),
      });
    },
  };
}

// Browser bundle only. The Worker is bundled by Wrangler and serves dist/client.
export default defineConfig({
  root: 'web',
  plugins: [react(), serviceWorker()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    sourcemap: false,
  },
  // e2e runs against `vite preview`: serve the Worker's exact CSP so tests catch anything production would block.
  preview: {
    headers: { 'content-security-policy': CONTENT_SECURITY_POLICY },
  },
});
