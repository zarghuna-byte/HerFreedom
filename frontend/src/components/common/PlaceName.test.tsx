import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { PlaceName } from "./PlaceName";

test("the name sets its own direction and the English name is shown", () => {
  render(<PlaceName name="قصہ خوانی بازار" nameEn="Qissa Khwani Bazaar" />);
  expect(screen.getByText("قصہ خوانی بازار").getAttribute("dir")).toBe("auto");
  expect(screen.getByText("Qissa Khwani Bazaar")).toBeDefined();
});

test.each([undefined, null, "", "Khyber Bazaar"])("the name stands alone when the English name is %s", (nameEn) => {
  const { container } = render(<PlaceName name="Khyber Bazaar" nameEn={nameEn} />);
  expect(container.textContent).toBe("Khyber Bazaar");
});
