import { useEffect, useEffectEvent } from "react";

import { useMe } from "../../hooks/useMe";

/** Text that she typed stays when her account could not be checked. A password is the exception. */
export function useForgetPassword(forget: () => void) {
  const { status } = useMe();
  const onUnavailable = useEffectEvent(forget);
  useEffect(() => {
    if (status === "unavailable") onUnavailable();
  }, [status]);
}
