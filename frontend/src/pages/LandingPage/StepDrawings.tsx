/*
 * Three drawings that make one route when they stand side by side: the line leaves one at the height where it
 * enters the next. They show the idea, not a real place. Solid is known and dotted is not, as in the app.
 */
const LINE = { fill: "none", strokeWidth: 7, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const DOTTED = { ...LINE, strokeDasharray: "0 15" } as const;
const DRAWING = { viewBox: "0 0 360 200", className: "block w-full", "aria-hidden": true } as const;

/** A place on a map. The tip is at x, y. */
function Pin({ x, y, scale, chosen }: { x: number; y: number; scale: number; chosen?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path
        d="M0 0C-15-16-24-29-24-42a24 24 0 1 1 48 0C24-29 15-16 0 0Z"
        className={chosen ? "fill-plum" : "fill-blush stroke-rose"}
        strokeWidth="3"
      />
      <circle cy="-42" r="9" className={chosen ? "fill-white" : "fill-rose"} />
    </g>
  );
}

/** Several places, and one of them is chosen. The way there is still open. */
export function ChooseDrawing() {
  return (
    <svg {...DRAWING}>
      <path {...DOTTED} d="M45 160H360" className="stroke-berry" />
      <circle cx="26" cy="160" r="11" className="fill-white stroke-berry-strong" strokeWidth="7" />
      <Pin x={120} y={138} scale={0.85} />
      <Pin x={300} y={138} scale={0.85} />
      <Pin x={210} y={146} scale={1.75} chosen />
    </svg>
  );
}

function Letter({ x, y, children }: { x: number; y: number; children: string }) {
  return (
    <>
      <circle cx={x} cy={y} r="17" className="fill-plum" />
      <text x={x} y={y + 6.5} textAnchor="middle" fontSize="18" className="fill-white font-heading font-bold">
        {children}
      </text>
    </>
  );
}

/** Two ways to get there. Part of the second one has no data. */
export function CompareDrawing() {
  return (
    <svg {...DRAWING}>
      <path {...LINE} d="M28 160H118M243 160H332" className="stroke-berry" />
      <path {...DOTTED} d="M133 160H238" className="stroke-berry" />
      <path {...LINE} d="M0 160H28C78 160 62 62 112 62H248C298 62 282 160 332 160H360" className="stroke-berry-strong" />
      <Letter x={180} y={62}>
        A
      </Letter>
      <Letter x={92} y={160}>
        B
      </Letter>
      {/* a hospital and a bus stop near the first one */}
      <g className="fill-white stroke-berry" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round">
        <path d="M104 40V12h30v28Z" />
        <path d="M119 19v13M112.5 25.5h13" />
        <path d="M234 40V8" />
        <path d="M222 6h24v16h-24Z" />
      </g>
    </svg>
  );
}

/** The line ends as the SheRoute mark: she has decided. */
export function DecideDrawing() {
  return (
    <svg {...DRAWING}>
      <path {...LINE} d="M0 160H214a31 31 0 0 0 0-62H156a31 31 0 0 1 0-62H262" className="stroke-berry-strong" />
      <circle cx="290" cy="36" r="27" className="fill-plum" />
      <path {...LINE} d="M278 37l9 9 16-19" className="stroke-white" strokeWidth="6" />
    </svg>
  );
}
