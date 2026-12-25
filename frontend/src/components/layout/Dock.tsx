import type { ReactNode } from "react";

import { RumiButton, RumiPanel } from "../chatbot/RumiChat";
import { useRumi } from "../chatbot/RumiProvider";
import { EmergencyButton } from "../common/EmergencyPanel";

/**
 * What stays at the bottom of the screen: the Emergency button on the left and Rumi's chat button on the
 * right, on every page, and under them the navigation bar (`children`), if there is one.
 * The open chat is above the row. On a phone it takes the rest of the screen and the place of the bar.
 */
export function Dock({ children }: { children?: ReactNode }) {
  const { isOpen } = useRumi();
  return (
    // Above the map (1000) and under the dialogs (2000). Clicks beside the buttons reach the page.
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-[1100] flex flex-col-reverse ${isOpen ? "max-lg:top-0 max-lg:bg-pearl" : ""}`}
    >
      <div className={isOpen ? "hidden" : "contents"}>{children}</div>
      {/* The space at the sides is in pixels, because with large text the two buttons need all the room. */}
      <div
        className={`@container flex items-end justify-between gap-[8px] px-[16px] pb-[16px] *:pointer-events-auto ${isOpen ? "pt-[12px]" : ""}`}
      >
        <EmergencyButton />
        <RumiButton />
      </div>
      {isOpen && <RumiPanel />}
    </div>
  );
}
