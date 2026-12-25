import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

// Read from the disk, because Vitest turns every imported style sheet into an empty one.
const css = readFileSync(`${import.meta.dirname}/theme.css`, "utf8");
const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const colors: Record<string, string> = {};
for (const [, name, hex] of css.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/gi)) {
  colors[name!] = hex!.toUpperCase();
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(one: string, other: string): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light! + 0.05) / (dark! + 0.05);
}

const contrast = (one: string, other: string) => ratio(colors[one]!, colors[other]!);

type Pair = { text: string; background: string; minimum: number };

/** The text and background colours that one class string puts together, for each state such as `hover:`. */
function pairsIn(classes: string): Pair[] {
  const states: Record<string, { text?: string; bg?: string }> = { "": {} };
  for (const [, state, kind, color] of classes.matchAll(/(?<!\S)((?:[^\s:]+:)*)(text|bg)-([a-z-]+)(?!\S)/g)) {
    if (color! in colors) (states[state!] ??= {})[kind as "text" | "bg"] = color!;
  }
  const large = /(?<!\S)text-([2-9]xl)(?!\S)/.test(classes);
  return Object.values(states).flatMap((state) => {
    const text = state.text ?? states[""]!.text;
    const background = state.bg ?? states[""]!.bg;
    if (!text) return [];
    // Berry may carry large text only, and large text needs 3:1.
    const minimum = text === "berry" && large ? 3 : 4.5;
    if (background) return [{ text, background, minimum }];
    // No background in this string, so the text sits on a card or on the page.
    // White text is left out: it always sits on a colour that is set further up.
    return text === "white" ? [] : ["white", "pearl"].map((surface) => ({ text, background: surface, minimum }));
  });
}

const pairsInUse = Object.entries(sources).flatMap(([file, source]) =>
  [...source.matchAll(/"([^"]*)"|`([^`]*)`/g)].flatMap((match) =>
    pairsIn(match[1] ?? match[2]!).map((pair) => ({ file, ...pair })),
  ),
);

test("the palette has the agreed colours", () => {
  expect(colors).toEqual({
    white: "#FFFFFF",
    pearl: "#FFF7FA",
    blush: "#F7DFE9",
    rose: "#E9A8C2",
    berry: "#C45F88",
    "berry-strong": "#A9446E",
    plum: "#653A51",
    mint: "#1F6B57",
    "mint-soft": "#E3F4EE",
    amber: "#7A4B00",
    "amber-soft": "#FFF1D6",
    red: "#A3282F",
    "red-soft": "#FDE8E8",
  });
});

test("the contrast formula matches known values", () => {
  expect(contrast("white", "white")).toBe(1);
  expect(contrast("berry-strong", "blush")).toBeCloseTo(4.46, 2);
});

test("every text colour in use is readable on its background", () => {
  const failures = pairsInUse
    .map((pair) => ({ ...pair, ratio: contrast(pair.text, pair.background) }))
    .filter((pair) => pair.ratio < pair.minimum);
  expect(failures).toEqual([]);
});

test("the contrast check reads the real components", () => {
  const names = new Set(pairsInUse.map((pair) => `${pair.text} on ${pair.background}`));
  for (const expected of [
    "white on berry-strong",
    "white on plum", // a hover state
    "plum on white",
    "plum on blush",
    "mint on mint-soft",
    "amber on amber-soft",
    "red on red-soft",
  ]) {
    expect(names).toContain(expected);
  }
});

test("the contrast check finds a bad pair", () => {
  expect(pairsIn("bg-white text-plum hover:bg-blush hover:text-berry-strong")).toContainEqual({
    text: "berry-strong",
    background: "blush",
    minimum: 4.5,
  });
  expect(pairsIn("text-berry")[0]!.minimum).toBe(4.5);
  expect(pairsIn("text-berry text-3xl")[0]!.minimum).toBe(3);
});

/** Text colours with an opacity, such as `text-plum/60`. They would pass the check above although they are paler. */
function fadedTextIn(source: string): string[] {
  const names = Object.keys(colors).join("|");
  return source.match(new RegExp(`(?<![\\w-])text-(?:${names})/[\\w[(.%-]+`, "g")) ?? [];
}

test("no text colour is faded", () => {
  const faded = Object.entries(sources).flatMap(([file, source]) => fadedTextIn(source).map((name) => ({ file, name })));
  expect(faded).toEqual([]);
});

test("the check for faded text finds each form and allows line heights", () => {
  expect(fadedTextIn('"p-2 text-plum/60 hover:text-berry-strong/[0.8]"')).toEqual([
    "text-plum/60",
    "text-berry-strong/[0.8",
  ]);
  expect(fadedTextIn('"text-sm/6 bg-plum/50 text-plum"')).toEqual([]);
});

test("body text is readable on every light background", () => {
  expect(css).toMatch(/body\s*{[^}]*color: var\(--color-plum\)/);
  for (const background of ["white", "pearl", "blush"]) {
    expect(contrast("plum", background)).toBeGreaterThanOrEqual(4.5);
  }
});

test("placeholder text is readable in a white field", () => {
  const share = Number(css.match(/::placeholder\s*{\s*color: color-mix\(in srgb, var\(--color-plum\) (\d+)%, var\(--color-white\)\)/)![1]) / 100;
  const mixed = [1, 3, 5].map((start) => {
    const [plum, white] = [colors.plum!, colors.white!].map((hex) => parseInt(hex.slice(start, start + 2), 16));
    return Math.round(plum! * share + white! * (1 - share)).toString(16).padStart(2, "0");
  });
  expect(ratio(`#${mixed.join("")}`, colors.white!)).toBeGreaterThanOrEqual(4.5);
});

test("one of the two focus ring colours stands out on every background", () => {
  const rule = css.match(/:focus-visible[^{]*{([^}]*)}/)![1];
  expect(rule).toContain("var(--color-plum)");
  expect(rule).toContain("var(--color-white)");
  for (const background of Object.keys(colors)) {
    const best = Math.max(contrast("plum", background), contrast("white", background));
    expect(best, background).toBeGreaterThanOrEqual(3);
  }
});

test("animation is off when the user asks for reduced motion", () => {
  const rule = css.match(/@media \(prefers-reduced-motion: reduce\) {([\s\S]*?)\n}/)![1];
  expect(rule).toContain("animation: none !important");
  expect(rule).toContain("transition: none !important");
});
