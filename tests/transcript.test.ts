import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { activeWord } from "../src/core/captions.ts";
import { parseTranscript, transcriptTime } from "../src/youtube/transcript.ts";
import { parseTranscriptTimings } from "../src/youtube/transcript-timing.ts";

test("reads only validated transcript timing ranges from the native panel response", () => {
  const fixture = readFileSync(
    new URL("./fixtures/transcript-panel.json", import.meta.url),
    "utf8",
  );
  assert.deepEqual(parseTranscriptTimings(fixture), [
    { startMs: 0, endMs: 2085 },
    { startMs: 2085, endMs: 3175 },
    { startMs: 3175, endMs: 3800 },
  ]);
  assert.deepEqual(
    parseTranscriptTimings(
      fixture.replace("PAmodern_transcript_view", "chapters"),
    ),
    [],
  );
  assert.deepEqual(parseTranscriptTimings("{"), []);
});

test("parses transcript minute and hour stamps, including directional marks", () => {
  assert.equal(transcriptTime(" 12:05 "), 725000);
  assert.equal(transcriptTime("\u200e1:02:03,40"), 3723400);
  assert.equal(transcriptTime("0:99"), null);
  assert.equal(transcriptTime("Chapter 01:02"), null);
});

test("turns transcript lines into stable cues without claiming word-level timing", () => {
  const cues = parseTranscript(
    [
      { startMs: 6400, text: "Next." },
      { startMs: 0, text: "Well, hello world!" },
      { startMs: 30000, text: "Last." },
    ],
    "en",
    30750,
  );
  assert.deepEqual(
    cues.map((cue) => [cue.text, cue.startMs, cue.endMs]),
    [
      ["Well, hello world!", 0, 6400],
      ["Next.", 6400, 14400],
      ["Last.", 30000, 30750],
    ],
  );
  assert(cues[0].words.every((word) => word.timingSource === "estimated"));
  assert.equal(activeWord(cues[0], 1000, 0.4), 0);
  assert.equal(activeWord(cues[0], 4600, 0.4), 2);
  assert.equal(activeWord(cues[0], 1000, 0.7), -1);
});

test("uses transcript panel end times without clamping to an earlier rounded start", () => {
  const lines = [
    { startMs: 0, roundedStart: true, text: "Previously on the show." },
    {
      startMs: 5000,
      roundedStart: true,
      text: "Our guest wants to be your next senator, and the rest of this announcement continues much longer than the eight-second default assumed by the original parser.",
    },
    { startMs: 16000, roundedStart: true, text: "Here are the headlines." },
  ];
  const result = parseTranscript(lines, "en", 20000, [
    { startMs: 0, endMs: 5472 },
    { startMs: 5000, endMs: 16349 },
    { startMs: 16000, endMs: 18018 },
  ]);
  assert.deepEqual(
    result.map((cue) => [cue.startMs, cue.endMs, cue.endSource]),
    [
      [0, 5472, "caption"],
      [5472, 16349, "caption"],
      [16349, 18018, "caption"],
    ],
  );
  assert.equal(result[1].text, lines[1].text);
  assert(result[1].words.every((word) => word.timingSource === "estimated"));
  assert.equal(parseTranscript(lines, "en", 20000)[1].endMs, 16000);
});

test("matches rounded panel labels to exact millisecond ranges without cutting off the cue tail", () => {
  const cues = parseTranscript(
    [
      { startMs: 0, roundedStart: true, text: "Previously on the show." },
      {
        startMs: 5000,
        roundedStart: true,
        text: "The first part of this announcement is followed by a much longer stretch of speech about the show, which concludes when he says he was in the same room with him.",
      },
      { startMs: 16000, roundedStart: true, text: "Here are the headlines." },
      { startMs: 20000, roundedStart: true, text: "[APPLAUSE]" },
    ],
    "en",
    24000,
    [
      { startMs: 0, endMs: 5472 },
      { startMs: 5472, endMs: 16349 },
      { startMs: 16349, endMs: 18018 },
      // A timing row can have no corresponding text in the panel.
      { startMs: 18018, endMs: 20520 },
      { startMs: 20520, endMs: 22522 },
    ],
  );
  assert.deepEqual(
    cues.map((cue) => [cue.startMs, cue.endMs, cue.startSource, cue.endSource]),
    [
      [0, 5472, "caption", "caption"],
      [5472, 16349, "caption", "caption"],
      [16349, 18018, "caption", "caption"],
      [20520, 22522, "caption", "caption"],
    ],
  );
  assert.equal(cues[1].words.at(-1)?.endMs, 16349);
  assert.equal(cues[1].words.at(-1)?.timingSource, "estimated");
});

test("does not assign an ambiguous timing to a rounded transcript label", () => {
  const lines = [
    { startMs: 5000, roundedStart: true, text: "Hello." },
    { startMs: 6000, roundedStart: true, text: "Goodbye." },
  ];
  const cues = parseTranscript(lines, "en", 9000, [
    { startMs: 5000, endMs: 5610 },
    { startMs: 5610, endMs: 6000 },
  ]);
  assert.equal(cues[0].startSource, "estimated");
  assert.equal(cues[0].endMs, 6000);
  assert.equal(cues[0].endSource, "estimated");

  // A genuinely precise DOM timestamp can still select its exact range.
  const precise = parseTranscript(
    [{ ...lines[0], roundedStart: false }, lines[1]],
    "en",
    9000,
    [
      { startMs: 5000, endMs: 5610 },
      { startMs: 5610, endMs: 6000 },
    ],
  );
  assert.equal(precise[0].endMs, 5610);
  assert.equal(precise[0].endSource, "caption");
});
