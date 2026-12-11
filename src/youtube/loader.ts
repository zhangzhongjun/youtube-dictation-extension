import { captionUrl, isRecord, maxCaptionBytes } from "./protocol.ts";
import type { PageTrack } from "./tracks.ts";

interface LoadOptions {
  videoId: string;
  track: PageTrack;
  translation?: string;
  fallback: boolean;
}

type Download = (
  url: URL,
  signal: AbortSignal,
) => Promise<{ status: number; body: string }>;
type Capture = (
  options: LoadOptions,
  signal: AbortSignal,
) => Promise<URL | null>;

function hasCaptionText(body: string) {
  if (!body.trim() || body.length > maxCaptionBytes) return false;
  try {
    const value: unknown = JSON.parse(body);
    return (
      isRecord(value) &&
      Array.isArray(value.events) &&
      value.events.some(
        (event) =>
          isRecord(event) &&
          typeof event.tStartMs === "number" &&
          Number.isFinite(event.tStartMs) &&
          event.tStartMs >= 0 &&
          Array.isArray(event.segs) &&
          event.segs.some(
            (segment) =>
              isRecord(segment) &&
              typeof segment.utf8 === "string" &&
              !!segment.utf8.replace(/[\u200b\ufeff]/g, "").trim(),
          ),
      )
    );
  } catch {
    return false;
  }
}

export class CaptionLoader {
  readonly #download: Download;
  readonly #capture: Capture;

  constructor(download: Download, capture: Capture) {
    this.#download = download;
    this.#capture = capture;
  }

  async load(options: LoadOptions, signal: AbortSignal) {
    const { track, videoId, translation, fallback } = options;
    const direct = captionUrl(track.url.href, videoId, translation);
    if (!direct) throw new Error("This caption track is unavailable.");
    const load = async (url: URL) => {
      signal.throwIfAborted();
      const result = await this.#download(url, signal);
      signal.throwIfAborted();
      if (result.status === 429)
        throw new Error("YouTube rate limited captions. Try again shortly.");
      if (result.status < 200 || result.status >= 300) {
        throw new Error(`YouTube returned HTTP ${result.status} for captions.`);
      }
      return hasCaptionText(result.body) ? result.body : null;
    };

    const body = await load(direct);
    if (body !== null) return body;

    if (fallback) {
      const observed = await this.#capture(options, signal);
      signal.throwIfAborted();
      const retry = observed && captionUrl(observed.href, videoId, translation);
      if (retry) {
        const recovered = await load(retry);
        if (recovered !== null) return recovered;
      }
    }
    throw new Error(
      "YouTube returned empty captions. Play the video and retry.",
    );
  }
}
