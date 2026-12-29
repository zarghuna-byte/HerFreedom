import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/common/Button";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { PhoneNumber } from "../../components/common/PhoneNumber";
import { Skeleton } from "../../components/common/Skeleton";
import { changeContacts, type Contact, useContacts } from "../../hooks/useContacts";
import { DeleteContactDialog } from "./DeleteContactDialog";
import { Section } from "./Section";

type ContactsProps = {
  accountId: string;
  /** The form is not part of this list, because the list can load again while she types. */
  formOpen: boolean;
  /** Opens the form, empty when no contact is given. */
  onEdit: (contact?: Contact) => void;
};

export function Contacts({ accountId, formOpen, onEdit }: ContactsProps) {
  const client = useQueryClient();
  const contacts = useContacts(accountId);
  const [leaving, setLeaving] = useState<Contact | null>(null);
  const [deleted, setDeleted] = useState(false);

  // After a dialog, the button that opened it can be gone.
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogOpen = formOpen || leaving !== null;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !dialogOpen && document.activeElement === document.body) heading.current!.focus();
    wasOpen.current = dialogOpen;
  }, [dialogOpen]);

  function forget({ id }: Contact) {
    changeContacts(client, accountId, (list) => list.filter((contact) => contact.id !== id));
    setLeaving(null);
    setDeleted(true);
  }

  function edit(contact?: Contact) {
    setDeleted(false);
    onEdit(contact);
  }

  return (
    <Section
      title="Trusted contacts"
      headingRef={heading}
      text={
        <>
          <p>People that you choose, for example a sister or a friend.</p>
          <p>When you share a trip, you send them the link from your own phone. SheRoute writes to one of them only if you turn on the overdue alert for a trip.</p>
        </>
      }
    >
      <p role="status" className="font-semibold text-mint">
        {deleted && "The contact is deleted."}
      </p>
      {contacts.data && (
        <>
          {contacts.data.length === 0 ? (
            <EmptyState title="You have no trusted contacts yet">
              A name is enough. The phone number and the email address are optional.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-blush">
              {contacts.data.map((contact) => (
                <li
                  key={contact.id}
                  className="@container flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3"
                >
                  <div className="min-w-0">
                    <p className="font-semibold wrap-anywhere">{contact.name}</p>
                    <p className="text-sm">
                      {contact.phone ? <PhoneNumber number={contact.phone} /> : "No phone number"}
                    </p>
                    {contact.email && <p className="text-sm wrap-anywhere">{contact.email}</p>}
                  </div>
                  <div className="-ml-4 flex flex-wrap sm:ml-0">
                    <Button variant="quiet" onClick={() => edit(contact)}>
                      Change <span className="sr-only">{contact.name}</span>
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setDeleted(false);
                        setLeaving(contact);
                      }}
                    >
                      Delete <span className="sr-only">{contact.name}</span>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {/* The same button for an empty list and a full one, so that it can take the focus back. */}
          <Button variant="secondary" onClick={() => edit()} className="mt-4">
            Add a contact
          </Button>
        </>
      )}
      {!contacts.data &&
        (contacts.error ? (
          <ErrorState
            title="Your contacts did not load"
            message={contacts.error.message}
            onRetry={() => void contacts.refetch()}
          />
        ) : (
          <Skeleton label="Loading your contacts" />
        ))}

      {leaving && (
        <DeleteContactDialog
          accountId={accountId}
          contact={leaving}
          onDeleted={() => forget(leaving)}
          onClose={() => setLeaving(null)}
        />
      )}
    </Section>
  );
}
