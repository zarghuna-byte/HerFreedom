import { Link } from "react-router";

import { RumiMascot } from "../../components/chatbot/RumiMascot";
import { buttonClass } from "../../components/common/Button";
import { focusSection } from "./Section";
import { MapCredit, Streets } from "./Streets";

/** A way along the drawn streets, in the coordinates of the drawing. It ends under Rumi. */
export const HERO_ROUTE = "M449 417L454 419L477 434L487 444L504 465L518 496L520 500L526 495L557 494L576 497L597 495L610 485L617 468L640 485";

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative isolate overflow-hidden bg-blush">
      <div className="mx-auto max-w-6xl px-4 pt-[clamp(0.75rem,5svh,3.5rem)] sm:px-6 lg:grid lg:min-h-[min(44rem,calc(100svh-8.5rem))] lg:grid-cols-[1fr_320px] lg:items-center lg:gap-10 lg:px-10 lg:pt-0">
        {/* On load the Emergency button covers the bottom left corner. On small screens, and on a phone on its side,
            everything up to the last line of this block has to end above it. */}
        <div>
          <h1
            id="hero-title"
            className="max-w-[13ch] text-[clamp(2rem,1.35rem+5vw,5.25rem)] leading-[1.02]! font-bold! tracking-[-0.03em]! outline-none max-lg:landscape:max-w-none max-lg:landscape:text-[clamp(2rem,min(10svh,4.8vw),4rem)]"
          >
            Every journey deserves to feel safer.
          </h1>
          <p className="mt-5 max-w-[34rem] text-[clamp(1rem,5vw,1.125rem)] leading-relaxed max-[360px]:mt-4 sm:portrait:text-xl max-lg:landscape:mt-3 max-lg:landscape:max-w-none max-lg:landscape:text-[clamp(1rem,5svh,1.125rem)] max-lg:landscape:leading-normal lg:text-xl">
            SheRoute helps women in Leeds compare walking and driving routes, explore mapped public services, and see
            where journey information is available or missing.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3 max-[360px]:mt-5 max-[360px]:gap-2 max-lg:landscape:mt-4 max-[360px]:[&>a]:px-2.5">
            <Link to="/app" className={buttonClass("primary")}>
              Explore SheRoute
            </Link>
            <Link
              to="#how-it-works"
              onClick={() => focusSection("how-it-works")} // the router scrolls there
              className={buttonClass("secondary")}
            >
              How It Works
            </Link>
            <p className="mt-1 w-full max-lg:landscape:m-0 max-lg:landscape:w-auto">
              You do not need an account to look around.
            </p>
          </div>
        </div>

        <div className="relative -z-10 mt-6 mr-4 ml-auto w-[200px] sm:mr-12 sm:w-[260px] lg:m-0 lg:w-full">
          {/* The route line is a visual illustration; mapped route information lives in SafeRoute. */}
          <div
            aria-hidden="true"
            className="streets-appear absolute top-[95%] left-1/2 w-[max(80rem,150vw)] -translate-x-[53.33%] -translate-y-[42.28%] max-lg:mask-t-from-70%"
          >
            <Streets className="[&_svg]:stroke-white" />
            {/* Text can lie over this line, so it is rose. On berry the text would be hard to read. */}
            <svg
              viewBox="0 0 1200 1147"
              className="absolute inset-0 fill-none stroke-rose"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={HERO_ROUTE} />
            </svg>
          </div>
          <div className="absolute top-[95%] left-1/2 aspect-square w-[45%] -translate-1/2 rounded-full border-2 border-white bg-white/50" />
          <RumiMascot mood="wave" size={320} label="Rumi, the SheRoute guide, waves" className="relative h-auto w-full" />
        </div>
      </div>
      <p className="mx-auto max-w-6xl px-4 pt-10 pb-4 text-right text-sm sm:px-6 lg:px-10">
        Leeds street illustration from OpenStreetMap: <MapCredit />
      </p>
    </section>
  );
}
