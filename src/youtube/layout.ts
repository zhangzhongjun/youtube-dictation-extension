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
