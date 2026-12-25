import { type MouseEvent, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";

import { useBackToClose } from "../../hooks/useBackToClose";
import { Dialog } from "../common/Dialog";
import { Icon } from "../common/Icon";
import { useNavItems } from "./navigation";
import { NavList } from "./NavList";

const ITEM =
  "group flex min-h-[56px] w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-control text-xs font-medium text-plum aria-[current]:font-semibold";
// In pixels: when the text is large, it needs the room more than the icon does.
const ICON =
  "flex h-[28px] w-full max-w-[56px] items-center justify-center rounded-full group-hover:bg-pearl group-aria-[current]:bg-blush";
const ICON_IMAGE = "size-[20px]! group-aria-[current]:stroke-berry-strong";

/** The navigation below 1024 px: four pages, and "More" for the others. Large text gives it a second row. */
export function BottomBar() {
  const [open, setOpen] = useState(false);
  const closeThen = useBackToClose(open, () => setOpen(false));
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const items = useNavItems();
  const others = items.filter((item) => !item.barLabel);
  const currentIsInMore = others.some((item) => item.to === pathname);

  function openPage(event: MouseEvent, to: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return setOpen(false); // for example a new tab
    event.preventDefault();
    closeThen(() => void navigate(to, { replace: to === pathname }));
  }

  return (
    <nav
      aria-label="Main"
      className="pointer-events-auto border-t border-blush bg-white px-1 py-1 lg:hidden"
    >
      <ul className="mx-auto grid max-w-xl grid-cols-[repeat(auto-fit,minmax(3.5rem,1fr))]">
        {items
          .filter((item) => item.barLabel)
          .map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className={ITEM}>
                <span className={ICON}>
                  <Icon name={item.icon} className={ICON_IMAGE} />
                </span>
                {item.barLabel}
              </NavLink>
            </li>
          ))}
        <li>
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
              <Icon name="more" className={ICON_IMAGE} />
            </span>
            More
          </button>
        </li>
      </ul>
      <Dialog open={open} onClose={() => setOpen(false)} title="More pages">
        <nav aria-label="More pages">
          <NavList items={others} onChoose={openPage} />
        </nav>
      </Dialog>
    </nav>
  );
}
