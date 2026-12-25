import { Link, useLocation } from "react-router";

import { useMe } from "../../hooks/useMe";

const LINK = "flex min-h-11 min-w-0 items-center rounded-control px-3 font-semibold whitespace-nowrap text-plum hover:bg-blush";

/** The user's name, or the way to sign in. The sign-in page gets the current page as `location.state.from`. */
export function AccountLink() {
  const me = useMe();
  const { pathname, search } = useLocation();

  if (me.status === "signed-in") {
    return (
      <Link to="/app/settings" className={LINK}>
        <span className="truncate">
          <span className="sr-only">Signed in as</span> {me.account.display_name}
        </span>
      </Link>
    );
  }
  if (me.status === "guest") {
    return (
      <Link to="/sign-in" state={{ from: pathname + search }} className={LINK}>
        Sign in
      </Link>
    );
  }
  // Without an answer from the server, it would be wrong to say that the user is signed out.
  return me.status === "unavailable" ? <p className="px-3 text-sm">Account not loaded</p> : null;
}
