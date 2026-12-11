import assert from "node:assert/strict";
import test from "node:test";
import { parseCaptions } from "../src/core/captions.ts";
import { segmentationLog } from "../src/core/segmentation-log.ts";
import { segmentEnglishCues } from "../src/core/segmentation.ts";

test("captures the split and its input, and compares the planned and actual pause", () => {
  const sourceCues = parseCaptions(
    JSON.stringify({
      events: [
        {
          tStartMs: 150,
          dDurationMs: 2700,
          segs: [
            { utf8: "We", tOffsetMs: 0 },
            { utf8: " made", tOffsetMs: 130 },
            { utf8: " it.", tOffsetMs: 300 },
            { utf8: " Let's", tOffsetMs: 1690 },
            { utf8: " go.", tOffsetMs: 2030 },
          ],
        },
      ],
    }),
    "en",
    "asr",
  );
  const cues = segmentEnglishCues(sourceCues);
  const report = segmentationLog({
    videoUrl: "https://www.youtube.com/watch?v=Fixt0000001",
    extensionVersion: "0.1.1",
    sourceCues,
    cues,
    index: 0,
    offsetMs: 125,
    phase: "input",
    mediaTimeMs: 1242.2,
    paused: true,
    playbackRate: 0.75,
    pause: { reason: "cue-boundary", mediaTimeMs: 1242.2, playbackRate: 0.75 },
  });

  assert.equal(report.schemaVersion, 1);
  assert.equal(report.currentCue.text, "We made it.");
  assert.equal(report.currentCue.endSource, "estimated");
  assert.equal(report.nextCue?.text, "Let's go.");
  assert.equal(report.previousCue, null);
  assert.equal(report.sourceCues[0].text, "We made it. Let's go.");
  assert.equal(report.sourceCues[0].words[3].startMs, 1840);
  assert.equal(report.playback.expectedPauseMs, 1225);
  assert.deepEqual(report.playback.pause, {
    reason: "cue-boundary",
    mediaTimeMs: 1242,
    playbackRate: 0.75,
    deltaFromExpectedMs: 17,
  });
});

test("bounds the caption excerpt and reports no pause before one occurs", () => {
  const text = "word ".repeat(450).trim();
  const cues = parseCaptions(
    JSON.stringify({
      events: Array.from({ length: 20 }, (_, index) => ({
        tStartMs: index * 1000,
        dDurationMs: 900,
        segs: [{ utf8: index === 10 ? text : `Line ${index}` }],
      })),
    }),
    "en",
    "transcript",
  );
  const report = segmentationLog({
    videoUrl: "https://www.youtube.com/watch?v=Fixt0000001",
    extensionVersion: "0.1.1",
    sourceCues: cues,
    cues,
    index: 10,
    offsetMs: 0,
    phase: "playing",
    mediaTimeMs: 10_200,
    paused: false,
    playbackRate: 1,
    pause: null,
  });

  assert.equal(report.playback.pause, null);
  assert.equal(report.currentCue.textTruncated, true);
  assert.equal(report.sourceCues[2].words.length, 100);
  assert.equal(report.sourceCues[2].omittedWords, 350);
  assert.equal(report.sourceCues[2].words.at(-1)?.from, text.length - 4);
  assert.deepEqual(
    report.sourceCues.map((cue) => cue.startMs),
    [8000, 9000, 10000, 11000, 12000],
  );
});
