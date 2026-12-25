import { type RefObject, useEffect, useRef, useState } from "react";

import { DataTable } from "../../components/charts/DataTable";
import { count, percent } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { InPlaceOfMap, lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { Limits, LongText, Method, Section } from "./Section";
import { type MlResults, period } from "./study";

const LeedsMap = lazyMap(() => import("./LeedsMap"));

/** With large text on a small phone, the map goes to the edges of the screen, or it would cut off some circles. */
const MAP_SIZE = "h-96 @max-[19rem]:-mx-4 lg:h-[34rem] lg:max-h-[80vh]";

/** Our choice, because the file has no centre: a well-known building in the middle of the city. */
const CITY_CENTRE = { name: "Leeds Town Hall", latitude: 53.8003, longitude: -1.5497 };

export function Leeds({ hotspots }: Pick<MlResults, "hotspots">) {
  const { area, years, collisions, choice, stability, groups, radius_note, severity_note } = hotspots;
  const place = useRef<HTMLDivElement>(null);
  const isNear = useNearScreen(place);
  return (
    <Section id="leeds" kind="Pattern">
      <LongText>{hotspots.plain_summary}</LongText>
      <div className="@container">
        <h3 id="map-of-groups" className="text-lg">
          Map of the groups in Leeds
        </h3>
        <p className="mt-1 mb-3 max-w-prose">
          Each circle has the number of its group. It reaches as far as the distance in the list below. {radius_note}
        </p>
        {/*
          Tab stops here until the map is there. It would go past it if there were nothing to stop at.
          hyphens-manual: the lines under the map name a server, and a hyphen would look like a part of the name.
        */}
        <div
          ref={place}
          role="group"
          aria-labelledby="map-of-groups"
          tabIndex={isNear ? -1 : 0}
          className="hyphens-manual"
        >
          {isNear ? (
            <MapSlot className={MAP_SIZE}>
              <LeedsMap groups={groups} className={MAP_SIZE} />
            </MapSlot>
          ) : (
            <InPlaceOfMap>
              <p className={`rounded-card border border-rose bg-white p-5 ${MAP_SIZE}`}>
                The map loads when this part of the page is on the screen.
              </p>
            </InPlaceOfMap>
          )}
        </div>
      </div>
      <Card className="space-y-4">
        <DataTable
          caption={`The same groups as a list. ${area}, ${period(years)}, ${count(collisions)} collisions`}
          columns={[
            "Group",
            "From the city centre",
            "Collisions",
            "Half are within",
            groups[0]?.severity[0]?.label ?? "Severity",
            "Centre (latitude, longitude)",
          ]}
          rows={groups.map(({ number, latitude, longitude, collisions, radius_m, severity: [severe] }) => [
            `Group\u00a0${number}`,
            fromCentre(latitude, longitude),
            count(collisions),
            km(radius_m),
            severe ? `${percent(severe.count / collisions)} (${count(severe.count)})` : "Not known",
            `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`,
          ])}
        />
        <p className="max-w-prose text-sm">
          The city centre here is {CITY_CENTRE.name} ({CITY_CENTRE.latitude}, {CITY_CENTRE.longitude}). Distances are in
          a straight line to the centre of the group.
        </p>
        <p className="max-w-prose rounded-control bg-amber-soft px-[min(1rem,4vw)] py-3 text-amber">{severity_note}</p>
      </Card>
      <Limits title="Limits of these groups" items={hotspots.limitations} />
      <div className="space-y-2">
        <Method title="How the number of groups was chosen">{choice.plain}</Method>
        <Method title="Do the groups change with another start?">{stability.plain}</Method>
      </div>
    </Section>
  );
}

/**
 * True from the moment the element is close to the screen. Its pictures come from another server, which then sees the
 * address of the reader, so somebody who never comes to the map does not ask for them. A browser that cannot tell
 * where the element is gets the map at once.
 */
function useNearScreen(element: RefObject<HTMLElement | null>): boolean {
  const [isNear, setIsNear] = useState(() => !("IntersectionObserver" in window));
  useEffect(() => {
    if (isNear) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) setIsNear(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, [element, isNear]);
  return isNear;
}

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;

const DIRECTIONS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
/** In Leeds. The earth is not a perfect ball, so these are not the same in another place. */
const METRES_PER_DEGREE = { north: 111_300, east: 65_890 };

/** Such as "4.6 km north-east". A city is small enough to treat as flat. */
function fromCentre(latitude: number, longitude: number): string {
  const north = (latitude - CITY_CENTRE.latitude) * METRES_PER_DEGREE.north;
  const east = (longitude - CITY_CENTRE.longitude) * METRES_PER_DEGREE.east;
  const eighths = Math.round(Math.atan2(east, north) / (Math.PI / 4));
  return `${km(Math.hypot(north, east))} ${DIRECTIONS[(eighths + 8) % 8]}`;
}
