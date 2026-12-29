import type { UseQueryResult } from "@tanstack/react-query";
import { memo, type ReactNode, useId, useMemo } from "react";
import { Link } from "react-router";

import { Button } from "../../components/common/Button";
import { ErrorState } from "../../components/common/ErrorState";
import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { Field } from "../../components/common/Field";
import { timeOfCheck } from "../../components/common/LastCheck";
import { NotTheNewest } from "../../components/common/NotTheNewest";
import { GroupDetails, PlaceNames, type PublicPlace, type Selected, SquareDetails } from "../../components/maps/details";
import type { MapFacility } from "../../components/maps/FacilityMarkers";
import { FACILITY_TYPE_KEYS, FACILITY_TYPES, FacilitySign, type FacilityType } from "../../components/maps/facility-types";
import type { StreetFeature } from "../../components/maps/InfrastructureLayer";
import { STREET_WORDS, StreetSign, type StreetStatus, type StreetTopic } from "../../components/maps/layer-signs";
import {
  groupInWords,
  metresBetween,
  PATTERN_NOTE,
  type Square,
  squareInWords,
  whereIs,
  whichPlace,
} from "../../components/maps/map-words";
import type { ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

type Schemas = components["schemas"];
type Query<Data> = UseQueryResult<Data, ApiError>;

/** Marks something on the map. It is null while there is no map. The same function each time, or all is drawn again. */
export type ShowOnMap = ((selected: Selected) => void) | null;

type LayerProps = {
  name: string;
  /** The tick that turns the layer on. Leave it out when the layer has its own choice. */
  toggle?: { label: string; shown: boolean; onChange: (shown: boolean) => void };
  children: ReactNode;
};

/** One layer of the map with all that it shows, as text. */
export function Layer({ name, toggle, children }: LayerProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-rose pt-4">
      <h3 id={id} className="text-lg">
        {name}
      </h3>
      {toggle && (
        <Field
          type="checkbox"
          label={toggle.label}
          checked={toggle.shown}
          onChange={(event) => toggle.onChange(event.target.checked)}
        />
      )}
      <div className="mt-1 space-y-3">{(!toggle || toggle.shown) && children}</div>
    </section>
  );
}

type LoadedProps<Data> = {
  query: Query<Data>;
  what: string;
  /** The message with "Try again" is in another place of the page. */
  toldAbove?: boolean;
  children: (data: Data) => ReactNode;
};

/** Loading, failed or loaded. Neither of the first two may read as "there is nothing", or old data as the newest. */
export function Loaded<Data>({ query, what, toldAbove, children }: LoadedProps<Data>) {
  const { data, error, dataUpdatedAt, errorUpdateCount, isFetching, refetch } = query;
  // What loads has no `role="status"` here: the line above the map already tells a screen reader.
  if (data === undefined) {
    if (isFetching || !error) return <p>Loading the {what}.</p>;
    if (toldAbove) return <p>The {what} did not load, so this list does not show them.</p>;
    return (
      <ErrorState
        key={errorUpdateCount} // a new element, or a screen reader would not tell a second failure
        title={`The ${what} did not load`}
        message={error.message}
        onRetry={() => void refetch()}
      />
    );
  }
  return (
    <>
      {error && isFetching && <p>Loading the newest {what}.</p>}
      {!toldAbove && <NotTheNewest parts={[{ name: what, query }]} where="This list" />}
      {toldAbove && error && !isFetching && (
        <p>{`The newest ${what} did not load. This list shows what it had at ${timeOfCheck(dataUpdatedAt)}.`}</p>
      )}
      {children(data)}
    </>
  );
}

/** Long lists start closed, so that the next layer is not far away. */
function LongList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary className="min-h-11 cursor-pointer content-center font-semibold">{title}</summary>
      <ul className="mt-1 space-y-2">{children}</ul>
    </details>
  );
}

function ShowButton({ what, onClick }: { what: string; onClick: () => void }) {
  return (
    <Button variant="quiet" className="-mx-4" onClick={onClick}>
      <span>
        Show on the map<span className="sr-only">: {what}</span>
      </span>
    </Button>
  );
}

type ReportsProps = {
  query: Query<Schemas["Incidents"]>;
  squares: Square[];
  facilities: MapFacility[];
  shown: boolean;
  onChange: (shown: boolean) => void;
  onShow: ShowOnMap;
};

