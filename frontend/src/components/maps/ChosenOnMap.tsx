import { Button } from "../common/Button";
import { type Selected, SelectedDetails } from "./details";
import type { MapFacility } from "./FacilityMarkers";

type ChosenOnMapProps = {
  selected: Selected | null;
  place: { label: string } | null;
  facilities: MapFacility[];
  onGoToSummary: () => void;
};

/** What she chose on the map, in words. For `answer` of the map, so it is on the same screen as the press. */
export function ChosenOnMap({ selected, place, facilities, onGoToSummary }: ChosenOnMapProps) {
  return (
    <div
      role="status"
      aria-label="Chosen on the map"
      className="mt-3 space-y-1 rounded-control border-2 border-plum bg-white p-3 empty:hidden"
    >
      {selected ? (
        <SelectedDetails selected={selected} facilities={facilities} />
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
