import { cpSync, createReadStream, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
const isolation = { 'Document-Isolation-Policy': 'isolate-and-credentialless', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
/** Serves engine/ and presets/ as they are, and copies them into the build. */
const assets = (): Plugin => ({
  name: 'studio-assets',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const path = normalize(decodeURIComponent((request.url ?? '').split('?')[0]!)).replace(/^\/+/, ''), type = TYPES[extname(path)];
      if (!/^(engine|presets)\/[\w.-]+$/.test(path) || !type || !existsSync(path)) return next();
      for (const [name, value] of Object.entries(isolation)) response.setHeader(name, value);
      response.setHeader('Content-Type', type);
      createReadStream(path).pipe(response);
    });
  },
  writeBundle({ dir }) { for (const folder of ['engine', 'presets']) cpSync(folder, join(dir!, folder), { recursive: true, filter: (file) => !/run-node\.cjs$|package\.json$/.test(file) }); },
});
export default defineConfig({ base: './', plugins: [assets()], server: { headers: isolation }, preview: { headers: isolation }, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, build: { outDir: 'dist/app', chunkSizeWarningLimit: 1200 } });
