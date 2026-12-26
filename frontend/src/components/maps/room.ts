/**
 * Pixels between a sign that comes into view and the sides of the map, for `map.panInside`. A chosen sign reaches 28 to
 * each side in every text size. The zoom buttons on the right take 3.25rem, and the name under the sign with a little
 * space 2.625rem, so these two grow with the text.
 */
export function roomForSign(): { paddingTopLeft: [number, number]; paddingBottomRight: [number, number] } {
  const textSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return { paddingTopLeft: [60, 60], paddingBottomRight: [28 + 3.25 * textSize, 18 + 2.625 * textSize] };
}
