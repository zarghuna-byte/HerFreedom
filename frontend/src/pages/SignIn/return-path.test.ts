import { expect, test } from "vitest";

import { returnPath } from "./return-path";

test.each([
  "/",
  "/app",
  "/app/check-in",
  "/app/route?to=1&mode=walk",
  "/app/settings#privacy",
  "/t/some-token",
  "/app/map?next=https://evil.example",
])("%s is a page of SheRoute", (from) => {
  expect(returnPath(from)).toBe(from);
});

test.each([
  // Another site
  "//evil.example",
  "///evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "/\t/evil.example",
  "/\n/evil.example",
  "https://evil.example",
  "https:evil.example",
  "HTTPS://evil.example/app",
  "http://localhost:3000.evil.example/app",
  "http://localhost:3000@evil.example/app",
  "evil.example",
  "app",
  // The address parser takes the dots away, and two slashes at the start are left
  "/.//evil.example",
  "/app/..//evil.example",
  // Code
  "javascript:alert(1)",
  "java\nscript:alert(1)",
  " javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  // Encoded
  "%2F%2Fevil.example",
  "/%2Fevil.example",
  "/%2F%2Fevil.example",
  "/%5Cevil.example",
  "/%252Fevil.example",
  "%6Aavascript:alert(1)",
  // These two pages would send her straight back
  "/sign-in",
  "/sign-in?again=1",
  "/sign-in/",
  "/Sign-In",
  "/register",
  "/app/../sign-in",
  "/app/%2e%2e/sign-in",
  // Not a page
  "/apple",
  "/api/account/export",
  "",
  undefined,
  null,
  42,
  { pathname: "/app/map" },
  ["/app/map"],
])("%s is not used, so she goes to the app", (from) => {
  expect(returnPath(from)).toBe("/app");
});

test("the full address of our own site is not needed, so it is not accepted", () => {
  expect(returnPath(`${window.location.origin}/app/map`)).toBe("/app");
});
