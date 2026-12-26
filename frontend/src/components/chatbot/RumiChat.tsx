import {
  Component,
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
type Emergency = ChatReply["emergency"];

const LONGEST_QUESTION = 500; // the limit of the API

/** Rumi does not recognise every urgent message, so it is likely that some of those without an answer are urgent. */
const opensNumbers = (turn: Turn) =>
  turn.state === "answered" ? turn.isLate || turn.reply.kind !== "answer" : turn.state !== "waiting";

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
          ? `${buttonClass("secondary")} min-h-[48px]! min-w-[48px] gap-[8px]! px-[12px]! py-0! leading-tight`
          : "grid size-(--dock-button) cursor-pointer place-items-center rounded-full border border-berry bg-white shadow-raised hover:bg-blush"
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
  const answerRef = useRef<HTMLParagraphElement>(null);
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

  const last = turns.at(-1);
  // Once they are open, they stay with the last question until the chat is cleared.
  const numbersAreOpen = turns.some(opensNumbers);
  const isInTime = last?.state === "answered" && !last.isLate;
  const scrolling = useScrolling({
    turnCount: turns.length,
    isWaiting: last?.state === "waiting",
    isUrgent: last?.state === "answered" && last.reply.kind === "urgent",
    numbersAreOpen,
  });

  useCoveredPage(coversPage, panelRef, scrolling.keepNumberInView);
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

  function send(question: string) {
    if (question.trim()) {
      scrolling.showNumber(); // to press "Try again", she can have scrolled all of them away
      ask(question.trim());
    }
    focusChat();
  }

  function openPage(event: MouseEvent, to: string) {
    if (!coversPage || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    minimiseThen(() => void navigate(to, { replace: to === pathname }));
  }

  function readAnswer() {
    scrolling.startAt(answerRef.current!);
    answerRef.current!.focus({ preventScroll: true });
  }

  // The words of this reply are with the numbers. An older urgent one has them at its own question.
  const withNumbers = turns
    .flatMap((turn) => (turn.state === "answered" && turn.reply.kind !== "answer" ? [turn.reply] : []))
    .at(-1);
  const numbers = numbersAreOpen && <Numbers key="numbers" emergency={withNumbers?.emergency} />;
  const numbersComeFirst = !isInTime || last.reply.kind === "urgent";

  return (
    <section
      ref={panelRef}
      role="dialog"
      aria-label="Chat with Rumi"
      tabIndex={-1}
      data-covers-page={coversPage || undefined}
      className="@container pointer-events-auto flex min-h-0 animate-rise flex-col outline-none max-lg:flex-1 lg:mr-4 lg:max-h-[min(40rem,100dvh-6.5rem)] lg:w-[27rem] lg:self-end lg:overflow-hidden lg:rounded-card lg:border lg:border-rose lg:bg-pearl lg:shadow-raised"
    >
      <div
        ref={scrolling.scrollerRef}
        // Without this, some browsers hold the place of what is in view as well, and the two add up.
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]"
      >
        <header
          ref={scrolling.headerRef}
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
          className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-3 px-[16px] py-4"
        >
          {turns.length === 0 && <Welcome onAsk={send} afterDismissing={focusChat} />}
          <HoldNumbers findPlace={scrolling.findPlace} returnTo={scrolling.returnTo}>
            {/* One list without groups. So the numbers stay the same element when the next question comes. */}
            {turns.flatMap((turn, index) => {
              const isLast = turn === last;
              const isLate = turn.state === "answered" && turn.isLate;
              return [
                // The same key while the question waits and after its answer, so it is announced only once.
                <Question key={`question ${index}`} ref={isLast ? scrolling.questionRef : undefined}>
                  {turn.question}
                </Question>,
                isLast && turn.state === "waiting" && <RumiMascot key="mascot" mood="think" size={48} />,
                isLast && turn.state !== "waiting" && !isInTime && (
                  <Notice key="notice" turn={turn} onAsk={send} onRead={readAnswer} />
                ),
                isLast && numbersComeFirst && numbers,
                turn.state === "answered" && (
                  <Answer
                    key={`answer ${index}`}
                    ref={isLast && isLate ? answerRef : undefined}
                    reply={turn.reply}
                    hasOwnWords={turn.reply.kind === "urgent" && turn.reply !== withNumbers}
                    isLast={isLast}
                    hasNumbers={numbersAreOpen}
                    onAsk={send}
                    onLink={openPage}
                  />
                ),
                isLast && !numbersComeFirst && numbers,
              ];
            })}
          </HoldNumbers>
        </div>
      </div>
      <Composer ref={boxRef} text={draft} onChange={setDraft} onSend={() => send(draft)} />
    </section>
  );
}

function Welcome({ onAsk, afterDismissing }: { onAsk: (question: string) => void; afterDismissing: () => void }) {
  const { isIntroduced, dismissIntroduction } = useRumi();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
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
    </div>
  );
}

