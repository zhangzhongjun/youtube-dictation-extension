import test from "node:test";
import assert from "node:assert/strict";
import {
  captionUrl,
  parseRequest,
  parseResponse,
  videoIdFrom,
  youtubeOrigin,
} from "../src/youtube/protocol.ts";
import { chooseSource, readPlayerResponse } from "../src/youtube/tracks.ts";
import { CaptionLoader } from "../src/youtube/loader.ts";

const videoId = "Fixt0000001";
const validUrl = youtubeOrigin + "/api/timedtext?v=" + videoId + "&lang=en";
const request = {
  namespace: "youtube-dictation",
  direction: "request",
  requestId: 1,
  videoId,
  kind: "caption",
  trackId: "en:manual",
  fallback: true,
};

test("validates bridge envelopes and restricts timed-text URLs to the active video", () => {
  assert.equal(parseRequest(request)?.kind, "caption");
  assert.equal(parseRequest({ ...request, requestId: -1 }), null);
  const transcript = {
    ...request,
    kind: "transcript-timing",
    direction: "response",
  };
  assert.equal(
    parseResponse({ ...transcript, rows: [{ startMs: 5000, endMs: 16349 }] })
      ?.kind,
    "transcript-timing",
  );
  assert.equal(
    parseResponse({ ...transcript, rows: [{ startMs: 5000, endMs: 4999 }] }),
    null,
  );
  assert.equal(parseRequest({ ...request, translation: "en&v=other" }), null);
  assert.equal(
    parseResponse({ ...request, direction: "response", ok: true, body: "{}" })
      ?.kind,
    "caption",
  );
  assert.equal(
    captionUrl(validUrl, videoId, "zh-Hans")?.searchParams.get("tlang"),
    "zh-Hans",
  );
  assert.equal(
    captionUrl(validUrl.replace("youtube.com", "example.com"), videoId),
    null,
  );
  assert.equal(captionUrl(validUrl, "Fixt0000002"), null);
  assert.equal(
    videoIdFrom(new URL(youtubeOrigin + "/shorts/" + videoId)),
    null,
  );
});

test("ignores stale metadata and prefers manual English with translated options", () => {
  const response = {
    videoDetails: { videoId },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          { languageCode: "en", kind: "asr", baseUrl: validUrl + "&kind=asr" },
          {
            languageCode: "en",
            name: { simpleText: "English" },
            baseUrl: validUrl,
            isTranslatable: true,
          },
          {
            languageCode: "es",
            name: { runs: [{ text: "Spanish" }] },
            baseUrl: validUrl.replace("lang=en", "lang=es"),
          },
        ],
        translationLanguages: [
          { languageCode: "zh-Hans", languageName: { simpleText: "Chinese" } },
        ],
      },
    },
  };
  assert.equal(readPlayerResponse(response, "Fixt0000002"), null);
  const result = readPlayerResponse(response, videoId)!;
  assert.equal(chooseSource(result.tracks)?.kind, "manual");
  assert.equal(chooseSource(result.tracks, "es")?.language, "es");
  assert.equal(result.translations[0].language, "zh-Hans");
});

test("falls back on empty success and preserves the native request URL", async () => {
  const requested: string[] = [];
  const body = JSON.stringify({
    events: [{ tStartMs: 0, segs: [{ utf8: "Hello" }] }],
  });
  const loader = new CaptionLoader(
    async (url) => {
      requested.push(url.toString());
      return { status: 200, body: url.searchParams.has("client") ? body : "" };
    },
    async () => new URL(validUrl + "&client=player"),
  );
  const track = {
    id: "en:manual",
    language: "en",
    label: "English",
    kind: "manual",
    translatable: true,
    url: new URL(validUrl),
  } as const;
  assert.equal(
    await loader.load(
      { videoId, track, fallback: true },
      new AbortController().signal,
    ),
    body,
  );
  assert.equal(requested.length, 2);
  assert.match(requested[1], /client=player/);
  assert.match(requested[1], /fmt=json3/);
});

test("reports rate limiting and ignores a stale response after cancellation", async () => {
  const track = {
    id: "en:manual",
    language: "en",
    label: "English",
    kind: "manual",
    translatable: false,
    url: new URL(validUrl),
  } as const;
  let captures = 0;
  const options = { videoId, track, fallback: true };
  const abort = new AbortController();
  const loader = new CaptionLoader(
    async () => ({ status: 429, body: "" }),
    async () => {
      captures++;
      return null;
    },
  );
  await assert.rejects(loader.load(options, abort.signal), /rate limit/i);
  assert.equal(captures, 0);
  const stale = new CaptionLoader(
    async () => {
      abort.abort();
      return {
        status: 200,
        body: '{"events":[{"tStartMs":0,"segs":[{"utf8":"Hello"}]}]}',
      };
    },
    async () => null,
  );
  await assert.rejects(stale.load(options, abort.signal), {
    name: "AbortError",
  });
});
