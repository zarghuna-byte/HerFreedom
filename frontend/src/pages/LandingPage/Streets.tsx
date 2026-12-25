import streets from "../../content/peshawar-streets.svg?raw";
import "./Streets.css";

/** The real main streets of Peshawar, as decoration. A page that shows them also needs `MapCredit`. */
export function Streets({ className }: { className: string }) {
  // The markup is our own file, made by `make geo`.
  return <div aria-hidden="true" className={className} dangerouslySetInnerHTML={{ __html: streets }} />;
}

export function MapCredit() {
  return (
    <a
      href="https://www.openstreetmap.org/copyright"
      className="font-semibold underline decoration-berry decoration-2 underline-offset-4"
    >
      © OpenStreetMap contributors
    </a>
  );
}
