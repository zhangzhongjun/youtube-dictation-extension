import assert from "node:assert/strict";
import test from "node:test";
import {
  ObservedCaptions,
  refineTranscript,
} from "../src/core/observed-captions.ts";
import { parseTranscript } from "../src/youtube/transcript.ts";

const frame = (text: string, language = "en") => ({ text, language });

test("records a complete native row and grows rolling text without setting an early end", () => {
  const source = new ObservedCaptions();
  source.sample(frame("Already playing."), 420);
  source.sample(frame(""), 760);
  source.sample(frame("We made"), 1000);
  source.sample(frame("We made it."), 1400);
  source.sample(frame(""), 1750);
  assert.deepEqual(
    source.cues.map(({ startMs, endMs, text }) => [startMs, endMs, text]),
    [[1000, 1750, "We made it."]],
  );
  assert.equal(source.cues[0].endSource, "observed");
  assert(
    source.cues[0].words.every((word) => word.timingSource === "estimated"),
  );
});

test("keeps completed rows across a seek but discards the interrupted row and duplicates", () => {
  const source = new ObservedCaptions();
  source.sample(frame(""), 0);
  source.sample(frame("Keep this."), 400);
  source.sample(frame(""), 850);
  source.sample(frame("Discard this."), 1000);
  source.interrupt();
  source.sample(frame(""), 200);
  source.sample(frame("Keep this."), 405);
  source.sample(frame(""), 855);
  assert.deepEqual(
    source.cues.map((cue) => cue.text),
    ["Keep this."],
  );
});

test("does not turn an overlapping rolling window into a fresh practice cue", () => {
  const source = new ObservedCaptions();
  source.sample(frame(""), 0);
  source.sample(frame("they will come with us"), 350);
  source.sample(frame("come with us after lunch"), 1000);
  source.sample(frame(""), 1900);
  assert.equal(source.cues.length, 0);
});

test("uses matching observed split points and keeps the transcript's outer timestamps", () => {
  const original = parseTranscript(
    [{ startMs: 1000, text: "We made it. Let's go." }],
    "en",
    3200,
    [{ startMs: 1000, endMs: 3150 }],
  );
  const source = new ObservedCaptions();
  source.sample(frame(""), 900);
  source.sample(frame("We made it."), 1100);
  source.sample(frame("Let's go."), 2180);
  assert.deepEqual(refineTranscript(original, source.cues), original);
  source.sample(frame(""), 3120);
  const refined = refineTranscript(original, source.cues);
  assert.deepEqual(
    refined.map(({ startMs, endMs, text }) => [startMs, endMs, text]),
    [
      [1000, 2180, "We made it."],
      [2180, 3150, "Let's go."],
    ],
  );
  assert.equal(refined[0].endSource, "observed");
  assert.equal(refined[1].endSource, "caption");
  const different = [{ ...original[0], words: original[0].words.slice(1) }];
  assert.deepEqual(refineTranscript(different, source.cues), different);
});
