import { defineConfig } from "@playwright/test";

const origin = "http://127.0.0.1:39821";
export default defineConfig({
  testDir: "e2e", workers: 1, timeout: 90000,
  use: { baseURL: origin, channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: {
    command: "node e2e/isolated-server.mjs",
    url: origin + "/auth/invite/confirm", timeout: 120000, reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
  },
});
