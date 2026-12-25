import type { Point } from "../../services/area";
import { Button } from "../common/Button";
import { lazyMap, MapSlot } from "./MapSlot";

const CellMap = lazyMap(() => import("./CellMap"));

const HEIGHT = "h-56";

type ReportSquareProps = {
  cell: Point;
  onMap: boolean;
  /** Keep one open at a time. Every open map loads its own pictures. */
  onToggle: () => void;
};

/** Where a report is: always the square, because nobody has the exact point. */
export function ReportSquare({ cell, onMap, onToggle }: ReportSquareProps) {
  return (
    <div>
      <p className="text-sm">
        In a square of about 250 m around {cell.lat}, {cell.lon}
      </p>
      <Button variant="quiet" className="-ml-4" aria-expanded={onMap} onClick={onToggle}>
        {onMap ? "Hide the map" : "Show the square on a map"}
      </Button>
      {onMap && (
        <MapSlot className={HEIGHT}>
          <CellMap label="Map of the square of this report" cell={cell} className={HEIGHT} />
        </MapSlot>
      )}
    </div>
  );
}
