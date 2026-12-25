/** Command Center, the public home page and a shared trip. Signing in and registering would send her back here. */
const PAGES = /^\/($|app$|app\/|t\/)/;

/**
 * Where to go after signing in. `from` is the page that she came from, but anything can be in it, so only the
 * path of a page of SheRoute is used. The check is on the path as the browser reads it: `/\evil.example` and
 * `/.//evil.example` are other sites.
 */
export function returnPath(from: unknown): string {
  if (typeof from !== "string" || !from.startsWith("/")) return "/app";
  try {
    const { origin, pathname, search, hash } = new URL(from, window.location.origin);
    if (origin === window.location.origin && PAGES.test(pathname)) return pathname + search + hash;
  } catch {
    // Not an address at all.
  }
  return "/app";
}
