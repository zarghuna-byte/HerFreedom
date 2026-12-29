import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";

import { useMe } from "../../hooks/useMe";
import { keepWhileSigningIn } from "../../pages/SafetyCheckIn/kept";
import { Icon } from "../common/Icon";

const LINK =
  "flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-control px-3 font-semibold text-plum hover:bg-blush";

/** The user's name, or the way to sign in. The sign-in page gets the current page as `location.state.from`. */
export function AccountLink({ withIcon = false }: { withIcon?: boolean }) {
  const me = useMe();
  const client = useQueryClient();
  const { pathname, search, state } = useLocation();
  const icon = withIcon && <Icon name="account" />;
  const linkRef = useRef<HTMLAnchorElement>(null);
  // While it asks again, the button stays where it is. Otherwise it would lose the focus.
  const [hasFailed, setHasFailed] = useState(false);
  const failsNow = me.status === "unavailable";
  if (me.status !== "loading" && hasFailed !== failsNow) setHasFailed(failsNow);

  if (me.status === "signed-in") {
    return (
      <Link ref={linkRef} to="/app/settings" className={LINK}>
        {icon}
        <span className="truncate">
          <span className="sr-only">Signed in as</span> {me.account.display_name}
        </span>
      </Link>
    );
  }
  if (me.status === "guest") {
    // These two pages pass on where the user came from.
    const from = ["/sign-in", "/register"].includes(pathname) ? state?.from : pathname + search;
    return (
      <Link
        ref={linkRef}
        to="/sign-in"
        state={{ from }}
        onClick={() => keepWhileSigningIn(client)}
        className={`${LINK} whitespace-nowrap`}
      >
        {icon}
        Sign in
      </Link>
    );
  }
  if (me.status === "loading" && !hasFailed) return null;
  // Without an answer from the server, it would be wrong to say that the user is signed out.
  return <NotLoaded onRetry={failsNow ? me.retry : undefined} nextRef={linkRef} />;
}

type NotLoadedProps = {
  /** Missing while it asks. */
  onRetry?: () => void;
  /** The link that takes the place of the button when there is an answer. It gets the focus if the button had it. */
  nextRef: RefObject<HTMLAnchorElement | null>;
};

function NotLoaded({ onRetry, nextRef }: NotLoadedProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  // It is here only after a failure. So when it asks, this is a new try.
  const hasRetried = useRef(false);
  useEffect(() => {
    if (!onRetry) hasRetried.current = true;
  }, [onRetry]);
  useLayoutEffect(() => {
    const here = buttonRef.current!;
    return () => {
      if (document.activeElement !== here) return; // it is still on the page now
      setTimeout(() => {
        if (document.activeElement === document.body) nextRef.current?.focus();
      });
    };
  }, [nextRef]);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-busy={!onRetry}
        aria-disabled={!onRetry}
        onClick={onRetry}
        className={`${LINK} text-left text-sm aria-busy:cursor-progress`}
      >
        {!onRetry && <Icon name="spinner" className="animate-spin" />}
        <span>
          Account not loaded. <span className="underline underline-offset-4 whitespace-nowrap">Try again</span>
        </span>
      </button>
      {/* The button looks the same after another failure. Empty while it asks, so each failure is news. */}
      <span role="status" className="sr-only">
        {hasRetried.current && onRetry && "Account still not loaded."}
      </span>
    </>
  );
}
