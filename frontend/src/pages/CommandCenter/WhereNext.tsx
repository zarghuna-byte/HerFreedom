import { Link } from "react-router";

import { Icon, type IconName } from "../../components/common/Icon";

const WAYS: { to: string; name: string; what: string; icon: IconName }[] = [
  { to: "/app/route", name: "SafeRoute", what: "Compare up to three routes for a trip.", icon: "route" },
  { to: "/app/map", name: "Safety Map", what: "Explore reports and available local map layers.", icon: "map" },
  { to: "/app/help", name: "Nearby Help", what: "Hospitals, pharmacies, police and transport.", icon: "help" },
  { to: "/app/check-in", name: "Safety Check-in", what: "Say when you will arrive, and check in.", icon: "check" },
  { to: "/app/reports", name: "Community Reports", what: "Share a concern for moderation.", icon: "report" },
];

/** The ways to what she can do now. They wait for no answer. */
export function WhereNext() {
  return (
    <nav aria-labelledby="next-heading">
      <h2 id="next-heading" className="text-2xl">
        Where to next?
      </h2>
      <ul className="mt-4 grid gap-3 *:min-w-0 @2xl:grid-cols-3">
        {WAYS.map(({ to, name, what, icon }) => (
          <li key={to} className="rounded-card border border-rose bg-white shadow-card hover:bg-blush">
            <Link to={to} className="flex h-full flex-wrap items-start gap-3 rounded-card p-4 max-sm:py-3">
              <Icon name={icon} className="mt-0.5" />
              {/* With large text there is no room beside the sign, and this goes under it. */}
              <span className="min-w-0 grow basis-32">
                <span className="block font-semibold underline decoration-berry decoration-2 underline-offset-4">
                  {name}
                </span>{" "}
                <span className="block text-sm">{what}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
