import { useRef, useState } from "react";

import { api, type ApiError } from "../../services/api";

const LIMIT_MS = 15_000;

/** Like `api.post`, but it gives up after a while. On a weak network the page would otherwise wait without an end. */
export const post = <T>(path: string, body?: unknown) =>
  api.post<T>(path, body, { signal: AbortSignal.timeout(LIMIT_MS) });

/** The server can have got the request all the same. With any other error, it did not do what was asked. */
export const isUnclear = ({ code }: ApiError) => code === "offline" || code === "server_error";

/** For `run`. After every failure the page loads the trip again, so what the server has is soon on the screen. */
export const notDone = (refused: string, unclear: string) => (error: ApiError) =>
  `${isUnclear(error) ? unclear : refused} ${error.message}`;

export type Result = { text: string; failed: boolean };
type Results<Name extends string> = { [name in Name]?: Result | undefined };

/**
 * Sends what she presses, one after the other. So a late reply never shows an older state of the trip, and no press
 * is lost while another one is on its way.
 */
export function useActions<Name extends string>(onFailed: (error: ApiError) => void) {
  const [busy, setBusy] = useState<Name[]>([]);
  const [results, setResults] = useState<Results<Name>>({});
  const last = useRef(Promise.resolve());

  /** Forgets how `name` went. */
  function clear(name: Name) {
    setResults((all) => ({ ...all, [name]: undefined }));
  }

  /** Forgets what has worked. What failed stays until she tries that same action again. */
  function clearWhatWorked() {
    setResults((all) => {
      const failures = Object.entries<Result | undefined>(all).filter(([, result]) => result?.failed);
      return Object.fromEntries(failures) as Results<Name>;
    });
  }

  /**
   * `failed` says what did not happen, and the reason from the server follows. As a function it returns the whole text.
   * `action` returns what to say when it worked.
   */
  function run(name: Name, failed: string | ((error: ApiError) => string), action: () => Promise<string>) {
    const setResult = (result: Result) => setResults((all) => ({ ...all, [name]: result }));
    setBusy((names) => [...names, name]);
    clear(name);
    clearWhatWorked();
    last.current = last.current.then(async () => {
      try {
        setResult({ text: await action(), failed: false });
      } catch (thrown) {
        const error = thrown as ApiError;
        setResult({ text: typeof failed === "string" ? `${failed} ${error.message}` : failed(error), failed: true });
        onFailed(error);
      }
      setBusy((names) => names.filter((other) => other !== name));
    });
  }

  return { run, clear, results, isBusy: (name: Name) => busy.includes(name) };
}
