import { readFileSync } from "node:fs";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

import contacts from "./src/content/emergency-contacts.json" with { type: "json" };
import { fillFirstPage } from "./src/first-page.ts";

// The Makefile sets both ports.
const apiPort = process.env.API_PORT ?? "8010";
const webPort = Number(process.env.WEB_PORT ?? "5183");

// Whoever passes the built pages on has to pass these texts on too.
const LICENCES = "licences.txt";

/** Vite writes the licences of packages with code. This adds those that only a style sheet imports. */
function licencesOfStyles(packages: string[]): Plugin {
  return {
    name: "licences-of-styles",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const file = bundle[LICENCES];
        if (file?.type !== "asset") throw new Error(`Vite did not write ${LICENCES}.`);
        for (const name of packages) {
          const folder = `${import.meta.dirname}/node_modules/${name}`;
          const { version, license } = JSON.parse(readFileSync(`${folder}/package.json`, "utf8"));
          file.source += `\n## ${name} - ${version} (${license})\n\n${readFileSync(`${folder}/LICENSE`, "utf8").trim()}\n`;
        }
      },
    },
  };
}

/** Last, so that it finds the style sheet that Vite writes into the page. */
const firstPage: Plugin = {
  name: "first-page",
  transformIndexHtml: { order: "post", handler: (html) => fillFirstPage(html, contacts) },
};

export default defineConfig({
  // One .env file for the whole project. Vite only passes on names that start with VITE_.
  envDir: "..",
  build: { license: { fileName: LICENCES } },
  plugins: [
    react(),
    tailwindcss(),
    licencesOfStyles(["@fontsource-variable/bricolage-grotesque", "@fontsource-variable/figtree", "tailwindcss"]),
    firstPage,
  ],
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
