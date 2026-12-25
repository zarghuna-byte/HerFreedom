import type { ReactNode } from "react";

import { EmergencyButton } from "../common/EmergencyPanel";

/**
 * What stays at the bottom of the screen: the Emergency button on the left, on every page, and under it
 * the navigation bar (`children`), if there is one.
 * The bottom right is free for Rumi's chat button, as the second child of the row, up to 64 by 64 px.
 */
export function Dock({ children }: { children?: ReactNode }) {
  return (
    // Above the map (1000) and under the dialogs (2000). Clicks beside the buttons reach the page.
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[1100] flex flex-col-reverse">
      {children}
      <div className="flex items-end justify-between px-4 pb-4 *:pointer-events-auto">
        <EmergencyButton />
      </div>
    </div>
  );
}
