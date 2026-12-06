/**
 * The page the Tauri app shows (desktop and mobile): targets/tauri → dist/tauri.
 * The shell around it is targets/tauri/src-tauri, packaged by the Tauri CLI
 * (`npm run app:build`), which runs this build first.
 *
 * No Content-Security-Policy <meta> here: Tauri sets the policy itself, from
 * tauri.conf.json (app.security.csp), and adds what its own IPC needs. The
 * policy there is targets/csp.js's basePolicy, and test/tauri.test.js holds
 * them to the same thing.
 */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

import { hoverOnly } from './targets/hover.js';

const r = (p) => resolve(import.meta.dirname, p);

export default defineConfig({
  root: r('targets/tauri'),
  publicDir: r('public'),
  base: './',
  // The dev server the shell loads in development (tauri.conf.json build.devUrl).
  server: { port: 5174, strictPort: true, fs: { allow: [r('.')] } },
  // Built for the oldest engine the app supports: Safari 16.4 is the floor for
  // macOS, iOS and WebKitGTK (docs/architecture.md, "Engines").
  build: {
    outDir: r('dist/tauri'),
    emptyOutDir: true,
    target: ['es2022', 'safari16.4', 'chrome111'],
  },
  worker: { format: 'es' },
  // Hover only where there is a pointer to hover with (targets/hover.js).
  css: { postcss: { plugins: [hoverOnly()] } },
});
