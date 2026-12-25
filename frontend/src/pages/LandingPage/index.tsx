import { Features } from "./Features";
import { FinalCall } from "./FinalCall";
import { Hero } from "./Hero";
import { HowItWorks } from "./HowItWorks";
import { MeetRumi } from "./MeetRumi";
import { Privacy } from "./Privacy";
import { Problem } from "./Problem";

export default function LandingPage() {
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
