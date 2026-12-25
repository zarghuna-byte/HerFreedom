import type { ReactNode } from "react";
import { Link } from "react-router";

import { Icon } from "../../components/common/Icon";
import { LABEL_ID, STUDY_NAME } from "./study";

/** The parts of the page, in their order, for the links to them. The keys are in the address after `#`. */
export const SECTIONS = {
  limits: "What this study cannot do",
  kinds: "Three kinds of results",
  records: "What the records show",
  scores: "How well the models did",
  answers: "Right and wrong answers",
  relied: "What the main model relied on",
  leeds: "Groups of collisions in Leeds",
  unusual: "Unusual records",
  quality: "Data quality",
};

export type SectionId = keyof typeof SECTIONS;

/** The heading of the links to the sections. */
export const LIST_ID = "on-this-page";

type SectionProps = {
  id: SectionId;
  /** Explained under "Three kinds of results". */
  kind?: "Pattern" | "Classification";
  children: ReactNode;
};

export function Section({ id, kind, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="space-y-5">
      <div className="space-y-2">
        <h2 id={id} tabIndex={-1} aria-describedby={LABEL_ID} className="text-2xl outline-none">
          {SECTIONS[id]}
        </h2>
        {/* The label at the top of the page can be out of sight, and paper shows it on the first page only. */}
        <p className="flex flex-wrap gap-x-5 text-sm font-semibold">
          <span>{STUDY_NAME}</span>
          {kind && <span>Kind of result: {kind}</span>}
        </p>
      </div>
      {children}
      {id !== "limits" && (
        <Link
          to={`#${LIST_ID}`}
          onClick={() => focusSection(LIST_ID)}
          className="inline-flex min-h-11 items-center gap-2 font-semibold underline decoration-berry underline-offset-4 print:hidden"
        >
          <Icon name="chevron" className="rotate-180" />
          Back to the list of sections
        </Link>
      )}
    </section>
  );
}

/** Moves the focus to a heading, so that the next Tab starts there. The router scrolls to it. */
export function focusSection(id: string): HTMLElement | null {
  const section = document.getElementById(id);
  section?.focus({ preventScroll: true });
  return section;
}

export const firstSentence = (text: string) => sentencesOf(text)[0]!;

const sentencesOf = (text: string) => text.split(/(?<=\.) (?=[A-Z0-9])/);

type LongTextProps = {
  children: string;
  /** For a text whose `firstSentence` already stands above it. */
  withoutFirst?: boolean;
};

/** A long text of the study, word by word, in short paragraphs of two sentences. */
export function LongText({ children, withoutFirst = false }: LongTextProps) {
  const sentences = sentencesOf(children);
  const pairs: string[] = [];
  for (let i = 0; i < sentences.length; i += 2) pairs.push(sentences.slice(i, i + 2).join(" "));
  if (withoutFirst) pairs[0] = sentences[1] ?? "";
  return (
    <p className="lg:columns-2 lg:gap-10">
      {pairs.map((pair, i) => (
        <span key={i} className="block break-inside-avoid pb-3 last:pb-0">
          {pair}{" "}
        </span>
      ))}
    </p>
  );
}

/** The limits of one part of the study. */
export function Limits({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-lg">{title}</h3>
      <ul className="mt-2 list-disc space-y-2 pl-5 marker:text-berry-strong lg:columns-2 lg:gap-10">
        {items.map((item) => (
          <li key={item} className="break-inside-avoid">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** How a method was checked, for the readers who want to know. */
export function Method({ title, children }: { title: string; children: string }) {
  return (
    <details className="group rounded-control border border-rose bg-white px-4 open:pb-4">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2 font-semibold">
        <Icon name="chevron" className="group-open:rotate-180" />
        {title}
      </summary>
      <p className="max-w-prose">{children}</p>
    </details>
  );
}
