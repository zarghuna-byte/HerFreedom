import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import { Skeleton } from "../../components/common/Skeleton";
import { type Contact, contactsKey } from "../../hooks/useContacts";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { keepTrip } from "../SafetyCheckIn/kept";
import { forgetPress, keepPress } from "../SafetyCheckIn/press";
import type { Trip } from "../SafetyCheckIn/trip";
import { openTrip } from "./open-trip";
import { RequestDialog } from "./RequestDialog";

type DeleteContactDialogProps = { accountId: string; contact: Contact; onDeleted: () => void; onClose: () => void };

export function DeleteContactDialog({ accountId, contact, onDeleted, onClose }: DeleteContactDialogProps) {
  const client = useQueryClient();
  const { queryKey } = openTrip(accountId);
  const trip = useQuery(openTrip(accountId));
  const checking = !trip.isFetchedAfterMount; // an older answer could miss a link that was made since

  const [failedAt, setFailedAt] = useState(0);
  const stopSharing = useMutation<Trip, ApiError>({
    mutationFn: () => api.post("/api/trips/stop-sharing", undefined, { signal: timeLimit() }),
    onSuccess: async (stopped) => {
      forgetPress(stopped.id);
      await client.cancelQueries({ queryKey }); // an answer from before must not replace it
      client.setQueryData(queryKey, stopped);
    },
    onError: () => {
      setFailedAt(Date.now());
      void trip.refetch(); // it can have ended, or sharing did stop and only the reply was lost
    },
  });
  const remove = useMutation<void, ApiError>({
    mutationFn: async () => {
      try {
        await api.del(`/api/contacts/${contact.id}`, undefined, { signal: timeLimit() });
      } catch (error) {
        if ((error as ApiError).status !== 404) throw error; // it is already deleted
      }
    },
    onSuccess: onDeleted, // here, so that the list is right also when the dialog is gone
    // It may be deleted all the same, and then the list must not show it.
    onError: () => void client.invalidateQueries({ queryKey: contactsKey(accountId) }),
  });

  const shared = !!trip.data?.share_enabled; // the last answer, also when a newer check has failed
  const triedToStop = stopSharing.isSuccess || stopSharing.isError;
  const stopped = triedToStop && trip.data !== undefined && !shared;
  const stopError = stopped ? null : stopSharing.error;
  /**
   * What the server has is not known: a stop is on its way, there is no answer yet since one failed, or the last check
   * failed. A check that starts later, for example when she comes back to the tab, does not change the text before its
   * answer.
   */
  const unsure = stopSharing.isPending || trip.dataUpdatedAt < failedAt || !!trip.error;

  const stoppedText = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (stopped) stoppedText.current?.focus(); // the button is gone
  }, [stopped]);

  const { data: known, dataUpdatedAt: at } = trip;
  useEffect(() => {
    if (known !== undefined) keepTrip(client, accountId, { trip: known, at });
  }, [known, at]);

  return (
    <RequestDialog
      title="Delete this contact?"
      send="Delete contact"
      danger
      waiting={checking}
      onSend={() => remove.mutate()}
      running={remove.isPending}
      progress="Deleting…"
      alsoRunning={stopSharing.isPending && "Stopping…"}
      leave="Keep contact"
      onClose={onClose}
    >
      <p>
        SheRoute deletes the name <strong className="wrap-anywhere">{contact.name}</strong>
        {contact.phone && " and the phone number"}. It tells nobody.
      </p>
      {remove.isIdle ? (
        <FormError error={stopError}>
          {/* Read out again only when the new check changes it. */}
          <span role="status">{unsure ? "Sharing may not have stopped." : "Sharing did not stop."}</span>
        </FormError>
      ) : (
        <FormError error={remove.error}>
          {isUnclear(remove.error) && "The contact may already be deleted."}
        </FormError>
      )}

      {checking && <Skeleton label="Checking if you have an open trip" lines={2} />}
      {!checking && trip.error && !shared && !stopped && (
        <p>We could not check if you have an open trip link. Deleting a contact does not stop it.</p>
      )}
      {!checking && (shared || stopSharing.isPending) && (
        <div className="space-y-3 rounded-control bg-blush p-4">
          <p className="font-semibold">{unsure ? "Your trip link may still work" : "Your trip link still works"}</p>
          <p>While it works, everyone who has the link can open it, also after you delete this contact.</p>
          <Button
            variant="secondary"
            busy={stopSharing.isPending}
            disabled={remove.isPending}
            onClick={() => {
              remove.reset(); // its message is not about this request
              keepPress(trip.data!.id, "stop"); // before the request, so Check-in sends no position any more
              stopSharing.mutate();
            }}
          >
            {stopSharing.isPending ? "Stopping…" : "Stop sharing my trip"}
          </Button>
        </div>
      )}
      {!checking && trip.data?.notify_contact && trip.data.contact_id === contact.id && (
        <p>If you delete this contact, your open trip goes on without its simulated alert.</p>
      )}
      {stopped && (
        <p ref={stoppedText} tabIndex={-1} className="font-semibold text-mint outline-none">
          Sharing is stopped. The link does not work any more.
        </p>
      )}
    </RequestDialog>
  );
}
