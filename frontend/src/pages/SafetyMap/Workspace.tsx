import { useEffect, useState } from "react";

import { Button } from "../../components/common/Button";
import { Icon, type IconName } from "../../components/common/Icon";

/** What stands around a map that fills the window. SafeRoute uses it too, so nothing here loads Leaflet. */

type FullView = { isOn: boolean; toggle: () => void };

/**
 * The page over the whole window, and the browser over the whole screen where it can do that. The Emergency button is
 * outside the page and has to stay in view, so the browser gets the document and not only the map.
 */
export function useFullView(): FullView {
  const [isOn, setIsOn] = useState(false);
  useEffect(() => {
    if (!isOn) return;
    const leave = () => setIsOn(false);
    const onScreen = () => !document.fullscreenElement && leave();
    // In full screen, Escape goes to the browser, and `fullscreenchange` follows.
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !event.defaultPrevented && leave();
    document.addEventListener("fullscreenchange", onScreen);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onScreen);
      document.removeEventListener("keydown", onKey);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, [isOn]);
  function toggle() {
    setIsOn(!isOn);
    // Not every phone has it, and it can be refused. The page then still fills the window.
    if (!isOn) document.documentElement.requestFullscreen?.().catch(() => {});
  }
  return { isOn, toggle };
}

export function FullViewButton({ view: { isOn, toggle } }: { view: FullView }) {
  return (
    <Button
      variant="secondary"
      aria-pressed={isOn}
      aria-label="Full screen map"
      title={isOn ? "Leave full screen" : "Full screen map"}
      className="size-11 border-plum! p-0! shadow-raised"
      onClick={toggle}
    >
      <Icon name={isOn ? "shrink" : "expand"} />
    </Button>
  );
}

type PanelButtonProps = { open: boolean; onChange: (open: boolean) => void };

/** Below `lg` the panel is under the map, and there is nothing to hide. */
export function PanelButton({ open, onChange }: PanelButtonProps) {
  return (
    <Button
      variant="secondary"
      aria-expanded={open}
      aria-controls="map-panel"
      className="py-1! max-lg:hidden"
      onClick={() => onChange(!open)}
    >
      <Icon name="panel" />
      {open ? "Hide details" : "Show details"}
    </Button>
  );
}

type LayerChip = { name: string; icon: IconName; on: boolean; onChange: (on: boolean) => void };

/** The layers in one row over the map. The panel has the same ones with their lists and filters. */
export function LayerChips({ layers }: { layers: LayerChip[] }) {
  return (
    <div role="group" aria-label="Layers on the map" className="flex gap-2 overflow-x-auto pb-1 lg:flex-wrap lg:pb-0">
      {layers.map(({ name, icon, on, onChange }) => (
        <button
          key={name}
          type="button"
          aria-pressed={on}
          onClick={() => onChange(!on)}
          className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-rose bg-white px-4 text-sm font-semibold text-plum hover:bg-blush aria-pressed:border-plum aria-pressed:bg-plum aria-pressed:text-white lg:min-h-9"
        >
          <Icon name={icon} className="size-4!" />
          {name}
        </button>
      ))}
    </div>
  );
}
