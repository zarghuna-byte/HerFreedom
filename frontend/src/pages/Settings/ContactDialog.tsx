import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Field } from "../../components/common/Field";
import { FormError } from "../../components/common/FormError";
import { changeContacts, type Contact, contactsKey } from "../../hooks/useContacts";
import { useTextFields } from "../../hooks/useTextFields";
import { emailError, nameError } from "../../services/account-rules";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { RequestDialog } from "./RequestDialog";

/** A contact that she is typing. */
export type ContactDraft = {
  accountId: string;
  /** Empty for a new contact. */
  contactId: string | null;
  name: string;
  phone: string;
  email: string;
};

type ContactDialogProps = {
  draft: ContactDraft;
  onChange: (changes: Partial<Pick<ContactDraft, "name" | "phone" | "email">>) => void;
  /** It is saved, or she does not want it any more. */
  onClose: () => void;
};

export function ContactDialog({ draft, onChange, onClose }: ContactDialogProps) {
  const { accountId, contactId, name, phone, email } = draft;
  const client = useQueryClient();
  const { field, showErrors } = useTextFields({ name, phone, email }, onChange);

  const save = useMutation<Contact, ApiError>({
    mutationFn: () => {
      const contact = { name, phone: phone.trim() || null, email: email.trim() || null };
      const options = { signal: timeLimit() };
      return contactId
        ? api.put(`/api/contacts/${contactId}`, contact, options)
        : api.post("/api/contacts", contact, options);
    },
    onSuccess: (saved) =>
      changeContacts(client, accountId, (contacts) =>
        [...contacts.filter(({ id }) => id !== saved.id), saved].sort((a, b) => (a.name < b.name ? -1 : 1)),
      ),
    // It may be saved all the same, and then the list has to show it.
    onError: () => void client.invalidateQueries({ queryKey: contactsKey(accountId) }),
  });
  // The name and the email address were checked here, so the server can only mean the phone number.
  const isAboutPhone = save.error?.status === 422 && phone.trim() !== "";

  function send(form: HTMLFormElement) {
    if (showErrors(form, { name: nameError(name), email: email.trim() ? emailError(email) : undefined })) return;
    save.mutate(undefined, {
      onSuccess: onClose,
      onError: (error) => {
        if (error.status === 422 && phone.trim()) showErrors(form, { phone: error.message });
      },
    });
  }

  return (
    <RequestDialog
      title={contactId ? "Change a contact" : "Add a contact"}
      send="Save contact"
      onSend={send}
      running={save.isPending}
      progress="Saving…"
      leave="Cancel"
      onClose={onClose}
    >
      <FormError error={isAboutPhone ? null : save.error}>
        {isUnclear(save.error) && "The contact may already be saved. Look at your list before you try again."}
      </FormError>
      {/* The browser must not offer these names and numbers to the next person who uses it. */}
      <Field {...field("name")} label="Name" autoComplete="off" />
      <Field
        {...field("phone")}
        label="Phone number (optional)"
        hint="For example 07700 900123 or 0113 496 0000. For another country, start with + and the country code."
        type="tel"
        autoComplete="off"
        // With large text on a phone, the digits get smaller. A field cuts off the last ones without a word, and she
        // may read them aloud. Now the longest number has room: 16 characters of at most 0.65em, and 1.75rem of sides.
        className="@container"
        style={{ fontSize: "min(1rem, 9.6cqw - 0.17rem)" }}
      />
      <Field
        {...field("email")}
        label="Email address (optional)"
        hint="Only for the overdue alert of a trip, and only when you turn that on. Please ask this person first."
        type="email"
        autoComplete="off"
      />
      <p className="text-sm">SheRoute saves the number and does not call it or write to it.</p>
    </RequestDialog>
  );
}
