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
};

export const PAGES: AppPage[] = [
  { path: "/", title: "SheRoute: Compare journeys in Leeds and decide for yourself" },
  { path: "/sign-in", title: "Sign in" },
  { path: "/register", title: "Create an account" },
  { path: "/t/no-such-trip", title: "Shared journey", error: /404/ },
  { path: "/no-such-page", title: "Page not found" },
  { path: "/app/map", title: "Safety Map" },
  { path: "/app/route", title: "SafeRoute" },
  { path: "/app", title: "Dashboard", heading: "Welcome to SheRoute" },
  { path: "/app/help", title: "Nearby Help" },
  { path: "/app/check-in", title: "Safety Check-in" },
  { path: "/app/reports", title: "Community Reports" },
  { path: "/app/insights", title: "Insights" },
  { path: "/app/insights/reports", title: "Reports in numbers" },
  { path: "/app/insights/transport", title: "Transport Research" },
  { path: "/app/rumi", title: "Rumi Assistant" },
  { path: "/app/research/ml", title: "ML Research" },
  { path: "/app/research/women", title: "Women’s Road Safety Research" },
  { path: "/app/research/harassment", title: "Harassment Research" },
  { path: "/app/moderation", title: "Community Report Moderation", as: "moderator" },
  { path: "/app/settings", title: "Settings & Privacy" },
  { path: "/app/no-such-page", title: "Page not found" },
];
