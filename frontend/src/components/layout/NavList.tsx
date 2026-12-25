import type { MouseEvent } from "react";
import { NavLink } from "react-router";

import { Icon } from "../common/Icon";
import type { NavItem } from "./navigation";

type NavListProps = {
  items: NavItem[];
  onChoose?: (event: MouseEvent, to: string) => void;
};

/** Links to pages, one below the other. `NavLink` marks the current one with `aria-current`. */
export function NavList({ items, onChoose }: NavListProps) {
  return (
    <ul className="space-y-0.5">
      {items.map(({ to, label, icon }) => (
        <li key={to}>
          <NavLink
            to={to}
            end={to === "/app"}
            onClick={(event) => onChoose?.(event, to)}
            className="group flex min-h-11 items-center gap-3 rounded-control px-3 py-2 font-medium text-plum hover:bg-pearl aria-[current=page]:bg-blush aria-[current=page]:font-semibold"
          >
            <Icon name={icon} className="group-aria-[current=page]:stroke-berry-strong" />
            {label}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}
