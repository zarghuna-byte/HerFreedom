import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { FACILITY_TYPE_KEYS, FACILITY_TYPES, facilityLegend } from "./facility-types";
import { Legend } from "./Legend";

test("the legend names each sign", () => {
  render(<Legend items={[{ sign: <svg />, label: "Report" }, ...facilityLegend(["police", "hospital"])]} />);
  const list = screen.getByRole("list", { name: "Signs on the map" });
  expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Report", "Police", "Hospital"]);
  for (const item of within(list).getAllByRole("listitem")) expect(item.querySelector("svg")).not.toBeNull();
});

test("no two types share an icon, so colour is never the only difference", () => {
  const icons = FACILITY_TYPE_KEYS.map((type) => FACILITY_TYPES[type].icon);
  expect(new Set(icons).size).toBe(6);
});
