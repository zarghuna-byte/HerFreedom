import { Button } from "../common/Button";
import { type Selected, SelectedDetails } from "./details";
import type { MapFacility } from "./FacilityMarkers";

type ChosenOnMapProps = {
  selected: Selected | null;
  /** The same as it is now, from `asOfNow`. */
  chosen: Selected | null;
  /** The page asks only for the reports that match her filters. */
  isFiltered?: boolean;
  place: { label: string } | null;
  facilities: MapFacility[];
  onGoToSummary: () => void;
};

/** What she chose on the map, in words. For `answer` of the map, so it is on the same screen as the press. */
export function ChosenOnMap({
  selected,
  chosen,
  isFiltered = false,
  place,
  facilities,
  onGoToSummary,
}: ChosenOnMapProps) {
  return (
    <div
      role="status"
      aria-label="Chosen on the map"
      className="mt-3 space-y-1 rounded-control border-2 border-plum bg-white p-3 empty:hidden"
    >
      {chosen ? (
        <SelectedDetails selected={chosen} facilities={facilities} />
      ) : selected ? (
        <p>
          {`The reports loaded again, and ${
            selected.kind === "square"
              ? `now none ${isFiltered ? "that matches your filters " : ""}is in the square that you chose`
              : "the group that you chose has changed or is gone"
          }. That does not mean lower risk.`}
        </p>
      ) : place ? (
        <div className="flex flex-wrap items-center gap-x-4">
          <span>
            Marked on the map: <strong dir="auto">{place.label}</strong>
          </span>
          <Button variant="quiet" className="-mx-4" onClick={onGoToSummary}>
            Go to the summary
          </Button>
        </div>
      ) : null}
    </div>
  );
}
