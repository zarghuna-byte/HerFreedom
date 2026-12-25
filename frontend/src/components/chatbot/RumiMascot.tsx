import "./RumiMascot.css";

type RumiMascotProps = {
  mood: "idle" | "wave" | "think";
  /** Width and height in pixels, from 32 to 320. Below 72 only her head is drawn. */
  size: number;
  /** Without a label she is decoration, and screen readers skip her. */
  label?: string;
  /** For layout only, for example `h-auto w-full`. */
  className?: string;
};

/**
 * Rumi, the guide. An original drawing: a small robot that ends in a point, like a pin on a map,
 * with a travel scarf and a route for an antenna.
 */
export function RumiMascot({ mood, size, label, className }: RumiMascotProps) {
  const headOnly = size < 72;
  return (
    <svg
      viewBox={headOnly ? "20 0 120 120" : "0 0 160 160"}
      width={size}
      height={size}
      className={className}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {!headOnly && <ellipse cx="80" cy="155" rx="17" ry="3" className="fill-blush" />}
      <g className="rumi-float">
        {!headOnly && <Body waving={mood === "wave"} />}
        {/* scarf around the neck */}
        <path d="M51 98h58c7 4 6 15-1 17-17 5-39 5-56 0-7-2-8-13-1-17Z" className="fill-berry-strong" />
        <Head />
        <Face mood={mood} />
      </g>
    </svg>
  );
}

function Body({ waving }: { waving: boolean }) {
  const arm = { className: "stroke-rose", fill: "none", strokeWidth: 12, strokeLinecap: "round" } as const;
  return (
    <>
      {/* the loose end of the scarf */}
      <g className="rumi-scarf">
        <path d="M62 102c-13 0-19 11-30 10-7-1-11-6-18-3 1 9 6 15 15 17 16 3 26-7 38-8Z" className="fill-berry" />
        <path
          d="M22.5 111.5c.4 4 2 7.5 4.5 11M29.5 114c.3 3.3 1.5 6.5 3.5 9.5"
          className="stroke-blush"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
      <path d="M52 104h56c5 18-9 32-24 45-2 2-6 2-8 0-15-13-29-27-24-45Z" className="fill-rose" />
      <path d="M100 104h8c5 18-9 32-24 45-2 2-4 2-6 1 14-13 25-28 22-46Z" className="fill-berry opacity-30" />
      {waving ? (
        <path {...arm} d="M108 118c14 2 26-6 31-24" className="rumi-wave stroke-rose" />
      ) : (
        <path {...arm} d="M107 117c9 2 14 7 16 16" />
      )}
    </>
  );
}

function Head() {
  return (
    <>
      {/* the antenna: a short route with a stop at its end */}
      <path d="M80 26c0-11 15-6 15-15" className="stroke-berry-strong" fill="none" strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="95" cy="9" r="6.5" className="fill-berry-strong" />
      <rect x="22" y="50" width="14" height="28" rx="7" className="fill-berry" />
      <rect x="124" y="50" width="14" height="28" rx="7" className="fill-berry" />
      <rect x="27" y="22" width="106" height="84" rx="41" className="fill-rose" />
      <path d="M27 65a41 41 0 0 0 41 41h24a41 41 0 0 0 41-41c-2 21-18 32-41 32H68c-23 0-39-11-41-32Z" className="fill-berry opacity-30" />
      <path d="M35.5 55a34 34 0 0 1 24-23" className="stroke-pearl" fill="none" strokeWidth="4.5" strokeLinecap="round" />
      <rect x="39" y="38" width="82" height="54" rx="26" className="fill-plum" />
      <path d="M99 42c9 2 15 8 17 17" className="stroke-rose opacity-40" fill="none" strokeWidth="2.5" strokeLinecap="round" />
    </>
  );
}

/** Each mood has its own face, so it can be read without any movement. */
function Face({ mood }: Pick<RumiMascotProps, "mood">) {
  const line = { fill: "none", strokeLinecap: "round" } as const;
  if (mood === "wave") {
    return (
      <>
        <path {...line} d="M56 65c2-8 13-8 15 0M89 65c2-8 13-8 15 0" className="stroke-pearl" strokeWidth="5.5" />
        <path {...line} d="M73 76c3 5 11 5 14 0" className="stroke-rose" strokeWidth="4" />
      </>
    );
  }
  if (mood === "think") {
    return (
      <>
        <g className="rumi-look fill-pearl">
          <rect x="66" y="48" width="10" height="17" rx="5" />
          <rect x="95" y="48" width="10" height="17" rx="5" />
        </g>
        <path {...line} d="M82 78c3 1 6 1 9-1" className="stroke-rose" strokeWidth="4" />
        {/* the way ahead is still being worked out */}
        <g className="fill-berry">
          <circle className="rumi-step" cx="109" cy="9" r="3.5" />
          <circle className="rumi-step" cx="121" cy="8" r="3.5" />
          <circle className="rumi-step" cx="133" cy="7" r="3.5" />
        </g>
      </>
    );
  }
  return (
    <>
      <g className="rumi-eyes fill-pearl">
        <rect x="58" y="52" width="10" height="18" rx="5" />
        <rect x="92" y="52" width="10" height="18" rx="5" />
      </g>
      <path {...line} d="M74 77c3 3 9 3 12 0" className="stroke-rose" strokeWidth="4" />
    </>
  );
}
