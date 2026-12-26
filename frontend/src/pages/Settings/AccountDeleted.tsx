import { useEffect, useRef } from "react";
import { Link } from "react-router";

import { buttonClass } from "../../components/common/Button";

export function AccountDeleted() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current!.focus(), []);

  return (
    <div className="max-w-prose space-y-4">
      <h1 ref={heading} tabIndex={-1} className="text-3xl outline-none sm:text-4xl">
        Your account is deleted
      </h1>
      <p>
        Your trusted contacts, your trips and your saved routes are deleted with it. Trip links do not work any more. You
        are signed out on every device.
      </p>
      <p>
        Community reports are not linked to an account, so they stay. If you downloaded a copy of your data, the file is
        still where you saved it.
      </p>
      <p>You can go on using SheRoute without an account.</p>
      <Link to="/app" className={buttonClass("primary")}>
        Open Command Center
      </Link>
    </div>
  );
}