export function ReportsInList({ query, squares, facilities, shown, onChange, onShow }: ReportsProps) {
  return (
    <Layer name="Reports" toggle={{ label: "Show reports", shown, onChange }}>
      {/* The message with "Try again" is at the top of the page, next to what the map says about reports. */}
      <Loaded query={query} what="reports" toldAbove>
        {({ plain, evidence }) => (
          <>
            <p>{plain}</p>
            {squares.length === 0 ? (
              <p>
                Did you see a problem?{" "}
                <Link to="/app/reports" className="font-semibold underline decoration-berry underline-offset-4">
                  Report a problem
                </Link>
              </p>
            ) : (
              <LongList title={`${squares.length === 1 ? "1 square" : `${squares.length} squares`} with reports, the newest first`}>
                {squares.map((square) => (
                  <SquareInList key={square.reports[0]!.id} square={square} facilities={facilities} onShow={onShow} />
                ))}
              </LongList>
            )}
            <EvidenceDetails evidence={evidence} />
          </>
        )}
      </Loaded>
    </Layer>
  );
}

type SquareInListProps = Pick<ReportsProps, "facilities" | "onShow"> & { square: Square };

/** There can be hundreds of squares and places. `memo` keeps a press from drawing all of them again. */
const SquareInList = memo(function SquareInList({ square, facilities, onShow }: SquareInListProps) {
  const words = useMemo(() => squareInWords(square, facilities), [square, facilities]);
  return (
    <li>
      <article className="rounded-control border border-rose bg-white p-3">
        <SquareDetails square={square} words={words} />
        {onShow && <ShowButton what={words} onClick={() => onShow({ kind: "square", square })} />}
      </article>
    </li>
  );
});

type GroupsProps = {
  query: Query<Schemas["HotspotResult"]>;
  /** The message about the reports is there, and names the groups too when they failed. */
  toldAbove: boolean;
  /** To say where a group is. */
  facilities: MapFacility[];
  shown: boolean;
  onChange: (shown: boolean) => void;
  onShow: ShowOnMap;
};

