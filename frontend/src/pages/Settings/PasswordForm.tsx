import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import { PasswordField } from "../../components/common/PasswordField";
import { type Account, updateAccount } from "../../hooks/useMe";
import { useTextFields, useTexts } from "../../hooks/useTextFields";
import { newPasswordError, typedPasswordError } from "../../services/account-rules";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { Section } from "./Section";
import { useForgetPassword } from "./useForgetPassword";

export function PasswordForm({ account }: { account: Account }) {
  const client = useQueryClient();
  const [texts, change] = useTexts({ current_password: "", new_password: "" });
  const { field, showErrors } = useTextFields(texts, change);
  useForgetPassword(() => change(undefined));

  const save = useMutation<void, ApiError>({
    mutationFn: () => api.post("/api/account/password", texts, { signal: timeLimit() }),
    onSuccess: () => {
      updateAccount(client, account); // this device has a new session
      change(undefined);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const errors = {
      current_password: typedPasswordError(texts.current_password, "your current password"),
      new_password: newPasswordError(texts.new_password),
    };
    if (showErrors(form, errors)) return;
    save.mutate(undefined, {
      onError: (error) => {
        if (error.status !== 403) return change(undefined);
        change({ current_password: "" });
        showErrors(form, { current_password: error.message });
      },
    });
  }

  return (
    <Section
      title="Password"
      text={
        <>
          <p>
            <strong>This signs out every other device.</strong> Do it when someone else may know your password.
          </p>
          <p>It does not stop a trip link that you have shared. You stop that in Safety Check-in.</p>
        </>
      }
    >
      <form noValidate onSubmit={submit} className="max-w-md space-y-5">
        <FormError error={save.error?.status === 403 ? null : save.error}>
          {isUnclear(save.error) &&
            "Your password may already be changed. If you are signed out, try the new one first."}
        </FormError>
        {/* Tells a password manager which account this is. */}
        <input type="text" name="username" autoComplete="username" value={account.email} readOnly hidden />
        <PasswordField {...field("current_password")} label="Current password" autoComplete="current-password" />
        <PasswordField
          {...field("new_password")}
          label="New password"
          hint="10 to 128 characters. There are no other rules."
          autoComplete="new-password"
        />
        <Button type="submit" variant="secondary" busy={save.isPending}>
          Change password
        </Button>
        <p role="status" className="font-semibold text-mint">
          {save.isSuccess && "Your password is changed. Every other device is signed out."}
        </p>
      </form>
    </Section>
  );
}
