import { AccountLink } from "../components/layout/AccountLink";
import { BottomBar } from "../components/layout/BottomBar";
import { Dock } from "../components/layout/Dock";
import { HomeLink } from "../components/layout/Logo";
import { Main } from "../components/layout/Main";
import { Sidebar } from "../components/layout/Sidebar";

/** Around every page under /app: the navigation, the Emergency button and the page. */
export function AppLayout() {
  return (
    <div className="lg:flex">
      {/* The space at the bottom lets the end of a page scroll clear of the buttons and the bar. */}
      <Main className="min-w-0 flex-1 pb-36 lg:pb-20">
        <header className="flex items-center justify-between gap-4 border-b border-blush bg-white px-4 py-1.5 sm:px-6 lg:hidden">
          <HomeLink />
          <AccountLink />
        </header>
        <Sidebar />
        <BottomBar />
        <Dock className="bottom-19 lg:bottom-4" />
      </Main>
    </div>
  );
}
