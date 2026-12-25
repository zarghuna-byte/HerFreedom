import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";

import { Button } from "../../components/common/Button";
import { Dialog } from "../../components/common/Dialog";
import { Field } from "../../components/common/Field";
import { FormError } from "../../components/common/FormError";
import { changeContacts, type Contact } from "../../hooks/useContacts";
import { useTextFields } from "../../hooks/useTextFields";
import { nameError } from "../../services/account-rules";
import { api, type ApiError } from "../../services/api";

/** A contact that she is typing. */
export type ContactDraft = {
  accountId: string;
  /** Empty for a new contact. */
  contactId: string | null;
  name: string;
  phone: string;
};

type ContactDialogProps = {
  draft: ContactDraft;
  onChange: (changes: Partial<Pick<ContactDraft, "name" | "phone">>) => void;
  /** It is saved, or she does not want it any more. */
  onClose: () => void;
};

export function ContactDialog({ draft, onChange, onClose }: ContactDialogProps) {
  const { accountId, contactId, name, phone } = draft;
  const client = useQueryClient();
  const { field, showErrors } = useTextFields({ name, phone }, onChange);

  const save = useMutation<Contact, ApiError>({
    mutationFn: () => {
      const contact = { name, phone: phone.trim() || null };
      return contactId ? api.put(`/api/contacts/${contactId}`, contact) : api.post("/api/contacts", contact);
    },
    onSuccess: (saved) =>
      changeContacts(client, accountId, (contacts) =>
        [...contacts.filter(({ id }) => id !== saved.id), saved].sort((a, b) => (a.name < b.name ? -1 : 1)),
      ),
  });
  // The name was checked here, so the server can only mean the phone number.
  const isAboutPhone = save.error?.status === 422 && phone.trim() !== "";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (showErrors(form, { name: nameError(name) })) return;
    save.mutate(undefined, {
      onSuccess: onClose,
      onError: (error) => {
        if (error.status === 422 && phone.trim()) showErrors(form, { phone: error.message });
      },
    });
  }

  return (
    <Dialog open onClose={onClose} title={contactId ? "Change a contact" : "Add a contact"}>
      <form noValidate onSubmit={submit} className="space-y-5">
        <FormError error={isAboutPhone ? null : save.error} />
        {/* The browser must not offer these names and numbers to the next person who uses it. */}
        <Field {...field("name")} label="Name" autoComplete="off" />
        <Field
          {...field("phone")}
          label="Phone number (optional)"
          hint="In Pakistan, like 0301 2345678, or 091 2345678 for a Peshawar landline. For another country, start with + and the country code."
          type="tel"
          autoComplete="off"
        />
        <p className="text-sm">SheRoute saves the number and does not call it or write to it.</p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" busy={save.isPending}>
            Save contact
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
