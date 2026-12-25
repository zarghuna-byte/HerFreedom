import { EmergencyButton } from "../common/EmergencyPanel";

/**
 * The buttons that stay on the screen: Emergency at the bottom left, on every page.
 * The bottom right is free for Rumi's chat button, as the second child, up to 64 by 64 px.
 */
export function Dock({ className = "" }: { className?: string }) {
  return (
    // Above the map (1000) and under the dialogs (2000). Clicks between the buttons reach the page.
    <div
      className={`pointer-events-none fixed inset-x-4 z-[1100] flex items-end justify-between *:pointer-events-auto ${className}`}
    >
      <EmergencyButton />
    </div>
  );
}
