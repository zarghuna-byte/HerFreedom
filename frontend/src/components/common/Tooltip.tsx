import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Icon } from "./Icon";

type TooltipProps = {
  /** The word being explained. The button is read out as "About {term}". */
  term: string;
  /** Plain text. Links and buttons do not work inside a tooltip. */
  children: ReactNode;
};

/** The mouse has this long to get from the button to the text. Its way often crosses the page beside the button. */
const WAY_TO_TEXT_MS = 500;

/** A small button to put after a technical term. It works with a mouse, a keyboard and touch. */
export function Tooltip({ term, children }: TooltipProps) {
  const textId = useId();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation(); // a dialog around the tooltip stays open
        setOpen(false);
      }
      // Large text on a small screen can be higher than the room for it.
      const text = textRef.current!;
      const step = { ArrowDown: 40, ArrowUp: -40 }[event.key];
      if (step && document.activeElement === buttonRef.current && text.scrollHeight > text.clientHeight) {
        event.preventDefault(); // the page stays where it is
        text.scrollTop += step;
      }
    }
    function closeOnPressElsewhere(event: PointerEvent) {
      if (!wrapperRef.current!.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", closeOnPressElsewhere, true);
    return () => {
      clearTimeout(closing.current);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", closeOnPressElsewhere, true);
    };
  }, [open]);

  // Places the text at the button: inside the dialog that holds it, or past its edge when the dialog is too short.
  // It does so on every frame, because the page can scroll and a dialog slides in.
  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current!;
    const text = textRef.current!;
    const dialog = button.closest('[role="dialog"]');
    let frame: number;
    function place() {
      // The bar and the buttons at the bottom of the screen lie over a page, and under a dialog.
      const kept = dialog ? 0 : parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
      const end = window.innerHeight - kept;
      text.style.maxHeight = `${end}px`;
      const at = button.getBoundingClientRect();
      const now = text.getBoundingClientRect();
      const panel = (dialog ?? document.documentElement).getBoundingClientRect();
      const centred = at.left + (at.width - now.width) / 2;
      const left = Math.max(panel.left + 8, Math.min(centred, panel.right - 8 - now.width));
      const findRoom = (from: number, to: number) =>
        [at.bottom, at.top - now.height].find((top) => top >= from && top + now.height <= to);
      const top =
        findRoom(Math.max(panel.top, 0), Math.min(panel.bottom, end)) ?? findRoom(0, end) ?? end - now.height;
      // Moved by the difference, because "fixed" does not start at the corner of the screen inside a transform.
      text.style.left = `${(parseFloat(text.style.left) || 0) + left - now.left}px`;
      text.style.top = `${(parseFloat(text.style.top) || 0) + top - now.top}px`;
      // The text is not cut off with the button when that is scrolled out of sight. jsdom has no elementsFromPoint.
      const inSight =
        document.elementsFromPoint?.(at.left + at.width / 2, at.top + at.height / 2).includes(button) ?? true;
      text.style.visibility = inSight ? "" : "hidden";
      frame = requestAnimationFrame(place);
    }
    place();
    return () => cancelAnimationFrame(frame);
  }, [open]);

  function onMouseEnter(event: ReactPointerEvent) {
    if (event.pointerType !== "mouse") return;
    clearTimeout(closing.current);
    setOpen(true);
  }
  function closeWithoutFocus() {
    if (document.activeElement !== buttonRef.current) setOpen(false);
  }

  return (
    <span ref={wrapperRef} className="-mx-2 -my-3 inline-block align-middle">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`About ${term}`}
        aria-describedby={textId}
        onPointerEnter={onMouseEnter}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") closing.current = setTimeout(closeWithoutFocus, WAY_TO_TEXT_MS);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        // With the Tab key, the page scrolls so far that there is room for the text under the button.
        className="grid size-11 scroll-mb-[min(16rem,calc(var(--free-height)-2.75rem))] cursor-pointer place-items-center rounded-control"
      >
        <Icon name="info" />
      </button>
      <span
        ref={textRef}
        id={textId}
        role="tooltip"
        hidden={!open}
        tabIndex={-1} // a browser makes a box that scrolls a stop of the Tab key, and the text would close there
        onPointerEnter={onMouseEnter}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") closeWithoutFocus();
        }}
        // Wider where the screen is low for the size of the text.
        className="fixed top-0 left-0 z-20 w-max max-w-[min(16rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-control bg-plum px-3 py-2 text-left text-sm font-normal text-white shadow-raised [@media(height<30rem)]:max-w-[min(32rem,calc(100vw-1rem))]"
      >
        {children}
      </span>
    </span>
  );
}
