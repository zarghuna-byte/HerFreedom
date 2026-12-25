import { Link, useLocation } from "react-router";

import { useMe } from "../../hooks/useMe";
import { Icon } from "../common/Icon";

const LINK =
  "flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-control px-3 font-semibold text-plum hover:bg-blush";

/** The user's name, or the way to sign in. The sign-in page gets the current page as `location.state.from`. */
export function AccountLink({ withIcon = false }: { withIcon?: boolean }) {
  const me = useMe();
  const { pathname, search, state } = useLocation();
  const icon = withIcon && <Icon name="account" />;

  if (me.status === "signed-in") {
    return (
      <Link to="/app/settings" className={LINK}>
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
      <Link to="/sign-in" state={{ from }} className={`${LINK} whitespace-nowrap`}>
        {icon}
        Sign in
      </Link>
    );
  }
  if (me.status === "loading") return null;
  // Without an answer from the server, it would be wrong to say that the user is signed out.
  return (
    <button type="button" onClick={me.retry} className={`${LINK} text-left text-sm`}>
      <span>
        Account not loaded. <span className="underline underline-offset-4 whitespace-nowrap">Try again</span>
      </span>
    </button>
  );
}
