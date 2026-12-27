import { Card } from "../../components/common/Card";

/** Privacy and provenance information for the UK research application. */
export function PrivacySection() {
  return (
    <section id="privacy" aria-labelledby="privacy-title" className="scroll-mt-6 border-t border-rose pt-8">
      <h2 id="privacy-title" tabIndex={-1} className="text-3xl outline-none">Research data & privacy</h2>
      <p className="mt-2 max-w-prose">Public research datasets and personal account data serve different purposes and are kept separate.</p>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="font-heading text-xl font-semibold">Public research data</h3>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            <li>ONS and DfT harassment and transport safety findings are published survey aggregates. SheRoute does not receive respondents’ identities or exact incident locations.</li>
            <li>STATS19 is police-recorded injury road-collision data. Collision and casualty records are analysed separately and do not describe harassment.</li>
            <li>Research data is not joined to account profiles, and map layers do not show inferred harassment incidents or danger zones.</li>
          </ul>
        </Card>
        <Card>
          <h3 className="font-heading text-xl font-semibold">Your account and location</h3>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            <li>If you create an account, SheRoute stores the account details needed to provide sign-in. Account controls below let you download your data, change your password or delete your account.</li>
            <li>Research dashboards use published aggregate tables and historical collision records; they do not need your device location.</li>
            <li>OpenStreetMap map tiles are requested by your browser. The map provider can receive the viewed map area and your network address.</li>
            <li>Rumi is a fixed-response research assistant. Do not enter identifying or sensitive personal information. It is not an emergency service or live reporting channel.</li>
          </ul>
        </Card>
      </div>
      <p className="mt-5 max-w-prose text-sm">For immediate danger in the UK, call 999 or 112. Dataset coverage, publication dates and measurement limits are shown on each research page.</p>
    </section>
  );
}
