/** Accounts for the tests, through the API and the command line. So most tests do not need the pages for it. */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { expect, request } from "@playwright/test";

import { MODERATOR_SESSION, ORIGIN, REPO_ROOT, SETTINGS } from "./server";

export const PASSWORD = "only for the browser tests";

/** Give it to `newPerson` to open a browser in which she is signed in. */
export type Session = string | Awaited<ReturnType<typeof newAccount>>;

/** The same moderator for all tests. */
export const moderator: Session = MODERATOR_SESSION;

export const newEmail = () => `${randomUUID()}@example.org`;

/** A new account that is signed in. Take one for each test that starts a trip, because an account has one at a time. */
export const newAccount = (name = "Amina", email = newEmail()) =>
  send("register", { email, password: PASSWORD, display_name: name });

/** With `backend.cli`, as the person who runs SheRoute does it. */
export async function createModerator(sessionFile: string) {
  const email = "moderator@example.org";
  execFileSync(".venv/bin/python", ["-m", "backend.cli", "create-moderator", email, "--password-stdin"], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...SETTINGS },
    input: PASSWORD,
  });
  await send("login", { email, password: PASSWORD }, sessionFile);
}

async function send(action: "register" | "login", body: object, sessionFile?: string) {
  const api = await request.newContext({ baseURL: ORIGIN });
  const response = await api.post(`/api/auth/${action}`, { data: body });
  expect(response.ok(), `${action}: ${await response.text()}`).toBe(true);
  const session = await api.storageState({ path: sessionFile });
  await api.dispose();
  return session;
}
