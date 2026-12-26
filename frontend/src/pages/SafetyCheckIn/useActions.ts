import { useRef, useState } from "react";

import { type Press, useTellOutcome } from "../../hooks/useOutcome";
import { api, type ApiError, shownAccount } from "../../services/api";

const LIMIT_MS = 15_000;

/**
 * Like `api.post`, for the account of the press. It gives up after a while: on a weak network the page would otherwise
 * wait without an end.
 */
type Post = <T>(path: string, body?: unknown) => Promise<T>;

/** The server can have got the request all the same. With any other error, it did not do what was asked. */
export const isUnclear = ({ code }: ApiError) => code === "offline" || code === "server_error";

/** For `run`. After every failure the page loads the trip again, so what the server has is soon on the screen. */
export const notDone = (refused: string, unclear: string) => (error: ApiError) =>
  `${isUnclear(error) ? unclear : refused} ${error.message}`;

export type Result = { text: string; failed: boolean };
type Results<Name extends string> = { [name in Name]?: Result | undefined };

/**
 * Sends what she presses, one after the other. So a late reply never shows an older state of the trip, and no press
 * is lost while another one is on its way. When she has left the page, `NotDoneNotice` says what failed.
 */
export function useActions<Name extends Press>(onFailed: (error: ApiError) => void) {
  const [busy, setBusy] = useState<Name[]>([]);
  const [results, setResults] = useState<Results<Name>>({});
  const last = useRef(Promise.resolve());
  const tellOutcome = useTellOutcome();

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
  function run(name: Name, failed: string | ((error: ApiError) => string), action: (post: Post) => Promise<string>) {
    // Someone else can be signed in when its turn comes, and this must not become a press of theirs.
    const account = shownAccount()?.id;
    const press = { press: name, accountId: account, pressedAt: Date.now() };
    const post: Post = (path, body) => api.post(path, body, { signal: AbortSignal.timeout(LIMIT_MS), account });
    const setResult = (result: Result) => setResults((all) => ({ ...all, [name]: result }));
    setBusy((names) => [...names, name]);
    clear(name);
    clearWhatWorked();
    last.current = last.current.then(async () => {
      try {
        setResult({ text: await action(post), failed: false });
        tellOutcome(press);
      } catch (thrown) {
        const error = thrown as ApiError;
        setResult({ text: typeof failed === "string" ? `${failed} ${error.message}` : failed(error), failed: true });
        tellOutcome({ ...press, error });
        onFailed(error);
      }
      setBusy((names) => names.filter((other) => other !== name));
    });
  }

  /** Without a name: whether anything is on its way. */
  const isBusy = (name?: Name) => (name ? busy.includes(name) : busy.length > 0);

  return { run, clear, results, isBusy };
}
