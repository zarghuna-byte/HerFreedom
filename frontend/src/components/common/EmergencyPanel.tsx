import { createContext, type ReactNode, type Ref, use, useEffect, useRef, useState } from "react";

// Part of the main bundle, so the numbers are there without a network.
import bundledContacts from "../../content/emergency-contacts.json";
import { useBackToClose } from "../../hooks/useBackToClose";
import type { components } from "../../services/api-types";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

export type EmergencyContact = components["schemas"]["EmergencyContact"];

const EmergencyContext = createContext<{ openPanel: () => void; buttonRef: Ref<HTMLButtonElement> } | null>(null);

/** Holds the emergency panel for every `EmergencyButton` inside, so it stays open when the layout changes. */
export function EmergencyProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useBackToClose(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    return () => {
      // The button that opened the panel went away with its layout, so the focus had no place to return to.
      if (document.activeElement === document.body) buttonRef.current?.focus();
    };
  }, [open]);

  return (
    <EmergencyContext value={{ openPanel: () => setOpen(true), buttonRef }}>
      {children}
      <EmergencyPanel open={open} onClose={() => setOpen(false)} />
    </EmergencyContext>
  );
}

/** Opens the emergency numbers from a page. */
export function useOpenEmergencyPanel() {
  return use(EmergencyContext)!.openPanel;
}

/** Opens the emergency numbers. The layouts already show it on every page. */
export function EmergencyButton() {
  const { openPanel, buttonRef } = use(EmergencyContext)!;
  return (
    // The spaces, the height and the icon are in pixels. With large text on a phone, the word then still fits beside
    // Rumi, and the button does not take the room of the page.
    <Button
      ref={buttonRef}
      variant="danger"
      className="min-h-[48px]! gap-[8px]! px-[12px]! py-0! text-[min(1rem,10vw)] leading-tight whitespace-nowrap shadow-card"
      aria-haspopup="dialog"
      onClick={openPanel}
    >
      <Icon name="phone" className="size-[20px]!" />
      Emergency
    </Button>
  );
}

function EmergencyPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Emergency numbers">
      {/* First, so that large text on a phone leaves room for a number. */}
      <EmergencyContactList />
      <p className="mt-4 text-sm">
        Press a number to call. SheRoute does not contact these services for you, and it cannot say how fast they answer.
      </p>
      <p className="mt-2 text-sm">This list works without internet. A call needs a phone signal.</p>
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

/** The two numbers for help at once, in little room, for a dialog that keeps her from the Emergency button. */
export function EmergencyCalls({ contacts = bundledContacts }: { contacts?: EmergencyContact[] }) {
  const calls = ["uk-emergency-999", "uk-emergency-112"].flatMap((id) => contacts.filter((contact) => contact.id === id));
  return (
    <ul className="flex flex-wrap gap-x-5">
      {calls.map((contact) => (
        <li key={contact.id}>
          <a
            href={telephone(contact)}
            className="inline-flex min-h-11 items-center gap-2 font-semibold underline decoration-2 underline-offset-4"
          >
            <Icon name="phone" />
            Call {contact.name.includes(contact.number) ? contact.name : `${contact.name} ${contact.number}`}
          </a>
          {!contact.confirmed && <NotConfirmed />}
        </li>
      ))}
    </ul>
  );
}

const telephone = ({ number }: EmergencyContact) => `tel:${number.replace(/[^\d+]/g, "")}`;

function NotConfirmed() {
  return (
    <p className="mt-1">
      <Badge tone="amber">Not confirmed on a government page.</Badge>
    </p>
  );
}

const checkedOn = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

function ContactItem({ contact }: { contact: EmergencyContact }) {
  return (
    <li className="py-2">
      {/* With large text, the number goes under the name. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-32">
          <h3 className="text-lg leading-tight">{contact.name}</h3>
          {contact.hours_label && <Badge tone="amber">{contact.hours_label}</Badge>}
        </div>
        <a
          href={telephone(contact)}
          className={`inline-flex min-h-12 max-w-full items-center justify-center gap-[8px] rounded-control bg-berry-strong px-[16px] font-bold tracking-wide whitespace-nowrap text-white hover:bg-plum @max-[13rem]:px-[4px] [&>svg]:min-w-0 [&>svg]:shrink @max-[13rem]:[&>svg]:hidden ${contact.number.length > 4 ? "text-[min(1.5rem,12cqw)] @max-[13rem]:text-[min(1.5rem,15cqw)]" : "text-[min(1.5rem,30cqw)]"}`}
        >
          <Icon name="phone" />
          <span className="sr-only">Call {contact.name},</span> {contact.number}
        </a>
      </div>
      <p className="mt-1">{contact.for}</p>
      {!contact.confirmed && <NotConfirmed />}
      <div className="flex flex-wrap items-start justify-between gap-x-3">
        <details className="group min-w-0 flex-1 text-sm">
          <summary className="-ml-1 flex min-h-8 w-fit cursor-pointer list-none items-center gap-1 rounded-control px-1 font-semibold [&::-webkit-details-marker]:hidden">
            Hours and source <span className="sr-only">of {contact.name}</span>
            <Icon name="chevron" className="size-4! group-open:rotate-180" />
          </summary>
          <p>
            {contact.hours_note} {contact.hours_source_url && <SourceLink url={contact.hours_source_url} />}
          </p>
          <p className="mt-1 pb-1">
            Number checked on <time dateTime={contact.checked_on}>{checkedOn.format(new Date(contact.checked_on))}</time>:{" "}
            <SourceLink url={contact.source_url} />
          </p>
        </details>
        <CopyNumber contact={contact} />
      </div>
    </li>
  );
}

function SourceLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="py-1.5 font-semibold underline decoration-berry underline-offset-4"
    >
      {new URL(url).hostname.replace(/^www\./, "")} <span className="sr-only">(opens in a new tab)</span>
    </a>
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
    <div className="hidden items-center gap-2 sm:pointer-fine:flex">
      <span role="status" className="text-sm">
        {result}
      </span>
      <Button variant="quiet" aria-label={`Copy the number of ${contact.name}`} onClick={copy}>
        <Icon name="copy" />
        Copy
      </Button>
    </div>
  );
}
