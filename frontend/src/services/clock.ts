/**
 * The time on the server. The clock of a phone can be wrong, and the server decides when a trip is overdue.
 * `services/api.ts` compares the two with each reply.
 */

let serverIsAhead = 0; // in milliseconds

export function noteServerTime(headers: Headers): void {
  // Only a reply that nobody may store is surely new. The date of a stored one is from an earlier time.
  if (!headers.get("Cache-Control")?.includes("no-store")) return;
  const time = Date.parse(headers.get("Date") ?? "");
  if (!Number.isNaN(time)) serverIsAhead = time - Date.now();
}

/** What the clock of the server showed when the clock of this device showed `deviceTime`. */
export const toServerTime = (deviceTime: number) => deviceTime + serverIsAhead;

export const serverNow = () => toServerTime(Date.now());
