import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { usePersonNumber } from "../../hooks/forOnePerson";
import { useAccountId, useMe } from "../../hooks/useMe";
import { isInside, PESHAWAR } from "../../services/area";
import { CheckIn } from "./CheckIn";
import {
  type Destination,
  forgetTrip,
  keepWhileSigningIn,
  keptWhileSigningIn,
  offerToKeep,
  ownerOfKeptTrip,
} from "./kept";
import { Intro } from "./StartForm";
import { FROM_HERE, tripKey } from "./trip";

/**
 * Other pages can hand over a destination:
 * `navigate("/app/check-in", { state: { destination: { name, lat, lon } } })`.
 */
export default function SafetyCheckIn() {
  const me = useMe();
  const client = useQueryClient();
  const [brought, setBrought] = useBroughtDestination(client);

  // Whose page this is. A failed check and the end of the session do not change that, so her trip and her text stay
  // on the screen. The `key` below takes everything away when someone else has signed in. When the check fails as this
  // page opens, it is the page of the last known account, if what was loaded for that account is still in memory.
  const lastId = useAccountId();
  const [owner, setOwner] = useState(() =>
    lastId && client.getQueryData(tripKey(lastId)) !== undefined ? lastId : ownerOfKeptTrip(client),
  );
  if (me.account && me.account.id !== owner) setOwner(me.account.id);

  function forget() {
    forgetTrip(client);
    setBrought(null);
    setOwner(null);
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-3xl sm:text-4xl">Safety Check-in</h1>

      {owner ? (
        <CheckIn key={owner} accountId={owner} me={me} brought={brought} onForget={forget} />
      ) : me.status === "unavailable" ? (
        <ErrorState
          title="We could not check your account"
          message={`This does not mean that you are signed out, and an open trip goes on. ${me.error.message}`}
          onRetry={me.retry}
        />
      ) : me.status === "guest" ? (
        <>
          <Intro />
          <GuestPrompt brought={brought} />
        </>
      ) : (
        <Skeleton label="Loading your account" lines={6} />
      )}
    </div>
  );
}

function GuestPrompt({ brought }: { brought: Destination | null }) {
  const client = useQueryClient();
  useEffect(() => (brought ? offerToKeep(client, brought) : undefined), [client, brought]);
  const onSignIn = () => keepWhileSigningIn(client);
  return (
    <Card>
      <h2 className="text-2xl">Sign in to start a trip</h2>
      <p className="mt-2">
        A trip belongs to your account. So you can check in from any of your devices, and nobody else can change it.
      </p>
      <p className="mt-2">If you have an open trip, it goes on, and so does its link. Sign in to see it.</p>
      {brought && (
        <p className="mt-2">
          Your destination, <strong dir="auto">{brought.name}</strong>, is filled in after you sign in here.
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <Link to="/sign-in" state={FROM_HERE} onClick={onSignIn} className={buttonClass("primary")}>
          Sign in
        </Link>
        <Link to="/register" state={FROM_HERE} onClick={onSignIn} className={buttonClass("secondary")}>
          Create an account
        </Link>
      </div>
    </Card>
  );
}

/** Takes the destination out of the navigation, so that it does not stay in the history of the browser. */
function useBroughtDestination(client: QueryClient) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [brought, setBrought] = useState(() => readDestination(state) ?? keptWhileSigningIn(client));
  const person = usePersonNumber();
  const [broughtBy, setBroughtBy] = useState(person);
  if (broughtBy !== person) {
    setBroughtBy(person);
    setBrought(null);
  }
  useEffect(() => {
    if (state !== null) void navigate(".", { replace: true, state: null });
  }, [state, navigate]);
  return [brought, setBrought] as const;
}

function readDestination(state: unknown): Destination | null {
  const { name, lat, lon } = (state as { destination?: Partial<Record<keyof Destination, unknown>> } | null)?.destination ?? {};
  if (typeof name !== "string" || typeof lat !== "number" || typeof lon !== "number") return null;
  const trimmed = name.trim().slice(0, 120); // the longest name that a trip can have
  return trimmed && isInside({ lat, lon }, PESHAWAR) ? { name: trimmed, lat, lon } : null;
}
