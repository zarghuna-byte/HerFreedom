import { Icon } from "../../components/common/Icon";
import { BaseMap } from "../../components/maps/BaseMap";
import { Legend } from "../../components/maps/Legend";
import { MapPin } from "../../components/maps/MapPin";
import { SIGN } from "../../components/maps/sign";
import { type Bounds, isInside, PESHAWAR, type Point } from "../../services/area";

const DESTINATION = "bg-plum text-white";
const CHECK_IN = "bg-white text-plum";

type SharedTripMapProps = {
  destination: Point;
  destinationName: string;
  /** Where the phone was at the last check-in, or null when the link does not show it. */
  place: Point | null;
  placeLabel: string;
};

/** Everything on this map is also in the text of the page. */
export default function SharedTripMap({ destination, destinationName, place, placeLabel }: SharedTripMapProps) {
  // A check-in can come from outside Peshawar. The map cannot change its bounds later, so it then starts again.
  const bounds = place && !isInside(place, PESHAWAR) ? around(place) : PESHAWAR;
  return (
    <>
      <BaseMap
        key={bounds === PESHAWAR ? "city" : "wider"}
        label="Map of the shared trip"
        bounds={bounds}
        center={place ?? destination}
        zoom={14}
      >
        <MapPin point={destination} label={`Destination: ${destinationName}`} className={DESTINATION} />
        {place && (
          <MapPin point={place} label={placeLabel} className={CHECK_IN}>
            <Icon name="check" />
          </MapPin>
        )}
      </BaseMap>
      <div className="mt-3">
        <Legend
          items={[
            { sign: <Sign name="pin" className={DESTINATION} />, label: "Destination" },
            ...(place ? [{ sign: <Sign name="check" className={CHECK_IN} />, label: "Last check-in" }] : []),
          ]}
        />
      </div>
    </>
  );
}

function Sign({ name, className }: { name: "pin" | "check"; className: string }) {
  return (
    <span className={`${SIGN} ${className}`}>
      <Icon name={name} />
    </span>
  );
}

/** Peshawar and this point. */
function around({ lat, lon }: Point): Bounds {
  return {
    west: Math.min(PESHAWAR.west, lon),
    south: Math.min(PESHAWAR.south, lat),
    east: Math.max(PESHAWAR.east, lon),
    north: Math.max(PESHAWAR.north, lat),
  };
}
