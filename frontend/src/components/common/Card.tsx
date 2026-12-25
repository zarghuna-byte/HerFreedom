import type { HTMLAttributes } from "react";

type CardProps = HTMLAttributes<HTMLElement> & { as?: "div" | "section" | "article" | "li" };

export function Card({ as: Element = "div", className = "", ...props }: CardProps) {
  return (
    <Element {...props} className={`rounded-card border border-blush bg-white p-5 shadow-card sm:p-6 ${className}`} />
  );
}
