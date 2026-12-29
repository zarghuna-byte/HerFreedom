import { Link } from "react-router";

// The server allows pictures from this host only: SHEROUTE_TILE_HOST. See `.env.example`.
export const TILE_URL: string = import.meta.env.VITE_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_HOST = new URL(TILE_URL).host;

const LINK = "font-semibold underline decoration-berry underline-offset-4";

/** The lines under a map. `MapSlot` also uses them, to keep their place free, so nothing here needs Leaflet. */
export function MapNotes({ hintId, compact = false }: { hintId?: string; compact?: boolean }) {
  return (
    <div
      className={`mt-2 space-y-1 text-sm ${compact ? "relative lg:mt-1 lg:flex lg:flex-wrap lg:gap-x-4 lg:space-y-0 lg:text-xs" : ""}`}
    >
      <p id={hintId}>
        <span className="hidden pointer-coarse:inline">Move the map with two fingers.</span>
        <span className="pointer-coarse:hidden">Drag the map to move it, or use the arrow keys and + or - on it.</span>
      </p>
      <p>
        ©{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className={LINK}>
          OpenStreetMap contributors <span className="sr-only">(opens in a new tab)</span>
        </a>
      </p>
      <p className="wrap-anywhere">
        The map pictures come from {TILE_HOST}. It can see your IP address and the area you look at.{" "}
        {/* In a new tab, because the page around the map can hold text that she has not sent yet. */}
        <Link to="/app/settings#privacy" target="_blank" rel="noreferrer" className={LINK}>
          Privacy settings <span className="sr-only">(opens in a new tab)</span>
        </Link>
      </p>
    </div>
  );
}
