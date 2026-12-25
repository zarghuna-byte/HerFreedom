import type { components } from "../../services/api-types";
import type { LegendItem } from "./Legend";

export type RouteId = components["schemas"]["RouteOption"]["id"];

type RouteLine = {
  /** The colour of the line, and of the edge around it. */
  line: string;
  edge: string;
  /** Lengths of dashes and gaps, for a line that is 5 pixels wide. */
  dash: string | undefined;
  /** A background and a text colour for the letter. */
  sign: string;
  words: string;
};

/**
 * How each route is drawn. The letter says which option it is, and the pattern tells the lines apart without colour.
 * None of the colours is one that means good, caution or danger elsewhere.
 */
export const ROUTE_LINES: Record<RouteId, RouteLine> = {
  A: { line: "stroke-plum", edge: "stroke-white", dash: undefined, sign: "bg-plum text-white", words: "solid line" },
  B: {
    line: "stroke-berry-strong",
    edge: "stroke-white",
    dash: "9 11",
    sign: "bg-berry-strong text-white",
    words: "dashed line",
  },
  C: { line: "stroke-rose", edge: "stroke-plum", dash: "0.1 9", sign: "bg-rose text-plum", words: "dotted line" },
};

/** A short piece of the line of a route. Always write the option next to it. */
export function RouteSample({ id }: { id: RouteId }) {
  const { line, edge, dash } = ROUTE_LINES[id];
  return (
    <svg viewBox="0 0 56 12" className="h-3 w-14 shrink-0" fill="none" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6H50" className={edge} strokeWidth="9" />
      <path d="M6 6H50" className={line} strokeWidth="5" strokeDasharray={dash} />
    </svg>
  );
}

/** For `Legend`: the lines of these routes. */
export function routeLegend(ids: RouteId[]): LegendItem[] {
  return ids.map((id) => ({ sign: <RouteSample id={id} />, label: `Option ${id}, ${ROUTE_LINES[id].words}` }));
}
