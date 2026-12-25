import { type ReactNode, useState } from "react";

import { Button } from "./Button";
import { Dialog } from "./Dialog";

type WhyDialogProps = {
  /** The name of the result, for example "Distance". */
  title: string;
  what: ReactNode;
  why: ReactNode;
  reliability: ReactNode;
};

/** A "Why am I seeing this?" button and the dialog it opens. */
export function WhyDialog({ title, what, why, reliability }: WhyDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="quiet" className="-mx-4" onClick={() => setOpen(true)}>
        <span>
          Why am I seeing this? <span className="sr-only">{title}</span>
        </span>
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <div className="space-y-5">
          <Answer question="What this shows">{what}</Answer>
          <Answer question="Why you see it">{why}</Answer>
          <Answer question="How complete the data is">{reliability}</Answer>
        </div>
      </Dialog>
    </>
  );
}

function Answer({ question, children }: { question: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 text-lg">{question}</h3>
      <div>{children}</div>
    </section>
  );
}
