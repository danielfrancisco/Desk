import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In Docker the backend is reachable as "server"; running Vite directly on the
// host it's localhost. Controlled by VITE_API_TARGET (set in docker-compose.dev.yml).
const apiTarget = process.env.VITE_API_TARGET || "http://localhost:4000";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,            // listen on 0.0.0.0 so the container port is reachable
    allowedHosts: [".ngrok-free.app"], // allow any ngrok tunnel (subdomain changes per session)
    watch: {
      usePolling: true,    // detect file changes across the Docker/WSL boundary
    },
    hmr: {
      clientPort: 8080,    // browser connects via the mapped host port, not 5173
    },
    proxy: {
      "/api": apiTarget,
    },
  },
});


