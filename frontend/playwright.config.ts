import { defineConfig } from "@playwright/test";

import { ORIGIN, REPO_ROOT, SETTINGS } from "./e2e/server";

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results", // git ignores it
  globalSetup: "./e2e/setup.ts",
  fullyParallel: true,
  // The server hashes four passwords and compares two routes at a time for one address, and all tests have the same.
  workers: 2,
  // Long, because other work can slow the machine down. Nothing waits this long when all is well.
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    baseURL: ORIGIN,
    locale: "en-GB",
    timezoneId: "Asia/Karachi",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // The browser cannot find any other host, not even for a request that `test.ts` does not see.
    launchOptions: { args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] },
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: "make --no-print-directory start",
    cwd: REPO_ROOT,
    env: SETTINGS,
    url: `${ORIGIN}/api/health`,
    reuseExistingServer: false,
    timeout: 300_000, // with the build of the frontend
  },
});
