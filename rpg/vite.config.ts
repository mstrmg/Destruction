import { defineConfig } from 'vite';

// The RPG is its own app inside the repo: `npm run rpg` / `npm run rpg:build` from the repo root.
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
