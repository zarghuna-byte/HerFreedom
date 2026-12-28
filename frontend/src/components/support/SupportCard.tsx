import { Badge } from "../common/Badge";
import { Card } from "../common/Card";
import { Icon } from "../common/Icon";
import { SUPPORT_CATEGORIES, type SupportService } from "./directory";

const LINK =
  "inline-flex min-h-11 items-center gap-2 font-semibold underline decoration-berry decoration-2 underline-offset-4";
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** One service that was checked by hand. What its page does not say is told as such, and never guessed. */
export function SupportCard({ service }: { service: SupportService }) {
  const { id, name, category, womens_specialist, serves, offers, phone, text, email, chat, hours, address } = service;
  const headingId = `support-${id}`;
  return (
    <Card as="article" aria-labelledby={headingId} className="flex h-full flex-col gap-2 wrap-anywhere">
      <div className="flex flex-wrap gap-2">
        <Badge tone="neutral">{SUPPORT_CATEGORIES[category]}</Badge>
        {womens_specialist && <Badge tone="mint">For women</Badge>}
      </div>
      <h3 id={headingId} className="text-lg">
        {name}
      </h3>
      <p>{offers}</p>
      <p className="text-sm">
        <strong>For:</strong> {serves}.
      </p>
      <div>
        {phone && (
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={`${LINK} text-lg`}>
            <Icon name="phone" />
            <span>
              <span className="sr-only">Call {name}, </span>
              {phone}
            </span>
          </a>
        )}
        {text && (
          <a href={`sms:${text.replace(/[^\d+]/g, "")}`} className={`${LINK} mr-4 flex`}>
            <Icon name="send" />
            <span>
              Text<span className="sr-only"> {name}</span> {text}
            </span>
          </a>
        )}
        {email && (
          <a href={`mailto:${email}`} className={`${LINK} flex`}>
            <Icon name="send" />
            <span className="min-w-0">{email}</span>
          </a>
        )}
        {chat && (
          <a href={chat} target="_blank" rel="noreferrer" className={`${LINK} flex`}>
            <Icon name="report" />
            Online chat <span className="sr-only">of {name} (opens in a new tab)</span>
          </a>
        )}
      </div>
      <p className="text-sm">
        <strong>Hours:</strong> {hours ?? "Not on the page that we checked"}
      </p>
      <p className="text-sm">
        <strong>Address:</strong> {[address, service.address_note].filter(Boolean).join(". ") || "None, or not public"}
      </p>
      {service.note && <p className="text-sm">{service.note}</p>}
      <p className="mt-auto border-t border-blush pt-3 text-sm">
        Checked on {date.format(new Date(service.checked_on))} against{" "}
        <a href={service.source_url} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
          {service.source_name} <span className="sr-only">(opens in a new tab)</span>
        </a>
        .{" "}
        <a href={service.website} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
          Website <span className="sr-only">of {name} (opens in a new tab)</span>
        </a>
      </p>
    </Card>
  );
}
