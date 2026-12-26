import { Link } from "react-router";

/** The mark is a route in the shape of an S, from where you are to where you are going. Also in `public/favicon.svg`. */
export function Logo() {
  return (
    // With large text on a narrow phone, it is not wider than the screen.
    <span className="inline-flex items-center gap-2 font-heading text-[min(1.25rem,12.5vw)] leading-none font-bold tracking-tight">
      <svg viewBox="0 0 24 24" className="size-[min(1.75rem,17.5vw)] shrink-0" fill="none" aria-hidden="true">
        <path
          d="M7.2 19h7a3.5 3.5 0 0 0 0-7H9.8a3.5 3.5 0 0 1 0-7H16"
          className="stroke-berry-strong"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <circle cx="4.6" cy="19" r="2.5" className="fill-white stroke-berry-strong" strokeWidth="2.2" />
        <circle cx="19.2" cy="5" r="3.2" className="fill-plum" />
      </svg>
      SheRoute
    </span>
  );
}

export function HomeLink() {
  return (
    <Link to="/" className="-ml-1 inline-flex min-h-11 shrink-0 items-center rounded-control px-1 text-plum">
      <Logo /> <span className="sr-only">home page</span>
    </Link>
  );
}
