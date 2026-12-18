export const youtubeOrigin = "https://www.youtube.com";
export const namespace = "youtube-dictation";
export const maxCaptionBytes = 4 * 1024 * 1024;
export const maxTranscriptRows = 10000;
export const isVideoId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{11}$/u.test(value);
export const isLanguage = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/iu.test(value);

export interface Track {
  id: string;
  language: string;
  label: string;
  kind: "manual" | "asr";
  translatable: boolean;
}

export interface Translation {
  language: string;
  label: string;
}

export interface TranscriptTiming {
  startMs: number;
  endMs: number;
}

export function isTranscriptTiming(value: unknown): value is TranscriptTiming {
  return (
    isRecord(value) &&
    typeof value.startMs === "number" &&
    Number.isSafeInteger(value.startMs) &&
    value.startMs >= 0 &&
    typeof value.endMs === "number" &&
    Number.isSafeInteger(value.endMs) &&
    value.endMs > value.startMs
  );
}

interface Envelope {
  namespace: typeof namespace;
  requestId: number;
  videoId: string;
}

export type Query =
  | { kind: "tracks" }
  | { kind: "transcript-timing" }
  | {
      kind: "caption";
      trackId: string;
      translation?: string;
      fallback: boolean;
    };

export type Request = Envelope &
  (Query | { kind: "cancel" }) & { direction: "request" };
export type Reply =
  | {
      kind: "tracks";
      ready: boolean;
      tracks: Track[];
      translations: Translation[];
    }
  | { kind: "transcript-timing"; rows: TranscriptTiming[] }
  | { kind: "caption"; ok: true; body: string }
  | { kind: "caption"; ok: false; error: string };

export type Response = Envelope & Reply & { direction: "response" };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

export function videoIdFrom(url: URL) {
  if (url.origin !== youtubeOrigin || url.pathname !== "/watch") return null;
  const id = url.searchParams.get("v");
  return isVideoId(id) ? id : null;
}

export function captionUrl(
  input: string,
  videoId: string,
  translation?: string,
): URL | null {
  try {
    const url = new URL(input, youtubeOrigin);
    if (
      url.origin !== youtubeOrigin ||
      url.pathname !== "/api/timedtext" ||
      url.username ||
      url.password ||
      url.searchParams.get("v") !== videoId
    )
      return null;
    url.hash = "";
    url.searchParams.set("fmt", "json3");
    if (translation) url.searchParams.set("tlang", translation);
    else url.searchParams.delete("tlang");
    return url;
  } catch {
    return null;
  }
}

function matchesEnvelope(
  value: Record<string, unknown>,
  direction: "request" | "response",
) {
  return (
    value.namespace === namespace &&
    value.direction === direction &&
    typeof value.requestId === "number" &&
    Number.isSafeInteger(value.requestId) &&
    value.requestId > 0 &&
    isVideoId(value.videoId)
  );
}

function boundedString(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= maximum
  );
}

export function parseRequest(value: unknown): Request | null {
  if (!isRecord(value) || !matchesEnvelope(value, "request")) return null;
  if (
    value.kind === "tracks" ||
    value.kind === "cancel" ||
    value.kind === "transcript-timing"
  )
    return value as unknown as Request;
  if (
    value.kind !== "caption" ||
    !boundedString(value.trackId, 200) ||
    typeof value.fallback !== "boolean" ||
    (value.translation !== undefined && !isLanguage(value.translation))
  )
    return null;
  return value as unknown as Request;
}

function isTrack(value: unknown): value is Track {
  return (
    isRecord(value) &&
    boundedString(value.id, 200) &&
    isLanguage(value.language) &&
    boundedString(value.label, 100) &&
    (value.kind === "asr" || value.kind === "manual") &&
    typeof value.translatable === "boolean"
  );
}

function isTranslation(value: unknown): value is Translation {
  return (
    isRecord(value) &&
    isLanguage(value.language) &&
    boundedString(value.label, 100)
  );
}

export function parseResponse(value: unknown): Response | null {
  if (!isRecord(value) || !matchesEnvelope(value, "response")) return null;
  if (
    value.kind === "transcript-timing" &&
    Array.isArray(value.rows) &&
    value.rows.length <= maxTranscriptRows &&
    value.rows.every(isTranscriptTiming)
  )
    return value as unknown as Response;
  if (
    value.kind === "tracks" &&
    typeof value.ready === "boolean" &&
    Array.isArray(value.tracks) &&
    value.tracks.length <= 200 &&
    value.tracks.every(isTrack) &&
    Array.isArray(value.translations) &&
    value.translations.length <= 250 &&
    value.translations.every(isTranslation)
  ) {
    return value as unknown as Response;
  }
  if (value.kind !== "caption") return null;
  if (
    value.ok === true
      ? boundedString(value.body, maxCaptionBytes)
      : value.ok === false && boundedString(value.error, 200)
  )
    return value as unknown as Response;
  return null;
}
