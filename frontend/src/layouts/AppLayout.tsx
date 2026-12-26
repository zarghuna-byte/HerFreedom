import { AccountLink } from "../components/layout/AccountLink";
import { BottomBar } from "../components/layout/BottomBar";
import { Dock } from "../components/layout/Dock";
import { LateTrip } from "../components/layout/LateTrip";
import { HomeLink } from "../components/layout/Logo";
import { Main } from "../components/layout/Main";
import { Sidebar } from "../components/layout/Sidebar";

/** Around every page under /app: the navigation, the Emergency button and the page. */
export function AppLayout() {
  return (
    <div className="lg:flex">
      {/* The space at the bottom lets the end of a page scroll clear of the buttons and the bar. */}
      <Main className="min-w-0 flex-1 pb-(--page-end)" top={<LateTrip />}>
        {/* Dock.css puts it beside the title of the page on a phone on its side. */}
        <header className="app-header flex flex-wrap items-center justify-between gap-x-4 border-b border-blush bg-white px-4 py-1.5 sm:px-6 lg:hidden">
          <HomeLink />
          <div className="flex min-w-0 grow basis-24 justify-end">
            <AccountLink />
          </div>
        </header>
        <Sidebar />
        <Dock>
          <BottomBar />
        </Dock>
      </Main>
    </div>
  );
}
