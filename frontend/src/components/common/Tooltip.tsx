import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { Icon } from "./Icon";

type TooltipProps = {
  /** The word being explained. The button is read out as "About {term}". */
  term: string;
  /** Plain text. Links and buttons do not work inside a tooltip. */
  children: ReactNode;
};

/** A small button to put after a technical term. It works with a mouse, a keyboard and touch. */
export function Tooltip({ term, children }: TooltipProps) {
  const textId = useId();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation(); // a dialog around the tooltip stays open
      setOpen(false);
    }
    function closeOnPressElsewhere(event: PointerEvent) {
      if (!wrapperRef.current!.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape, true);
    document.addEventListener("pointerdown", closeOnPressElsewhere, true);
    return () => {
      document.removeEventListener("keydown", closeOnEscape, true);
      document.removeEventListener("pointerdown", closeOnPressElsewhere, true);
    };
  }, [open]);

  // Places the text at the button: inside the dialog that holds it, or past its edge when the dialog is too short.
  // It does so on every frame, because the page can scroll and a dialog slides in.
  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current!;
    const text = textRef.current!;
    let frame: number;
    function place() {
      const at = button.getBoundingClientRect();
      const now = text.getBoundingClientRect();
      const panel = (button.closest('[role="dialog"]') ?? document.documentElement).getBoundingClientRect();
      const centred = at.left + (at.width - now.width) / 2;
      const left = Math.max(panel.left + 8, Math.min(centred, panel.right - 8 - now.width));
      const findRoom = (from: number, to: number) =>
        [at.bottom, at.top - now.height].find((top) => top >= from && top + now.height <= to);
      const top =
        findRoom(Math.max(panel.top, 0), Math.min(panel.bottom, window.innerHeight)) ??
        findRoom(0, window.innerHeight) ??
        window.innerHeight - now.height;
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

  return (
    <span
      ref={wrapperRef}
      className="-mx-2 -my-3 inline-block align-middle"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && document.activeElement !== buttonRef.current) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={`About ${term}`}
        aria-describedby={textId}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        className="grid size-11 cursor-pointer place-items-center rounded-control"
      >
        <Icon name="info" />
      </button>
      <span
        ref={textRef}
        id={textId}
        role="tooltip"
        hidden={!open}
        className="fixed top-0 left-0 z-20 w-max max-w-[min(16rem,calc(100vw-1rem))] rounded-control bg-plum px-3 py-2 text-left text-sm font-normal text-white shadow-raised"
      >
        {children}
      </span>
    </span>
  );
}
