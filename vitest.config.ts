import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Mirrors vite.config.ts's surface resolution;
// tests run against the field surface by default.
const SURFACE = process.env.VITE_SURFACE === "desk" ? "desk" : "field";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": "/src",
      "@surface": `/src/surfaces/${SURFACE}/index.tsx`,
    },
  },
  test: {
    environment: "happy-dom",
    env: {
      VITE_GOOGLE_PLACES_KEY: "",
      // Stable dummies so placeLookup's proxy path is deterministic in tests.
      VITE_AI_RANK_URL: "https://pt-api.test/api/rank",
      VITE_PLACES_PROXY: "1",
    },
    globals: true,
    setupFiles: "./src/test/setup.ts",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