export function GroupsInList({ query, toldAbove, facilities, shown, onChange, onShow }: GroupsProps) {
  return (
    <Layer name="Groups of reports (hotspots)" toggle={{ label: "Show groups of reports", shown, onChange }}>
      <Loaded query={query} what="groups of reports" toldAbove={toldAbove}>
        {({ reason, clusters, evidence }) => (
          <>
            {/* Never the reason alone: only the note says that the search can miss a group. */}
            <div>
              <p className="font-semibold">{reason}</p>
              <p>{evidence.note}</p>
            </div>
            {clusters.length > 0 && (
              <>
                <p className="rounded-control bg-amber-soft px-3 py-2 font-semibold text-amber">{PATTERN_NOTE}</p>
                <ul className="space-y-2">
                  {clusters.map((group, index) => (
                    <li key={`${group.centre.lat},${group.centre.lon}`}>
                      <article className="rounded-control border border-rose bg-white p-3">
                        <GroupDetails group={group} index={index} facilities={facilities} />
                        {onShow && (
                          <ShowButton
                            what={groupInWords(group, index, facilities)}
                            onClick={() => onShow({ kind: "group", group, index })}
                          />
                        )}
                      </article>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </Loaded>
    </Layer>
  );
}

type PlacesProps = {
  query: Query<Schemas["MapFacilities"]>;
  ticked: FacilityType[];
  onTick: (type: FacilityType) => void;
  onShow: ShowOnMap;
};

export function PlacesInList({ query, ticked, onTick, onShow }: PlacesProps) {
  const ofType = (type: FacilityType) => query.data?.facilities.filter((facility) => facility.type === type) ?? [];
  return (
    <Layer name="Public places">
      <fieldset>
        <legend>Show these places</legend>
        <div className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(min(8.5rem,100%),1fr))] gap-2">
          {FACILITY_TYPE_KEYS.map((type) => (
            <label
              key={type}
              className="flex min-h-12 cursor-pointer items-center gap-2 rounded-control border border-rose bg-white p-1.5 text-sm font-semibold has-checked:border-plum has-checked:bg-blush"
            >
              <input
                type="checkbox"
                checked={ticked.includes(type)}
                onChange={() => onTick(type)}
                className="size-5 shrink-0 scroll-mb-12 cursor-pointer accent-berry-strong"
              />
              <FacilitySign type={type} />
              <span>
                {FACILITY_TYPES[type].label}
                {query.data && `, ${ofType(type).length}`}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p>
        A listed place is not a confirmed refuge. For phone numbers and opening hours, go to{" "}
        <Link to="/app/help" className="font-semibold underline decoration-berry underline-offset-4">
          Nearby Help
        </Link>
        .
      </p>
      <Loaded query={query} what="public places">
        {({ facilities, evidence }) => (
          <>
            {ticked.length === 0 && <p>Nothing is ticked, so the map shows no public places.</p>}
            <div>
              {ticked.map((type) => (
                <LongList key={type} title={`${FACILITY_TYPES[type].label}: ${countOfPlaces(ofType(type).length)}`}>
                  {ofType(type).map((facility) => (
                    <PlaceInList key={facility.id} place={facility} facilities={facilities} onShow={onShow} />
                  ))}
                </LongList>
              ))}
            </div>
            <EvidenceDetails evidence={evidence} />
          </>
        )}
      </Loaded>
    </Layer>
  );
}

type PlaceInListProps = { place: PublicPlace; facilities: PublicPlace[]; onShow: ShowOnMap };

const PlaceInList = memo(function PlaceInList({ place, facilities, onShow }: PlaceInListProps) {
  const what = [place.label, whichPlace(place, facilities)].filter(Boolean).join(", ");
  return (
    <li className="flex flex-wrap items-center gap-x-6 border-b border-blush">
      <div>
        <PlaceNames place={place} facilities={facilities} />
      </div>
      {onShow && <ShowButton what={what} onClick={() => onShow({ kind: "facility", facility: place })} />}
    </li>
  );
});

const countOfPlaces = (count: number) => (count === 1 ? "1 place" : `${count} places`);

type StreetsProps = {
  topic: StreetTopic;
  query: Query<Schemas["MapLayers"]>;
  /** To say where a street is. */
  facilities: MapFacility[];
  shown: boolean;
  onChange: (shown: boolean) => void;
  onShow: ShowOnMap;
};

const TOPICS = {
  walkway: { name: "Walkways", toggle: "Show walkways", what: "walkways" },
  lit: { name: "Lighting", toggle: "Show lighting", what: "lighting" },
};

const FEW_LINES = 30;

export function StreetsInList({ topic, query, facilities, shown, onChange, onShow }: StreetsProps) {
  const { name, toggle, what } = TOPICS[topic];
  return (
    <Layer name={name} toggle={{ label: toggle, shown, onChange }}>
      <Loaded query={query} what={what}>
        {({ features, evidence }) => (
          <>
            <StreetTotals topic={topic} features={features} />
            <EvidenceDetails evidence={evidence[topic]} />
            <FewStreets topic={topic} features={features} facilities={facilities} onShow={onShow} />
            <p>To read what is mapped around one place, choose it under “Look at one place”.</p>
          </>
        )}
      </Loaded>
    </Layer>
  );
}

function StreetTotals({ topic, features }: { topic: StreetTopic; features: StreetFeature[] }) {
  const length = useMemo(() => {
    const metres: Record<StreetStatus, number> = { yes: 0, no: 0, unknown: 0 };
    for (const { status, line } of linesOf(topic, features))
      for (let i = 1; i < line.length; i++) metres[status] += metresBetween(line[i - 1]!, line[i]!);
    return metres;
  }, [topic, features]);
  return (
    <ul className="space-y-2">
      {(["yes", "no", "unknown"] as const).map((status) => (
        <li key={status} className="flex items-center gap-3">
          <StreetSign topic={topic} status={status} />
          <span>
            {STREET_WORDS[topic][status]}
            {status === "unknown" ? ": all other streets" : `: ${kilometres(length[status])}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

type FewStreetsProps = Pick<StreetsProps, "topic" | "facilities" | "onShow"> & { features: StreetFeature[] };

/** A handful of short streets in a whole city cannot be found by looking at the map, so each has its own entry. */
const FewStreets = memo(function FewStreets({ topic, features, facilities, onShow }: FewStreetsProps) {
  const lines = linesOf(topic, features).filter(({ status }) => status !== "unknown");
  if (lines.length > FEW_LINES) return null;
  return (
    <ul className="space-y-2">
      {lines.map(({ status, line, properties }) => {
        const point = line[Math.floor(line.length / 2)]!;
        const words = `${STREET_WORDS[topic][status]}, ${whereIs(point, facilities)}`;
        return (
          <li key={`${point.lat},${point.lon}`} className="flex flex-wrap items-center gap-x-6 border-b border-blush">
            {words}
            {onShow && (
              <ShowButton what={words} onClick={() => onShow({ kind: "street", street: { point, ...properties } })} />
            )}
          </li>
        );
      })}
    </ul>
  );
});

const linesOf = (topic: StreetTopic, features: StreetFeature[]) =>
  features.flatMap(({ properties, geometry }) =>
    geometry.coordinates.map((line) => ({
      properties,
      status: properties[topic],
      line: line.map(([lon, lat]) => ({ lat, lon })),
    })),
  );

function kilometres(metres: number): string {
  if (metres === 0) return "none is mapped";
  return metres < 1000 ? "less than 1 km" : `about ${Math.round(metres / 1000)} km`;
}
