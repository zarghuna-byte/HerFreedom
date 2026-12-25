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

  // Keeps the text inside the screen, or inside the dialog that holds it.
  useLayoutEffect(() => {
    if (!open) return;
    const text = textRef.current!;
    const button = buttonRef.current!.getBoundingClientRect();
    const frame = (buttonRef.current!.closest('[role="dialog"]') ?? document.documentElement).getBoundingClientRect();
    const centred = button.left + button.width / 2 - text.offsetWidth / 2;
    const left = Math.max(frame.left + 8, Math.min(centred, frame.right - 8 - text.offsetWidth));
    text.style.left = `${left - button.left}px`;
    const fitsBelow = button.bottom + text.offsetHeight <= Math.min(frame.bottom, window.innerHeight);
    const fitsAbove = button.top - text.offsetHeight >= Math.max(frame.top, 0);
    const above = !fitsBelow && fitsAbove;
    text.style.top = above ? "auto" : "100%";
    text.style.bottom = above ? "100%" : "auto";
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      className="relative -mx-2 -my-3 inline-block align-middle"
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
        className="absolute z-20 w-max max-w-64 rounded-control bg-plum px-3 py-2 text-left text-sm font-normal text-white shadow-raised"
      >
        {children}
      </span>
    </span>
  );
}
