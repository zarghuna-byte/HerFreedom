import { useId } from "react";
import { Link } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { MapCredit, Streets } from "./Streets";

export function FinalCall() {
  const headingId = useId();
  return (
    // The layout keeps space under each page for the buttons in the corners. Here the plum fills it.
    <div className="relative isolate -mb-(--page-end) overflow-hidden bg-plum pb-(--page-end) text-white">
      <Streets className="absolute top-0 left-1/2 -z-10 w-[max(75rem,120vw)] -translate-x-[45%] opacity-45 [&_svg]:stroke-berry" />
      <section aria-labelledby={headingId} className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28 lg:px-10 lg:py-36">
        <h2 id={headingId} className="text-[clamp(2.25rem,1.35rem+4vw,4.5rem)] leading-[1.05]! tracking-[-0.025em]!">
          <span className="block">Your city.</span> <span className="block">Your journey.</span>{" "}
          <span className="block">More informed choices.</span>
        </h2>
        <Link to="/app" className={`${buttonClass("secondary")} mt-9`}>
          Explore SheRoute
        </Link>
      </section>
      <footer className="mx-auto max-w-6xl px-4 pb-6 sm:px-6 lg:px-10">
        <div className="flex flex-wrap justify-between gap-x-10 gap-y-2 border-t border-berry pt-6">
          <p className="font-semibold">Your journey. Your choices. Your safety.</p>
          <p>
            Streets and places: <MapCredit />
          </p>
        </div>
      </footer>
    </div>
  );
}
