import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import type { Account } from "../../hooks/useMe";
import { tellEveryTab } from "../../hooks/useOtherTabs";
import { useTellOutcome } from "../../hooks/useOutcome";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { mayBeSignedOut, openTrip } from "./open-trip";
import { Section } from "./Section";

export function AccountSection({ account }: { account: Account }) {
  const client = useQueryClient();
  const accountId = account.id;
  const tellOutcome = useTellOutcome();
  const signOut = useMutation<void, ApiError>({
    mutationFn: () => api.post("/api/auth/logout", undefined, { signal: timeLimit(), keepalive: true }),
    // At once, because she may hand the phone over before the reply.
    onMutate: () => tellEveryTab(client, { accountId, news: "asked to sign out" }),
    onSuccess: () => tellEveryTab(client, { accountId, news: "signed out" }),
    onError: (error) => {
      tellOutcome({ press: "sign out", accountId, pressedAt: Date.now(), error });
      // Check-in can have loaded her trip again in the meantime.
      if (mayBeSignedOut(error)) tellEveryTab(client, { accountId, news: "asked to sign out" });
      else void client.prefetchQuery(openTrip(accountId)); // the other pages say when her arrival time has passed
      tellEveryTab(client, { accountId, news: "ask again" });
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
