import { divIcon } from "leaflet";
import { useEffect, useMemo, useRef } from "react";
import { Marker } from "react-leaflet";
import type { Marker as LeafletMarker } from "leaflet";

import type { Point } from "../../services/area";

type ClusterMarkerProps = {
  point: Point;
  count: number;
  /** What it stands for, for screen readers and for a mouse that rests on it. */
  label: string;
  /** Round for places, and a diamond for collisions, so that the shape alone tells them apart. */
  shape: "round" | "diamond";
  onPress: () => void;
};

/** Sizes in pixels, because Leaflet needs a fixed one. It grows slowly, so that a large number is not a large alarm. */
const sizeOf = (count: number) => (count < 10 ? 34 : count < 100 ? 40 : 46);

export function ClusterMarker({ point, count, label, shape, onPress }: ClusterMarkerProps) {
  const marker = useRef<LeafletMarker>(null);
  const size = sizeOf(count);
  const icon = useMemo(() => {
    const look =
      shape === "round"
        ? "rounded-full border-2 border-plum bg-white text-plum ring-4 ring-blush"
        : "rotate-45 rounded-[6px] border-2 border-white bg-plum text-white";
    // `count` is a number and `look` is fixed, so nothing that someone typed gets into this HTML.
    const inner = shape === "round" ? String(count) : `<span class="-rotate-45">${count}</span>`;
    return divIcon({
      html: `<span class="flex size-full items-center justify-center font-sans text-[13px] font-semibold shadow-raised ${look}">${inner}</span>`,
      className: "",
      iconSize: [size, size],
    });
  }, [count, shape, size]);

  useEffect(() => {
    const element = marker.current?.getElement();
    if (!element) return;
    element.setAttribute("role", "button");
    element.setAttribute("aria-label", label);
    element.title = label;
    element.tabIndex = -1; // the lists beside the map have the same things for the Tab key
  }, [label, icon]);

  return (
    <Marker
      ref={marker}
      position={[point.lat, point.lon]}
      icon={icon}
      keyboard={false}
      riseOnHover
      eventHandlers={{ click: onPress }}
    />
  );
}
