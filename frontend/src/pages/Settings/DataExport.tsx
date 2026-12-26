import { useMutation } from "@tanstack/react-query";

import { Button } from "../../components/common/Button";
import { FormError } from "../../components/common/FormError";
import { api, type ApiError, timeLimit } from "../../services/api";
import { Section } from "./Section";

export function DataExport({ accountId }: { accountId: string }) {
  const load = useMutation<unknown, ApiError>({
    mutationFn: () => api.get("/api/account/export", { signal: timeLimit(), account: accountId }),
    gcTime: 0, // her data does not wait in memory after she has left the page
  });

  return (
    <Section
      title="A copy of your data"
      text={
        <p>One file with your account, your trips, your contacts and your saved routes. It does not hold your password.</p>
      }
    >
      <div className="space-y-4">
        <p>
          <strong>The file holds personal data.</strong> Anyone who can open this phone can read it. Delete the file when
          you do not need it any more.
        </p>
        <FormError error={load.error} />
        <Button
          variant="secondary"
          busy={load.isPending}
          // Here and not in `useMutation`: this does not run when she has signed out in the meantime.
          onClick={() => load.mutate(undefined, { onSuccess: saveFile })}
        >
          Download my data
        </Button>
        <p role="status" className="font-semibold text-mint">
          {load.isSuccess && "The file is ready. It is called data-export.json. Look in the downloads of your browser."}
        </p>
      </div>
    </Section>
  );
}

/** The name of the file says nothing about SheRoute or about her. */
function saveFile(data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "data-export.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // some browsers read it only after they have asked where to
}
