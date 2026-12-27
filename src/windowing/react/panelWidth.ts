/** A pointer grabbed off-center may reach the screen edge a few pixels before the panel does. */
export function snapPanelWidth(requested: number, maxWidth: number, snapPx = 24): number {
  return Math.abs(requested - maxWidth) <= snapPx ? maxWidth : requested;
}

/**
 * Continue a window's width drag through the full available width. Past the
 * opposite edge, the window narrows from that edge; using the original side
 * and width lets the same gesture turn around without resetting its origin.
 */
export function resizePanelAcrossSides(
  startSide: "left" | "right",
  startWidth: number,
  maxWidth: number,
  deltaX: number,
  snapPx?: number,
): { side: "left" | "right"; width: number } {
  const requested = snapPanelWidth(startWidth + (startSide === "right" ? -deltaX : deltaX), maxWidth, snapPx);
  const crossed = requested > maxWidth;
  return {
    side: crossed ? (startSide === "right" ? "left" : "right") : startSide,
    width: crossed ? 2 * maxWidth - requested : requested,
  };
}
