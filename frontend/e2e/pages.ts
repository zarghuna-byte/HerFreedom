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
  { path: "/", title: "SheRoute: Your journey. Your choices. Your safety." },
  { path: "/sign-in", title: "Sign in" },
  { path: "/register", title: "Create an account" },
  { path: "/no-such-page", title: "Page not found" },
  { path: "/app", title: "UK Overview", heading: "UK Mobility & Road Safety Overview" },
  { path: "/app/harassment", title: "Harassment Intelligence" },
  { path: "/app/women", title: "Women's Road Safety Explorer" },
  { path: "/app/collisions", title: "Collision Explorer" },
  { path: "/app/uk-map", title: "UK Safety & Mobility Map" },
  { path: "/app/risk", title: "Risk Intelligence" },
  { path: "/app/insights", title: "Mobility Insights" },
  { path: "/app/rumi", title: "Rumi Assistant" },
  { path: "/app/settings", title: "Settings & Privacy" },
  { path: "/app/no-such-page", title: "Page not found" },
];
