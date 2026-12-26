import { type ComponentProps, type ReactNode, useId } from "react";

import { Icon } from "./Icon";

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  /** What is wrong and how to fix it. Remove it as soon as the value is fine. */
  error?: ReactNode;
} & (
  | ({ as?: "input" } & ComponentProps<"input">)
  | ({ as: "select" } & ComponentProps<"select">)
  | ({ as: "textarea" } & ComponentProps<"textarea">)
);

/** A labelled control. All other props go to the control, except `className`, which goes to the wrapper. */
export function Field({ as = "input", label, hint, error, className = "", ...rest }: FieldProps) {
  const generatedId = useId();
  const props = rest as ComponentProps<"input">;
  const Control = as as "input";
  const id = props.id ?? generatedId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const isTick = props.type === "checkbox" || props.type === "radio";

  const control = (
    <Control
      {...props}
      id={id}
      aria-describedby={
        [props["aria-describedby"], hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined
      }
      aria-invalid={error ? true : props["aria-invalid"]}
      className={
        isTick
          ? "size-6 shrink-0 cursor-pointer accent-berry-strong"
          : `max-h-(--free-height) min-h-11 w-full rounded-control border border-plum bg-white px-3 py-2 text-base text-plum aria-invalid:border-2 aria-invalid:border-red ${as === "select" ? "appearance-none pr-10" : ""}`
      }
    />
  );

  return (
    <div className={className}>
      {isTick ? (
        <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
          {control}
          <span className="min-w-0">{label}</span>
        </label>
      ) : (
        <label htmlFor={id} className="mb-1.5 block font-semibold">
          {label}
        </label>
      )}
      {hint && (
        <p id={hintId} className={`text-sm ${isTick ? "pl-9" : "mb-1.5"}`}>
          {hint}
        </p>
      )}
      {!isTick && (
        <div className="relative">
          {control}
          {as === "select" && (
            <Icon name="chevron" className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2" />
          )}
        </div>
      )}
      {error && (
        <p id={errorId} className={`mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-red ${isTick ? "pl-9" : ""}`}>
          <Icon name="alert" />
          {error}
        </p>
      )}
    </div>
  );
}
