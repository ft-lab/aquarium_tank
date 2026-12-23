import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 5180, strictPort: true, open: false },
  preview: { port: 5181 },
  build: { target: 'esnext', chunkSizeWarningLimit: 1500 },
});
