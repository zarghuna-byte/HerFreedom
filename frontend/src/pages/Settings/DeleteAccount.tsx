import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { Button } from "../../components/common/Button";
import { Dialog } from "../../components/common/Dialog";
import { FormError } from "../../components/common/FormError";
import { PasswordField } from "../../components/common/PasswordField";
import { changeAccount } from "../../hooks/useMe";
import { useTextFields, useTexts } from "../../hooks/useTextFields";
import { typedPasswordError } from "../../services/account-rules";
import { api, type ApiError } from "../../services/api";
import { Section } from "./Section";
import { useForgetPassword } from "./useForgetPassword";

/** `onDeleted` runs while the page still knows the account. */
export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <Section title="Delete your account" text={<p>You see what is deleted before you decide.</p>}>
      <Button variant="danger" onClick={() => setAsking(true)}>
        Delete my account
      </Button>
      {asking && <DeleteAccountDialog onDeleted={onDeleted} onClose={() => setAsking(false)} />}
    </Section>
  );
}

function DeleteAccountDialog({ onDeleted, onClose }: { onDeleted: () => void; onClose: () => void }) {
  const client = useQueryClient();
  const [texts, change] = useTexts({ password: "" });
  const { field, showErrors } = useTextFields(texts, change);
  useForgetPassword(() => change(undefined));

  const remove = useMutation<void, ApiError>({
    mutationFn: () => api.del("/api/account", texts),
    onSuccess: () => {
      onDeleted();
      changeAccount(client, null);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (showErrors(form, { password: typedPasswordError(texts.password) })) return;
    remove.mutate(undefined, {
      onError: (error) => {
        if (error.status !== 403) return;
        change({ password: "" });
        showErrors(form, { password: error.message });
      },
    });
  }

  return (
    <Dialog open onClose={onClose} title="Delete your account?">
      <form noValidate onSubmit={submit} className="space-y-4">
        <div>
          <h3 className="text-lg">This is deleted</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            <li>your name, email address and password</li>
            <li>your trusted contacts</li>
            <li>your trips. Every trip link stops working.</li>
            <li>your saved routes</li>
          </ul>
          <p className="mt-2">You are signed out on every device. You cannot get any of this back.</p>
        </div>
        <div>
          <h3 className="text-lg">This is not deleted</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            <li>Community reports are not linked to an account, so SheRoute cannot know which ones are yours.</li>
            <li>A copy of your data that you downloaded stays where you saved it.</li>
          </ul>
        </div>
        <FormError error={remove.error?.status === 403 ? null : remove.error} />
        <PasswordField
          {...field("password")}
          label="Password"
          autoComplete="current-password"
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="danger" busy={remove.isPending}>
            Delete account
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Keep my account
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
