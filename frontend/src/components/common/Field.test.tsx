import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { Field } from "./Field";

const describedBy = (control: HTMLElement) =>
  (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)!.textContent);

test("the label, hint and error are linked to the control", () => {
  render(<Field label="Password" type="password" hint="At least 10 characters." error="This is too short." />);
  const input = screen.getByLabelText("Password");
  expect(input.getAttribute("type")).toBe("password");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(describedBy(input)).toEqual(["At least 10 characters.", "This is too short."]);
});

test("a field without a hint or an error has no empty links", () => {
  render(<Field label="Name" />);
  const input = screen.getByLabelText("Name");
  expect(input.hasAttribute("aria-describedby")).toBe(false);
  expect(input.hasAttribute("aria-invalid")).toBe(false);
});

test("it can be a select or a text area", async () => {
  render(
    <>
      <Field as="select" label="Category" defaultValue="other">
        <option value="lighting">Poor lighting</option>
        <option value="other">Other</option>
      </Field>
      <Field as="textarea" label="Description" rows={4} />
    </>,
  );
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Category" });
  await userEvent.selectOptions(select, "Poor lighting");
  expect(select.value).toBe("lighting");
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Description" }).rows).toBe(4);
});

test("a checkbox is switched by its label", async () => {
  render(<Field type="checkbox" label="Share my trip" hint="You can stop at any time." />);
  const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: "Share my trip" });
  expect(checkbox.checked).toBe(false);
  await userEvent.click(screen.getByText("Share my trip"));
  expect(checkbox.checked).toBe(true);
  expect(describedBy(checkbox)).toEqual(["You can stop at any time."]);
});

test("a description from the page is kept beside the hint and the error", () => {
  render(
    <>
      <p id="rules">Shown to your contact.</p>
      <Field label="Name" hint="First name is enough." error="Enter a name." aria-describedby="rules" />
      <Field label="Phone" aria-invalid />
    </>,
  );
  expect(describedBy(screen.getByLabelText("Name"))).toEqual([
    "Shown to your contact.",
    "First name is enough.",
    "Enter a name.",
  ]);
  expect(screen.getByLabelText("Phone").getAttribute("aria-invalid")).toBe("true");
});
