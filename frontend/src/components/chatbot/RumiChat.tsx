import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";

import welcome from "../../content/rumi-welcome.json";
import type { components } from "../../services/api-types";
import { Button, buttonClass } from "../common/Button";
import { EmergencyContactList, useOpenEmergencyPanel } from "../common/EmergencyPanel";
import { Icon } from "../common/Icon";
import { findReturnTargets, restoreFocus } from "../common/open-dialogs";
import { RumiMascot } from "./RumiMascot";
import { type Turn, useRumi } from "./RumiProvider";

type ChatReply = components["schemas"]["ChatReply"];

const LONGEST_QUESTION = 500; // the limit of the API

/** Opens and minimises the chat. Its size is in pixels, because large text needs the room more. */
export function RumiButton() {
  const { isOpen, open, minimise, buttonRef } = useRumi();
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-haspopup={isOpen ? undefined : "dialog"}
      onClick={(event) => {
        event.currentTarget.focus(); // Safari does not do this, and the chat returns the focus here
        if (isOpen) minimise();
        else open();
      }}
      className={
        isOpen
          ? `${buttonClass("secondary")} min-w-[48px] gap-[8px]! px-[12px]!`
          : "grid size-[56px] cursor-pointer place-items-center rounded-full border border-berry bg-white shadow-raised hover:bg-blush"
      }
    >
      {isOpen ? <Icon name="chevron" className="size-[20px]!" /> : <RumiMascot mood="idle" size={44} />}
      {isOpen ? (
        <span className="sr-only @min-[18rem]:not-sr-only">
          Minimise <span className="sr-only">chat</span>
        </span>
      ) : (
        <span className="sr-only">Chat with Rumi</span>
      )}
    </button>
  );
}

/** The open chat. Below 1024 px it covers the page, down to the row with the Emergency button. */
export function RumiPanel() {
  const { coversPage, minimise, minimiseThen, buttonRef, turns, ask, draft, setDraft, clear } = useRumi();
  const panelRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const newestRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLInputElement>(null);
  const [returnTo] = useState(findReturnTargets);
  const { pathname } = useLocation();
  const navigate = useNavigate();

  /** On a touch screen, the text box would bring up the keyboard, and that covers half of the reply. */
  function focusChat() {
    const target = window.matchMedia("(pointer: coarse)").matches ? panelRef : boxRef;
    target.current!.focus({ preventScroll: true });
  }
  const takeFocus = useEffectEvent(focusChat);

  useCoveredPage(coversPage, panelRef);
  useLayoutEffect(() => takeFocus(), []);
  // The button of the chat comes last, for when the opener went away with its page.
  useEffect(
    () => () => restoreFocus(buttonRef.current ? [...returnTo, buttonRef.current] : returnTo),
    [returnTo, buttonRef],
  );

  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // Also when the focus is in the page, because on a wide screen the chat can hide what has the focus.
    if (!document.querySelector('[aria-modal="true"]')) minimise(); // otherwise the key is for the dialog on top
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onEscape(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  // A reply starts at the top of the chat. If it has numbers, the first one is always in view.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current!;
    const header = headerRef.current!;
    const covered = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
    scroller.style.scrollPaddingTop = `${covered + 12}px`; // a focused element has to stop below the header
    const newest = newestRef.current;
    if (!newest) return;
    const view = scroller.getBoundingClientRect();
    const number = newest.querySelector('a[href^="tel:"]');
    scroller.scrollTop += Math.max(
      newest.getBoundingClientRect().top - view.top - covered - 12,
      number ? number.getBoundingClientRect().bottom - view.bottom + 12 : -Infinity,
    );
  }, [turns.length, turns.at(-1)?.state]);

  function send(question: string) {
    if (question.trim()) ask(question.trim());
    focusChat();
  }

  function openPage(event: MouseEvent, to: string) {
    if (!coversPage || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    minimiseThen(() => void navigate(to, { replace: to === pathname }));
  }

  return (
    <section
      ref={panelRef}
      role="dialog"
      aria-label="Chat with Rumi"
      tabIndex={-1}
      data-covers-page={coversPage || undefined}
      className="@container pointer-events-auto flex min-h-0 animate-rise flex-col outline-none max-lg:flex-1 lg:mr-4 lg:max-h-[min(40rem,100dvh-6.5rem)] lg:w-[27rem] lg:self-end lg:overflow-hidden lg:rounded-card lg:border lg:border-rose lg:bg-pearl lg:shadow-raised"
    >
      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <header
          ref={headerRef}
          // It stays on top only where it leaves enough room for the messages.
          className="top-0 z-10 border-b border-blush bg-white px-[16px] py-1 [@media(min-height:480px)]:@min-[18rem]:sticky"
        >
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-x-3">
            <h2 className="flex items-center gap-2 text-xl">
              <RumiMascot mood="idle" size={36} />
              Rumi
            </h2>
            <Button
              variant="quiet"
              className="-mx-[12px] px-[12px]!"
              onClick={() => {
                clear();
                focusChat();
              }}
            >
              Clear chat
            </Button>
          </div>
        </header>
        <div
          role="log"
          aria-live="polite"
          aria-label="Messages"
          className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 px-[16px] py-4"
        >
          {turns.length === 0 && <Welcome onAsk={send} afterDismissing={focusChat} />}
          {turns.map((turn, index) => (
            <Exchange
              // The same number while the question waits and after its answer, so it is announced only once.
              key={index}
              turn={turn}
              newestRef={index === turns.length - 1 ? newestRef : undefined}
              onAsk={send}
              onLink={openPage}
            />
          ))}
        </div>
      </div>
      <Composer ref={boxRef} text={draft} onChange={setDraft} onSend={() => send(draft)} />
    </section>
  );
}

