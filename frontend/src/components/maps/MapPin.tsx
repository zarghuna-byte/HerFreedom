import { divIcon, type Marker as LeafletMarker } from "leaflet";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { Marker } from "react-leaflet";

import type { Point } from "../../services/area";
import { Icon } from "../common/Icon";
import { SIGN } from "./sign";

type MapPinProps = {
  point: Point;
  /** The name for screen readers and for a mouse that rests on the pin. Say what it is, not only its name. */
  label: string;
  /** What is written under the pin when it is chosen. */
  name?: string;
  /** An icon or a letter. A pin for a place that the user chose needs none. */
  children?: ReactNode;
  /** A background and a text colour. */
  className?: string;
  selected?: boolean;
  /** Give the same action in the list next to the map: the Tab key does not stop at pins. */
  onPress?: () => void;
};

/** A sign at one point of a `BaseMap`. */
export function MapPin({
  point,
  label,
  name,
  children = <Icon name="pin" />,
  className = "bg-plum text-white ring-4 ring-rose",
  selected = false,
  onPress,
}: MapPinProps) {
  const marker = useRef<LeafletMarker>(null);
  const [host, icon] = useMemo(() => {
    const element = document.createElement("div");
    return [element, divIcon({ html: element, className: "", iconSize: [36, 36] })];
  }, []);
  const pressable = !!onPress;

  useEffect(() => {
    const element = marker.current!.getElement()!;
    element.setAttribute("role", pressable ? "button" : "img");
    element.setAttribute("aria-label", label);
    element.title = label;
    if (!pressable) return;
    element.tabIndex = -1;
    element.setAttribute("aria-pressed", String(selected));
  }, [label, pressable, selected]);

  return (
    <>
      <Marker
        ref={marker}
        position={[point.lat, point.lon]}
        icon={icon}
        keyboard={false}
        interactive={pressable}
        riseOnHover
        zIndexOffset={selected ? 2000 : pressable ? 0 : 1000}
        eventHandlers={{ click: () => onPress?.() }}
      />
      {createPortal(
        <span className="relative flex font-sans">
          {/* Tailwind counts `size-9` and the icons in `--spacing`. In pixels, because Leaflet needs a fixed size to
              put the middle of the sign on its point: with larger text the sign would grow away from it. */}
          <span
            className={`${SIGN} [--spacing:4px] shadow-raised ${className} ${selected ? "scale-125 ring-4 ring-berry" : ""}`}
          >
            {children}
          </span>
          {selected && name && (
            <span
              dir="auto"
              className="absolute top-full left-1/2 mt-2 w-max max-w-48 -translate-x-1/2 rounded-badge bg-white px-2 py-1 text-center text-sm font-semibold text-plum shadow-raised"
            >
              {name}
            </span>
          )}
        </span>,
        host,
      )}
    </>
  );
}
