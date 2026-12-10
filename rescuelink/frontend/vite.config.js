import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// rescuelink frontend: its own dev server on port 3001; strictPort fails instead of silently moving.
export default defineConfig({
  plugins: [react()],
  server: { port: 3001, strictPort: true, host: 'localhost' },
  preview: { port: 3001, strictPort: true, host: 'localhost' },
});
