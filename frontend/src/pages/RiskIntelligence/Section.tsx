import type { ReactNode } from "react";

import { Icon } from "../../components/common/Icon";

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
        <h2 id={id} tabIndex={-1} className="text-2xl outline-none">
          {SECTIONS[id]}
        </h2>
        {kind && <p className="text-sm font-semibold">Kind of result: {kind}</p>}
      </div>
      {children}
    </section>
  );
}

/** A long text of the study, word by word, in short paragraphs of two sentences. */
export function LongText({ children, leads = false }: { children: string; leads?: boolean }) {
  const sentences = children.split(/(?<=\.) (?=[A-Z0-9])/);
  const pairs: string[] = [];
  for (let i = 0; i < sentences.length; i += 2) pairs.push(sentences.slice(i, i + 2).join(" "));
  return (
    <p className="lg:columns-2 lg:gap-10">
      {pairs.map((pair, i) => (
        <span
          key={i}
          className={`block break-inside-avoid pb-3 last:pb-0 ${leads && i === 0 ? "font-heading text-xl leading-snug font-semibold [column-span:all]" : ""}`}
        >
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
