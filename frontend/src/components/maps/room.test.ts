import { expect, test } from "vitest";

import { largeText } from "../../test-utils";
import { roomForSign } from "./room";

/** The zoom buttons take 3.25rem on the right. A chosen sign reaches 28 pixels to each side of its point. */
test.each([16, 32])("with text of %i pixels, a sign is beside the zoom buttons and its name is on the map", (size) => {
  if (size === 32) largeText();
  const { paddingTopLeft, paddingBottomRight } = roomForSign();
  const [right, bottom] = paddingBottomRight;
  expect(right - 28).toBeGreaterThanOrEqual(3.25 * size);
  expect(right - 28).toBeLessThan(3.25 * size + 8); // or a small map has no room left for the sign
  expect(bottom).toBeGreaterThanOrEqual(18 + 2.25 * size); // the name is one line, 0.5rem under the sign
  expect(Math.min(...paddingTopLeft)).toBeGreaterThan(28);
});
