import type { ReactNode } from "react";

import { RumiButton, RumiPanel } from "../chatbot/RumiChat";
import { useRumi } from "../chatbot/RumiProvider";
import { EmergencyButton } from "../common/EmergencyPanel";
import "./Dock.css";

/**
 * What stays at the bottom of the screen: the Emergency button on the left and Rumi's chat button on the
 * right, on every page, and under them the navigation bar (`children`), if there is one. On a wider or a low screen
 * the bar is between the two buttons. With the Tab key the Emergency button is always first, then the bar.
 * The open chat is above the row. On a phone it takes the rest of the screen and the place of the bar.
 */
export function Dock({ children }: { children?: ReactNode }) {
  const { isOpen } = useRumi();
  const look = isOpen ? "dock-open" : children ? "dock-with-bar" : "";
  return (
    // Above the map (1000) and under the dialogs (2000). Clicks beside the buttons reach the page.
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-[1100] flex flex-col-reverse ${isOpen ? "max-lg:top-0 max-lg:bg-pearl" : ""}`}
    >
      <div className={`dock ${look} @container *:pointer-events-auto`}>
        <EmergencyButton />
        <div className={isOpen ? "hidden" : "contents"}>{children}</div>
        <RumiButton />
      </div>
      {isOpen && <RumiPanel />}
    </div>
  );
}
