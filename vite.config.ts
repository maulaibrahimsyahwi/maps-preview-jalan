import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  base: process.env.GITHUB_ACTIONS || process.env.VITE_GH_PAGES ? '/maps-preview-jalan/' : '/',
  plugins: [react()],
});
