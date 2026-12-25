import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { Icon } from "../../components/common/Icon";
import type { Category } from "../../services/reports";
import { PublicReports } from "./PublicReports";
import { ReportForm, SEND_HEADING } from "./ReportForm";
import { ReportSent } from "./ReportSent";

export default function CommunityReports() {
  const [sent, setSent] = useState<{ message: string; category: Category } | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  function startAgain() {
    flushSync(() => setSent(null));
    document.getElementById(SEND_HEADING)!.focus();
  }

  return (
    // With large text on a small phone, a long word breaks instead of making the page wider than the screen.
    <div className="space-y-6 wrap-anywhere">
      <h1 className="text-3xl">Community Reports</h1>

      <div className="flex gap-3 rounded-card bg-red-soft p-4 text-red">
        <Icon name="phone" className="mt-0.5" />
        <p>
          <strong>
            In danger now? Press the red Emergency button at the bottom left of the screen. It shows numbers to call.
          </strong>{" "}
          A report here does not reach the police or any other service, and nobody comes because of it.
        </p>
      </div>

      <Button variant="secondary" className="lg:hidden" onClick={() => listHeading.current!.focus()}>
        Go to the approved reports
      </Button>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <Card>
          {sent ? (
            <ReportSent {...sent} onAnother={startAgain} />
          ) : (
            <ReportForm onSent={(message, category) => setSent({ message, category })} />
          )}
        </Card>
        <PublicReports headingRef={listHeading} />
      </div>
    </div>
  );
}
