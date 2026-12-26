import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { PhoneNumber } from "./PhoneNumber";

test.each(["15", "091 5278269", "+123456789012345"])("%s stays on one line and gets smaller where it is narrow", (number) => {
  render(<PhoneNumber number={number} />);
  const shown = screen.getByText(number);
  expect(shown.className).toContain("whitespace-nowrap");
  // Measured in the font of the app: no character of a number is wider than 0.65em. So the whole number is at most as
  // wide as the element around it.
  const [, perCharacter] = /^min\(1em, (?:calc\()?([\d.]+)cqw\)?\)$/.exec(shown.style.fontSize)!;
  expect(Number(perCharacter) * 0.65 * number.length).toBeLessThanOrEqual(100);
  expect(Number(perCharacter) * 0.65 * number.length).toBeGreaterThan(98);
});
