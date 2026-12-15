import { defineConfig } from "vitest/config";

// Server-side (Vercel functions) tests: api/ + server/. The app's own tests live in
// src/ and run through vitest.config.ts.
export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["server/**/*.test.ts", "api/**/*.test.ts"],
  },
});
