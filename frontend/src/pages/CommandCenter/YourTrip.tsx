import { type ReactNode, type RefObject, useState } from "react";
import { Link } from "react-router";

import { Badge } from "../../components/common/Badge";
import { Button, buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { Icon } from "../../components/common/Icon";
import type { Me } from "../../hooks/useMe";
import { useNow } from "../../hooks/useNow";
import { duration, whenOf } from "../../services/karachi-time";
import type { OpenTrip } from "./useSummary";

/** For links to the sign-in pages, which send her back here. */
const FROM_HERE = { from: "/app" };

type YourTripProps = {
  me: Me;
  accountId: string | null | undefined;
  /** Null when she has none, and undefined while nobody can tell. */
  trip: OpenTrip | null | undefined;
  /** The server says that nobody is signed in, and this tab still has to ask who is there. */
  sessionHasEnded: boolean;
  /** The server has answered another person than the one whom this tab knows, and the account is checked again. */
  isSomeoneElse: boolean;
  /** The numbers and her trip did not load, and the page says so above this. */
  failed: boolean;
  /** Takes the focus when a button in here goes away. */
  ref: RefObject<HTMLElement | null>;
};

/** The first thing on the page: her open trip, or what she can do about one. */
export function YourTrip({ ref, ...props }: YourTripProps) {
  const { accountId, sessionHasEnded, trip } = props;
  function checkAgain(retry: () => void) {
    ref.current!.focus({ preventScroll: true }); // the button goes away
    retry();
  }
  return (
    <section ref={ref} tabIndex={-1} aria-label="Your trip" className="outline-none">
      {accountId && !sessionHasEnded && <TripNews key={accountId} trip={trip} />}
      <State {...props} onCheckAgain={checkAgain} />
    </section>
  );
}

type StateProps = Omit<YourTripProps, "ref"> & { onCheckAgain: (retry: () => void) => void };

/** `Way` has a key, so it is the same link in all of these. It keeps the focus when her trip or her session ends. */
function State({ me, accountId, trip, sessionHasEnded, isSomeoneElse, failed, onCheckAgain }: StateProps) {
  const now = useNow();
  if ((accountId === undefined || isSomeoneElse) && me.status === "unavailable") {
    return (
      <Panel title="We could not check your account">
        <p>
          This does not mean that you are signed out, and an open trip goes on. {!failed && me.error.message}
        </p>
        {/* When the numbers failed too, their "Try again" is above this and also checks the account. */}
        {!failed && (
          <Button variant="secondary" onClick={() => onCheckAgain(me.retry)}>
            Check again
          </Button>
        )}
      </Panel>
    );
  }
  if (accountId === null || sessionHasEnded) {
    return (
      <Panel title="Sign in to see your trip">
        <p>Your recent routes show here too. If you have an open trip, it goes on.</p>
        <Way key="way" to="/sign-in" name="Sign in">
          <Link to="/register" state={FROM_HERE} className={buttonClass("secondary")}>
            Create an account
          </Link>
        </Way>
      </Panel>
    );
  }
  if (trip) {
    const arrival = Date.parse(trip.expected_arrival);
    const isLate = trip.status === "overdue" || arrival <= now;
    return (
      <Panel title={<>Your trip to {nameOf(trip)}</>} isLate={isLate}>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-lg font-semibold">Arrival at {whenOf(arrival, now)}</span>
          <Badge tone={isLate ? "amber" : "neutral"}>
            {isLate ? `${duration(Math.max(0, now - arrival))} late` : `in ${duration(arrival - now)}`}
          </Badge>
        </p>
        {isLate && (
          // Without a text that changes each minute, or a screen reader would read it out again and again.
          <div role="alert" className="flex flex-wrap gap-x-3 gap-y-1 rounded-control bg-amber-soft p-3 text-amber">
            <Icon name="alert" className="mt-0.5" />
            {/* With large text there is no room beside the sign, and this goes under it. */}
            <div className="min-w-0 grow basis-48">
              <p className="font-semibold">Your arrival time has passed</p>
              <p>SheRoute has told nobody. If someone should know, tell them yourself.</p>
            </div>
          </div>
        )}
        <Way key="way" to="/app/check-in" name="Open Safety Check-in" />
      </Panel>
    );
  }
  if (trip === null) {
    return (
      <Panel title="You have no open trip">
        <p>Say when you will arrive, and check in on the way.</p>
        <Way key="way" to="/app/check-in" name="Start a trip" />
      </Panel>
    );
  }
  if (failed) {
    return (
      <Panel title="We could not look for an open trip">
        <p>An open trip goes on. Safety Check-in looks for it again.</p>
        <Way key="way" to="/app/check-in" name="Open Safety Check-in" />
      </Panel>
    );
  }
  return <div aria-hidden className={`animate-pulse rounded-card bg-blush ${HEIGHT}`} />;
}

/** The same while it loads and after that, so that nothing under it moves on most screens. */
const HEIGHT = "min-h-46";

type PanelProps = { title: ReactNode; isLate?: boolean; children: ReactNode };

function Panel({ title, isLate = false, children }: PanelProps) {
  const border = isLate ? "border-2 border-amber!" : "";
  return (
    <Card className={`flex flex-col items-start justify-center gap-3 ${HEIGHT} ${border}`}>
      <h2 className="text-xl @2xl:text-2xl">{title}</h2>
      {children}
    </Card>
  );
}

type WayProps = { to: string; name: string; children?: ReactNode };

function Way({ to, name, children }: WayProps) {
  return (
    <div className="flex flex-wrap gap-3">
      <Link to={to} state={to === "/sign-in" ? FROM_HERE : undefined} className={buttonClass("primary")}>
        {name}
      </Link>
      {children}
    </div>
  );
}

/** Tells one time what changed since she opened this page. That can only come from another tab or device. */
function TripNews({ trip }: { trip: OpenTrip | null | undefined }) {
  const now = useNow();
  const [last, setLast] = useState<{ trip: typeof trip; news: ReactNode }>({ trip, news: null });
  if (trip !== undefined && trip !== last.trip) {
    setLast({ trip, news: (last.trip !== undefined && whatChanged(last.trip, trip, now)) || last.news });
  }
  return (
    <p role="status" className="mb-2 empty:mb-0">
      {last.news}
    </p>
  );
}

function whatChanged(before: OpenTrip | null, after: OpenTrip | null, now: number): ReactNode {
  if (!after) return before && <>Your trip to {nameOf(before)} is no longer open.</>;
  if (before?.destination_name !== after.destination_name) {
    return <>A trip to {nameOf(after)} was started in another tab or on another device.</>;
  }
  const arrival = Date.parse(after.expected_arrival);
  if (arrival === Date.parse(before.expected_arrival)) return null;
  return `Your arrival time is now ${whenOf(arrival, now)}.`;
}

/** A name in Urdu keeps to itself, and does not mix up the order of the words around it. */
const nameOf = (trip: OpenTrip) => <span dir="auto">{trip.destination_name}</span>;
