import { useEffect, useState } from "react";

import { onSessionChange } from "../../services/api";
import { Button } from "./Button";
import { Icon } from "./Icon";
import "./NotDoneNotice.css";

/** What would also have ended the link of an open trip. */
const ENDS_LINK = ["POST /api/trips/stop-sharing", "POST /api/trips/complete", "DELETE /api/account"];

/**
 * She pressed something, and the server refused it because another account is signed in now. The page then changes to
 * that account, and with it goes every word about her press. So this says it, on every page and until it is closed.
 * Also for the end of a link when nobody is signed in any more: after a sign-out her trip is gone from the page.
 * Somebody else may read it: it says nothing about the account or the trip.
 */
export function NotDoneNotice() {
  const [refused, setRefused] = useState<"end of a link" | "something else" | "signed out" | null>(null);

  useEffect(
    () =>
      onSessionChange((code, _sentAt, request) => {
        const endsLink = ENDS_LINK.includes(request);
        if (code === "sign_in_required") {
          if (endsLink) setRefused("signed out");
        } else if (!request.startsWith("GET ")) {
          // What comes after it does not take away the words about the link.
          setRefused((before) => (endsLink ? "end of a link" : (before ?? "something else")));
        }
      }),
    [],
  );

  if (!refused) return null;
  return (
    // Above the chat, which covers the page on a phone. While a dialog is open, the page is `inert`: this waits then, and
    // a screen reader hears it when the dialog closes. With large text it scrolls, so the Emergency button stays free.
    <div className="not-done sticky top-0 z-[1200] flex flex-wrap items-start justify-between gap-x-4 gap-y-2 overflow-y-auto bg-amber-soft px-4 py-3 text-amber shadow-card in-[[inert]]:invisible sm:px-6 lg:px-10">
      <div role="alert" className="flex min-w-0 flex-1 basis-60 gap-3">
        <Icon name="alert" className="mt-0.5" />
        <p>
          {refused === "signed out" ? (
            <>
              Something that was pressed reached SheRoute only after the account was signed out here, so it may not have
              counted. A trip link of that account may still work. To end it, sign in to that account and press “Stop
              sharing”.
            </>
          ) : (
            <>
              Another account has signed in here. Something that was pressed for the account before was not done.{" "}
              {refused === "end of a link" && "A trip link of that account may still work. "}
              Sign in to that account to do it again.
            </>
          )}
        </p>
      </div>
      <Button
        variant="secondary"
        aria-label="Close this message"
        onClick={() => {
          setRefused(null);
          document.getElementById("main")?.focus({ preventScroll: true }); // the button is gone
        }}
      >
        Close
      </Button>
    </div>
  );
}
