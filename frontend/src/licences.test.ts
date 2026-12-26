// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";

import { build } from "vite";
import { expect, test } from "vitest";

import { dependencies } from "../package.json";

const ROOT = `${import.meta.dirname}/..`;

type Built = { output: { fileName: string; source?: string | Uint8Array }[] };

test("the built pages come with the licence of every package that is in them", { timeout: 60_000 }, async () => {
  const { output } = (await build({ root: ROOT, logLevel: "error", build: { write: false } })) as Built;
  const text = String(output.find(({ fileName }) => fileName === "licences.txt")?.source ?? "");
  const [, ...sections] = text.split(/^## /m);

  // Tailwind is a tool, but the styles that it writes hold a part of it.
  for (const name of [...Object.keys(dependencies), "tailwindcss"]) {
    const folder = `${ROOT}/node_modules/${name}`;
    const licence = readdirSync(folder).find((file) => /^licen[sc]e/i.test(file))!;
    const section = sections.find((one) => one.startsWith(`${name} - `)) ?? "";
    expect(section, name).toContain(readFileSync(`${folder}/${licence}`, "utf8").trim());
  }
  // Also for the packages that came with these: a name alone is not enough.
  const nameOnly = sections.filter((section) => section.split("\n").slice(1).join("").length < 500);
  expect(nameOnly).toEqual([]);
});
