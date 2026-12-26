import { useRef } from "react";

import { useFocusAbove } from "../../hooks/useFocusAbove";
import { Button } from "./Button";
import { Icon } from "./Icon";

type ErrorStateProps = {
  title?: string;
  /** Plain English. The message of an `ApiError` can be used as it is. */
  message?: string;
  /** Leave it out when trying again cannot help. */
  onRetry?: () => void;
};

/** Something could not be loaded. Amber, because red is kept for urgent warnings. */
export function ErrorState({
  title = "This did not load",
  message = "Something went wrong. Please try again.",
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-card bg-amber-soft p-5 text-amber">
      <div role="alert" className="flex gap-3">
        <Icon name="alert" className="mt-0.5" />
        <div>
          <p className="font-semibold">{title}</p>
          <p>{message}</p>
        </div>
      </div>
      {onRetry && <TryAgain onClick={onRetry} />}
    </div>
  );
}

/**
 * This button goes away when the part loads again: because she pressed it, or because the page asked by itself. Then
 * the heading above it gets the focus, and the part itself says that it loads. A page needs to do nothing.
 */
export function TryAgain({ onClick, className }: { onClick: () => void; className?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusAbove(button);
  return (
    <Button ref={button} variant="secondary" className={className} onClick={onClick}>
      Try again
    </Button>
  );
}
