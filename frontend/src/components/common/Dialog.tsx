import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon } from "./Icon";

type DialogProps = {
  open: boolean;
  /** Called on Escape and by the close button. A click beside the dialog does nothing, so no typed text is lost. */
  onClose: () => void;
  title: string;
  children: ReactNode;
};

export function Dialog({ open, ...props }: DialogProps) {
  return open ? createPortal(<OpenDialog {...props} />, document.body) : null;
}

function OpenDialog({ onClose, title, children }: Omit<DialogProps, "open">) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Read before anything inside takes the focus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useLayoutEffect(() => {
    const panel = panelRef.current!;
    if (!panel.contains(document.activeElement)) panel.focus();
    // Nothing behind the dialog can be clicked, focused or read out.
    const behind = [...document.body.children].filter(
      (element) => !element.contains(panel) && !element.hasAttribute("inert"),
    );
    for (const element of behind) element.setAttribute("inert", "");
    return () => {
      for (const element of behind) element.removeAttribute("inert");
      opener?.focus();
    };
  }, [opener]);

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" && event.key !== "Tab") return;
    // React also passes this event to a dialog that this one was opened from.
    event.stopPropagation();
    if (event.key === "Escape") return onClose();

    const panel = panelRef.current!;
    const controls = tabbableIn(panel);
    const first = controls[0];
    const last = controls.at(-1);
    const focused = document.activeElement;
    if (event.shiftKey ? focused === first || focused === panel : focused === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  return (
    <div
      // Above the map, whose controls go up to 1000.
      className="fixed inset-0 z-[2000] flex items-end justify-center bg-plum/50 sm:items-center sm:p-6"
      onKeyDown={handleKeyDown}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault(); // keeps the focus inside
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="max-h-[90dvh] w-full max-w-lg animate-rise scroll-pt-20 overflow-y-auto overscroll-contain rounded-t-card bg-white shadow-raised outline-none sm:rounded-card"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 bg-white px-5 pt-4 pb-2 sm:px-6">
          <h2 id={titleId} className="pt-2 text-2xl">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-mr-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-control hover:bg-blush"
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="px-5 pt-2 pb-6 sm:px-6">{children}</div>
      </div>
    </div>
  );
}

function tabbableIn(panel: HTMLElement): HTMLElement[] {
  const candidates = panel.querySelectorAll<HTMLElement>(
    "a[href], button, input, select, textarea, summary, [tabindex]",
  );
  return [...candidates].filter(
    (element) => element.tabIndex >= 0 && !element.matches(":disabled") && (element.checkVisibility?.() ?? true),
  );
}
