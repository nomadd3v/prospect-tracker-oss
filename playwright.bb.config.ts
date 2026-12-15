import { defineConfig, devices } from "@playwright/test";
// BuildBridge tracker e2e. Local: built dist via vite preview. Prod: BASE_URL=https://prospects.example.com
const port = Number(process.env.PREVIEW_PORT ?? 4731);
const base = process.env.BASE_URL ?? `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: "./e2e/bb",
  timeout: 45000,
  retries: 0,
  use: { baseURL: base },
  projects: [{ name: "mobile", use: { ...devices["Pixel 7"] } }],
  webServer: process.env.BASE_URL ? undefined : {
    command: `npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    port, reuseExistingServer: false,
  },
});
