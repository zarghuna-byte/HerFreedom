import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { useLocation, useMatches } from "react-router";

import { useBackToClose } from "../../hooks/useBackToClose";
import { useMe } from "../../hooks/useMe";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

type ChatReply = components["schemas"]["ChatReply"];

/** One question and what came of it. */
export type Turn = { question: string } & (
  | { state: "answered"; reply: ChatReply }
  /** `slow` shows the emergency numbers while the answer is still on its way. */
  | { state: "waiting" | "slow" }
  | { state: "failed"; reason: string }
);

const SLOW_AFTER_MS = 2_000;
const GIVE_UP_AFTER_MS = 10_000;

/** Below this width the open chat covers the page. The classes with `lg:` and `max-lg:` have the same limit. */
const PHONE = "(width < 64rem)";

type Rumi = {
  isOpen: boolean;
  /** The chat is open and nothing of the page is visible, as on a phone. The Back button then minimises it. */
  coversPage: boolean;
  /** Minimises the chat and then runs `next`. A link needs this while the chat covers the page. */
  minimiseThen: (next: () => void) => void;
  open: () => void;
  /** Hides the chat. The conversation stays. */
  minimise: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  turns: Turn[];
  ask: (question: string) => void;
  /** What is in the text box. */
  draft: string;
  setDraft: (text: string) => void;
  clear: () => void;
  isIntroduced: boolean;
  dismissIntroduction: () => void;
};

const RumiContext = createContext<Rumi | null>(null);

export const useRumi = () => use(RumiContext)!;

/**
 * Holds the conversation, so it stays when the layout changes.
 *
 * Someone else may use this phone. So the conversation is only here, in the memory of the page: never in the
 * browser's storage, the address, the page title, the browser's history or the query cache. It is gone after
 * "Clear chat", a reload, leaving the site and signing out. Rumi's answer about privacy promises this.
 */
export function RumiProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [answered, setAnswered] = useState<Turn[]>([]);
  const [current, setCurrent] = useState<Turn | null>(null);
  const [draft, setDraft] = useState("");
  const [isIntroduced, setIsIntroduced] = useState(false);
  const request = useRef<AbortController>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const coversPage = usePhoneWidth() && isOpen;
  const minimiseThen = useBackToClose(coversPage, () => setIsOpen(false));

  const { pathname } = useLocation();
  // Whoever has the address of a shared trip can open it. So only an address that is the same for everyone is sent.
  const page = Object.keys(useMatches().at(-1)!.params).length === 0 ? pathname : null;

  async function ask(question: string) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    const isCurrent = () => request.current === controller;

    setCurrent({ question, state: "waiting" });
    const slow = setTimeout(() => isCurrent() && setCurrent({ question, state: "slow" }), SLOW_AFTER_MS);
    const giveUp = setTimeout(
      () => controller.abort(new DOMException("No answer in time", "TimeoutError")),
      GIVE_UP_AFTER_MS,
    );
    try {
      const body = { message: question, page };
      const reply = await api.post<ChatReply>("/api/chatbot/message", body, { signal: controller.signal });
      if (!isCurrent()) return;
      setAnswered((before) => [...before, { question, state: "answered", reply }]);
      setCurrent(null);
      // Until now the text stayed in the box, in case the question did not arrive.
      setDraft((text) => (text.trim() === question ? "" : text));
    } catch (error) {
      if (isCurrent()) setCurrent({ question, state: "failed", reason: (error as ApiError).message });
    } finally {
      clearTimeout(slow);
      clearTimeout(giveUp);
    }
  }

  function clear() {
    request.current?.abort();
    request.current = null;
    setAnswered([]);
    setCurrent(null);
    setDraft("");
  }
  const clearChat = useEffectEvent(clear);

  const me = useMe();
  // `undefined` while nobody knows. A guest who signs in is still the same person.
  const personId = me.status === "signed-in" ? me.account.id : me.status === "guest" ? null : undefined;
  const lastPersonId = useRef(personId);
  useLayoutEffect(() => {
    if (personId === undefined) return;
    if (lastPersonId.current && lastPersonId.current !== personId) clearChat();
    lastPersonId.current = personId;
  }, [personId]);

  useEffect(() => {
    // Browsers keep a page that was left, and show it again as it was when someone presses Back.
    const leave = () => flushSync(() => clearChat());
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);

  return (
    <RumiContext
      value={{
        isOpen,
        coversPage,
        minimiseThen,
        open: () => setIsOpen(true),
        minimise: () => setIsOpen(false),
        buttonRef,
        turns: current ? [...answered, current] : answered,
        ask: (question) => void ask(question),
        draft,
        setDraft,
        clear,
        isIntroduced,
        dismissIntroduction: () => setIsIntroduced(true),
      }}
    >
      {children}
    </RumiContext>
  );
}

function usePhoneWidth(): boolean {
  return useSyncExternalStore(watchPhoneWidth, () => window.matchMedia(PHONE).matches);
}

function watchPhoneWidth(onChange: () => void) {
  const list = window.matchMedia(PHONE);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}
