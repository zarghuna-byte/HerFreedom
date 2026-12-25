import type { components } from "../../services/api-types";
import { Icon, type IconName } from "../common/Icon";
import type { LegendItem } from "./Legend";
import { SIGN } from "./sign";

export type FacilityType = components["schemas"]["FacilityOut"]["type"];

/** The same words as `TYPE_LABELS` in the backend. Each type has its own icon, so colour is never the only sign. */
export const FACILITY_TYPES: Record<FacilityType, { label: string; icon: IconName; className: string }> = {
  hospital: { label: "Hospital", icon: "hospital", className: "bg-berry-strong text-white" },
  clinic: { label: "Clinic", icon: "clinic", className: "bg-white text-berry-strong" },
  pharmacy: { label: "Pharmacy", icon: "pharmacy", className: "bg-white text-berry-strong" },
  police: { label: "Police", icon: "police", className: "bg-plum text-white" },
  fire_station: { label: "Fire station", icon: "fire", className: "bg-plum text-white" },
  transport: { label: "Transport stop", icon: "bus", className: "bg-white text-plum" },
};

export const FACILITY_TYPE_KEYS = Object.keys(FACILITY_TYPES) as FacilityType[];

/** The sign of a type as it is on the map. Always write the type next to it. */
export function FacilitySign({ type }: { type: FacilityType }) {
  const { icon, className } = FACILITY_TYPES[type];
  return (
    <span className={`${SIGN} ${className}`}>
      <Icon name={icon} />
    </span>
  );
}

/** For `Legend`: the signs of these types. */
export function facilityLegend(types: FacilityType[]): LegendItem[] {
  return types.map((type) => ({ sign: <FacilitySign type={type} />, label: FACILITY_TYPES[type].label }));
}
