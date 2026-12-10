import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// queuewise frontend: its own dev server on port 3002; strictPort fails instead of silently moving.
export default defineConfig({
  plugins: [react()],
  server: { port: 3002, strictPort: true, host: 'localhost' },
  preview: { port: 3002, strictPort: true, host: 'localhost' },
});
