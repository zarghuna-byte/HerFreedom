import type { ComponentType } from "react";
import type { RouteObject } from "react-router";

import { EmergencyButton, EmergencyProvider } from "./components/common/EmergencyPanel";
import { Skeleton } from "./components/common/Skeleton";
import { PageBody } from "./components/layout/PageBody";
import { AppLayout } from "./layouts/AppLayout";
import { PublicLayout } from "./layouts/PublicLayout";
import { RootLayout, type RouteHandle } from "./layouts/RootLayout";
import { NotFound } from "./pages/NotFound";
import { PageError } from "./pages/PageError";
import { ApiError } from "./services/api";

type PageFile = { default: ComponentType };

/** A page in its own file, which the browser loads when the page is opened. */
function page(path: string, handle: RouteHandle, load: () => Promise<PageFile>): RouteObject {
  return {
    path,
    handle,
    lazy: async () => {
      try {
        return { Component: (await load()).default };
      } catch (error) {
        throw pageFileError(error);
      }
    },
  };
}

/** Tells a file that did not arrive from a bug in the file. Only the words of each browser show the difference. */
export function pageFileError(error: unknown): unknown {
  const didNotArrive = error instanceof Error && /imported module|importing a module|preload css/i.test(error.message);
  if (!didNotArrive) return error;
  const message = "We could not load this page. Check your internet connection and try again.";
  return new ApiError("offline", message, 0, { cause: error });
}

function notFound(path: string): RouteObject {
  return { path, handle: { title: "Page not found" } satisfies RouteHandle, Component: NotFound };
}

/** What a layout shows while its page loads, or when the page fails. */
const inLayout = {
  HydrateFallback: () => (
    <PageBody>
      <Skeleton label="Loading the page" />
    </PageBody>
  ),
  ErrorBoundary: () => (
    <PageBody>
      <PageError />
    </PageBody>
  ),
};

export const routes: RouteObject[] = [
  {
    Component: RootLayout,
    // Only when a layout itself fails.
    ErrorBoundary: () => (
      <EmergencyProvider>
        <main>
          <PageBody>
            <PageError />
            <div className="mt-6">
              <EmergencyButton />
            </div>
          </PageBody>
        </main>
      </EmergencyProvider>
    ),
    children: [
      {
        Component: PublicLayout,
        children: [
          {
            ...inLayout,
            children: [
              page(
                "/",
                { title: "SheRoute: Compare journeys in Leeds and decide for yourself" },
                () => import("./pages/LandingPage"),
              ),
            ],
          },
          {
            ...inLayout,
            Component: PageBody,
            children: [
              page("/sign-in", { title: "Sign in" }, () => import("./pages/SignIn")),
              page("/register", { title: "Create an account" }, () => import("./pages/Register")),
              page("/t/:token", { title: "Shared journey", secretAddress: true }, () => import("./pages/SharedTrip")),
              notFound("*"),
            ],
          },
        ],
      },
      {
        Component: AppLayout,
        children: [
          // These two bring their own width, so that the map can fill the window.
          {
            ...inLayout,
            children: [
              page("/app/map", { title: "Safety Map" }, () => import("./pages/SafetyMap")),
              page("/app/route", { title: "SafeRoute" }, () => import("./pages/SafeRoute")),
            ],
          },
          {
            ...inLayout,
            Component: PageBody,
            children: [
              page("/app", { title: "Dashboard" }, () => import("./pages/CommandCenter")),
              page("/app/help", { title: "Nearby Help" }, () => import("./pages/NearbyHelp")),
              page("/app/check-in", { title: "Safety Check-in" }, () => import("./pages/SafetyCheckIn")),
              page("/app/reports", { title: "Community Reports" }, () => import("./pages/CommunityReports")),
              page("/app/insights", { title: "Insights" }, () => import("./pages/Insights")),
              page("/app/insights/reports", { title: "Reports in numbers" }, () => import("./pages/ReportsInsights")),
              page("/app/insights/transport", { title: "Transport Research" }, () => import("./pages/MobilityInsights")),
              page("/app/rumi", { title: "Rumi Assistant" }, () => import("./pages/RumiAssistant")),
              page("/app/research/ml", { title: "ML Research" }, () => import("./pages/RiskIntelligence")),
              page("/app/research/women", { title: "Women’s Road Safety Research" }, () => import("./pages/WomensRoadSafety")),
              page("/app/research/harassment", { title: "Harassment Research" }, () => import("./pages/HarassmentIntelligence")),
              page("/app/moderation", { title: "Community Report Moderation" }, () => import("./pages/Moderation")),
              page("/app/settings", { title: "Settings & Privacy" }, () => import("./pages/Settings")),
              notFound("/app/*"),
            ],
          },
        ],
      },
    ],
  },
];
