/** Where the app for these tests runs. */

import { randomInt } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../..");

// Playwright reads this file in several processes. The first one chooses the folder and the port. The others, which run
// the tests, get its answers with their environment.
const { env } = process;

if (!env.E2E_DIR) {
  const folder = mkdtempSync(join(tmpdir(), "sheroute-e2e-"));
  env.E2E_DIR = folder;
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
}

/**
 * Below the ports that a system gives to programs by itself, so nothing takes it while the frontend is built. None of
 * them is a port of `make start` or `make dev`.
 */
async function freePort(): Promise<number> {
  const port = randomInt(20_000, 30_000);
  const isFree = await new Promise<boolean>((answer) => {
    const server = createServer()
      .once("error", () => answer(false))
      .listen(port, "127.0.0.1", () => server.close(() => answer(true)));
  });
  return isFree ? port : freePort();
}

const PORT = (env.E2E_PORT ??= String(await freePort()));
export const ORIGIN = `http://127.0.0.1:${PORT}`;

export const MODERATOR_SESSION = `${env.E2E_DIR}/moderator.json`;

export const TILE_HOST = "https://tile.openstreetmap.org";

/** Goes before the settings in `.env`, for the server and for `backend.cli`. */
export const SETTINGS = {
  MAKEFLAGS: "", // else `make e2e API_PORT=9000` would give its port to the `make start` inside
  API_PORT: PORT,
  SHEROUTE_ALLOWED_ORIGINS: ORIGIN,
  SHEROUTE_DATABASE_URL: `sqlite:///${env.E2E_DIR}/sheroute.db`,
  SHEROUTE_TILE_HOST: TILE_HOST,
  VITE_TILE_URL: `${TILE_HOST}/{z}/{x}/{y}.png`,
};
