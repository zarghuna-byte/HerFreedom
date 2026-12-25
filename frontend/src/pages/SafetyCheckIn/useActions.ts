import { useRef, useState } from "react";

import { api, type ApiError } from "../../services/api";

const LIMIT_MS = 15_000;

/** Like `api.post`, but it gives up after a while. On a weak network the page would otherwise wait without an end. */
export const post = <T>(path: string, body?: unknown) =>
  api.post<T>(path, body, { signal: AbortSignal.timeout(LIMIT_MS) });

type Result<Name> = { name: Name; text: string; failed: boolean };

/**
 * Sends what she presses, one after the other. So a late reply never shows an older state of the trip, and no press
 * is lost while another one is on its way.
 */
export function useActions<Name extends string>(onFailed: (error: ApiError) => void) {
  const [busy, setBusy] = useState<Name[]>([]);
  const [result, setResult] = useState<Result<Name> | null>(null);
  const last = useRef(Promise.resolve());

  /** `failed` says what did not happen. `action` returns what to say when it worked. */
  function run(name: Name, failed: string, action: () => Promise<string>) {
    setBusy((names) => [...names, name]);
    setResult(null);
    last.current = last.current.then(async () => {
      try {
        setResult({ name, text: await action(), failed: false });
      } catch (error) {
        setResult({ name, text: `${failed} ${(error as ApiError).message}`, failed: true });
        onFailed(error as ApiError);
      }
      setBusy((names) => names.filter((other) => other !== name));
    });
  }

  return { run, result, isBusy: (name: Name) => busy.includes(name) };
}