function Welcome({ onAsk, afterDismissing }: { onAsk: (question: string) => void; afterDismissing: () => void }) {
  const { isIntroduced, dismissIntroduction } = useRumi();
  return (
    <>
      {/* Not remembered after a reload: whoever finds a stored note in the browser knows that this chat was used. */}
      {!isIntroduced && (
        <div role="note" className="rounded-card border border-rose bg-white p-4 text-sm">
          <p>
            I give prepared answers. I am not a person and not an emergency service. In danger, press Emergency on this
            screen.
          </p>
          <p className="mt-2">
            SheRoute does not store your messages. Minimise only hides them. To remove them, press Clear chat, reload or
            close this page, or sign out.
          </p>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => {
              dismissIntroduction();
              afterDismissing();
            }}
          >
            Got it
          </Button>
        </div>
      )}
      <Bubble>{welcome.greeting} Type a short question, or choose one of these.</Bubble>
      <Questions questions={welcome.questions} onAsk={onAsk} />
    </>
  );
}

type ExchangeProps = {
  turn: Turn;
  /** Only for the last one. Older ones lose their buttons, so that the conversation stays short. */
  newestRef?: Ref<HTMLDivElement>;
  onAsk: (question: string) => void;
  onLink: (event: MouseEvent, to: string) => void;
};

function Exchange({ turn, newestRef, onAsk, onLink }: ExchangeProps) {
  const { draft } = useRumi();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p
        dir="auto"
        className="max-w-[88%] justify-self-end rounded-card rounded-br-none bg-plum px-4 py-2.5 break-words whitespace-pre-wrap text-white"
      >
        <span className="sr-only">You: </span>
        {turn.question}
      </p>
      <div ref={newestRef} className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {turn.state === "waiting" && <RumiMascot mood="think" size={48} />}
        {turn.state === "slow" && (
          <WithoutAnswer>
            <p>This takes longer than usual. You do not have to wait for the answer.</p>
          </WithoutAnswer>
        )}
        {turn.state === "failed" && (
          <WithoutAnswer>
            <p>
              {turn.reason}
              {draft.trim() === turn.question && " Your question is still in the box."}
            </p>
            <Button variant="secondary" className="mt-3" onClick={() => onAsk(turn.question)}>
              Try again
            </Button>
          </WithoutAnswer>
        )}
        {turn.state === "answered" && (
          <Answer reply={turn.reply} isNewest={!!newestRef} onAsk={onAsk} onLink={onLink} />
        )}
      </div>
    </div>
  );
}

/** The numbers come from the app itself here, so they are there without a network. */
function WithoutAnswer({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="rounded-card rounded-bl-none bg-amber-soft px-4 py-3 text-amber">{children}</div>
      <Numbers>
        <p>If you are in danger now, press one of these numbers to call. A call needs a phone signal, not the internet.</p>
      </Numbers>
    </>
  );
}

