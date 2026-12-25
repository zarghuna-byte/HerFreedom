import { type ChangeEvent, useState } from "react";

import { Field } from "../../components/common/Field";
import { FormError } from "../../components/common/FormError";
import type { Account } from "../../hooks/useMe";
import { usePreferences } from "../../hooks/usePreferences";
import { isUnclear } from "../../services/api";
import { RequestDialog } from "./RequestDialog";
import { Section } from "./Section";

export function RouteHistory({ account }: { account: Account }) {
  const preferences = usePreferences();
  const [asking, setAsking] = useState(false);

  function change(event: ChangeEvent<HTMLInputElement>) {
    event.currentTarget.focus(); // Safari does not, and the dialog has to know where to go back to
    if (preferences.isPending) return;
    preferences.reset();
    if (account.route_history) setAsking(true);
    else preferences.mutate({ route_history: true });
  }

  return (
    <Section
      title="Route history"
      text={
        <p>
          It is off until you turn it on. When it is on, SheRoute keeps your last 10 routes: the start, the destination,
          how you travel, what matters most to you, how many options there were, and the time.
        </p>
      }
    >
      <Field
        type="checkbox"
        label="Keep my recent routes"
        hint="Anyone who can open your account can see them."
        checked={account.route_history}
        aria-busy={preferences.isPending}
        onChange={change}
      />
      <p role="status" className="font-semibold text-mint">
        {preferences.isSuccess &&
          (preferences.data.route_history
            ? "Route history is on."
            : "Route history is off. Your saved routes are deleted.")}
      </p>
      {!asking && (
        <FormError error={preferences.error}>
          {isUnclear(preferences.error) && "The change may already be saved."}
        </FormError>
      )}

      {asking && (
        <RequestDialog
          title="Turn off route history?"
          send="Turn off and delete"
          danger
          onSend={() => preferences.mutate({ route_history: false }, { onSuccess: () => setAsking(false) })}
          running={preferences.isPending}
          progress="Turning off and deleting…"
          leave="Keep it on"
          onClose={() => setAsking(false)}
        >
          <p>Your saved routes will be deleted. You cannot get them back.</p>
          <FormError error={preferences.error}>
            {isUnclear(preferences.error) && "Your saved routes may already be deleted."}
          </FormError>
        </RequestDialog>
      )}
    </Section>
  );
}
