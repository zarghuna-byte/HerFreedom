import { type ChangeEvent, useReducer, useState } from "react";

type Texts<Name extends string> = Record<Name, string>;
type Changes<Name extends string> = Partial<Texts<Name>>;

/** The text of a form. `change` gets only what is different, and with nothing it goes back to the start. */
export function useTexts<Name extends string>(start: Texts<Name>) {
  const merge = (texts: Texts<Name>, changes: Changes<Name> | undefined) => ({ ...texts, ...(changes ?? start) });
  return useReducer(merge, start);
}

/** Connects the text of a form to its fields, and each error to the field that it is about. */
export function useTextFields<Name extends string>(texts: Texts<Name>, change: (changes: Changes<Name>) => void) {
  const [errors, setErrors] = useState<Changes<Name>>({});

  return {
    /** The props for a `Field`. Its error goes away as soon as she types in it. */
    field: (name: Name) => ({
      name,
      value: texts[name],
      error: errors[name],
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        change({ [name]: event.target.value } as Changes<Name>);
        setErrors((old) => ({ ...old, [name]: undefined }));
      },
    }),
    /** Shows the errors and moves the focus to the first field that has one. Returns whether there is one. */
    showErrors: (form: HTMLFormElement, found: Changes<Name>): boolean => {
      setErrors(found);
      const first = Object.keys(found).find((name) => found[name as Name]);
      if (first) (form.elements.namedItem(first) as HTMLElement).focus();
      return first !== undefined;
    },
  };
}
