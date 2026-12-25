import type { ComponentProps } from "react";

import { Icon } from "./Icon";

const VARIANTS = {
  primary: "border-transparent bg-berry-strong text-white shadow-card hover:bg-plum",
  secondary: "border-rose bg-white text-plum hover:bg-blush",
  quiet: "border-transparent text-plum underline decoration-berry decoration-2 underline-offset-4 hover:bg-blush",
  danger: "border-red bg-red-soft text-red hover:bg-red hover:text-white",
};

export type ButtonVariant = keyof typeof VARIANTS;

/** The look of a button, for links that need it: `<a className={buttonClass("primary")}>`. */
export function buttonClass(variant: ButtonVariant = "primary"): string {
  return (
    "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control border px-4 py-2 " +
    "text-center font-semibold transition-colors duration-150 aria-busy:cursor-progress " +
    "disabled:cursor-not-allowed disabled:border-dashed disabled:border-berry disabled:bg-blush disabled:text-plum " +
    `disabled:shadow-none ${VARIANTS[variant]}`
  );
}

type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  /** Work is in progress. The button stays focused and ignores presses. */
  busy?: boolean;
};

export function Button({ variant, busy = false, className = "", onClick, children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={`${buttonClass(variant)} ${className}`}
      aria-busy={busy || props["aria-busy"]}
      aria-disabled={busy || props["aria-disabled"]}
      onClick={(event) => {
        if (busy) return event.preventDefault(); // also stops a form from being sent twice
        // Safari does not focus a button that is clicked. A dialog needs that to return the focus.
        event.currentTarget.focus();
        onClick?.(event);
      }}
    >
      {busy && <Icon name="spinner" className="animate-spin" />}
      {children}
    </button>
  );
}
