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

export function playerVideo(
  player: HTMLElement,
  isPreviousAd: (video: HTMLVideoElement) => boolean,
): HTMLVideoElement | null {
  const mainVideos = player.querySelectorAll<HTMLVideoElement>(
    "video.html5-main-video",
  );
  const videos = mainVideos.length
    ? mainVideos
    : player.querySelectorAll("video");
  if (videos.length <= 1) return videos.item(0);

  // Keep previews out of the main-video group. A previous ad can still
  // have a rendered box, even after the content becomes visible again.
  const displayed = [...videos].filter(
    (video) =>
      video.getClientRects().length > 0 &&
      getComputedStyle(video).visibility === "visible",
  );
  return (
    displayed.find((video) => !isPreviousAd(video)) ??
    displayed[0] ??
    videos.item(0)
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
