import { Link } from "react-router";

import { Card } from "../../components/common/Card";
import { Icon, type IconName } from "../../components/common/Icon";

type Part = { to: string; name: string; icon: IconName; what: string; not: string; source: string };

/** Three kinds of evidence that must never be read as one. */
const GROUPS: { title: string; intro: string; parts: Part[] }[] = [
  {
    title: "What people here report",
    intro: "Concerns that people sent to SheRoute and a moderator approved.",
    parts: [
      {
        to: "/app/insights/reports",
        name: "Reports in numbers",
        icon: "report",
        what: "How many public reports there are, by type, time of day and month, and the file to download.",
        not: "It does not count what nobody reported.",
        source: "SheRoute community reports, Leeds",
      },
    ],
  },
  {
    title: "What national surveys say",
    intro: "Estimates for large areas. They have no places, so none of them is on the map.",
    parts: [
      {
        to: "/app/research/harassment",
        name: "Harassment research",
        icon: "statistics",
        what: "How many people experienced harassment, which kinds and in which settings.",
        not: "It says nothing about a street or a city.",
        source: "ONS, Crime Survey for England and Wales, year ending March 2026",
      },
      {
        to: "/app/insights/transport",
        name: "Transport research",
        icon: "bus",
        what: "How safe people feel on public transport and on the way to it.",
        not: "It is about feelings and experiences in a survey, not about police records.",
        source: "DfT, Personal Safety on Transport, Great Britain, 2025",
      },
    ],
  },
  {
    title: "What road-collision records show",
    intro: "Injury collisions in traffic that the police recorded. This is what SafeRoute counts along a route.",
    parts: [
      {
        to: "/app/research/women",
        name: "Women in road collisions",
        icon: "account",
        what: "Recorded casualties by sex, age and severity.",
        not: "It is not about harassment or violence.",
        source: "DfT, STATS19, Great Britain, 2021 to 2025",
      },
      {
        to: "/app/research/ml",
        name: "The three models",
        icon: "chart",
        what: "Random Forest, K-Means and Isolation Forest: what each one is for, how it was tested and where it fails.",
        not: "No model here says whether a place or a route is safe.",
        source: "DfT, STATS19, Great Britain, 2021 to 2025",
      },
    ],
  },
];

export default function Insights() {
  return (
    <div className="@container space-y-10 wrap-anywhere">
      <div>
        <h1 className="text-3xl">Insights</h1>
        <p className="mt-2 max-w-prose">
          The research behind SheRoute. These sources measure different things in different areas, so they stay apart
          here and everywhere in the app.
        </p>
      </div>
      {GROUPS.map(({ title, intro, parts }) => (
        <section key={title} aria-label={title}>
          <h2 className="text-2xl">{title}</h2>
          <p className="mt-1 max-w-prose">{intro}</p>
          <ul className="mt-4 grid gap-4 *:min-w-0 @2xl:grid-cols-2">
            {parts.map(({ to, name, icon, what, not, source }) => (
              <li key={to}>
                <Card className="flex h-full flex-col gap-2">
                  <h3 className="flex items-center gap-2 text-lg">
                    <Icon name={icon} />
                    <Link to={to} className="underline decoration-berry decoration-2 underline-offset-4">
                      {name}
                    </Link>
                  </h3>
                  <p>{what}</p>
                  <p className="font-semibold">{not}</p>
                  <p className="mt-auto pt-2 text-sm">{source}</p>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
