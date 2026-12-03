import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Navegadores de Smart TV (Samsung, LG) suelen ser Chrome viejos: el código se traduce a una versión compatible.
  build: { target: ['es2019', 'chrome70', 'safari13'] },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } }
  }
});