function Answer({
  reply: { kind, reply, emergency, links, suggestions },
  isNewest,
  onAsk,
  onLink,
}: { reply: ChatReply; isNewest: boolean } & Pick<ExchangeProps, "onAsk" | "onLink">) {
  const openEmergencyPanel = useOpenEmergencyPanel();
  const numbers = (
    <Numbers contacts={emergency.contacts}>
      {emergency.local && (
        <p
          lang={emergency.local.lang}
          dir={emergency.local.lang === "ur-Latn" ? "ltr" : "rtl"}
          className="mb-2 text-lg font-semibold"
        >
          {emergency.local.text}
        </p>
      )}
      <p>{emergency.text}</p>
    </Numbers>
  );
  return (
    <>
      {kind === "urgent" && numbers}
      <Bubble>{reply}</Bubble>
      {isNewest && (
        <>
          {links.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {links.map(({ label, path }) => (
                <Link key={path} to={path} className={buttonClass()} onClick={(event) => onLink(event, path)}>
                  {label}
                </Link>
              ))}
            </div>
          )}
          <Questions questions={suggestions} onAsk={onAsk} />
          {kind === "answer" && (
            <Button variant="quiet" className="justify-self-start px-0!" aria-haspopup="dialog" onClick={openEmergencyPanel}>
              <Icon name="phone" />
              See emergency numbers
            </Button>
          )}
          {/* Rumi does not recognise every urgent message, so it is likely that some of these are urgent. */}
          {kind === "fallback" && numbers}
        </>
      )}
    </>
  );
}

function Numbers({ contacts, children }: { contacts?: ChatReply["emergency"]["contacts"]; children: ReactNode }) {
  return (
    <div className="rounded-card border border-red bg-white px-4 pt-3 pb-1">
      {children}
      <EmergencyContactList contacts={contacts} />
    </div>
  );
}

function Bubble({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-card rounded-bl-none bg-white px-4 py-3 leading-relaxed break-words shadow-card">
      <span className="sr-only">Rumi: </span>
      {children}
    </p>
  );
}

function Questions({ questions, onAsk }: { questions: string[]; onAsk: (question: string) => void }) {
  if (questions.length === 0) return null;
  return (
    <ul aria-label="Questions to ask" className="flex flex-wrap gap-2">
      {questions.map((question) => (
        <li key={question} className="max-w-full">
          <Button variant="secondary" className="max-w-full text-left! break-words" onClick={() => onAsk(question)}>
            {question}
          </Button>
        </li>
      ))}
    </ul>
  );
}

type ComposerProps = {
  ref: Ref<HTMLInputElement>;
  text: string;
  onChange: (text: string) => void;
  onSend: () => void;
};

function Composer({ ref, text, onChange, onSend }: ComposerProps) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onSend();
  }
  return (
    <form onSubmit={submit} className="border-t border-blush bg-white px-[16px] py-2">
      <div className="mx-auto flex max-w-2xl items-center gap-2">
        <input
          ref={ref}
          aria-label="Your question"
          placeholder="Type a short question"
          value={text}
          onChange={(event) => onChange(event.target.value)}
          maxLength={LONGEST_QUESTION}
          dir="auto"
          enterKeyHint="send"
          // Browsers keep what was typed in a box for later, and some send it to a spelling service.
          autoComplete="off"
          spellCheck={false}
          className="min-h-[48px] min-w-0 flex-1 rounded-control border border-plum bg-white px-3 text-base text-plum"
        />
        <button
          type="submit"
          className="grid size-[48px] shrink-0 cursor-pointer place-items-center rounded-control bg-berry-strong text-white hover:bg-plum"
        >
          <Icon name="send" className="size-[24px]!" />
          <span className="sr-only">Send</span>
        </button>
      </div>
      <p role="status" className="mx-auto max-w-2xl text-sm">
        {text.length >= LONGEST_QUESTION && `A question can have ${LONGEST_QUESTION} characters. This is the limit.`}
      </p>
    </form>
  );
}

/** While the chat covers the page: nothing behind it takes the focus, and it ends above the keyboard on the screen. */
function useCoveredPage(coversPage: boolean, panelRef: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    if (!coversPage) return;
    const dock = panelRef.current!.parentElement!;
    const behind = [...dock.parentElement!.children].filter((element) => element !== dock);
    for (const element of behind) element.setAttribute("inert", "");

    // The keyboard makes this smaller and leaves the page as large as it was. The Emergency button would be under it.
    const viewport = window.visualViewport;
    function fit() {
      if (viewport!.scale > 1.01) return; // she zooms in to read, which is not a keyboard
      dock.style.top = `${viewport!.offsetTop}px`;
      dock.style.height = `${viewport!.height}px`;
    }
    if (viewport) fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);

    return () => {
      for (const element of behind) element.removeAttribute("inert");
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      dock.style.top = dock.style.height = "";
    };
  }, [coversPage, panelRef]);
}
