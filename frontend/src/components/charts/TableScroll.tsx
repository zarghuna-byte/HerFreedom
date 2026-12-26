import { type HTMLAttributes, useLayoutEffect, useRef, useState } from "react";

import "./TableScroll.css";

/**
 * The box around a table that can be too wide. Give it a name. Only while the table is too wide, the box is a part of
 * the page with that name and a stop of the Tab key, so that it scrolls with the keyboard too.
 */
export function TableScroll({
  "aria-label": label,
  "aria-labelledby": labelledBy,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  function check() {
    const box = boxRef.current!;
    // With the focus on it, the box stays a stop until the focus leaves. Otherwise the focus would be lost.
    setScrolls(box.scrollWidth > box.clientWidth || document.activeElement === box);
  }

  useLayoutEffect(() => {
    const box = boxRef.current!;
    check();
    if (typeof ResizeObserver === "undefined") return; // jsdom
    const observer = new ResizeObserver(check);
    observer.observe(box);
    for (const table of box.children) observer.observe(table);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      {...props}
      {...(scrolls && { role: "region", tabIndex: 0, "aria-label": label, "aria-labelledby": labelledBy })}
      ref={boxRef}
      onBlur={check}
      className="table-scroll relative overflow-x-auto rounded-badge"
    />
  );
}
