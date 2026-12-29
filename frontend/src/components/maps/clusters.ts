import type { Map as LeafletMap } from "leaflet";
import { useEffect, useMemo, useState } from "react";
import { useMap } from "react-leaflet";

import type { Point } from "../../services/area";

/** Several things of one layer that are too close to each other to be drawn apart, or one thing alone. */
export type Cluster<T> = { key: string; point: Point; items: T[] };

/** From this zoom on, everything is drawn by itself. */
export const NO_CLUSTERS_FROM = 17;

/**
 * Joins what falls into one square of the screen. The squares are fixed to the world and not to the view, so moving the
 * map changes no group. `least` is the smallest number that becomes a group.
 */
export function clustersOf<T extends Point>(map: LeafletMap, items: T[], cellPixels = 56, least = 3): Cluster<T>[] {
  const zoom = map.getZoom();
  const alone = (item: T): Cluster<T> => ({ key: `${item.lat},${item.lon}`, point: item, items: [item] });
  if (zoom >= NO_CLUSTERS_FROM) return items.map(alone);
  const cells = new Map<string, T[]>();
  for (const item of items) {
    const { x, y } = map.project([item.lat, item.lon], zoom);
    const key = `${Math.floor(x / cellPixels)},${Math.floor(y / cellPixels)}`;
    const cell = cells.get(key);
    if (cell) cell.push(item);
    else cells.set(key, [item]);
  }
  return [...cells].flatMap(([key, cell]) => {
    if (cell.length < least) return cell.map(alone);
    const sum = cell.reduce((total, { lat, lon }) => ({ lat: total.lat + lat, lon: total.lon + lon }), { lat: 0, lon: 0 });
    return [{ key: `${zoom}:${key}`, point: { lat: sum.lat / cell.length, lon: sum.lon / cell.length }, items: cell }];
  });
}

/** The groups for the present zoom that are in view or close to it. */
export function useClusters<T extends Point>(items: T[], cellPixels?: number, least?: number): Cluster<T>[] {
  const map = useMap();
  const [view, setView] = useState(0); // goes up each time she has moved the map
  useEffect(() => {
    const moved = () => setView((before) => before + 1);
    map.on("moveend zoomend resize", moved);
    return () => void map.off("moveend zoomend resize", moved);
  }, [map]);
  const zoom = map.getZoom();
  const all = useMemo(() => clustersOf(map, items, cellPixels, least), [map, items, cellPixels, least, zoom]);
  return useMemo(() => {
    const { x, y } = map.getSize();
    if (!x || !y) return all; // a map without a size yet has no view
    const seen = map.getBounds().pad(0.3);
    return all.filter(({ point }) => seen.contains([point.lat, point.lon]));
  }, [map, all, view]);
}

/** Closer to a group, until its members come apart. */
export function openCluster(map: LeafletMap, { point }: Cluster<unknown>) {
  map.setView([point.lat, point.lon], Math.min(map.getZoom() + 2, NO_CLUSTERS_FROM));
}
