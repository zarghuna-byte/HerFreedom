import { useState } from "react";

// Part of the main bundle, so the numbers are there without a network.
import bundledContacts from "../../content/emergency-contacts.json";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

export type EmergencyContact = (typeof bundledContacts)[number];

/** Opens the emergency numbers. The layouts already show it on every page. */
export function EmergencyButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="danger" className="shadow-raised" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="phone" />
        Emergency
      </Button>
      <EmergencyPanel open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function EmergencyPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Emergency numbers">
      <p>
        Press a number to call. SheRoute does not contact these services for you, and it cannot say how fast they answer.
      </p>
      <EmergencyContactList />
      <p className="mt-4 text-sm">This list works without internet. A call needs a phone signal.</p>
    </Dialog>
  );
}

export function EmergencyContactList({ contacts = bundledContacts }: { contacts?: EmergencyContact[] }) {
  return (
    <ul className="divide-y divide-rose">
      {contacts.map((contact) => (
        <ContactItem key={contact.id} contact={contact} />
      ))}
    </ul>
  );
}

const checkedOn = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

function ContactItem({ contact }: { contact: EmergencyContact }) {
  return (
    <li className="py-4">
      <h3 className="text-lg">{contact.name}</h3>
      <p>{contact.for}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <a
          href={`tel:${contact.number.replace(/[^\d+]/g, "")}`}
          className="inline-flex min-h-14 items-center gap-3 rounded-control bg-berry-strong px-5 text-3xl font-bold tracking-wide text-white hover:bg-plum"
        >
          <Icon name="phone" className="size-6!" />
          <span className="sr-only">Call {contact.name},</span> {contact.number}
        </a>
        <CopyNumber contact={contact} />
      </div>
      {!contact.confirmed && (
        <p className="mt-3">
          <Badge tone="amber">Listed by third parties. Not confirmed.</Badge>
        </p>
      )}
      <p className="mt-3 text-sm">{contact.hours_note}</p>
      <p className="mt-1 text-sm">
        Checked on <time dateTime={contact.checked_on}>{checkedOn.format(new Date(contact.checked_on))}</time>. Source:{" "}
        <a
          href={contact.source_url}
          target="_blank"
          rel="noreferrer"
          className="font-semibold underline decoration-berry underline-offset-4"
        >
          {new URL(contact.source_url).hostname.replace(/^www\./, "")}{" "}
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </p>
    </li>
  );
}

/** For a computer, where a call usually starts from another phone. */
function CopyNumber({ contact }: { contact: EmergencyContact }) {
  const [result, setResult] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(contact.number);
      setResult("Copied");
    } catch {
      setResult("Copying is blocked in this browser");
    }
  }

  return (
    <div className="hidden items-center gap-2 pointer-fine:flex">
      <Button variant="quiet" aria-label={`Copy the number of ${contact.name}`} onClick={copy}>
        <Icon name="copy" />
        Copy
      </Button>
      <span role="status" className="text-sm">
        {result}
      </span>
    </div>
  );
}
