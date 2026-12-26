import { type ReactNode, useEffect, useRef } from "react";

import type { ApiError } from "../../services/api";
import { Icon } from "./Icon";

/**
 * Why the server did not do what a form asked for. It takes the focus after each failure, so it is seen and
 * read out also when the text is the same as before. Put it above the fields.
 */
export function FormError({ error, children }: { error: ApiError | null; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) ref.current!.focus();
  }, [error]);

  if (!error) return null;
  return (
    <div ref={ref} tabIndex={-1} className="flex gap-3 rounded-control bg-amber-soft p-4 text-amber outline-none">
      <Icon name="alert" className="mt-0.5" />
      <p>
        {children} {error.message}
      </p>
    </div>
  );
}
