import {
  captionUrl,
  isLanguage,
  isRecord,
  maxCaptionBytes,
  videoIdFrom,
  youtubeOrigin,
} from "./protocol.ts";
import { readPlayerResponse } from "./tracks.ts";
import type { PageTrack } from "./tracks.ts";

interface Player extends HTMLElement {
  getPlayerResponse?: () => unknown;
  getOption?: (module: "captions", key: "track") => unknown;
  setOption?: (module: "captions", key: "track", value: object) => void;
  loadModule?: (module: "captions") => void;
  unloadModule?: (module: "captions") => void;
}

const captionPreferences = [
  "yt-player-caption-sticky-language",
  "yt-player-caption-persistence",
];
const player = () => document.querySelector<Player>("#movie_player");
export const activeVideoId = () => videoIdFrom(new URL(location.href));

export function metadata(videoId: string) {
  try {
    const current = readPlayerResponse(
      player()?.getPlayerResponse?.(),
      videoId,
    );
    if (current?.tracks.length) return current;
    return (
      readPlayerResponse(
        (window as Window & { ytInitialPlayerResponse?: unknown })
          .ytInitialPlayerResponse,
        videoId,
      ) ?? current
    );
  } catch {
    return null;
  }
}

function trackMatches(url: URL, track: PageTrack) {
  return (
    url.searchParams.get("lang")?.toLowerCase() ===
      track.language.toLowerCase() &&
    (url.searchParams.get("kind") === "asr") === (track.kind === "asr") &&
    url.searchParams.get("name") === track.url.searchParams.get("name")
  );
}

function preferenceSnapshot() {
  try {
    return captionPreferences.map((key) => ({
      key,
      value: localStorage.getItem(key),
    }));
  } catch {
    return [];
  }
}

export function watchNativeCaptionRequests(
  nativeFetch: typeof fetch,
  observeFetch: (url: string, response: Promise<Response>) => void,
) {
  const seen = new Map<string, { url: URL; observedAt: number }>();
  const listeners = new Set<(url: URL) => void>();
  const observe = (raw: string) => {
    if (!raw.includes("/api/timedtext")) return;
    const id = activeVideoId();
    if (!id) return;
    const target = new URL(raw, youtubeOrigin).searchParams.get("tlang");
    if (target !== null && !isLanguage(target)) return;
    const url = captionUrl(raw, id, target ?? undefined);
    if (!url) return;
    const key = [
      id,
      url.searchParams.get("lang"),
      url.searchParams.get("kind"),
      url.searchParams.get("name"),
      target,
    ].join("|");
    seen.delete(key);
    seen.set(key, { url, observedAt: Date.now() });
    if (seen.size > 16) {
      const oldest = seen.keys().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    listeners.forEach((callback) => callback(url));
  };

  window.fetch = function (input, init) {
    const pending = nativeFetch.call(window, input, init);
    try {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      observe(url);
      observeFetch(url, pending);
    } catch {
      // Passive observation must preserve the page's fetch behavior.
    }
    return pending;
  };
  const open = XMLHttpRequest.prototype.open;
  // The player uses XHR in some builds and fetch in others.
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    ...args: [
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ]
  ) {
    try {
      observe(String(args[1]));
    } catch {
      // Leave XHR request handling to the browser.
    }
    return Reflect.apply(open, this, args);
  };

  let serial = Promise.resolve();
  function capture(
    {
      videoId,
      track,
      translation,
    }: { videoId: string; track: PageTrack; translation?: string },
    signal: AbortSignal,
  ) {
    const accept = (url: URL) =>
      url.searchParams.get("v") === videoId && trackMatches(url, track);
    const recent = (target: string | null) => {
      const direct = captionUrl(track.url.href, videoId, target ?? undefined);
      return [...seen.values()]
        .reverse()
        .find(
          ({ url, observedAt }) =>
            Date.now() - observedAt < 20000 &&
            accept(url) &&
            url.searchParams.get("tlang") === target &&
            url.href !== direct?.href,
        );
    };
    const observed = recent(translation ?? null);
    if (observed) {
      // A retry with an empty native URL should run a fresh player probe.
      for (const [key, value] of seen) if (value === observed) seen.delete(key);
      return Promise.resolve(observed.url);
    }

    // A successful fallback uses a URL produced by the ordinary player CC path.
    // Serialize temporary selections so each probe can restore the original track.
    const result = serial.then(() => {
      signal.throwIfAborted();
      if (activeVideoId() !== videoId) return null;
      let baseFallback = translation ? (recent(null)?.url ?? null) : null;
      const current = player();
      if (
        !current?.getOption ||
        !current.setOption ||
        current.classList.contains("ad-showing") ||
        current.classList.contains("ad-interrupting")
      )
        return baseFallback;
      return new Promise<URL | null>((resolve) => {
        const savedTrack = current.getOption?.("captions", "track");
        const preferences = preferenceSnapshot();
        const captureTrack = {
          languageCode: track.language,
          ...(track.kind === "asr" ? { kind: "asr" } : {}),
          ...(track.url.searchParams.has("name")
            ? { name: track.url.searchParams.get("name") }
            : {}),
          ...(translation
            ? { translationLanguage: { languageCode: translation } }
            : {}),
        };
        let result: URL | null = null;
        let done = false;
        const restore = () => {
          if (done) return;
          done = true;
          listeners.delete(read);
          signal.removeEventListener("abort", restore);
          clearTimeout(deadline);
          try {
            if (
              current.isConnected &&
              player() === current &&
              activeVideoId() === videoId
            ) {
              if (
                isRecord(savedTrack) &&
                typeof savedTrack.languageCode === "string"
              ) {
                current.setOption?.("captions", "track", savedTrack);
              } else if (current.unloadModule) {
                current.unloadModule("captions");
              } else {
                current.setOption?.("captions", "track", {});
              }
              for (const { key, value } of preferences) {
                if (localStorage.getItem(key) === value) continue;
                if (value === null) localStorage.removeItem(key);
                else localStorage.setItem(key, value);
              }
            }
          } catch {
            // Private player APIs and storage can disappear on navigation.
          }
          resolve(result ?? baseFallback);
        };
        const read = (url: URL) => {
          if (!accept(url)) return;
          const target = url.searchParams.get("tlang");
          // Some player builds only request the source track after selection.
          // Wait for the translated URL and keep the source URL for the retry.
          if (translation && target === null) baseFallback = url;
          if (target === (translation ?? null)) {
            result = url;
            // Give setOption time to return before restoring a synchronous XHR selection.
            queueMicrotask(restore);
          }
        };
        const deadline = window.setTimeout(restore, 3000);
        listeners.add(read);
        signal.addEventListener("abort", restore, { once: true });
        try {
          current.loadModule?.("captions");
          current.setOption?.("captions", "track", captureTrack);
        } catch {
          restore();
        }
      });
    });
    serial = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  return capture;
}

export async function downloadCaption(
  nativeFetch: typeof fetch,
  url: URL,
  signal: AbortSignal,
) {
  const response = await nativeFetch.call(window, url.href, {
    credentials: "same-origin",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
  });
  return { status: response.status, body: await readCaptionBody(response) };
}

export async function readCaptionBody(response: Response) {
  if (!response.ok || !response.body) return "";
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  const chunks: string[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxCaptionBytes) {
        await reader.cancel();
        throw new Error("This caption track is too large.");
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    return chunks.join("") + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
