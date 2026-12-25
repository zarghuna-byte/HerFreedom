import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { Button } from "../../components/common/Button";
import { Dialog } from "../../components/common/Dialog";
import { FormError } from "../../components/common/FormError";
import { Skeleton } from "../../components/common/Skeleton";
import type { Contact } from "../../hooks/useContacts";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

type Trip = components["schemas"]["CurrentTripOut"];

type DeleteContactDialogProps = { accountId: string; contact: Contact; onDeleted: () => void; onClose: () => void };

export function DeleteContactDialog({ accountId, contact, onDeleted, onClose }: DeleteContactDialogProps) {
  const client = useQueryClient();
  const tripKey = ["trips", accountId, "current"];
  const trip = useQuery<Trip | null, ApiError>({
    queryKey: tripKey,
    queryFn: ({ signal }) => api.get("/api/trips/current", { signal }),
  });
  const checking = !trip.isFetchedAfterMount; // an older answer could miss a link that was made since

  const stopSharing = useMutation<Trip, ApiError>({
    mutationFn: () => api.post("/api/trips/stop-sharing"),
    onSuccess: (stopped) => void client.setQueryData(tripKey, stopped),
    onError: () => void trip.refetch(), // the trip can have ended in the meantime
  });
  const remove = useMutation<void, ApiError>({
    mutationFn: async () => {
      try {
        await api.del(`/api/contacts/${contact.id}`);
      } catch (error) {
        if ((error as ApiError).status !== 404) throw error; // it is already deleted
      }
    },
  });

  const stopped = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (stopSharing.isSuccess) stopped.current?.focus(); // the button is gone
  }, [stopSharing.isSuccess]);

  return (
    <Dialog open onClose={onClose} title="Delete this contact?">
      <div className="space-y-5">
        <p>
          SheRoute deletes the name <strong className="wrap-anywhere">{contact.name}</strong>
          {contact.phone && " and the phone number"}. It tells nobody.
        </p>
        <FormError error={remove.error ?? stopSharing.error} />

        {checking && <Skeleton label="Checking if you have an open trip" lines={2} />}
        {!checking && trip.error && (
          <p>We could not check if you have an open trip link. Deleting a contact does not stop it.</p>
        )}
        {!checking && !trip.error && trip.data?.share_enabled && (
          <div className="space-y-3 rounded-control bg-blush p-4">
            <p className="font-semibold">Your trip link still works</p>
            <p>Everyone who has the link can open it, also after you delete this contact.</p>
            <Button variant="secondary" busy={stopSharing.isPending} onClick={() => stopSharing.mutate()}>
              Stop sharing my trip
            </Button>
          </div>
        )}
        {!checking && trip.data?.notify_contact && trip.data.contact_id === contact.id && (
          <p>Your open trip goes on without its simulated alert.</p>
        )}
        {stopSharing.isSuccess && !trip.data?.share_enabled && (
          <p ref={stopped} tabIndex={-1} className="font-semibold text-mint outline-none">
            Sharing is stopped. The link does not work any more.
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <Button
            variant="danger"
            busy={checking || remove.isPending}
            onClick={() => remove.mutate(undefined, { onSuccess: onDeleted })}
          >
            Delete contact
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Keep contact
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
