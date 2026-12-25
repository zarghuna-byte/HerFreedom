import type { components } from "../../services/api-types";
import { Icon } from "../common/Icon";
import { FACILITY_TYPES } from "./facility-types";
import { MapPin } from "./MapPin";

/** What a marker needs to know about a facility. A `FacilityOut` of the API has all of it. */
export type MapFacility = Pick<components["schemas"]["FacilityOut"], "id" | "type" | "name" | "label" | "lat" | "lon">;

type FacilityMarkersProps<T extends MapFacility> = {
  facilities: T[];
  selectedId: string | null;
  onSelect: (facility: T) => void;
};

/** One pin for each facility, for use inside `BaseMap`. The page also shows the same facilities as a list. */
export function FacilityMarkers<T extends MapFacility>({ facilities, selectedId, onSelect }: FacilityMarkersProps<T>) {
  return facilities.map((facility) => {
    const { label, icon, className } = FACILITY_TYPES[facility.type];
    return (
      <MapPin
        key={facility.id}
        point={facility}
        // The label of a facility without a name already starts with its type.
        label={facility.label.startsWith(label) ? facility.label : `${facility.label}, ${label}`}
        name={facility.label}
        className={className}
        selected={facility.id === selectedId}
        onPress={() => onSelect(facility)}
      >
        <Icon name={icon} />
      </MapPin>
    );
  });
}
