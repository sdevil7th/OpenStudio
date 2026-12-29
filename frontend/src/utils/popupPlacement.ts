type Size = { width: number; height: number };

/** Coordinates for a fixed, viewport-constrained popup or its flyout. */
export function placePopup(
  viewport: Size,
  panel: Size,
  anchor: { x: number; y: number; flipAt?: number },
) {
  const inset = 8;
  const right = viewport.width - panel.width - inset;
  const bottom = viewport.height - panel.height - inset;
  const x = anchor.x > right && anchor.flipAt !== undefined
    ? anchor.flipAt - panel.width : anchor.x;
  return {
    left: Math.max(inset, Math.min(x, right)),
    top: Math.max(inset, Math.min(anchor.y, bottom)),
  };
}
