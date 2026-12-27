// @vitest-environment node
import { readFileSync } from "node:fs";

import { build, createServer } from "vite";
import { expect, test } from "vitest";

import contacts from "./content/emergency-contacts.json";
import { fillFirstPage } from "./first-page";

const ROOT = `${import.meta.dirname}/..`;
const SOURCE = readFileSync(`${ROOT}/index.html`, "utf8");

type Built = { output: { fileName: string; source?: string | Uint8Array }[] };

async function builtPage() {
  const { output } = (await build({ root: ROOT, logLevel: "error", build: { write: false } })) as Built;
  return String(output.find(({ fileName }) => fileName === "index.html")?.source);
}

async function pageOfMakeDev() {
  const server = await createServer({
    root: ROOT,
    logLevel: "error",
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    return await server.transformIndexHtml("/app/help", SOURCE);
  } finally {
    await server.close();
  }
}

/** The part that React replaces. */
const rootOf = (html: string) => /<div id="root">[\s\S]*<\/main>\s*<\/div>/.exec(html)?.[0] ?? "";
const linksOf = (html: string) => [...html.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map(([, to, text]) => [to, text]);

test.each([
  ["the built app", builtPage],
  ["make dev", pageOfMakeDev],
])("the page of %s has words and two numbers before any script has come", { timeout: 60_000 }, async (_, load) => {
  const root = rootOf(await load());
  expect(root).toContain('<strong>SheRoute</strong><span class="waiting"> is loading.</span>');
  expect(root).toMatch(/<noscript><p>This page needs JavaScript\./);
  expect(linksOf(root)).toEqual([
    ["tel:999", "UK emergency services 999"],
    ["tel:112", "UK emergency services 112"],
  ]);
  expect(root).not.toMatch(/<!--|<script|role=|aria-live/);
});

test("the built page does not wait for its styles, and has no script in it", { timeout: 60_000 }, async () => {
  const html = await builtPage();
  // A browser draws nothing while it waits for a style sheet in the head. The app itself still waits for this one.
  expect(html.match(/<link rel="stylesheet"/g)).toHaveLength(1);
  expect(html.indexOf('<link rel="stylesheet"')).toBeGreaterThan(html.indexOf('<div id="root">'));
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(1);
  expect(scripts[0]![1]).toContain(" src=");
  expect(scripts[0]![2]).toBe("");
  expect(html).not.toMatch(/\son\w+=/);
});

test("the numbers come from the file with the contacts, and no page is built without them", () => {
  expect(SOURCE).not.toMatch(/tel:|1122/);
  const changed = contacts.map((contact) => (contact.id === "uk-emergency-999" ? { ...contact, number: "0-16" } : contact));
  expect(linksOf(fillFirstPage(SOURCE, changed))).toContainEqual(["tel:016", "UK emergency services 0-16"]);
  expect(() => fillFirstPage(SOURCE, contacts.slice(1))).toThrow("uk-emergency-999");
  expect(() => fillFirstPage("<body></body>", contacts)).toThrow("index.html");
});
