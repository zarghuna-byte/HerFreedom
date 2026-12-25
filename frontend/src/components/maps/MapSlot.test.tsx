import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, type ReactNode, useState } from "react";
import { MemoryRouter } from "react-router";
import { expect, onTestFinished, test, vi } from "vitest";

import { lazyMap, MapSlot } from "./MapSlot";

type File = { default: ComponentType<{ name: string }> };

const FILE: File = { default: ({ name }) => <p>The map of {name}</p> };
const notArrived = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));

const inPage = (children: ReactNode) => (
  <MemoryRouter>
    <p>The list</p>
    <MapSlot className="h-64 sm:h-80">{children}</MapSlot>
  </MemoryRouter>
);

/** React reports a failure that it handled. */
function hideReports() {
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => report.mockRestore());
}

test("the page works while the map file is on its way, and the place for the map has its height", async () => {
  const Map = lazyMap(async () => FILE);
  render(inPage(<Map name="Peshawar" />));
  const loading = screen.getByRole("status");
  expect(loading.textContent).toContain("Loading the map");
  expect(loading.className).toContain("h-64 sm:h-80");
  // The lines under the map take their place too, or everything below the map moves when it arrives.
  const lines = screen.getByText(/The map pictures come from/).closest("[aria-hidden]")!;
  expect(lines.className).toContain("invisible");

  expect(await screen.findByText("The map of Peshawar")).toBeDefined();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/The map pictures come from/)).toBeNull(); // the real map brings its own
});

test("a map file that does not arrive leaves the page alone, and can be loaded again", async () => {
  hideReports();
  const user = userEvent.setup();
  const load = vi.fn<() => Promise<File>>(notArrived);
  const Map = lazyMap(load);
  render(inPage(<Map name="Peshawar" />));
  const message = await screen.findByText(/The map could not be loaded/);
  expect(message.closest(".h-64")).not.toBeNull(); // the list does not move up now
  expect(screen.getByText("The list")).toBeDefined();
  expect(load).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole("button", { name: "Load the map again" }));
  expect(await screen.findByText(/The map could not be loaded/)).toBeDefined();
  expect(load).toHaveBeenCalledTimes(2);

  load.mockResolvedValue(FILE);
  await user.click(screen.getByRole("button", { name: "Load the map again" }));
  expect(await screen.findByText("The map of Peshawar")).toBeDefined();
  expect(document.activeElement).not.toBe(document.body); // the button is gone, but not her place in the page
});

test("the next visit to the page also loads a missing file again, and a file that is here only once", async () => {
  hideReports();
  const load = vi.fn<() => Promise<File>>(notArrived);
  const Map = lazyMap(load);
  const first = render(inPage(<Map name="Peshawar" />));
  await screen.findByText(/The map could not be loaded/);
  first.unmount();

  load.mockResolvedValue(FILE);
  const second = render(inPage(<Map name="Peshawar" />));
  await screen.findByText("The map of Peshawar");
  second.unmount();
  render(inPage(<Map name="Saddar" />));
  expect(screen.getByText("The map of Saddar")).toBeDefined(); // at once
  expect(load).toHaveBeenCalledTimes(2);
});

test("a map that crashes can be shown again", async () => {
  hideReports();
  const user = userEvent.setup();
  let works = false;
  const Map = lazyMap(async () => ({
    default: function Crashing() {
      const [ok] = useState(() => works);
      if (!ok) throw new Error("Leaflet did not start");
      return <p>The map</p>;
    },
  }));
  render(inPage(<Map />));
  await screen.findByText(/The map could not be loaded/);
  works = true;
  await user.click(screen.getByRole("button", { name: "Load the map again" }));
  expect(await screen.findByText("The map")).toBeDefined();
});
