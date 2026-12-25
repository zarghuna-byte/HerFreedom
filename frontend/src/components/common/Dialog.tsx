import { type ReactNode, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon } from "./Icon";
import { addDialog, findReturnTargets, handleDialogKey, restoreFocus } from "./open-dialogs";

type DialogProps = {
  open: boolean;
  /** Called on Escape and by the close button. A click beside the dialog does nothing, so no typed text is lost. */
  onClose: () => void;
  title: string;
  children: ReactNode;
};

/** The space at the sides. On a phone it does not grow with the text, which needs the room. */
const SIDES = "px-[min(1.25rem,6.25vw)] sm:px-6";

export function Dialog({ open, ...props }: DialogProps) {
  return open ? createPortal(<OpenDialog {...props} />, document.body) : null;
}

function OpenDialog({ onClose, title, children }: Omit<DialogProps, "open">) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [returnTo] = useState(findReturnTargets);
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => addDialog({ panel: panelRef.current!, close: () => close(), returnTo }), [returnTo]);
  // Not in the effect above: its clean-up runs while the closing dialogs are still on the page.
  useEffect(() => () => restoreFocus(returnTo), [returnTo]);

  // The header stays on top while the rest scrolls, so a focused element has to stop below it.
  useLayoutEffect(() => {
    panelRef.current!.style.scrollPaddingTop = `${headerRef.current!.offsetHeight + 12}px`;
  }, [title]);

  return (
    <div
      // Above the map, whose controls go up to 1000.
      className="fixed inset-0 z-[2000] flex items-end justify-center bg-plum/50 sm:items-center sm:p-6"
      // React would pass these on to the page around the opener, for example to its form.
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation(); // this also keeps the key from the listener on the document
        handleDialogKey(event.nativeEvent);
      }}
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
        className="max-h-[90dvh] w-full max-w-lg animate-rise overflow-y-auto overscroll-contain rounded-t-card bg-white shadow-raised outline-none sm:rounded-card"
      >
        {/* With large text, a long word may not fit beside the button. The button then gets its own row above the
            title. `items-end` is the top here, because `flex-wrap-reverse` turns the rows around. */}
        <div
          ref={headerRef}
          className={`sticky top-0 z-10 flex flex-wrap-reverse items-end gap-x-4 bg-white pt-4 pb-2 ${SIDES}`}
        >
          <h2 id={titleId} className="min-w-0 flex-1 basis-[min-content] pt-2 text-2xl break-words">
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-mr-2 ml-auto grid size-11 shrink-0 cursor-pointer place-items-center rounded-control hover:bg-blush"
          >
            <Icon name="close" />
          </button>
        </div>
        <div className={`pt-2 pb-6 ${SIDES}`}>{children}</div>
      </div>
    </div>
  );
}
