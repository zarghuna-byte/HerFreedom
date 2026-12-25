/** Focus, keys and the page behind, for all dialogs that are open. The last one in the list is on top. */

/** Shapes on a map can open a dialog too. */
type Opener = HTMLElement | SVGElement;

type OpenDialog = {
  panel: HTMLElement;
  close: () => void;
  /** Where the focus can go afterwards: the opener, then the openers of the dialogs below it. */
  returnTo: Opener[];
};

const openDialogs: OpenDialog[] = [];
let closedOff: Element[] = [];

/** Call this while rendering, before anything in the new dialog takes the focus. */
export function findReturnTargets(): Opener[] {
  const opener = document.activeElement;
  const below = openDialogs.at(-1)?.returnTo ?? [];
  const canReturn = opener instanceof HTMLElement || opener instanceof SVGElement;
  return canReturn && opener !== document.body ? [opener, ...below] : below;
}

/** Puts a dialog on top. Returns the function that takes it away again. */
export function addDialog(dialog: OpenDialog): () => void {
  openDialogs.push(dialog);
  closeOffPage(); // first, because a dialog that opened in the same moment may have closed this one off
  if (!dialog.panel.contains(document.activeElement)) dialog.panel.focus();
  // On the document, because the focus leaves the dialog when the focused control disappears.
  document.addEventListener("keydown", handleDialogKey);
  return () => {
    openDialogs.splice(openDialogs.indexOf(dialog), 1);
    closeOffPage();
    if (openDialogs.length === 0) document.removeEventListener("keydown", handleDialogKey);
  };
}

/** Call this once the closed dialog has left the page. */
export function restoreFocus(returnTo: Opener[]) {
  const top = openDialogs.at(-1);
  const targets = top ? [...returnTo.filter((target) => top.panel.contains(target)), top.panel] : returnTo;
  for (const target of targets) {
    // Also stops at once when a new dialog or the page itself has already taken the focus.
    if (document.activeElement !== document.body) return;
    target.focus(); // does nothing when the target is gone or disabled
  }
}

/** Everything except the top dialog cannot be clicked, focused or read out. */
function closeOffPage() {
  for (const element of closedOff) element.removeAttribute("inert");
  const top = openDialogs.at(-1);
  closedOff = top
    ? [...document.body.children].filter((element) => !element.contains(top.panel) && !element.hasAttribute("inert"))
    : [];
  for (const element of closedOff) element.setAttribute("inert", "");
}

export function handleDialogKey(event: KeyboardEvent) {
  const top = openDialogs.at(-1);
  if (!top || event.defaultPrevented) return; // a control in the dialog has used the key
  if (event.key === "Escape") top.close();
  if (event.key === "Tab") keepFocusInside(top.panel, event);
}

function keepFocusInside(panel: HTMLElement, event: KeyboardEvent) {
  const stops = tabStopsIn(panel);
  const focused = document.activeElement!;
  const wanted = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const hasNext = stops.some((stop) => focused.compareDocumentPosition(stop) & wanted);
  if (panel.contains(focused) && hasNext) return; // the browser moves the focus
  event.preventDefault();
  stops.at(event.shiftKey ? -1 : 0)?.focus();
}

/** The controls that Tab stops at, in order. */
function tabStopsIn(panel: HTMLElement): HTMLElement[] {
  const controls = [
    ...panel.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex]"),
  ].filter(
    (control) =>
      control.tabIndex >= 0 &&
      !control.matches(":disabled") &&
      (control.checkVisibility?.({ visibilityProperty: true }) ?? true),
  );
  // A group of radio buttons is one stop: the checked one, or else the first.
  return controls.filter((control) => {
    if (!isGroupedRadio(control)) return true;
    const group = controls
      .filter(isGroupedRadio)
      .filter((radio) => radio.name === control.name && radio.form === control.form);
    return control === (group.find((radio) => radio.checked) ?? group[0]);
  });
}

function isGroupedRadio(control: HTMLElement): control is HTMLInputElement {
  return control instanceof HTMLInputElement && control.type === "radio" && control.name !== "";
}
