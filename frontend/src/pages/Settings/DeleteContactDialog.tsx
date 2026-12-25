import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import { Skeleton } from "../../components/common/Skeleton";
import { type Contact, contactsKey } from "../../hooks/useContacts";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import type { components } from "../../services/api-types";
import { RequestDialog } from "./RequestDialog";

type Trip = components["schemas"]["CurrentTripOut"];

type DeleteContactDialogProps = { accountId: string; contact: Contact; onDeleted: () => void; onClose: () => void };

export function DeleteContactDialog({ accountId, contact, onDeleted, onClose }: DeleteContactDialogProps) {
  const client = useQueryClient();
  const tripKey = ["trips", accountId, "current"];
  const trip = useQuery<Trip | null, ApiError>({
    queryKey: tripKey,
    queryFn: () => api.get("/api/trips/current", { signal: timeLimit() }),
  });
  const checking = !trip.isFetchedAfterMount; // an older answer could miss a link that was made since

  const stopSharing = useMutation<Trip, ApiError>({
    mutationFn: () => api.post("/api/trips/stop-sharing", undefined, { signal: timeLimit() }),
    onSuccess: (stopped) => void client.setQueryData(tripKey, stopped),
    // The trip can have ended, or sharing did stop and only the reply was lost. The dialog waits for this answer.
    onError: () => trip.refetch(),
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

  const stoppedText = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (stopped) stoppedText.current?.focus(); // the button is gone
  }, [stopped]);

  return (
    <RequestDialog
      title="Delete this contact?"
      send="Delete contact"
      danger
      waiting={checking}
      onSend={() => remove.mutate()}
      running={remove.isPending || stopSharing.isPending}
      progress={remove.isPending ? "Deleting…" : "Stopping…"}
      leave="Keep contact"
      onClose={onClose}
    >
      <p>
        SheRoute deletes the name <strong className="wrap-anywhere">{contact.name}</strong>
        {contact.phone && " and the phone number"}. It tells nobody.
      </p>
      {remove.isIdle ? (
        <FormError error={stopError}>
          {trip.error ? "Sharing may not have stopped." : "Sharing did not stop."}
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
      {!checking && shared && (
        <div className="space-y-3 rounded-control bg-blush p-4">
          <p className="font-semibold">{trip.error ? "Your trip link may still work" : "Your trip link still works"}</p>
          <p>While it works, everyone who has the link can open it, also after you delete this contact.</p>
          <Button
            variant="secondary"
            busy={stopSharing.isPending || remove.isPending}
            onClick={() => {
              remove.reset(); // its message is not about this request
              stopSharing.mutate();
            }}
          >
            Stop sharing my trip
          </Button>
        </div>
      )}
      {!checking && trip.data?.notify_contact && trip.data.contact_id === contact.id && (
        <p>Your open trip goes on without its simulated alert.</p>
      )}
      {stopped && (
        <p ref={stoppedText} tabIndex={-1} className="font-semibold text-mint outline-none">
          Sharing is stopped. The link does not work any more.
        </p>
      )}
    </RequestDialog>
  );
}
