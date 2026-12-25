import { type ReactNode, useCallback, useState } from "react";
import { Link } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { type Account, useMe } from "../../hooks/useMe";
import { Queue } from "./Queue";
import { ACTIONS } from "./ReportCard";

export default function Moderation() {
  return (
    // With large text on a small phone, a long word breaks instead of making the page wider than the screen.
    <div className="space-y-6 wrap-anywhere">
      <h1 className="text-3xl">Moderation</h1>
      <ForModerators />
    </div>
  );
}

/** The API refuses everybody else too. This only says why, and does not ask it for the queue. */
function ForModerators() {
  const me = useMe();
  const [last, setLast] = useState<Account | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const refuse = useCallback(() => setRefused(last?.id ?? null), [last]);

  // While a check of the account fails, the last answer counts. Else a moment without network would close the queue
  // and throw away her corrections. As soon as the session is known to be over, it closes.
  if (me.status === "signed-in" && me.account !== last) setLast(me.account);
  if (me.status === "guest" && last) setLast(null);
  const account = me.status === "unavailable" ? last : me.account;

  if (me.status === "loading") return <Skeleton label="Loading your account" lines={4} />;
  if (me.status === "guest") {
    return (
      <EmptyState
        title="Sign in to moderate"
        action={
          <Link to="/sign-in" state={{ from: "/app/moderation" }} className={buttonClass()}>
            Sign in
          </Link>
        }
      >
        This page needs the account of a moderator.
      </EmptyState>
    );
  }
  if (!account && me.status === "unavailable") return <ErrorState message={me.error.message} onRetry={me.retry} />;
  if (!account) return null;
  if (account.role !== "moderator" || refused === account.id) {
    return (
      <EmptyState title="This page is for moderators">
        Your account cannot see the reports that wait for a decision. The approved ones are on the{" "}
        <Link to="/app/reports" className="font-semibold underline underline-offset-4">
          Community Reports
        </Link>{" "}
        page.
      </EmptyState>
    );
  }
  return (
    <>
      <Guide />
      <Queue key={account.id} accountId={account.id} onRefused={refuse} />
    </>
  );
}

function Guide() {
  return (
    <section aria-labelledby="guide-heading" className="space-y-4 rounded-card bg-blush p-5">
      <h2 id="guide-heading" className="text-2xl">
        Before you decide
      </h2>
      <dl className="space-y-3">
        <Term name={ACTIONS.approve_verified}>
          The report is about a real problem in a public place, and you checked it against a second source.
        </Term>
        <Term name={ACTIONS.approve_unverified}>
          The report is clear and believable. It passes moderation without an independent check, and the public list says
          so.
        </Term>
        <Term name={ACTIONS.reject}>
          The report is spam, an attack on a person, or not about a street or a public place. It is never shown.
        </Term>
      </dl>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          Correct the kind in your first decision. Harassment that is approved as something else is public at once. If
          you correct it later, someone who saw it before may recognise it.
        </li>
        <li>
          Reports about harassment or worrying conditions become public in the next month at the earliest, and only when
          their square has three or more. Look at the other reports of the square before you approve one.
        </li>
        <li>Do not try to find out who sent a report, and do not copy its texts anywhere.</li>
      </ul>
    </section>
  );
}

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-semibold">{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}
