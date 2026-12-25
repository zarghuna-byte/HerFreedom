import { useEffect } from "react";
import { useLocation } from "react-router";

import { Features } from "./Features";
import { FinalCall } from "./FinalCall";
import { Hero } from "./Hero";
import { HowItWorks } from "./HowItWorks";
import { MeetRumi } from "./MeetRumi";
import { Privacy } from "./Privacy";
import { Problem } from "./Problem";
import { focusSection } from "./Section";

let opened = false;

export default function LandingPage() {
  const { hash } = useLocation();
  useEffect(() => {
    // The router looks for the section in the address before this page is loaded, so the first time the page goes
    // there itself. After that the router does it, or restores the place where she was.
    if (opened) return;
    opened = true;
    if (hash) focusSection(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  return (
    <>
      <Hero />
      <Problem />
      <HowItWorks />
      <Features />
      <MeetRumi />
      <Privacy />
      <FinalCall />
    </>
  );
}
