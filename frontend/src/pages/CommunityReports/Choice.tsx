import { useId } from "react";

import { Field } from "../../components/common/Field";
import { Icon } from "../../components/common/Icon";

type ChoiceProps<Value extends string> = {
  name: string;
  label: string;
  hint?: string;
  options: { value: Value; label: string; hint: string }[];
  value: Value | null;
  onChange: (value: Value) => void;
  error?: string;
};

/** One answer out of a few, all of them in view. */
export function Choice<Value extends string>({ name, label, hint, options, value, onChange, error }: ChoiceProps<Value>) {
  const id = useId();
  return (
    <fieldset
      role="radiogroup"
      aria-labelledby={`${id}-label`}
      aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}
      aria-required
      aria-invalid={!!error}
      data-wrong={error ? true : undefined}
      className="min-w-0"
    >
      <legend id={`${id}-label`} className="font-semibold">
        {label}
      </legend>
      {hint && (
        <p id={`${id}-hint`} className="text-sm">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-red">
          <Icon name="alert" />
          {error}
        </p>
      )}
      <div className="mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {options.map((option) => (
          <Field
            key={option.value}
            type="radio"
            name={name}
            label={option.label}
            hint={option.hint}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
        ))}
      </div>
    </fieldset>
  );
}
