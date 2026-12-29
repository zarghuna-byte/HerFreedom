import { useIsFetching } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";

import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { useMe } from "../../hooks/useMe";
import { AccountDeleted } from "./AccountDeleted";
import { AccountSection } from "./AccountSection";
import { ContactDialog, type ContactDraft } from "./ContactDialog";
import { Contacts } from "./Contacts";
import { DataExport } from "./DataExport";
import { DeleteAccount } from "./DeleteAccount";
import { PasswordForm } from "./PasswordForm";
import { PrivacySection } from "./PrivacySection";
import { RouteHistory } from "./RouteHistory";
import { SignInPrompt } from "./SignInPrompt";
import { useGoToPrivacy } from "./useGoToPrivacy";

/** A contact that she was typing when her session ended. Only here, so it is gone with the tab. */
let keptDraft: ContactDraft | null = null;

export default function Settings() {
  const me = useMe();
  const { key } = useLocation();
  const heading = useRef<HTMLHeadingElement>(null);

  // When one check fails, the page keeps showing the account that it had. Only the answer that nobody is
  // signed in takes it away.
  const [account, setAccount] = useState(me.account);
  const [signedOutAt, setSignedOutAt] = useState<string | null>(null);
  if (me.status === "signed-in" && account !== me.account) setAccount(me.account);
  if (me.status === "guest" && account) {
    setAccount(null);
    setSignedOutAt(key);
  }

  // The contact form is above everything that can load again, so nothing takes away what she types.
  const [draft, setDraft] = useState(() => keptDraft);
  if (me.status === "signed-in" && draft && draft.accountId !== me.account.id) setDraft(null);
  useEffect(() => {
    if (me.status === "guest") keptDraft = draft;
    if (me.status === "signed-in") keptDraft = null;
  }, [me.status, draft]);

  const [deletedAt, setDeletedAt] = useState<string | null>(null);
  const loadingContacts = useIsFetching({ queryKey: ["contacts"] });
  useGoToPrivacy(`${me.status} ${loadingContacts}`);
  if (deletedAt === key) return <AccountDeleted />;

  return (
    <>
      <h1 ref={heading} tabIndex={-1} className="text-3xl outline-none sm:text-4xl">
        Settings & Privacy
      </h1>
      <Link
        to="#privacy"
        className="mt-2 mb-6 inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
      >
        What SheRoute stores and for how long
      </Link>

      {me.status === "loading" && <Skeleton label="Loading your account" lines={6} className="mb-8 max-w-2xl" />}
      {me.status === "unavailable" && (
        <div className="mb-8 max-w-2xl">
          <ErrorState
            title="We could not check your account"
            message={`This does not mean that you are signed out. ${me.error.message}`}
            onRetry={() => {
              heading.current!.focus(); // the button can disappear
              me.retry();
            }}
          />
        </div>
      )}
      {me.status === "guest" && <SignInPrompt signedOut={signedOutAt === key} hasDraft={draft !== null} />}

      {account && (
        // The key closes what is open when someone else has signed in.
        <Fragment key={account.id}>
          <AccountSection account={account} />
          <Contacts
            accountId={account.id}
            formOpen={draft !== null}
            onEdit={(contact) =>
              setDraft({
                accountId: account.id,
                contactId: contact?.id ?? null,
                name: contact?.name ?? "",
                phone: contact?.phone ?? "",
                email: contact?.email ?? "",
              })
            }
          />
          <RouteHistory account={account} />
          <PasswordForm account={account} />
          <DataExport accountId={account.id} />
          <DeleteAccount accountId={account.id} onDeleted={() => setDeletedAt(key)} />
          {draft && (
            <ContactDialog
              draft={draft}
              onChange={(changes) => setDraft((old) => old && { ...old, ...changes })}
              onClose={() => setDraft(null)}
            />
          )}
        </Fragment>
      )}

      <PrivacySection />
    </>
  );
}
