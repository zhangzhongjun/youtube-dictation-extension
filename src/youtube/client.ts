import { namespace, parseResponse, youtubeOrigin } from "./protocol.ts";
import type { Query, Reply, Request } from "./protocol.ts";

let nextRequest = 0;

export function queryPage(
  videoId: string,
  query: Extract<Query, { kind: "tracks" }>,
  signal: AbortSignal,
): Promise<Extract<Reply, { kind: "tracks" }>>;
export function queryPage(
  videoId: string,
  query: Extract<Query, { kind: "transcript-timing" }>,
  signal: AbortSignal,
): Promise<Extract<Reply, { kind: "transcript-timing" }>>;
export function queryPage(
  videoId: string,
  query: Extract<Query, { kind: "caption" }>,
  signal: AbortSignal,
): Promise<Extract<Reply, { kind: "caption" }>>;
export function queryPage(videoId: string, query: Query, signal: AbortSignal) {
  return new Promise<Reply>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const request: Request = {
      namespace,
      direction: "request",
      requestId: ++nextRequest,
      videoId,
      ...query,
    };
    const clean = () => {
      window.removeEventListener("message", read);
      signal.removeEventListener("abort", abort);
      clearTimeout(timeout);
    };
    const cancel = () => {
      clean();
      if (query.kind === "caption") {
        window.postMessage({ ...request, kind: "cancel" }, youtubeOrigin);
      }
    };
    const abort = () => {
      cancel();
      reject(signal.reason);
    };
    const read = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== youtubeOrigin) return;
      const response = parseResponse(event.data);
      if (
        !response ||
        response.kind !== query.kind ||
        response.videoId !== videoId ||
        response.requestId !== request.requestId
      )
        return;
      clean();
      resolve(response);
    };
    const timeout = window.setTimeout(
      () => {
        cancel();
        reject(new Error("YouTube did not respond. Retry captions."));
      },
      query.kind === "caption" ? 16500 : 2000,
    );
    signal.addEventListener("abort", abort, { once: true });
    window.addEventListener("message", read);
    window.postMessage(request, youtubeOrigin);
  });
}

export async function discoverTracks(videoId: string, signal: AbortSignal) {
  // When a watch page is opened by SPA navigation, its player response often arrives later.
  for (let attempt = 0; attempt < 16; attempt++) {
    const response = await queryPage(videoId, { kind: "tracks" }, signal);
    if (response.tracks.length || (response.ready && attempt >= 5))
      return response;
    await new Promise((resolve) => setTimeout(resolve, 350));
    signal.throwIfAborted();
  }
  throw new Error("The YouTube player is still loading. Retry captions.");
}
