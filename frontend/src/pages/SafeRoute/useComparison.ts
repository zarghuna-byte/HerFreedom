import { useEffect, useRef, useState } from "react";

import { api, type ApiError } from "../../services/api";
import type { Answer, Question } from "./trip";

type Comparison =
  | { status: "idle" }
  /** She changed what she asks for, so the last answer, or the wait for it, is over. */
  | { status: "changed" }
  | { status: "running"; key: string }
  | { status: "done"; key: string; answer: Answer }
  | { status: "failed"; key: string; error: ApiError };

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

  useEffect(() => () => request.current?.abort(), [key]);

  async function compare() {
    if (!question) return;
    request.current?.abort();
    const { signal } = (request.current = new AbortController());
    setComparison({ status: "running", key });
    try {
      const answer = await api.post<Answer>("/api/routes/compare", question, { signal });
      if (!signal.aborted) setComparison({ status: "done", key, answer });
    } catch (error) {
      if (!signal.aborted) setComparison({ status: "failed", key, error: error as ApiError });
    }
  }

  return { ...comparison, compare };
}