function Question({ ref, children }: { ref?: Ref<HTMLParagraphElement>; children: string }) {
  return (
    <p
      ref={ref}
      dir="auto"
      className="max-w-[88%] justify-self-end rounded-card rounded-br-none bg-plum px-4 py-2.5 break-words whitespace-pre-wrap text-white not-first:mt-2"
    >
      <span className="sr-only">You: </span>
      {children}
    </p>
  );
}

type NoticeProps = { turn: Turn; onAsk: (question: string) => void; onRead: () => void };

/** Comes with the numbers when no answer does. From then on only its words change, so that nothing below it moves. */
function Notice({ turn, onAsk, onRead }: NoticeProps) {
  const { draft } = useRumi();
  const isAnswered = turn.state === "answered";
  return (
    <div className="rounded-card rounded-bl-none bg-amber-soft px-4 py-3 text-amber">
      <p>
        {turn.state === "slow" && "This takes longer than usual. You do not have to wait for the answer."}
        {turn.state === "failed" && turn.reason}
        {turn.state === "failed" && draft.trim() === turn.question && " Your question is still in the box."}
        {isAnswered && "The answer is here now. It is below the numbers."}
      </p>
      <Button variant="secondary" className="mt-3" onClick={isAnswered ? onRead : () => onAsk(turn.question)}>
        {isAnswered ? "Read the answer" : "Try again"}
      </Button>
    </div>
  );
}

type AnswerProps = {
  ref?: Ref<HTMLParagraphElement>;
  reply: ChatReply;
  /** The words that were with the numbers are here now. */
  hasOwnWords: boolean;
  /** Older ones lose their buttons, so that the conversation stays short. */
  isLast: boolean;
  hasNumbers: boolean;
  onAsk: (question: string) => void;
  onLink: (event: MouseEvent, to: string) => void;
};

function Answer({ ref, reply, hasOwnWords, isLast, hasNumbers, onAsk, onLink }: AnswerProps) {
  const openEmergencyPanel = useOpenEmergencyPanel();
  const { emergency, links, suggestions } = reply;
  return (
    <>
      <Bubble ref={ref}>
        {hasOwnWords && (
          // Off, because a screen reader has already read them with the numbers.
          <span aria-live="off" className="mb-2 block">
            {emergency.local && <LocalLine {...emergency.local} />}
            {emergency.text}
          </span>
        )}
        {reply.reply}
      </Bubble>
      {isLast && (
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
          {!hasNumbers && (
            <Button variant="quiet" className="justify-self-start px-0!" aria-haspopup="dialog" onClick={openEmergencyPanel}>
              <Icon name="phone" />
              See emergency numbers
            </Button>
          )}
        </>
      )}
    </>
  );
}

/** Without a reply, the text and the numbers come from the app itself, so they are there without a network. */
function Numbers({ emergency }: { emergency?: Emergency }) {
  return (
    <div className="rounded-card border border-red bg-white px-4 pt-3 pb-1">
      {emergency?.local && (
        <p>
          <LocalLine {...emergency.local} />
        </p>
      )}
      <p>
        {emergency?.text ??
          "If you are in danger now, press one of these numbers to call. A call needs a phone signal, not the internet."}
      </p>
      <EmergencyContactList contacts={emergency?.contacts} />
    </div>
  );
}

/** The first words of an emergency, in her language. For use in a paragraph. */
function LocalLine({ lang, text }: NonNullable<Emergency["local"]>) {
  return (
    <span lang={lang} dir={lang === "ur-Latn" ? "ltr" : "rtl"} className="mb-2 block text-lg font-semibold">
      {text}
    </span>
  );
}

