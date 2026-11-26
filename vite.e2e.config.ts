import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const e2eServerPort = process.env.E2E_SERVER_PORT || '3012';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5176,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${e2eServerPort}`,
        changeOrigin: true
      }
    }
  }
});
