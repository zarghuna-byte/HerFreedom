import { useEffect, useRef } from "react";
import { Link } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";

const FROM_HERE = { from: "/app/settings" };

type SignInPromptProps = {
  /** She was signed in on this page a moment ago. */
  signedOut: boolean;
  /** A contact that she was typing when her session ended. */
  hasDraft: boolean;
};

/** Takes the place of the personal settings for a guest. */
export function SignInPrompt({ signedOut, hasDraft }: SignInPromptProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Whatever had the focus is gone together with the personal settings.
    if (signedOut && document.activeElement === document.body) heading.current!.focus();
  }, [signedOut]);

  return (
    <Card className="mb-8 max-w-2xl">
      <h2 ref={heading} tabIndex={-1} className="text-2xl outline-none">
        {signedOut ? "You are signed out on this device" : "Sign in to see your settings"}
      </h2>
      <div className="mt-2 space-y-2">
        {signedOut && (
          <p>
            If you did not do this here: someone may have signed out in another tab or window of this browser. A sign-in
            also ends after 7 days, changing the password signs out every other device, and deleting the account signs
            out all of them.
          </p>
        )}
        {hasDraft && (
          <p>
            The contact that you were typing was not saved. This tab keeps it until you close the tab or load the page
            again. It comes back only when you sign in with the same account.
          </p>
        )}
        <p>You need an account only for Safety Check-in, trusted contacts and route history.</p>
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link to="/sign-in" state={FROM_HERE} className={buttonClass("primary")}>
          Sign in
        </Link>
        <Link to="/register" state={FROM_HERE} className={buttonClass("secondary")}>
          Create an account
        </Link>
      </div>
    </Card>
  );
}
