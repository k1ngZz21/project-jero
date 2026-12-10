import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// findback frontend: its own dev server on port 3000; strictPort fails instead of silently moving.
export default defineConfig({
  plugins: [react()],
  server: { port: 3000, strictPort: true, host: 'localhost' },
  preview: { port: 3000, strictPort: true, host: 'localhost' },
});
