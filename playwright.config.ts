import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests of the built extension (`npm run e2e` builds `dist/` first). Each test
 * starts its own Chromium with the extension loaded, serves saved pages in place of
 * www.youtube.com and talks to a mock retitle server on this computer. Nothing here
 * contacts YouTube or any other site.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
});
