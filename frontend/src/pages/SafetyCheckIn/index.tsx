import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { useMe } from "../../hooks/useMe";
import { isInside, PESHAWAR } from "../../services/area";
import { CheckIn } from "./CheckIn";
import { type Destination, forgetKept, keepWhileSigningIn } from "./kept";
import { FROM_HERE } from "./trip";

/**
 * Other pages can hand over a destination:
 * `navigate("/app/check-in", { state: { destination: { name, lat, lon } } })`.
 */
export default function SafetyCheckIn() {
  const me = useMe();
  const client = useQueryClient();
  const [brought, setBrought] = useBroughtDestination();

  // Whose page this is. A failed check and the end of the session do not change that, so her trip and her text stay
  // on the screen. The `key` below takes everything away when someone else has signed in.
  const [owner, setOwner] = useState(() => ownerOfLoadedTrip(client));
  if (me.account && me.account.id !== owner) {
    if (owner) setBrought(null);
    setOwner(me.account.id);
  }

  function forget() {
    forgetKept(client);
    setBrought(null);
    setOwner(null);
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-3xl sm:text-4xl">Safety Check-in</h1>
        <p className="mt-2">
          Say where you are going and when you expect to arrive. This page reminds you when that time has passed. SheRoute
          never contacts anyone: you share your trip yourself, from your own phone.
        </p>
      </div>

      {owner ? (
        <CheckIn key={owner} accountId={owner} me={me} brought={brought} onForget={forget} />
      ) : me.status === "unavailable" ? (
        <ErrorState
          title="We could not check your account"
          message={`This does not mean that you are signed out, and an open trip goes on. ${me.error.message}`}
          onRetry={me.retry}
        />
      ) : me.status === "guest" ? (
        <GuestPrompt brought={brought} onSignIn={() => brought && keepWhileSigningIn(client, brought)} />
      ) : (
        <Skeleton label="Loading your account" lines={6} />
      )}
    </div>
  );
}

function GuestPrompt({ brought, onSignIn }: { brought: Destination | null; onSignIn: () => void }) {
  return (
    <Card>
      <h2 className="text-2xl">Sign in to start a trip</h2>
      <p className="mt-2">
        A trip belongs to your account. So you can check in from any of your devices, and nobody else can change it.
      </p>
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
function useBroughtDestination() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [brought, setBrought] = useState(() => readDestination(state));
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

/** The answer about a trip that is still in memory is about the person of the last check: `useMe` sees to that. */
function ownerOfLoadedTrip(client: QueryClient): string | null {
  const loaded = client.getQueriesData({ queryKey: ["trips"] });
  const answer = loaded.find(([[, , part], trip]) => part === "current" && trip !== undefined);
  return answer ? (answer[0][1] as string) : null;
}
