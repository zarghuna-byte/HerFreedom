import type { Rectangle as LeafletRectangle } from "leaflet";
import { useMemo, useRef } from "react";
import { Pane, Rectangle } from "react-leaflet";

import { cellBounds, type Point } from "../../services/area";
import type { MapFacility } from "./FacilityMarkers";
import { SQUARE_CLASS } from "./layer-signs";
import { samePoint, type Square, squareInWords } from "./map-words";
import { useShapeName } from "./shape";

type ReportLayerProps = {
  /** From `squaresOf(reports)`. */
  squares: Square[];
  /** The places of the map. The closest one with a name says where a square is. */
  facilities: MapFacility[];
  /** The cell of the chosen square. */
  selected: Point | null;
  onSelect: (square: Square) => void;
};

/**
 * Community reports, for use inside `BaseMap`. Every square looks the same: a darker one for more reports would read as
 * a worse place. Keep it mounted and give it no squares to hide it.
 */
export function ReportLayer({ squares, facilities, selected, onSelect }: ReportLayerProps) {
  return (
    // Above the pins of the places, which are bigger and would hide a report.
    <Pane name="reports" style={{ zIndex: 610 }}>
      {squares.map((square) => (
        <ReportSquare
          key={`${square.cell.lat},${square.cell.lon}`}
          square={square}
          label={squareInWords(square, facilities)}
          selected={!!selected && samePoint(square.cell, selected)}
          onPress={() => onSelect(square)}
        />
      ))}
    </Pane>
  );
}

type ReportSquareProps = { square: Square; label: string; selected: boolean; onPress: () => void };

function ReportSquare({ square: { cell }, label, selected, onPress }: ReportSquareProps) {
  const shape = useRef<LeafletRectangle>(null);
  const bounds = useMemo(() => cellBounds(cell), [cell]);
  useShapeName(shape, { label, selected });
  return (
    <Rectangle
      ref={shape}
      bounds={bounds}
      bubblingMouseEvents={false} // or the map would count the press too, and ask about the area
      className={SQUARE_CLASS}
      pathOptions={selected ? CHOSEN : USUAL}
      eventHandlers={{ click: onPress }}
    />
  );
}

const USUAL = { weight: 2, fillOpacity: 0.45 };
const CHOSEN = { weight: 5, fillOpacity: 0.45 };
