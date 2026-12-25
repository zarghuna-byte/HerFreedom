import { type ComponentProps, useEffect, useRef, useState } from "react";

import { Button } from "./Button";
import { Field } from "./Field";

type PasswordFieldProps = Omit<ComponentProps<"input">, "type"> & {
  label: string;
  hint?: string;
  error?: string;
  autoComplete: "current-password" | "new-password";
};

/** A password, with a button that shows what was typed. Pasting works, for people who use a password manager. */
export function PasswordField({ className = "", ...props }: PasswordFieldProps) {
  const [shown, setShown] = useState(false);

  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Sending the form hides it again. Browsers also remember what was sent in a field that is not a password.
    const form = wrapper.current!.closest("form");
    const hide = () => setShown(false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  }, []);

  return (
    <div ref={wrapper} className={className}>
      <Field
        {...props}
        type={shown ? "text" : "password"}
        // While it is shown, the browser must not correct it or send it to a spelling service.
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
      />
      <Button variant="quiet" onClick={() => setShown(!shown)} className="-ml-4 text-left">
        {shown ? "Hide" : "Show"} {props.label.toLowerCase()}
      </Button>
    </div>
  );
}
