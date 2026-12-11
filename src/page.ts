import { CaptionLoader } from "./youtube/loader.ts";
import {
  activeVideoId,
  downloadCaption,
  metadata,
  readCaptionBody,
  watchNativeCaptionRequests,
} from "./youtube/player.ts";
import { namespace, parseRequest, youtubeOrigin } from "./youtube/protocol.ts";
import type {
  Reply,
  Request,
  Response as MessageResponse,
  TranscriptTiming,
} from "./youtube/protocol.ts";
import { parseTranscriptTimings } from "./youtube/transcript-timing.ts";

const nativeFetch = window.fetch.bind(window);
let navigation = new AbortController();
let navigationId = activeVideoId();
const downloads = new Map<number, AbortController>();
let transcriptRows: TranscriptTiming[] = [];
let transcriptPending: Promise<void> | undefined;
const loader = new CaptionLoader(
  (url, signal) => downloadCaption(nativeFetch, url, signal),
  watchNativeCaptionRequests(nativeFetch, (raw, pending) => {
    if (
      !raw.includes("/youtubei/v1/get_panel") ||
      !navigationId ||
      activeVideoId() !== navigationId
    )
      return;
    const url = new URL(raw, youtubeOrigin);
    if (
      url.origin !== youtubeOrigin ||
      url.pathname !== "/youtubei/v1/get_panel"
    )
      return;
    const { signal } = navigation;
    // YouTube's panel displays starts rounded to seconds. Its own fetch includes
    // millisecond ends, which can be read without issuing another request.
    transcriptPending = pending
      .then((response) =>
        signal.aborted ? "" : readCaptionBody(response.clone()),
      )
      .then((body) => {
        if (signal.aborted) return;
        const rows = parseTranscriptTimings(body);
        if (rows.length) transcriptRows = rows;
      })
      .catch(() => {});
  }),
);

function reset() {
  navigation.abort();
  downloads.clear();
  transcriptRows = [];
  transcriptPending = undefined;
  navigation = new AbortController();
  navigationId = activeVideoId();
}

document.addEventListener("yt-navigate-start", reset);
window.addEventListener("pagehide", reset);

async function reply(
  request: Exclude<Request, { kind: "cancel" }>,
  signal: AbortSignal,
): Promise<Reply> {
  if (request.kind === "transcript-timing") {
    await transcriptPending;
    return {
      kind: "transcript-timing",
      rows: signal.aborted ? [] : transcriptRows,
    };
  }
  const current = metadata(request.videoId);
  if (request.kind === "tracks") {
    return {
      kind: "tracks",
      ready: current !== null,
      tracks: current?.tracks.map(({ url, ...track }) => track) ?? [],
      translations: current?.translations ?? [],
    };
  }
  const track = current?.tracks.find(
    (candidate) => candidate.id === request.trackId,
  );
  if (
    !track ||
    (request.translation &&
      (!track.translatable ||
        !current?.translations.some(
          (language) => language.language === request.translation,
        )))
  ) {
    return {
      kind: "caption",
      ok: false,
      error: "This caption track is unavailable.",
    };
  }
  try {
    const body = await loader.load({ ...request, track }, signal);
    return { kind: "caption", ok: true, body };
  } catch (error) {
    const knownError =
      error instanceof Error &&
      /^(This caption track|YouTube returned|YouTube rate limited)/.test(
        error.message,
      );
    return {
      kind: "caption",
      ok: false,
      error: knownError
        ? error.message
        : "Could not load captions from YouTube.",
    };
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== youtubeOrigin) return;
  const request = parseRequest(event.data);
  if (!request || activeVideoId() !== request.videoId) return;
  if (navigationId !== request.videoId) reset();
  if (request.kind === "cancel") {
    downloads.get(request.requestId)?.abort();
    downloads.delete(request.requestId);
    return;
  }
  const send = (result: Reply) => {
    const response: MessageResponse = {
      namespace,
      direction: "response",
      requestId: request.requestId,
      videoId: request.videoId,
      ...result,
    };
    window.postMessage(response, youtubeOrigin);
  };
  if (request.kind !== "caption") {
    const { signal } = navigation;
    void reply(request, signal).then((result) => {
      if (!signal.aborted && activeVideoId() === request.videoId) send(result);
    });
    return;
  }
  if (downloads.has(request.requestId)) return;
  if (downloads.size >= 4) {
    send({
      kind: "caption",
      ok: false,
      error: "Caption loading is busy. Try again.",
    });
    return;
  }
  const controller = new AbortController();
  const signal = AbortSignal.any([navigation.signal, controller.signal]);
  downloads.set(request.requestId, controller);
  void reply(request, signal)
    .then((result) => {
      if (!signal.aborted && activeVideoId() === request.videoId) send(result);
    })
    .finally(() => {
      if (downloads.get(request.requestId) === controller)
        downloads.delete(request.requestId);
    });
});
