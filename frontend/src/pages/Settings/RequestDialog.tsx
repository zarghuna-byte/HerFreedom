import type { FormEvent, ReactNode } from "react";
import { useBlocker } from "react-router";

import { Button } from "../../components/common/Button";
import { Dialog } from "../../components/common/Dialog";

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
  /** The words on the button that closes the dialog and sends nothing. */
  leave: string;
  onClose: () => void;
  children: ReactNode;
};

/**
 * A dialog that asks before it sends something. While the request runs, nothing closes the dialog: "Keep" would
 * look as if it stopped the request, and it cannot. So the request needs a time limit.
 */
export function RequestDialog(props: RequestDialogProps) {
  const { title, send, danger, waiting, onSend, running, progress, leave, onClose, children } = props;
  useBlocker(running); // the Back button
  const close = () => {
    if (!running) onClose();
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSend(event.currentTarget);
  }

  return (
    <Dialog open onClose={close} title={title}>
      <form noValidate onSubmit={submit} className="space-y-4">
        {children}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant={danger ? "danger" : "primary"} busy={waiting || running}>
            {running ? progress : send}
          </Button>
          <Button
            variant="secondary"
            aria-disabled={running} // and not `disabled`, which would drop the focus
            onClick={close}
            className="aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:border-berry aria-disabled:bg-blush"
          >
            {leave}
          </Button>
          <p role="status" className="sr-only">
            {running && progress}
          </p>
        </div>
      </form>
    </Dialog>
  );
}
