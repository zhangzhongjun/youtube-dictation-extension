export function studyAnchor(player: HTMLElement): HTMLElement | null {
  const watch = player.closest("ytd-watch-flexy");
  if (!watch) return null;
  // Theater mode can reparent the player outside the normal watch column.
  // Anchor to whichever outer wrapper contains the current player.
  const wrapper =
    player.closest<HTMLElement>("#full-bleed-container") ??
    player.closest<HTMLElement>("#player");
  return wrapper && watch.contains(wrapper) ? wrapper : null;
}

export function playerControlsInset(player: HTMLElement, bounds: DOMRect) {
  let inset = 0;
  // YouTube's invisible progress-bar hit area can extend above the bottom control row.
  for (const control of player.querySelectorAll(
    ".ytp-chrome-bottom, .ytp-progress-bar-padding",
  )) {
    const rect = control.getBoundingClientRect();
    if (
      rect.width &&
      rect.height &&
      rect.top >= bounds.top &&
      rect.top < bounds.bottom
    )
      inset = Math.max(inset, bounds.bottom - rect.top);
  }
  return inset;
}
