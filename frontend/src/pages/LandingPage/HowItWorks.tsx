import { Section } from "./Section";
import { ChooseDrawing, CompareDrawing, DecideDrawing } from "./StepDrawings";

const STEPS = [
  {
    title: "Choose your destination",
    text: "Search for a place in Peshawar, or pick a point on the map. Sharing your location is optional.",
    Drawing: ChooseDrawing,
  },
  {
    title: "Explore routes and safety information",
    text: "See up to three routes, what is known about each one, and where information is missing.",
    Drawing: CompareDrawing,
  },
  {
    title: "Make an informed travel decision",
    text: "SheRoute gives its reasons in plain words. It does not choose for you.",
    Drawing: DecideDrawing,
  },
];

export function HowItWorks() {
  return (
    <Section id="how-it-works" title="How SheRoute works" className="bg-white">
      {(heading) => (
        <>
          {heading}
          <ol className="mt-10 grid gap-12 lg:mt-14 lg:grid-cols-3 lg:gap-0">
            {STEPS.map(({ title, text, Drawing }, index) => (
              <li key={title} className="sm:grid sm:grid-cols-[5fr_6fr] sm:items-center sm:gap-8 lg:block">
                <Drawing />
                <div className="mt-5 flex gap-4 lg:mt-7 lg:pr-10">
                  <span aria-hidden="true" className="font-heading text-5xl leading-none font-bold text-berry">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="text-xl">{title}</h3>
                    <p className="mt-2 leading-relaxed">{text}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </Section>
  );
}
