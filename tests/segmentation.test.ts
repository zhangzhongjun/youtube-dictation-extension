import assert from "node:assert/strict";
import test from "node:test";
import {
  activeCue,
  alignWordTimings,
  parseCaptions,
} from "../src/core/captions.ts";
import { segmentEnglishCues } from "../src/core/segmentation.ts";
import { parseTranscript } from "../src/youtube/transcript.ts";

const event = (
  tStartMs: number,
  dDurationMs: number,
  ...words: [string, number?][]
) => ({
  tStartMs,
  dDurationMs,
  segs: words.map(([utf8, tOffsetMs]) => ({ utf8, tOffsetMs })),
});

const track = (kind: "manual" | "asr", ...events: ReturnType<typeof event>[]) =>
  parseCaptions(JSON.stringify({ events }), "en", kind);
const bounds = (cues: ReturnType<typeof track>) =>
  cues.map(({ text, startMs, endMs }) => [text, startMs, endMs]);

test("joins an unfinished automatic phrase across consecutive caption events", () => {
  const cues = track(
    "asr",
    event(0, 600, ["I", 0], [" think", 140], [" we", 360]),
    event(600, 1100, ["should"], [" head", 220], [" home.", 465]),
  );
  const result = segmentEnglishCues(cues);
  assert.deepEqual(bounds(result), [["I think we should head home.", 0, 1700]]);
  assert.deepEqual(
    result[0].words.map((word) => word.startMs),
    [0, 140, 360, 600, 820, 1065],
  );
  assert.equal(cues.length, 2);
  assert.equal(result[0].words[3].timingSource, "estimated");
});

test("retains late word anchors when JSON3 omits the caption duration", () => {
  const cues = parseCaptions(
    JSON.stringify({ events: [event(100, 0, ["Keep", 0], [" going.", 2800])] }),
    "en",
    "asr",
  );
  assert.equal(cues[0].words[1].startMs, 2900);
  assert.equal(cues[0].words[1].timingSource, "native-word");
  assert(cues[0].endMs > 2900);
  assert.equal(cues[0].endSource, "estimated");
});

test("uses a real pause to split one ASR event without displaying during the gap", () => {
  const source = (next: number) =>
    track(
      "asr",
      event(
        0,
        2800,
        ["We", 0],
        [" made", 110],
        [" it.", 400],
        [" Let's", next],
        [" go.", next + 240],
      ),
    );
  assert.equal(segmentEnglishCues(source(1450)).length, 1);
  const result = segmentEnglishCues(source(1800));
  assert.deepEqual(bounds(result), [
    ["We made it.", 0, 1050],
    ["Let's go.", 1800, 2800],
  ]);
  assert.equal(result[0].endSource, "estimated");
  assert.equal(result[1].startSource, "native-word");
  assert.equal(result[1].words[0].from, 0);
  assert.equal(result[1].words[0].startMs, 1800);
  assert.equal(activeCue(result, 1400), -1);
  assert.equal(activeCue(result, 1800), 1);
});

test("starts a separate cue at an explicit speaker change and preserves the marker", () => {
  const result = segmentEnglishCues(
    track(
      "asr",
      event(
        0,
        1700,
        ["Maybe", 0],
        [" later", 300],
        ["\n>> Tell", 700],
        [" me", 820],
        [" now.", 1000],
      ),
    ),
  );
  assert.deepEqual(bounds(result), [
    ["Maybe later", 0, 700],
    [">> Tell me now.", 700, 1700],
  ]);
  assert.equal(result[1].words[0].from, 3);
});

test("splits long manual cues at a phrase boundary using aligned speech starts when available", () => {
  const line =
    "We went to the store to buy some fresh fruit, but they had already closed for the evening.";
  const manual = track("manual", event(0, 10200, [line]));
  const automatic = track(
    "asr",
    event(
      0,
      10200,
      ...line
        .toLowerCase()
        .split(" ")
        .map((word, index): [string, number] => [
          index ? " " + word : word,
          index < 10 ? index * 370 : 5900 + (index - 10) * 450,
        ]),
    ),
  );
  const aligned = segmentEnglishCues(alignWordTimings(manual, automatic));
  assert.deepEqual(bounds(aligned), [
    ["We went to the store to buy some fresh fruit,", 0, 5900],
    ["but they had already closed for the evening.", 5900, 10200],
  ]);
  assert.equal(aligned[1].startSource, "aligned-auto-track");
  const estimated = segmentEnglishCues(manual);
  assert.equal(estimated.length, 2);
  assert.equal(estimated[0].endSource, "estimated");
  assert.equal(estimated[1].startSource, "estimated");
  assert.equal(estimated[0].endMs, estimated[1].startMs);
  assert.equal(estimated[0].text + " " + estimated[1].text, line);
});

test("keeps transcript rows intact when there are no word timestamps to support a new pause", () => {
  const cues = parseTranscript(
    [
      {
        startMs: 0,
        text: "We went to the store to buy some fresh fruit, but they had already closed for the evening.",
      },
      { startMs: 9000, text: "Try again." },
    ],
    "en",
    10000,
  );
  const result = segmentEnglishCues(cues);
  assert.deepEqual(result, cues);
  assert.equal(result[0].endSource, "estimated");
});
