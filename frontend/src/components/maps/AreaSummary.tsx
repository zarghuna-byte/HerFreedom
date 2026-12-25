import { useQuery } from "@tanstack/react-query";
import { type ReactNode, type Ref, useRef } from "react";

import { api, type ApiError } from "../../services/api";
import type { Point } from "../../services/area";
import type { Indicator } from "../../services/shared-types";
import { Badge } from "../common/Badge";
import { ErrorState } from "../common/ErrorState";
import { EvidenceDetails } from "../common/EvidenceBadge";
import { Skeleton } from "../common/Skeleton";
import { WhyDialog } from "../common/WhyDialog";

/** The circle that the summary covers. Draw the same one on the map. */
export const AREA_RADIUS_M = 1000;

type AreaSummaryProps = {
  point: Point;
  /** The name of the place inside a sentence, for example "the point you pressed". */
  name: string;
  /** To lead to the summary from a press on the map. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** A line under the heading, for what the page around it could make her think. */
  note?: ReactNode;
};

/**
 * What the data says about the area around one point: reports, places, walkways and lighting, each in words with its
 * reason. Her point goes to the server in the body of the request and is forgotten when this leaves the screen.
 */
export function AreaSummary({ point, name, headingRef, note }: AreaSummaryProps) {
  const summary = useQuery<Indicator[], ApiError>({
    queryKey: ["area-summary", point],
    queryFn: ({ signal }) => api.post("/api/map/area-summary", { point, radius_m: AREA_RADIUS_M }, { signal }),
    staleTime: Infinity, // the point is not sent again each time she comes back to this tab
    gcTime: 0, // and it does not stay in memory after she removes it or leaves the page
    meta: { public: true },
  });
  const { data: indicators, error } = summary;
  const answer = useRef<HTMLDivElement>(null);

  function tryAgain() {
    answer.current!.focus({ preventScroll: true }); // the button goes away
    void summary.refetch();
  }

  return (
    <div>
      <h3 ref={headingRef} tabIndex={-1} className="scroll-mt-6 text-lg">
        Within 1 km of <span dir="auto">{name}</span>
      </h3>
      {note && <p className="mt-1">{note}</p>}
      <p role="status" className="sr-only">
        {indicators && "The summary is ready."}
      </p>
      <div ref={answer} tabIndex={-1} className="mt-3">
        {error ? (
          <ErrorState
            title="The summary did not load"
            message={error.message}
            onRetry={error.status === 422 ? undefined : tryAgain}
          />
        ) : !indicators ? (
          <Skeleton label="Loading the summary" lines={6} />
        ) : (
          <ul aria-label="Summary of the area" className="divide-y divide-rose border-y border-rose">
            {indicators.map((indicator) => (
              <Answer key={indicator.key} indicator={indicator} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Not an `IndicatorCard`: a large 0 at the top of a card is easily read as "nothing happens here". */
function Answer({ indicator: { label, available, plain, why, evidence } }: { indicator: Indicator }) {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h4 className="font-semibold">{label}</h4>
        {!available && <Badge tone="neutral">Not available</Badge>}
      </div>
      <p>{plain}</p>
      {!available && why !== plain && <p>{why}</p>}
      <WhyDialog title={label} what={plain} why={why} reliability={<EvidenceDetails evidence={evidence} />} />
    </li>
  );
}
