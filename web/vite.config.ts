import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

/*
 * Две отдельные точки входа (ТЗ v2.0, п. 6): публичный сайт и рабочее место сотрудника.
 * Код админки не попадает в публичный бандл; в production они обслуживаются на разных origin.
 */
export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: false,
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    rollupOptions: { input: { main: resolve(__dirname, 'index.html'), admin: resolve(__dirname, 'admin.html') } },
  },
  worker: { format: 'es' },
  server: { proxy: { '/api': 'http://localhost:8080', '/tg': 'http://localhost:8080' } },
});
