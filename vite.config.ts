import { defineConfig } from 'vite';

// `base: './'` keeps asset paths relative so the build runs from any folder or static host.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
