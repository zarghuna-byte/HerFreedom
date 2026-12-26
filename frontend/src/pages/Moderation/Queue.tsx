import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../components/common/Button";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { Field } from "../../components/common/Field";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { type Category, keysOf } from "../../services/reports";
import { type Action, type ModeratorReport, ReportCard } from "./ReportCard";

type Reports = components["schemas"]["ReportQueue"];
type Status = ModeratorReport["status"];

const PAGE_SIZE = 50;

const LISTS: Record<Status, { label: string; count: (total: number) => string; empty: string }> = {
  pending: {
    label: "Waiting",
    count: (total) => (total === 1 ? "1 report is waiting" : `${total} reports are waiting`),
    empty: "Nothing is waiting",
  },
  approved: {
    label: "Approved",
    count: (total) => (total === 1 ? "1 approved report" : `${total} approved reports`),
    empty: "No approved reports",
  },
  rejected: {
    label: "Rejected",
    count: (total) => (total === 1 ? "1 rejected report" : `${total} rejected reports`),
    empty: "No rejected reports",
  },
};

type QueueProps = {
  /** Give the queue the same `key`, so that nothing of one moderator is left for the next. */
  accountId: string;
  /** The server says that this account may not moderate, or not any more. */
  onRefused: () => void;
};

