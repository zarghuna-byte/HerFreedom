/**
 * A phone number on one line. She may read it aloud or dial it on another phone, so it does not break, also not at a
 * space. Where it is too long for the line, it gets smaller. An element around it needs `@container`: the
 * number is never wider than that one.
 */
export function PhoneNumber({ number }: { number: string }) {
  // In the font of the app, no character of a number is wider than 0.65em.
  const largest = Math.floor(10_000 / (0.65 * number.length)) / 100;
  return (
    <span className="whitespace-nowrap" style={{ fontSize: `min(1em, ${largest}cqw)` }}>
      {number}
    </span>
  );
}
