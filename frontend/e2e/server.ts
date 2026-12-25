/** Where the app for these tests runs. `make e2e` makes the folder and takes it away again at the end. */

import { randomInt } from "node:crypto";
import { createServer } from "node:net";
import { resolve } from "node:path";

const { E2E_DIR } = process.env;
if (!E2E_DIR) throw new Error("Start the browser tests with `make e2e`. It gives them a database of their own.");

export const REPO_ROOT = resolve(import.meta.dirname, "../..");
export const MODERATOR_SESSION = `${E2E_DIR}/moderator.json`;

/**
 * Below the ports that a system gives to programs by itself, so nothing takes it while the frontend is built. None of
 * them is a port of `make start` or `make dev`, so those can stay open. Two runs at once get two ports.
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

// The first process chooses. The others, which run the tests, get its answer with their environment.
const PORT = (process.env.E2E_PORT ??= String(await freePort()));
export const ORIGIN = `http://127.0.0.1:${PORT}`;

export const TILE_HOST = "https://tile.openstreetmap.org";

/** Goes before the settings in `.env`, for the server and for `backend.cli`. */
export const SETTINGS = {
  API_PORT: PORT,
  SHEROUTE_ALLOWED_ORIGINS: ORIGIN,
  SHEROUTE_DATABASE_URL: `sqlite:///${E2E_DIR}/sheroute.db`,
  SHEROUTE_TILE_HOST: TILE_HOST,
  VITE_TILE_URL: `${TILE_HOST}/{z}/{x}/{y}.png`,
};
