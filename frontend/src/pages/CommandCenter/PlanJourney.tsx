import { type FormEvent, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import { Button, buttonClass } from "../../components/common/Button";
import { Icon } from "../../components/common/Icon";
import { type Place, PlaceSearch } from "../../components/maps/PlaceSearch";
import { forOnePerson } from "../../hooks/forOnePerson";

/** Where a journey starts. The destination goes to SafeRoute with the navigation, and not into the address. */
export const PlanJourney = forOnePerson(PlanJourneyForm);

function PlanJourneyForm() {
  const navigate = useNavigate();
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [tried, setTried] = useState(false);

  function plan(event: FormEvent) {
    event.preventDefault();
    if (!place) {
      setTried(true);
      return field.current!.focus();
    }
    const { lat, lon, name, name_en } = place;
    void navigate("/app/route", { state: { destination: { name: name_en ?? name, lat, lon } } });
  }

  return (
    <section aria-labelledby="plan-heading" className="rounded-card border border-rose bg-blush p-5 shadow-card sm:p-8">
      <h2 id="plan-heading" className="text-2xl sm:text-3xl">
        Where are you going?
      </h2>
      <p className="mt-2 max-w-prose">
        SheRoute finds the ways there, compares them on what matters to you and tells you why one fits better.
      </p>
      <form noValidate autoComplete="off" onSubmit={plan} className="mt-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 grow basis-72">
          <PlaceSearch
            label="Destination in Leeds"
            inputRef={field}
            text={text}
            onTextChange={(next) => {
              setText(next);
              setPlace(null);
            }}
            onSelect={(next) => {
              setText(next.name_en ?? next.name);
              setPlace(next);
              setTried(false);
            }}
            nearHint={<>This search finds places by name. For what is close to you, open Nearby Help.</>}
            error={tried && !place ? "Choose a place from the list first." : undefined}
          />
        </div>
        <Button type="submit" className="sm:mt-[1.875rem]">
          <Icon name="route" />
          Find routes
        </Button>
      </form>
      <Link to="/app/route" className={`${buttonClass("quiet")} mt-2 -ml-4`}>
        Or choose on the map
      </Link>
    </section>
  );
}
