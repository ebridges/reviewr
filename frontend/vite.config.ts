import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8765" },
  },
  build: {
    // The app is served from localhost, so one ~750 kB bundle loads from disk at once
    // and splitting it gains nothing. Warn only if it passes 1 MB.
    chunkSizeWarningLimit: 1000,
  },
});
