import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import { PasswordField } from "../../components/common/PasswordField";
import { tellEveryTab } from "../../hooks/useOtherTabs";
import { MAY_BE_DELETED, useTellOutcome } from "../../hooks/useOutcome";
import { useTextFields, useTexts } from "../../hooks/useTextFields";
import { typedPasswordError } from "../../services/account-rules";
import { api, type ApiError, isUnclear, timeLimit } from "../../services/api";
import { mayBeSignedOut } from "./open-trip";
import { RequestDialog } from "./RequestDialog";
import { Section } from "./Section";
import { useForgetPassword } from "./useForgetPassword";

/** `onDeleted` runs while the page still knows the account. */
type DeleteAccountProps = { accountId: string; onDeleted: () => void };

export function DeleteAccount(props: DeleteAccountProps) {
  const [asking, setAsking] = useState(false);
  const tellOutcome = useTellOutcome();
  const lost = useRef<ApiError>(null);

  /** When it has worked and only the reply got lost, the check finds her signed out, and this page goes. */
  function onFailed(error: ApiError) {
    if (isUnclear(error)) lost.current = error;
    // Also when the next press finds nobody signed in: the first one can be the reason.
    if (lost.current && mayBeSignedOut(error))
      tellOutcome({ press: "delete", accountId: props.accountId, pressedAt: Date.now(), error: lost.current });
  }

  return (
    <Section title="Delete your account" text={<p>You see what is deleted before you decide.</p>}>
      <Button variant="danger" onClick={() => setAsking(true)}>
        Delete my account
      </Button>
      {asking && <DeleteAccountDialog {...props} onFailed={onFailed} onClose={() => setAsking(false)} />}
    </Section>
  );
}

type DialogProps = DeleteAccountProps & { onFailed: (error: ApiError) => void; onClose: () => void };

function DeleteAccountDialog({ accountId, onDeleted, onFailed, onClose }: DialogProps) {
  const client = useQueryClient();
  const [texts, change] = useTexts({ password: "" });
  const { field, showErrors } = useTextFields(texts, change);
  useForgetPassword(() => change(undefined));

  const remove = useMutation<void, ApiError>({
    mutationFn: () => api.del("/api/account", texts, { signal: timeLimit(), keepalive: true }),
    onMutate: () => tellEveryTab(client, { accountId, news: "asked to delete" }),
    onSuccess: () => {
      onDeleted();
      tellEveryTab(client, { accountId, news: "deleted" });
    },
    onError: (error) => {
      onFailed(error);
      if (mayBeSignedOut(error)) tellEveryTab(client, { accountId, news: "asked to sign out" });
      tellEveryTab(client, { accountId, news: "ask again" });
    },
  });

  function send(form: HTMLFormElement) {
    if (showErrors(form, { password: typedPasswordError(texts.password) })) return;
    remove.mutate(undefined, {
      onError: (error) => {
        change({ password: "" });
        if (error.status === 403) showErrors(form, { password: error.message });
      },
    });
  }

  return (
    <RequestDialog
      title="Delete your account?"
      send="Delete account"
      danger
      onSend={send}
      running={remove.isPending}
      progress="Deleting…"
      leave="Keep my account"
      onClose={onClose}
    >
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
      <FormError error={remove.error?.status === 403 ? null : remove.error}>
        {isUnclear(remove.error) && MAY_BE_DELETED}
      </FormError>
      <PasswordField {...field("password")} label="Password" autoComplete="current-password" />
    </RequestDialog>
  );
}
