import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";

import type { Insights } from ".";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { useFocusAbove } from "../../hooks/useFocusAbove";
import { api, ApiError, TOO_LATE } from "../../services/api";
import { CATEGORIES } from "../../services/reports";
import { Licence } from "./Sources";

const FILE_NAME = "sheroute-public-reports.csv";
/**
 * For the whole file, also on a slow phone connection. 10,000 reports are 600 kB, which is up to 160 seconds on the
 * slowest mobile networks. A shorter limit would stop such a download each time, however often she tries.
 */
const LIMIT_MS = 180_000;

/** Not a plain link: when the server fails, a link would open or save its error message in place of the file. */
export function Download({ source }: { source?: Insights["sources"][number] }) {
  const { mutate, isPending, isSuccess, error, submittedAt } = useMutation<void, ApiError>({
    mutationFn: async () => save(await getFile()),
  });
  const button = useRef<HTMLButtonElement>(null);
  useFocusAbove(button); // this part goes away when there are no public reports any more
  return (
    <section aria-labelledby="download-heading" className="space-y-5">
      <h2 id="download-heading" className="text-2xl">
        Download the public reports
      </h2>
      <Card className="space-y-4">
        <p className="max-w-prose">
          The file has one line for each public report: the category, the centre of its 250 m map square, the month, the
          time of day, and whether a moderator checked it against a second source. It has no names, no descriptions, no
          exact places and no exact days. It is a CSV file, which spreadsheet programs can open.
        </p>
        <p className="max-w-prose">
          In the file each category has a code name, for example pedestrian_infrastructure for “
          {CATEGORIES.pedestrian_infrastructure.label}” and concerning_conditions for “
          {CATEGORIES.concerning_conditions.label}”.
        </p>
        {source && <Licence {...source} />}
        <div>
          <Button ref={button} busy={isPending} onClick={() => mutate()}>
            Download the file
          </Button>
          <p role="status" className="mt-3 empty:mt-0">
            {isPending && "Getting the file. On a slow connection this can take a few minutes."}
            {isSuccess && `Your browser has the file: ${FILE_NAME}`}
          </p>
        </div>
        {/* The key gives each failure a new element, or a screen reader would not tell a second one. */}
        {error && <ErrorState key={submittedAt} title="The file was not downloaded" message={error.message} />}
      </Card>
    </section>
  );
}

async function getFile(): Promise<Blob> {
  const limit = AbortSignal.timeout(LIMIT_MS);
  try {
    return await api.file("/api/insights/reports.csv", "text/csv", { signal: limit });
  } catch (error) {
    throw limit.aborted ? new ApiError("offline", TOO_LATE, 0) : error;
  }
}

function save(file: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = FILE_NAME;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000); // later, because the browser may still read it
}
