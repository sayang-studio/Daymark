// Vite's configuration for the management app.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The app is served by apps/server under /app; in development Vite proxies the API to it.
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: true },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/d': 'http://localhost:3000',
      '/e': 'http://localhost:3000',
      '/embed.js': 'http://localhost:3000',
      '/fonts': 'http://localhost:3000',
      '/media': 'http://localhost:3000',
      // The icons and the manifest `index.html` links at the root (apps/server/icons).
      '/favicon.ico': 'http://localhost:3000',
      '/icon': 'http://localhost:3000',
      '/apple-touch-icon.png': 'http://localhost:3000',
      '/manifest.webmanifest': 'http://localhost:3000',
    },
  },
});
