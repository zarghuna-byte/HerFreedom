import { type ReactNode, type Ref, useId } from "react";

type SectionProps = {
  title: string;
  /** What it is for, next to the controls. */
  text?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
};

/** One part of the settings: what it is, and beside it the controls. */
export function Section({ title, text, headingRef, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-5 border-t border-rose py-8 lg:grid-cols-[4fr_7fr] lg:gap-12">
      <div>
        <h2 id={id} ref={headingRef} tabIndex={-1} className="text-2xl outline-none">
          {title}
        </h2>
        {text && <div className="mt-2 max-w-prose space-y-2">{text}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
