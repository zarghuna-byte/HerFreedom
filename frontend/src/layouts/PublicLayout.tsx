import { Link } from "react-router";

import { buttonClass } from "../components/common/Button";
import { AccountLink } from "../components/layout/AccountLink";
import { Dock } from "../components/layout/Dock";
import { HomeLink } from "../components/layout/Logo";
import { Main } from "../components/layout/Main";
import { useMe } from "../hooks/useMe";

/** Around the pages outside the app: the home page, signing in, and a shared trip. */
export function PublicLayout() {
  const isGuest = useMe().status === "guest";
  return (
    <Main className="pb-20">
      <header className="border-b border-blush bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-2 px-4 py-2.5 sm:px-6 lg:px-10">
          <HomeLink />
          <div className="flex items-center gap-1 sm:gap-3">
            {isGuest && <AccountLink />}
            <Link to="/app" className={buttonClass("secondary")}>
              Open app
            </Link>
          </div>
        </div>
      </header>
      <Dock className="bottom-4" />
    </Main>
  );
}
