import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // In production the API serves this app. In development it is the other way
  // round: Vite serves the app and hands /api on.
  server: { proxy: { "/api": process.env.API_URL ?? "http://127.0.0.1:3000" } },
});
