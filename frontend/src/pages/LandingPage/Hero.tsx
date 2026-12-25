import { Link } from "react-router";

import { RumiMascot } from "../../components/chatbot/RumiMascot";
import { buttonClass } from "../../components/common/Button";
import { MapCredit, Streets } from "./Streets";

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative isolate overflow-hidden bg-blush">
      <div className="mx-auto max-w-6xl px-4 pt-9 sm:px-6 sm:pt-14 lg:grid lg:min-h-[min(44rem,calc(100svh-8.5rem))] lg:grid-cols-[1fr_320px] lg:items-center lg:gap-10 lg:px-10 lg:pt-0">
        <div>
          <h1
            id="hero-title"
            className="max-w-[13ch] text-[clamp(2.5rem,1.35rem+5vw,5.25rem)] leading-[1.02]! font-bold! tracking-[-0.03em]! outline-none"
          >
            Every journey deserves to feel safer.
          </h1>
          <p className="mt-5 max-w-[34rem] text-lg leading-relaxed sm:text-xl sm:leading-relaxed">
            SheRoute helps women in Peshawar compare routes, find hospitals and police stations, and see what is known
            about a street and what is not.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/app" className={buttonClass("primary")}>
              Explore SheRoute
            </Link>
            <Link
              to="#how-it-works"
              // The router scrolls there. The focus goes along, so that the next Tab starts from that section.
              onClick={() => document.getElementById("how-it-works-title")!.focus({ preventScroll: true })}
              className={buttonClass("secondary")}
            >
              How It Works
            </Link>
          </div>
          <p className="mt-4">You do not need an account to look around.</p>
        </div>

        <div className="relative -z-10 mt-6 mr-4 ml-auto w-[200px] sm:mr-12 sm:w-[260px] lg:m-0 lg:w-full">
          {/* The point under Rumi is x 655, y 325 of the 1200 by 722 drawing, on the Grand Trunk Road. */}
          <Streets className="streets-appear absolute top-[95%] left-1/2 w-[max(80rem,150vw)] -translate-x-[54.58%] -translate-y-[45.01%] max-lg:mask-t-from-70% [&_svg]:stroke-white" />
          <div className="absolute top-[95%] left-1/2 aspect-square w-[45%] -translate-1/2 rounded-full border-2 border-white bg-white/50" />
          <RumiMascot mood="wave" size={320} label="Rumi, the SheRoute guide, waves" className="relative h-auto w-full" />
        </div>
      </div>
      <p className="mx-auto max-w-6xl px-4 pt-10 pb-4 text-right text-sm sm:px-6 lg:px-10">
        Rumi is standing on the Grand Trunk Road. Streets: <MapCredit />
      </p>
    </section>
  );
}
