import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import type { Account } from "../../hooks/useMe";
import { forgetInEveryTab } from "../../hooks/useOtherTabs";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { mayBeSignedOut, openTrip } from "./open-trip";
import { Section } from "./Section";

export function AccountSection({ account }: { account: Account }) {
  const client = useQueryClient();
  const forget = (isSure: boolean) => forgetInEveryTab(client, { accountId: account.id, isSure });
  const signOut = useMutation<void, ApiError>({
    mutationFn: () => api.post("/api/auth/logout", undefined, { signal: timeLimit() }),
    onMutate: () => forget(false), // at once, because she may hand the phone over before the reply
    onSuccess: () => forget(true),
    onError: (error) => {
      if (mayBeSignedOut(error)) forget(false); // Check-in can have loaded it again in the meantime
      else void client.prefetchQuery(openTrip(account.id)); // the other pages say when her arrival time has passed
    },
  });

  return (
    <Section title="Your account" text={<p>The name and the email address cannot be changed in this version.</p>}>
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-sm">Name</dt>
          <dd className="font-semibold wrap-anywhere">{account.display_name}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm">Email address</dt>
          <dd className="font-semibold wrap-anywhere">{account.email}</dd>
        </div>
      </dl>
      <div className="mt-6 space-y-4">
        <FormError error={signOut.error}>
          You may still be signed in{isUnclear(signOut.error) && ", or you may already be signed out"}.
        </FormError>
        <Button variant="secondary" busy={signOut.isPending} onClick={() => signOut.mutate()}>
          Sign out
        </Button>
        <p className="text-sm">
          This signs out only this device. To sign out the others, change your password.
        </p>
      </div>
    </Section>
  );
}
