import type { Map as LeafletMap } from "leaflet";
import type { ReactNode, Ref } from "react";
import { Rectangle } from "react-leaflet";

import { cellBounds, type Point } from "../../services/area";
import { BaseMap } from "./BaseMap";

type CellMapProps = {
  label: string;
  /** The centre of the cell, from `snapToCell` or from a report. */
  cell: Point | null;
  /** Called with the point she pressed. Snap it at once, and keep only the cell. */
  onPick?: (point: Point) => void;
  picturesFailedHint?: ReactNode;
  /** Give the same one to `MapSlot`. */
  className?: string;
  ref?: Ref<LeafletMap>;
};

/** The cell of a report as a square. Load it with `lazyMap`, inside `MapSlot`, and say in words what it shows. */
export default function CellMap({ label, cell, onPick, picturesFailedHint, className, ref }: CellMapProps) {
  return (
    <BaseMap
      ref={ref}
      label={label}
      center={cell ?? undefined}
      zoom={cell ? 15 : 13} // close enough to see the streets in the cell
      onlyCloser={cell !== null}
      onPick={onPick}
      picturesFailedHint={picturesFailedHint}
      className={className}
    >
      {cell && (
        <Rectangle
          bounds={cellBounds(cell)}
          interactive={false} // a press inside it reaches the map, once
          className="fill-berry stroke-plum"
          weight={3}
          fillOpacity={0.3}
        />
      )}
    </BaseMap>
  );
}
