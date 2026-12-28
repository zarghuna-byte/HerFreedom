import type { ReactNode } from "react";
import { Link } from "react-router";

import { RumiMascot } from "../../components/chatbot/RumiMascot";
import { Card } from "../../components/common/Card";
import { Icon } from "../../components/common/Icon";
import { useNavItems } from "../../components/layout/navigation";
import { Coverage } from "./Coverage";
import { focusSection, Section } from "./Section";

type Module = {
  /** The page in the app. Its name and icon come from the navigation. */
  to: string;
  text: string;
  /** What it does not do. */
  limit: string;
};

const SAFEROUTE: Module = {
  to: "/app/route",
  text: "Enter a start and a destination, on foot or by car. SafeRoute puts up to three routes side by side, with the distance, the time, the mapped walkways and the public places near each one.",
  limit: "Times do not include traffic. No route is called safe or unsafe.",
};

const GROUPS: { title: string; modules: Module[] }[] = [
  {
    title: "Before you leave",
    modules: [
      {
        to: "/app/map",
        text: "Approved community reports, public places, mapped walkways and past road collisions on one map. Filter the reports by type, month and time of day.",
        limit: "SheRoute looks for patterns only from 30 public reports, and it may find none.",
      },
      {
        to: "/app",
        text: "Your starting page. Type where you are going, and see your trip if you have started one.",
        limit: "Trips and saved routes need an account.",
      },
    ],
  },
  {
    title: "On the way",
    modules: [
      {
        to: "/app/check-in",
        text: "Set an arrival time, check in on the way, and send a link to your trip to someone you trust, from your own phone.",
        limit: "SheRoute can send one email if you are late, but only where email is set up. It is not an emergency service.",
      },
      {
        to: "/app/help",
        text: "Support services for women, each checked against its own page. Also hospitals, police and bus stops near a point you choose.",
        limit: "A listed place is not a confirmed refuge. Call ahead when you can.",
      },
    ],
  },
  {
    title: "Afterwards",
    modules: [
      {
        to: "/app/reports",
        text: "Report poor lighting, a bad walkway, harassment or another concern. You do not need an account.",
        limit: "A moderator reads each report before it appears.",
      },
      {
        to: "/app/insights",
        text: "Explore ONS and DfT transport-safety findings alongside historical road-collision patterns and the models used to study them.",
        limit: "Survey findings are aggregate. Collision models do not measure harassment or personal safety.",
      },
    ],
  },
];

/** As many columns as fit, so that large text gets one column on a wide screen too. */
const COLUMNS = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))]";

/** The link covers the whole text around it. */
const COVERING_LINK =
  "underline decoration-rose decoration-2 underline-offset-4 after:absolute after:inset-0 hover:decoration-berry-strong";

const ROUTE_QUESTIONS = [
  { question: "What does it show?", answer: "The facts about each route, next to each other." },
  { question: "Why this route?", answer: "When routes clearly differ: how, with the numbers." },
  { question: "How complete is the data?", answer: "The parts of the route that the map does not describe." },
];

export function Features() {
  return (
    <Section title="Tools for before, during and after a journey" className="bg-pearl">
      {(heading) => (
        <>
          <div className="max-w-3xl">{heading}</div>
          {/* The open questions above hang on a dotted line. These are there, so the line is solid. */}
          <ol className="mt-10 ml-[10px] space-y-14 border-l-4 border-berry pb-2 pl-[28px] sm:pl-[40px] lg:mt-14 lg:space-y-16">
            {GROUPS.map(({ title, modules }, index) => (
              <Stop key={title} title={title}>
                {index === 0 && <SafeRoute />}
                <ul className={`${COLUMNS} mt-7 gap-x-12 gap-y-10`}>
                  {modules.map((module) => (
                    <li key={module.to} className="relative flex flex-col">
                      <ModuleText {...module} />
                    </li>
                  ))}
                </ul>
              </Stop>
            ))}
            <Stop title="At any time">
              <Rumi />
            </Stop>
          </ol>
          <Coverage />
        </>
      )}
    </Section>
  );
}

function Stop({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="relative">
      <span className="absolute top-1.5 -left-[40px] size-[20px] rounded-full bg-berry sm:-left-[52px]" />
      <h3 className="text-2xl sm:text-3xl">{title}</h3>
      {children}
    </li>
  );
}

function SafeRoute() {
  return (
    <Card className={`${COLUMNS} mt-6 items-center gap-8 lg:p-8`}>
      <div className="relative flex flex-col">
        <ModuleText {...SAFEROUTE} />
      </div>
      <dl className="space-y-4 rounded-control bg-blush p-5 sm:p-6">
        {ROUTE_QUESTIONS.map(({ question, answer }) => (
          <div key={question}>
            <dt className="font-heading text-lg font-semibold">{question}</dt>
            <dd>{answer}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function ModuleText({ to, text, limit }: Module) {
  const { label, icon } = useNavItems().find((item) => item.to === to)!;
  return (
    <>
      <h4 className="flex items-center gap-3 font-heading text-xl font-semibold">
        <Icon name={icon} className="size-6! stroke-berry-strong" />
        <Link to={to} className={COVERING_LINK}>
          {label}
        </Link>
      </h4>
      <p className="mt-3 leading-relaxed">{text}</p>
      <Limit>{limit}</Limit>
    </>
  );
}

function Limit({ children }: { children: string }) {
  return (
    <p className="mt-auto pt-4 text-sm">
      <span className="block border-t-2 border-dotted border-rose pt-3">{children}</span>
    </p>
  );
}

function Rumi() {
  return (
    <div className="relative mt-7 flex max-w-2xl flex-wrap items-center gap-x-6 gap-y-3">
      <RumiMascot mood="idle" size={96} className="shrink-0" />
      <div className="flex-1 basis-60">
        <h4 className="font-heading text-xl font-semibold">
          <Link to="#rumi" onClick={() => focusSection("rumi")} className={COVERING_LINK}>
            Rumi
          </Link>
        </h4>
        <p className="mt-3 leading-relaxed">
          Explains in simple words what a page shows, how to plan a route and what happens to your data.
        </p>
        <Limit>Rumi is a guide with prepared answers, not a person and not an emergency service.</Limit>
      </div>
    </div>
  );
}
