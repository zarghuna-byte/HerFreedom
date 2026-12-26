import { defineConfig } from "@playwright/test";

import { ORIGIN, REPO_ROOT, SETTINGS } from "./e2e/server";

// Playwright stops the server and the browsers after Ctrl-C (SIGINT), but not after `kill` (SIGTERM) or when somebody
// closes the terminal (SIGHUP). So these two do the same as Ctrl-C.
for (const signal of ["SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => process.emit("SIGINT") || process.exit(130));
}

/** These tests are about certain sizes of the screen, and each sets its own. */
const OWN_SIZES = /(rumi|small-screens)\.spec\.ts$/;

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
    actionTimeout: 30_000, // as for `expect`, so that a press on something that is not there does not wait for minutes
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      // The browser cannot find any other host, not even for a request that `test.ts` does not see.
      args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"],
      // The first process stops the browsers, as after Ctrl-C. Two at once would leave their folders behind.
      handleSIGTERM: false,
      handleSIGHUP: false,
    },
  },
  projects: [
    {
      name: "phone",
      testIgnore: OWN_SIZES,
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
    { name: "desktop", testIgnore: OWN_SIZES, use: { viewport: { width: 1280, height: 800 } } },
    { name: "sizes", testMatch: OWN_SIZES },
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
