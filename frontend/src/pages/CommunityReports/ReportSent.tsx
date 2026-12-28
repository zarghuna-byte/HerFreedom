import { useEffect, useRef } from "react";

import { Button } from "../../components/common/Button";
import { EmergencyContactList } from "../../components/common/EmergencyPanel";
import { SupportCalls } from "../../components/support/SupportCalls";
import { type Category, isSensitive } from "../../services/reports";

type ReportSentProps = {
  /** The words of the server. They are the same for every report. */
  message: string;
  category: Category;
  onAnother: () => void;
};

/** What happens now, and what does not. It promises no date and no help. */
export function ReportSent({ message, category, onAnother }: ReportSentProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current!.focus(), []);

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h2 ref={heading} tabIndex={-1} className="scroll-mt-6 text-2xl">
          Your report was sent
        </h2>
        <p>{message}</p>
        {isSensitive(category) && (
          <p>
            Your report is one of these. “Several” means three or more approved reports about harassment or worrying
            conditions in the same square. So yours may appear much later, or it may never appear.
          </p>
        )}
        <ul className="list-disc space-y-2 pl-5">
          <li>SheRoute cannot say when a moderator will read it, or what the decision will be.</li>
          <li>It did not go to the police or to any other service, and nobody will come because of it.</li>
          <li>It is not linked to you. So SheRoute cannot show it to you again or tell you what was decided.</li>
        </ul>
      </div>
      {category === "street_harassment" && (
        <section aria-labelledby="support-heading" className="@container">
          <h2 id="support-heading" className="text-xl">
            Support contacts
          </h2>
          <p className="mt-1 text-sm">
            Press a number to call. SheRoute does not contact these services for you, and it cannot say how fast they
            answer.
          </p>
          <SupportCalls />
          <EmergencyContactList />
        </section>
      )}
      <Button variant="secondary" onClick={onAnother}>
        Send another report
      </Button>
    </div>
  );
}
