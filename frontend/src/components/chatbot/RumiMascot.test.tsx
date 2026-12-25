import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { RumiMascot } from "./RumiMascot";

const MOODS = ["idle", "wave", "think"] as const;

test("she is decoration unless she has a label", () => {
  const { container, rerender } = render(<RumiMascot mood="idle" size={64} />);
  expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  expect(screen.queryByRole("img")).toBeNull();

  rerender(<RumiMascot mood="idle" size={64} label="Rumi, the SheRoute guide" />);
  const image = screen.getByRole("img", { name: "Rumi, the SheRoute guide" });
  expect(image.hasAttribute("aria-hidden")).toBe(false);
});

test.each([32, 160])("at %i px each mood is a different drawing, so it shows without animation too", (size) => {
  const drawings = MOODS.map((mood) => {
    const { container, unmount } = render(<RumiMascot mood={mood} size={size} />);
    const drawing = container.querySelector("svg")!.innerHTML;
    unmount();
    return drawing;
  });
  expect(new Set(drawings).size).toBe(3);
});

test("two of her on one page do not share ids", () => {
  const { container } = render(MOODS.map((mood) => <RumiMascot key={mood} mood={mood} size={160} />));
  const ids = [...container.querySelectorAll("[id]")].map((element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test("reduced motion stops her: every animation is in CSS and asks for permission first", () => {
  const { container } = render(MOODS.map((mood) => <RumiMascot key={mood} mood={mood} size={160} />));
  expect(container.querySelector("animate, animateTransform, animateMotion, set")).toBeNull();

  const sheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync(`${import.meta.dirname}/RumiMascot.css`, "utf8"));
  const moving = [...sheet.cssRules].filter((rule) => /animation|transition/.test(rule.cssText));
  expect(moving.length).toBeGreaterThan(0);
  for (const rule of moving) {
    expect((rule as CSSMediaRule).media?.mediaText).toBe("(prefers-reduced-motion: no-preference)");
  }
});
