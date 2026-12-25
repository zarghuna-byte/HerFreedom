import { Button, buttonClass } from "../../components/common/Button";
import { Icon } from "../../components/common/Icon";
import { PlaceName } from "../../components/common/PlaceName";
import { FACILITY_TYPES, FacilitySign } from "../../components/maps/facility-types";
import type { components } from "../../services/api-types";

export type Facility = components["schemas"]["FacilityOut"];

export const facilityHeadingId = (id: string) => `facility-${id}`;

type FacilityCardProps = { facility: Facility; selected: boolean; onShow: () => void };

/** One entry of the list. It says what the map does not know, and never whether a place is open now. */
export function FacilityCard({ facility, selected, onShow }: FacilityCardProps) {
  const { id, type, label, name, name_en, name_ur, distance_m, phone, opening_hours, directions_url } = facility;
  return (
    <article
      aria-labelledby={facilityHeadingId(id)}
      aria-current={selected || undefined}
      className="rounded-card border border-rose bg-white p-4 aria-[current]:border-plum aria-[current]:ring-2 aria-[current]:ring-plum"
    >
      <div className="flex gap-3">
        <FacilitySign type={type} />
        <div className="min-w-0 wrap-anywhere">
          <h3 id={facilityHeadingId(id)} tabIndex={-1} className="scroll-mt-6 text-lg">
            <PlaceName name={name ?? label} nameEn={name_en} />
          </h3>
          {name_ur && name_ur !== name && (
            <p>
              <span dir="auto" lang="ur">
                {name_ur}
              </span>
            </p>
          )}
          <p>
            {FACILITY_TYPES[type].label}
            {distance_m !== null && `, ${distance(distance_m)} away`}
          </p>
          {phone ? (
            <div className="mt-2">
              <a
                href={`tel:${phone.replace(/[^\d+]/g, "")}`}
                className="inline-flex min-h-11 items-center gap-2 font-semibold underline decoration-berry decoration-2 underline-offset-4"
              >
                <Icon name="phone" />
                <span className="sr-only">Call {label},</span> {phone}
              </a>
              <p className="text-sm">From OpenStreetMap. Not verified.</p>
            </div>
          ) : (
            <p className="mt-2 text-sm">No phone number on the map</p>
          )}
          <p className="mt-1 text-sm">
            {opening_hours ? `Opening hours on the map: ${opening_hours}` : "Opening hours not known"}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onShow}>
          <span>
            Show <span className="sr-only">{label}</span> on the map
          </span>
        </Button>
        <a href={directions_url} target="_blank" rel="noreferrer" className={buttonClass("quiet")}>
          <span>
            Directions <span className="sr-only">to {label} on OpenStreetMap (opens in a new tab)</span>
          </span>
        </a>
      </div>
    </article>
  );
}

/** In steps of 10 metres and then of 100, because the points on the map are not more exact than that. */
export function distance(metres: number): string {
  if (metres < 995) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  return `${Number((metres / 1000).toFixed(1))} km`;
}
