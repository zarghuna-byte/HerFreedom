import { moderator, type Session } from "./accounts";

type AppPage = {
  path: string;
  /** As in `routes.tsx`. */
  title: string;
  /** Who opens it, if not a guest. */
  as?: Session;
  /** Not built when this list was written. Its test is skipped while the page says "Coming in this build". */
  soon?: true;
};

/** Every page of the app. A new page needs one line here, and `pages.spec.ts` then tests it. */
export const PAGES: AppPage[] = [
  { path: "/", title: "SheRoute: Your journey. Your choices. Your safety." },
  { path: "/sign-in", title: "Sign in", soon: true },
  { path: "/register", title: "Create an account", soon: true },
  { path: "/t/no-such-trip", title: "Shared trip" },
  { path: "/app", title: "Command Center", soon: true },
  { path: "/app/route", title: "SafeRoute" },
  { path: "/app/map", title: "Safety Map", soon: true },
  { path: "/app/risk", title: "Risk Intelligence" },
  { path: "/app/help", title: "Nearby Help" },
  { path: "/app/check-in", title: "Safety Check-in" },
  { path: "/app/reports", title: "Community Reports" },
  { path: "/app/insights", title: "Reports & Insights", soon: true },
  { path: "/app/settings", title: "Settings & Privacy", soon: true },
  { path: "/app/moderation", title: "Moderation", as: moderator },
  { path: "/app/no-such-page", title: "Page not found" },
];
