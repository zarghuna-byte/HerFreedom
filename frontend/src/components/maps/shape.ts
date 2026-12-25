import type { Path } from "leaflet";
import { type RefObject, useEffect } from "react";

type ShapeWords = {
  label: string;
  /** For a shape that can be chosen. Leave it out for a shape that only gives an answer. */
  selected?: boolean;
};

/**
 * Gives a shape on the map its name. Like the pins, a shape is no stop of the Tab key, so the list next to the map
 * needs the same action.
 */
export function useShapeName(shape: RefObject<Path | null>, { label, selected }: ShapeWords) {
  useEffect(() => {
    const element = shape.current!.getElement()!;
    element.setAttribute("aria-label", label);
    element.setAttribute("role", selected === undefined ? "img" : "button");
    if (selected !== undefined) element.setAttribute("aria-pressed", String(selected));
  }, [shape, label, selected]);
}