/** The reports to decide on. They hold private texts, so they leave the memory as soon as this is closed. */
export function Queue({ accountId, onRefused }: QueueProps) {
  const client = useQueryClient();
  const [status, setStatus] = useState<Status>("pending");
  const [page, setPage] = useState(0);
  const [corrections, setCorrections] = useState<Record<string, Category>>({});
  const [deciding, setDeciding] = useState<{ id: string; action: Action } | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string; unclear: boolean } | null>(null);
  const [gone, setGone] = useState(false);
  const [decided, setDecided] = useState<ModeratorReport | null>(null);
  const [onMap, setOnMap] = useState<string | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const decidedHeading = useRef<HTMLHeadingElement>(null);
  const goneMessage = useRef<HTMLParagraphElement>(null);

  const allLists = ["moderation-reports", accountId];
  const { data, error, refetch } = useQuery<Reports, ApiError>({
    queryKey: [...allLists, status, page],
    queryFn: ({ signal }) =>
      api.get(`/api/moderation/reports?status=${status}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`, {
        signal,
        account: accountId,
      }),
    gcTime: 0,
  });

  // A problem is shown with its report. This one has left the list, as it does when only the reply was lost.
  const isLost =
    !!problem?.unclear && !!data && problem.id !== decided?.id && !data.reports.some(({ id }) => id === problem.id);
  useEffect(() => {
    if (isLost && document.activeElement === document.body) goneMessage.current!.focus(); // the button is gone
  }, [isLost]);

  const refused = error?.code === "not_allowed";
  useEffect(() => {
    if (refused) onRefused();
  }, [refused, onRefused]);
  if (refused) return null;

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  if (data && page >= pages) setPage(pages - 1); // the last page is empty now

  function show(nextStatus: Status, nextPage: number) {
    setStatus(nextStatus);
    setPage(nextPage);
    setDecided(null);
    setGone(false);
    setProblem(null);
  }

  function turnTo(nextPage: number) {
    flushSync(() => show(status, nextPage));
    listHeading.current!.focus();
  }

  async function decide(report: ModeratorReport, action: Action) {
    if (deciding) return;
    const category = corrections[report.id] ?? report.category;
    setDeciding({ id: report.id, action });
    setProblem(null);
    setGone(false);
    try {
      const decision: components["schemas"]["Decision"] = {
        action,
        ...(category !== report.category && { category }),
      };
      const result = await api.post<ModeratorReport>(`/api/moderation/reports/${report.id}`, decision, {
        signal: AbortSignal.timeout(20_000),
      });
      leaveOut(report.id);
      flushSync(() => {
        setDecided(result); // its id can be a new one
        setDeciding(null);
      });
      decidedHeading.current?.focus();
    } catch (reason) {
      const { status: code, message } = reason as ApiError;
      // The decision may be saved all the same. A login page of a Wi-Fi network can answer with 200.
      const unclear = code < 400 || code >= 500;
      if (code === 404) leaveOut(report.id);
      flushSync(() => {
        setDeciding(null);
        if (code === 404) {
          setGone(true);
          if (decided?.id === report.id) setDecided(null);
        } else {
          setProblem({
            id: report.id,
            unclear,
            text: unclear ? `${message} Your decision may not be saved. Try again.` : `Your decision is not saved. ${message}`,
          });
        }
      });
      goneMessage.current?.focus();
      if (!unclear && code !== 404 && code !== 403) return;
    }
    void client.invalidateQueries({ queryKey: allLists });
  }

  /** The old entry goes at once. The queue is loaded again right after, but that can fail. */
  function leaveOut(id: string) {
    setCorrections(({ [id]: _, ...others }) => others);
    client.setQueriesData<Reports>({ queryKey: allLists }, (before) => {
      if (!before) return before;
      const reports = before.reports.filter((report) => report.id !== id);
      return { reports, total: before.total - (before.reports.length - reports.length) };
    });
  }

  const cardOf = (report: ModeratorReport) => (
    <ReportCard
      report={report}
      category={corrections[report.id] ?? report.category}
      onCorrect={(category) => setCorrections((before) => ({ ...before, [report.id]: category }))}
      onDecide={(action) => void decide(report, action)}
      deciding={deciding?.id === report.id ? deciding.action : null}
      locked={!!deciding && deciding.id !== report.id}
      problem={problem?.id === report.id ? problem.text : null}
      onMap={onMap === report.id}
      onToggleMap={() => setOnMap(onMap === report.id ? null : report.id)}
    />
  );
  const reports = data?.reports.filter((report) => report.id !== decided?.id); // that one is shown above the list

  return (
    <>
      <fieldset role="radiogroup" aria-labelledby="list-legend" disabled={!!deciding}>
        <legend id="list-legend" className="font-semibold">
          Which reports?
        </legend>
        <div className="flex flex-wrap gap-x-6">
          {keysOf(LISTS).map((value) => (
            <Field
              key={value}
              type="radio"
              name="status"
              label={LISTS[value].label}
              checked={value === status}
              onChange={() => show(value, 0)}
            />
          ))}
        </div>
      </fieldset>

      {(gone || isLost) && (
        <p ref={goneMessage} role="alert" tabIndex={-1} className="scroll-mt-6 rounded-card bg-amber-soft p-4 text-amber">
          {isLost
            ? "This report has left the list, so your decision may be saved. Look for it under “Approved” or “Rejected”."
            : "This report is not there any more. Another moderator may have changed it. The list is loaded again."}
        </p>
      )}

      {decided && (
        <section aria-labelledby="decided-heading" className="space-y-3">
          <h2 id="decided-heading" ref={decidedHeading} tabIndex={-1} className="scroll-mt-6 text-2xl">
            Your last decision
          </h2>
          <p>This is saved. You can still change it here.</p>
          {cardOf(decided)}
        </section>
      )}

      <section aria-labelledby="list-heading" className="space-y-4">
        <h2 id="list-heading" ref={listHeading} tabIndex={-1} className="scroll-mt-6 text-2xl">
          {data ? LISTS[status].count(data.total) : "Reports"}
        </h2>
        {error && <ErrorState message={error.message} onRetry={() => void refetch()} />}
        {!reports && !error && <Skeleton label="Loading the reports" lines={6} />}
        {data?.total === 0 && <EmptyState title={LISTS[status].empty} />}
        {status === "pending" && !!data?.total && (
          <p>
            The oldest come first. Reports whose day is erased come after them, and reports that are marked “Over the
            limit” come last.
          </p>
        )}
        <ul className="space-y-4">
          {reports?.map((report) => (
            <li key={report.id}>{cardOf(report)}</li>
          ))}
        </ul>
        {pages > 1 && (
          <nav aria-label="Pages of the list" className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={page === 0 || !!deciding} onClick={() => turnTo(page - 1)}>
              Previous page
            </Button>
            <p>
              Page {page + 1} of {pages}
            </p>
            <Button variant="secondary" disabled={page + 1 >= pages || !!deciding} onClick={() => turnTo(page + 1)}>
              Next page
            </Button>
          </nav>
        )}
      </section>
    </>
  );
}
