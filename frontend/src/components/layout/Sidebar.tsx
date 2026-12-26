import { AccountLink } from "./AccountLink";
import { HomeLink } from "./Logo";
import { useNavItems } from "./navigation";
import { NavList } from "./NavList";

/** The navigation from 1024 px. Below that, `BottomBar` takes its place. */
export function Sidebar() {
  return (
    // The space at the bottom belongs to the Emergency button.
    <div className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-blush bg-white px-4 pt-3 pb-(--dock-height) lg:flex">
      <HomeLink />
      <nav aria-label="Main" className="-mx-1 mt-3 min-h-0 flex-1 overflow-y-auto px-1 py-1">
        <NavList items={useNavItems()} />
      </nav>
      <div className="border-t border-blush pt-1">
        <AccountLink withIcon />
      </div>
    </div>
  );
}
