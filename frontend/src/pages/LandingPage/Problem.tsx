import { Section } from "./Section";

const QUESTIONS = [
  {
    question: "What is this street like?",
    problem: "Information about safety is hard to find. For many streets, nobody has written it down.",
  },
  {
    question: "Which way should I go?",
    problem: "Two routes you do not know are hard to compare when all you see is minutes and kilometres.",
  },
  {
    question: "Is there a hospital or a police station on the way?",
    problem: "In a part of the city you rarely visit, you may not know what is close by.",
  },
  {
    question: "Will it be different in the evening?",
    problem: "A street can be busy at noon and empty at night. The map looks the same at both times.",
  },
  {
    question: "What have other women noticed here?",
    problem: "People who use a street every day know it well. They seldom have a place to share that.",
  },
];

export function Problem() {
  return (
    <Section title="Before you go, too much is a guess" className="bg-pearl">
      {(heading) => (
        <div className="grid gap-10 lg:grid-cols-[5fr_7fr] lg:gap-16">
          <div className="lg:sticky lg:top-16 lg:self-start">
            {heading}
            <p className="mt-5 max-w-prose text-lg leading-relaxed">
              Most maps are made to show the quickest way. These questions are harder. SheRoute cannot answer all of
              them either, and it tells you when it cannot.
            </p>
          </div>
          {/* Dotted, because these things are not known. It is the same sign as in the app. */}
          <ul className="ml-[10px] space-y-9 border-l-4 border-dotted border-berry pl-[28px] sm:pl-[40px]">
            {QUESTIONS.map(({ question, problem }) => (
              <li key={question} className="relative">
                <span className="absolute top-1 -left-[40px] size-[20px] rounded-full border-4 border-berry bg-pearl sm:-left-[52px]" />
                <h3 className="text-xl sm:text-2xl">{question}</h3>
                <p className="mt-1.5 max-w-prose leading-relaxed">{problem}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
