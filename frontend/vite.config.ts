import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The Makefile sets both ports.
const apiPort = process.env.API_PORT ?? "8010";
const webPort = Number(process.env.WEB_PORT ?? "5183");

export default defineConfig({
  // One .env file for the whole project. Vite only passes on names that start with VITE_.
  envDir: "..",
  plugins: [react(), tailwindcss()],
  server: {
    port: webPort,
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${apiPort}` },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"], // the browser tests in e2e belong to Playwright
    environment: "jsdom",
    globals: true, // lets Testing Library clean up after each test
    testTimeout: 15_000, // longer than the wait in test-utils.tsx, so that a failure names the missing text
  },
});
