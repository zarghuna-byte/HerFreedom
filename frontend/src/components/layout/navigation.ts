import { useMe } from "../../hooks/useMe";
import type { IconName } from "../common/Icon";

export type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  /** Its name in the bottom bar on phones. A page without one is under "More". */
  barLabel?: string;
};

const PAGES: NavItem[] = [
  { to: "/app", label: "Command Center", icon: "dashboard" },
  { to: "/app/route", label: "SafeRoute", icon: "route", barLabel: "SafeRoute" },
  { to: "/app/map", label: "Safety Map", icon: "map", barLabel: "Map" },
  { to: "/app/risk", label: "Risk Intelligence", icon: "chart" },
  { to: "/app/help", label: "Nearby Help", icon: "help", barLabel: "Help" },
  { to: "/app/check-in", label: "Safety Check-in", icon: "check", barLabel: "Check-in" },
  { to: "/app/reports", label: "Community Reports", icon: "report" },
  { to: "/app/insights", label: "Reports & Insights", icon: "statistics" },
  { to: "/app/settings", label: "Settings & Privacy", icon: "settings" },
];

const MODERATION: NavItem = { to: "/app/moderation", label: "Moderation", icon: "moderation" };

/** The pages in their fixed order. Only moderators see the link to the moderation page. */
export function useNavItems(): NavItem[] {
  return useMe().account?.role === "moderator" ? [...PAGES, MODERATION] : PAGES;
}
