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

export function playerVideo(player: HTMLElement): HTMLVideoElement | null {
  const videos = [...player.querySelectorAll("video")];
  if (videos.length <= 1) return videos[0] ?? null;

  // An ad video can remain before the restored content video in fullscreen.
  // Prefer the displayed media when both elements are still in the player.
  const visible = videos.filter(
    (video) =>
      video.getClientRects().length > 0 &&
      getComputedStyle(video).visibility === "visible",
  );
  const mainVideo = (video: HTMLVideoElement) =>
    video.classList.contains("html5-main-video");
  return (
    visible.find(mainVideo) ?? visible[0] ?? videos.find(mainVideo) ?? videos[0]
  );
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
