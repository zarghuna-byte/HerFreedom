import { Fragment, useRef, useState } from "react";
import { Link } from "react-router";

import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { useMe } from "../../hooks/useMe";
import { AccountDeleted } from "./AccountDeleted";
import { AccountSection } from "./AccountSection";
import { DataExport } from "./DataExport";
import { DeleteAccount } from "./DeleteAccount";
import { PasswordForm } from "./PasswordForm";
import { PrivacySection } from "./PrivacySection";
import { SignInPrompt } from "./SignInPrompt";

export default function Settings() {
  const me = useMe();
  const heading = useRef<HTMLHeadingElement>(null);

  // When one check fails, the page keeps showing the account that it had. Only the answer that nobody is
  // signed in takes it away.
  const [account, setAccount] = useState(me.account);
  const [signedOut, setSignedOut] = useState(false);
  if (me.status === "signed-in" && account !== me.account) setAccount(me.account);
  if (me.status === "guest" && account) {
    setAccount(null);
    setSignedOut(true);
  }
  const [deleted, setDeleted] = useState(false);
  if (deleted) return <AccountDeleted />;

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
      {me.status === "guest" && <SignInPrompt signedOut={signedOut} hasDraft={false} />}

      {account && (
        // The key closes what is open when someone else has signed in.
        <Fragment key={account.id}>
          <AccountSection account={account} />
          <PasswordForm account={account} />
          <DataExport accountId={account.id} />
          <DeleteAccount accountId={account.id} onDeleted={() => setDeleted(true)} />
        </Fragment>
      )}

      <PrivacySection />
    </>
  );
}
