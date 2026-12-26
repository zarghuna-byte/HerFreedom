import type { FormEvent, MouseEvent, ReactNode } from "react";
import { useBlocker } from "react-router";

import { Button } from "../../components/common/Button";
import { Dialog } from "../../components/common/Dialog";
import { EmergencyCalls } from "../../components/common/EmergencyPanel";

type RequestDialogProps = {
  title: string;
  /** The words on the button that sends the request. */
  send: string;
  danger?: boolean;
  /** It cannot be sent yet. */
  waiting?: boolean;
  onSend: (form: HTMLFormElement) => void;
  running: boolean;
  /** What happens while the request runs, for example "Deleting…". */
  progress: string;
  /** What a request from another button in the dialog does while it runs. That button shows it too. */
  alsoRunning?: string | false;
  /** The words on the button that closes the dialog and sends nothing. */
  leave: string;
  onClose: () => void;
  children: ReactNode;
};

/** "Deleting…" is shorter than "Delete contact". Without this, the buttons could move under her finger. */
function keepSize({ target }: MouseEvent) {
  const button = (target as Element).closest("button");
  if (!button) return;
  const { width, height } = button.getBoundingClientRect();
  button.style.minWidth = `min(${width}px, 100%)`; // she can turn her phone
  button.style.minHeight = `${height}px`;
}

/**
 * A dialog that asks before it sends something. While the request runs, nothing closes the dialog: "Keep" would
 * look as if it stopped the request, and it cannot. So the request needs a time limit. The Emergency button is behind
 * the dialog, so two calls are in it for that time.
 */
export function RequestDialog(props: RequestDialogProps) {
  const { title, send, danger, waiting, onSend, running, progress, alsoRunning, leave, onClose, children } = props;
  const locked = running || !!alsoRunning;
  useBlocker(locked); // the Back button
  const close = () => {
    if (!locked) onClose();
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSend(event.currentTarget);
  }

  return (
    <Dialog open onClose={close} title={title}>
      <form noValidate onSubmit={submit} onClickCapture={keepSize} className="space-y-4">
        {children}
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            variant={danger ? "danger" : "primary"}
            busy={waiting || running}
            disabled={!!alsoRunning}
          >
            {running ? progress : send}
          </Button>
          <Button
            variant="secondary"
            aria-disabled={locked} // and not `disabled`, which would drop the focus
            onClick={close}
            className="aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:border-berry aria-disabled:bg-blush"
          >
            {leave}
          </Button>
          <p role="status" className="sr-only">
            {running ? progress : alsoRunning}
          </p>
        </div>
        {/* Its place is always there, so that nothing moves under her finger. */}
        <div style={{ visibility: locked ? "visible" : "hidden" }}>
          <EmergencyCalls />
        </div>
      </form>
    </Dialog>
  );
}
