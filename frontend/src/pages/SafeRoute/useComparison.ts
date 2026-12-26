import { useEffect, useRef, useState } from "react";

import { api, ApiError, shownAccount, TOO_LATE } from "../../services/api";
import type { Answer, Question } from "./trip";

type Comparison =
  | { status: "idle" }
  /** She changed what she asks for, so the last answer, or the wait for it, is over. */
  | { status: "changed" }
  | { status: "running"; key: string }
  | { status: "done"; key: string; answer: Answer }
  | { status: "failed"; key: string; error: ApiError };

/**
 * Longer than any wait that can still end well. With every place for comparisons taken, 18 long ones on a busy computer
 * took up to 7 seconds. The slowest one that we know took 2, and 9 of those one after the other are 18. The largest
 * answer has 100 kB, which is up to 27 seconds more on the slowest mobile networks.
 */
const LIMIT_MS = 45_000;

/**
 * The comparison for `question`, asked for only by `compare`. An answer belongs to one question: as soon as that
 * changes, the answer goes away, and one that is still on its way is stopped. It lives in the page alone. TanStack
 * Query would keep her start and destination in its memory, and could ask again by itself.
 */
export function useComparison(question: Question | null): Comparison & { compare: () => void } {
  const [comparison, setComparison] = useState<Comparison>({ status: "idle" });
  const request = useRef<AbortController>(undefined);
  const key = JSON.stringify(question);
  if ("key" in comparison && comparison.key !== key) setComparison({ status: "changed" });

  function stop() {
    request.current?.abort();
    request.current = undefined;
  }
  useEffect(() => stop, [key]);

  async function compare() {
    if (!question) return;
    stop();
    const mine = (request.current = new AbortController());
    const timer = setTimeout(() => mine.abort(), LIMIT_MS);
    setComparison({ status: "running", key });
    // The server keeps the route only for someone with route history on. Every other comparison goes without a sign of
    // who she is, and so it cannot get into the list of someone else who has signed in in another tab.
    const account = shownAccount();
    const whose = account?.route_history ? { account: account.id } : { credentials: "omit" as const };
    try {
      const answer = await api.post<Answer>("/api/routes/compare", question, { signal: mine.signal, ...whose });
      if (request.current === mine) setComparison({ status: "done", key, answer });
    } catch (error) {
      // Only the limit stops `mine` while it is still the present request.
      const failure = mine.signal.aborted ? new ApiError("offline", TOO_LATE, 0) : (error as ApiError);
      if (request.current === mine) setComparison({ status: "failed", key, error: failure });
    }
    clearTimeout(timer);
  }

  return { ...comparison, compare };
}
