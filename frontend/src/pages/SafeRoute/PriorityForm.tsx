import { useId } from "react";

import { FACTOR_KEYS, FACTORS, type Mode, presetOf, PRESET_KEYS, PRESETS, type Priorities, WEIGHTS } from "./trip";

type PriorityFormProps = { mode: Mode; priorities: Priorities; onChange: (priorities: Priorities) => void };

/** What she cares about. A preset sets all four, and each can then be changed. */
export function PriorityForm({ mode, priorities, onChange }: PriorityFormProps) {
  const chosen = presetOf(priorities);
  return (
    <fieldset className="min-w-0">
      <legend className="font-semibold">What matters to you?</legend>
      <div role="group" aria-label="Quick choices" className="mt-2 flex flex-wrap gap-2">
        {PRESET_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={chosen === key}
            onClick={() => onChange(PRESETS[key].priorities)}
            className="min-h-11 cursor-pointer rounded-full border border-rose bg-white px-4 text-sm font-semibold text-plum hover:bg-blush aria-pressed:border-plum aria-pressed:bg-plum aria-pressed:text-white lg:min-h-9"
          >
            {PRESETS[key].label}
          </button>
        ))}
      </div>
      <details className="mt-2" open={chosen === null || undefined}>
        <summary className="min-h-11 w-fit cursor-pointer content-center text-sm font-semibold underline decoration-berry decoration-2 underline-offset-4">
          Set each one yourself
        </summary>
        <div className="mt-1 space-y-4 rounded-control border border-rose bg-white p-4">
          {FACTOR_KEYS.map((key) => (
            <Weight
              key={key}
              {...{ label: FACTORS[key].label, hint: FACTORS[key].hint[mode], value: priorities[key] }}
              onChange={(value) => onChange({ ...priorities, [key]: value })}
            />
          ))}
        </div>
      </details>
    </fieldset>
  );
}

type WeightProps = { label: string; hint: string; value: number; onChange: (value: number) => void };

function Weight({ label, hint, value, onChange }: WeightProps) {
  const id = useId();
  return (
    <div>
      <div className="flex flex-wrap justify-between gap-x-3">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <span aria-hidden className="text-sm">
          {WEIGHTS[value]}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={3}
        step={1}
        value={value}
        aria-valuetext={WEIGHTS[value]}
        aria-describedby={`${id}-hint`}
        onChange={({ target }) => onChange(Number(target.value))}
        className="h-8 w-full cursor-pointer accent-berry-strong"
      />
      <p id={`${id}-hint`} className="text-xs">
        {hint}
      </p>
    </div>
  );
}
