import { useState } from "react";
import { NavLink, useLocation } from "react-router";

import { Dialog } from "../common/Dialog";
import { Icon } from "../common/Icon";
import { useNavItems } from "./navigation";
import { NavList } from "./NavList";

const ITEM =
  "group flex h-full w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-control text-xs font-medium text-plum aria-[current]:font-semibold";
const ICON = "flex h-7 w-14 items-center justify-center rounded-full group-hover:bg-pearl group-aria-[current]:bg-blush";

/** The navigation below 1024 px: four pages, and "More" for the others. */
export function BottomBar() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const items = useNavItems();
  const others = items.filter((item) => !item.barLabel);
  const currentIsInMore = others.some((item) => item.to === pathname);

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-[1100] h-16 border-t border-blush bg-white px-1 py-1 lg:hidden"
    >
      <ul className="mx-auto flex h-full max-w-xl">
        {items
          .filter((item) => item.barLabel)
          .map((item) => (
            <li key={item.to} className="flex-1">
              <NavLink to={item.to} className={ITEM}>
                <span className={ICON}>
                  <Icon name={item.icon} className="group-aria-[current]:stroke-berry-strong" />
                </span>
                {item.barLabel}
              </NavLink>
            </li>
          ))}
        <li className="flex-1">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-current={currentIsInMore || undefined}
            onClick={(event) => {
              event.currentTarget.focus(); // Safari does not do this, and the dialog returns the focus here
              setOpen(true);
            }}
            className={ITEM}
          >
            <span className={ICON}>
              <Icon name="more" className="group-aria-[current]:stroke-berry-strong" />
            </span>
            More
          </button>
        </li>
      </ul>
      <Dialog open={open} onClose={() => setOpen(false)} title="More pages">
        <nav aria-label="More pages">
          <NavList items={others} onChoose={() => setOpen(false)} />
        </nav>
      </Dialog>
    </nav>
  );
}