/** With a `ref` it can take the focus. */
function Bubble({ ref, children }: { ref?: Ref<HTMLParagraphElement>; children: ReactNode }) {
  return (
    <p
      ref={ref}
      tabIndex={ref ? -1 : undefined}
      className="rounded-card rounded-bl-none bg-white px-4 py-3 leading-relaxed break-words shadow-card"
    >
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

type ScrollingOptions = { turnCount: number; isWaiting: boolean; isUrgent: boolean; numbersAreOpen: boolean };

/**
 * A reply starts at the top of the chat, and the numbers open with the first one in view. After that, only a question
 * that she sends moves them. Nothing else may take them from the place where she is about to press: not a longer text
 * above them, an answer or the keyboard. When she has scrolled all of them away, a question that she sends and an
 * urgent reply bring the first one back.
 */
function useScrolling({ turnCount, isWaiting, isUrgent, numbersAreOpen }: ScrollingOptions) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  /** The last question. What came of it starts after it. */
  const questionRef = useRef<HTMLParagraphElement>(null);
  /** The number that was brought into view last. It counts until she scrolls herself. */
  const kept = useRef<{ number: Element; scrollTop: number }>(null);

  const findNumbers = () => [...scrollerRef.current!.querySelectorAll('a[href^="tel:"]')];

  /** The part of the chat that the header does not cover, with some space at its edges. */
  function findView() {
    const { top, bottom } = scrollerRef.current!.getBoundingClientRect();
    const header = headerRef.current!;
    const covered = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
    return { top: top + covered + 12, bottom: bottom - 12, covered };
  }

  function findWholeNumber() {
    const view = findView();
    return findNumbers().find((number) => {
      const { top, bottom } = number.getBoundingClientRect();
      return top >= view.top - 12 && bottom <= view.bottom + 12;
    });
  }

  function findNumberInView() {
    // On a phone on its side, the keyboard leaves no room for a whole number. It is still the one to come back to.
    if (kept.current?.scrollTop === scrollerRef.current!.scrollTop) return kept.current.number;
    return findWholeNumber();
  }

  function scrollBy(distance: number, number?: Element) {
    const scroller = scrollerRef.current!;
    scroller.scrollTop += distance;
    kept.current = number ? { number, scrollTop: scroller.scrollTop } : null;
  }

  /** To the nearer edge, and nowhere when it is whole already. */
  function bringIntoView(number: Element) {
    const view = findView();
    const { top, bottom } = number.getBoundingClientRect();
    scrollBy(Math.max(bottom - view.bottom, Math.min(top - view.top, 0)), number);
  }

  function showNumber() {
    const [first] = findNumbers();
    if (first && !findWholeNumber()) bringIntoView(first);
  }

  const hasReplyOnly = !isWaiting && !numbersAreOpen;
  useLayoutEffect(() => {
    const view = findView();
    scrollerRef.current!.style.scrollPaddingTop = `${view.covered + 12}px`; // a focused element stops below the header
    kept.current = null;
    const start = questionRef.current?.nextElementSibling;
    if (!start) return;
    const toStart = start.getBoundingClientRect().top - view.top;
    const number = findNumbers()[0];
    if (!number) return scrollBy(toStart);
    // While she waits, the number goes to the lower edge. The answer then has room above it.
    const toNumber = number.getBoundingClientRect().bottom - view.bottom;
    scrollBy(isWaiting ? toNumber : Math.max(toStart, toNumber), number);
  }, [turnCount, numbersAreOpen, hasReplyOnly]); // `isWaiting` alone changes nothing once the numbers are open
  useLayoutEffect(() => {
    if (isUrgent) showNumber();
  }, [isUrgent]);

  return {
    scrollerRef,
    headerRef,
    questionRef,
    showNumber,
    startAt: (element: Element) => scrollBy(element.getBoundingClientRect().top - findView().top),

    /** Runs `resize`, which changes the height of the chat. */
    keepNumberInView(resize: () => void) {
      const number = findNumberInView();
      resize();
      if (number) bringIntoView(number);
    },

    /**
     * Where the first number is on the screen. If it is further down, where the first message is that she can read,
     * except for the one with the numbers: its words change.
     */
    findPlace(): Place | null {
      const view = findView();
      const [number] = findNumbers();
      const messages = [...(questionRef.current?.parentElement?.children ?? [])];
      const message = messages.find((message) => message.getBoundingClientRect().bottom > view.top);
      const isNear = number && (number.getBoundingClientRect().top < view.bottom || message?.contains(number));
      const element = isNear ? number : message;
      return element ? { element, top: element.getBoundingClientRect().top, inView: findNumberInView() } : null;
    },
    returnTo({ element, top, inView }: Place) {
      if (!element.isConnected) return;
      const moved = element.getBoundingClientRect().top - top;
      if (moved !== 0) scrollBy(moved, inView);
    },
  };
}

type Place = { element: Element; top: number; inView?: Element };

type HoldNumbersProps = { findPlace: () => Place | null; returnTo: (place: Place) => void; children: ReactNode };

/**
 * Keeps the numbers, or what she reads, where they are on the screen. It is a class, because React tells only a class
 * before a change.
 */
class HoldNumbers extends Component<HoldNumbersProps> {
  getSnapshotBeforeUpdate() {
    return this.props.findPlace();
  }
  componentDidUpdate(_props: HoldNumbersProps, _state: unknown, place: Place | null) {
    if (place) this.props.returnTo(place);
  }
  render() {
    return this.props.children;
  }
}

/** While the chat covers the page: nothing behind it takes the focus, and it ends above the keyboard on the screen. */
function useCoveredPage(
  coversPage: boolean,
  panelRef: { current: HTMLElement | null },
  keepNumberInView: (resize: () => void) => void,
) {
  const resizeAround = useEffectEvent(keepNumberInView);
  useLayoutEffect(() => {
    if (!coversPage) return;
    const dock = panelRef.current!.parentElement!;
    const behind = [...dock.parentElement!.children].filter((element) => element !== dock);
    for (const element of behind) element.setAttribute("inert", "");

    // The keyboard makes this smaller and leaves the page as large as it was. The Emergency button would be under it.
    const viewport = window.visualViewport;
    function fit() {
      if (viewport!.scale > 1.01) return; // she zooms in to read, which is not a keyboard
      resizeAround(() => {
        dock.style.top = `${viewport!.offsetTop}px`;
        dock.style.height = `${viewport!.height}px`;
      });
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
