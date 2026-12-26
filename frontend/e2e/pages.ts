/**
 * Every page of the app. A new page needs one line here, and `pages.spec.ts` then tests it. `routes.test.tsx` fails
 * while a page is missing. It runs without a browser, so this file may not import anything of Playwright.
 */

type AppPage = {
  path: string;
  /** As in `routes.tsx`. */
  title: string;
  /** Who opens it, if not a guest. */
  as?: "moderator";
  /** A heading that shows that she got the page itself. For pages that show something else to other people. */
  heading?: string;
  /** What the browser reports as an error here, although all is well. */
  error?: RegExp;
  /** Not built yet. Its test is skipped, and fails as soon as the page is there and this mark is not needed. */
  soon?: true;
};

export const PAGES: AppPage[] = [
  { path: "/", title: "SheRoute: Your journey. Your choices. Your safety." },
  { path: "/sign-in", title: "Sign in", soon: true },
  { path: "/register", title: "Create an account", soon: true },
  {
    path: "/t/no-such-trip",
    title: "Shared trip",
    heading: "This link has ended",
    error: /status of 404 .*\/api\/shared-trips\/no-such-trip\)$/,
  },
  { path: "/no-such-page", title: "Page not found" },
  { path: "/app", title: "Command Center", soon: true },
  { path: "/app/route", title: "SafeRoute" },
  { path: "/app/map", title: "Safety Map" },
  { path: "/app/risk", title: "Risk Intelligence" },
  { path: "/app/help", title: "Nearby Help" },
  { path: "/app/check-in", title: "Safety Check-in" },
  { path: "/app/reports", title: "Community Reports" },
  { path: "/app/insights", title: "Reports & Insights" },
  { path: "/app/settings", title: "Settings & Privacy", soon: true },
  { path: "/app/moderation", title: "Moderation", as: "moderator", heading: "Before you decide" },
  { path: "/app/no-such-page", title: "Page not found" },
];
