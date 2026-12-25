import { useState } from "react";
import { useRouteError } from "react-router";

import { ErrorState } from "../components/common/ErrorState";
import { api, ApiError } from "../services/api";

/** Takes the place of one page that crashed or did not arrive. The layout around it keeps working. */
export function PageError() {
  const error = useRouteError();
  const [offline, setOffline] = useState<string>();

  async function reload() {
    try {
      await api.get("/api/health");
    } catch (reason) {
      // Loading again now would close the app, and with it the emergency numbers.
      return setOffline((reason as ApiError).message);
    }
    window.location.reload();
  }

  return (
    <>
      <h1 className="mb-6 text-3xl sm:text-4xl">This page did not load</h1>
      <ErrorState
        title="You can still open the emergency numbers"
        message={
          offline ??
          (error instanceof ApiError ? error.message : "Something went wrong on this page. Try again, or open another one.")
        }
        onRetry={reload}
      />
    </>
  );
}
