/**
 * What `index.html` shows until the app has loaded. On a slow network this takes a while, and in an emergency she
 * needs a number before that. `vite.config.ts` uses this for the built app and for `make dev`.
 */
type Contact = { id: string; name: string; number: string };

/** One for an ambulance and one for the police. The app has the others. */
const SHOWN = ["rescue-1122", "police-15"];
const PLACE = "<!-- emergency numbers -->";
const STYLE_SHEETS = /\s*<link rel="stylesheet"[^>]*>/g;

export function fillFirstPage(html: string, contacts: Contact[]): string {
  if (!html.includes(PLACE)) throw new Error(`index.html has no place for the numbers: ${PLACE}`);
  const links = SHOWN.map((id) => {
    const contact = contacts.find((one) => one.id === id);
    if (!contact) throw new Error(`The first page needs the contact ${id}.`);
    const { name, number } = contact;
    return `<a href="tel:${number.replace(/[^\d+]/g, "")}">${name.includes(number) ? name : `${name} ${number}`}</a>`;
  });
  // A browser draws nothing while it waits for a style sheet in the head. After these words it does not hold them up,
  // and the script still waits for it.
  const styles = html.match(STYLE_SHEETS) ?? [];
  return html
    .replace(PLACE, links.join("\n        "))
    .replace(STYLE_SHEETS, "")
    .replace(/\s*<\/body>/, `${styles.join("")}\n  </body>`);
}
