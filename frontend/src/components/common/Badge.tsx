import type { ReactNode } from "react";

const TONES = {
  mint: "bg-mint-soft text-mint",
  amber: "bg-amber-soft text-amber",
  red: "bg-red-soft text-red",
  neutral: "bg-blush text-plum",
};

export type BadgeTone = keyof typeof TONES;

/** A short status. The words must carry the meaning, because some users cannot tell the colours apart. */
export function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-badge px-2.5 py-1 text-sm font-semibold @max-[14rem]:flex-wrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
