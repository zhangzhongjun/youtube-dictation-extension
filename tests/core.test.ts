import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  activeCue,
  activeWord,
  alignWordTimings,
  parseCaptions,
  translationAt,
} from "../src/core/captions.ts";
import {
  compareAnswer,
  matchingPrefixWords,
  normalize,
} from "../src/core/answers.ts";
import { practice } from "../src/core/practice.ts";
import { defaults, validatedSettings } from "../src/core/preferences.ts";
import { matchTyping } from "../src/core/typing.ts";

test("validates unique practice shortcuts and preserves defaults for older settings", () => {
  assert.deepEqual(defaults.shortcuts, {
    previous: "P",
    next: "N",
    replay: "R",
    skip: "S",
  });
  assert.equal(validatedSettings({ typingSounds: false }).shortcuts, undefined);
  const shortcuts = { previous: "Y", next: "J", replay: "G", skip: "K" };
  assert.deepEqual(validatedSettings({ shortcuts }).shortcuts, shortcuts);
  assert.equal(
    validatedSettings({ shortcuts: { ...shortcuts, skip: "J" } }).shortcuts,
    undefined,
  );
  assert.equal(
    validatedSettings({ shortcuts: { ...shortcuts, skip: "D" } }).shortcuts,
    undefined,
  );
  assert.equal(
    validatedSettings({ shortcuts: { previous: "Y" } }).shortcuts,
    undefined,
  );
});

const fixture = readFileSync(
  new URL("./fixtures/timedtext.json", import.meta.url),
  "utf8",
);
const captions = parseCaptions(fixture, "en", "asr");

test("parses native offsets, rolls forward one line, and retains punctuation", () => {
  assert.deepEqual(
    captions.map((cue) => cue.text),
    ["Well, hello world!", "Try again."],
  );
  assert.deepEqual(
    captions[0].words.map((word) => [word.startMs, word.timingSource]),
    [
      [1000, "native-word"],
      [1300, "native-word"],
      [1700, "native-word"],
    ],
  );
  assert.equal(captions[0].endMs, 2300);
});

test("looks up exclusive cue/word ends, gaps, offsets and confidence", () => {
  assert.equal(activeCue(captions, 2300), -1);
  assert.equal(activeCue(captions, 2500), 1);
  assert.equal(activeCue(captions, 2450, -50), 1);
  assert.equal(activeWord(captions[0], 1299, 0.7), 0);
  assert.equal(activeWord(captions[0], 1300, 0.7), 1);
  assert.equal(activeWord(captions[1], 2600, 0.7), -1);
  assert.equal(activeWord(captions[1], 2600, 0.4), 0);
});

test("uses same-language automatic timing while preserving manual spelling and punctuation", () => {
  const manual = parseCaptions(
    JSON.stringify({
      events: [
        {
          tStartMs: 950,
          dDurationMs: 1400,
          segs: [{ utf8: "Well, Hello world." }],
        },
      ],
    }),
    "en-US",
    "manual",
  );
  const [cue] = alignWordTimings(manual, captions);
  assert.equal(cue.text, "Well, Hello world.");
  assert.deepEqual(
    cue.words.map((word) => word.startMs),
    [1000, 1300, 1700],
  );
  assert.equal(cue.words[1].timingSource, "aligned-auto-track");
  assert.equal(activeWord(cue, 999, 0.7), -1);
});

test("combines overlapping translations and deduplicates repeated text", () => {
  const track = parseCaptions(
    JSON.stringify({
      events: [
        { tStartMs: 1000, dDurationMs: 500, segs: [{ utf8: "你好" }] },
        { tStartMs: 1500, dDurationMs: 500, segs: [{ utf8: "世界" }] },
      ],
    }),
    "zh-Hans",
    "translated",
  );
  assert.equal(translationAt(track, captions[0]), "你好 世界");
  assert.equal(translationAt(track, captions[1]), "");
});

test("normalizes Unicode and distinguishes relaxed, standard, and strict", () => {
  assert.deepEqual(
    normalize("  CAFE\u0301, it’s 2026. ", "standard").map((t) => t.key),
    ["café", "it's", "2026"],
  );
  assert.equal(
    compareAnswer("I don't know.", "i dont know", "relaxed").passed,
    true,
  );
  assert.equal(
    compareAnswer("I don't know.", "i dont know", "standard").passed,
    false,
  );
  assert.equal(
    compareAnswer("I don't know.", "i don't know", "strict").passed,
    false,
  );
  assert.equal(
    compareAnswer("I don't know.", "I don't know.", "strict").passed,
    true,
  );
});

test("confirms only the typed opening words using the selected normalization", () => {
  assert.equal(
    matchingPrefixWords("Hello, world!", "HELLO wor", "standard"),
    1,
  );
  assert.equal(matchingPrefixWords("Go go home", "Go home", "standard"), 1);
  assert.equal(matchingPrefixWords("Don't stop", "dont", "relaxed"), 1);
  assert.equal(matchingPrefixWords("Don't stop", "dont", "standard"), 0);
  assert.equal(matchingPrefixWords("Hello!", "Hello", "strict"), 0);
  assert.equal(matchingPrefixWords("Go", "Go ".repeat(257), "standard"), 0);
});

test("reports deterministic missing, extra, replace and correct operations", () => {
  assert.deepEqual(
    compareAnswer("go go home", "go home now", "strict").operations.map(
      (op) => op.type,
    ),
    ["missing", "correct", "correct", "extra"],
  );
  assert.equal(
    compareAnswer("Go home", "Go away", "standard").operations[1].type,
    "replace",
  );
  assert.equal(compareAnswer("Go home", "", "standard").passed, false);
  assert.equal(compareAnswer("", "", "standard").passed, false);
  assert.equal(compareAnswer("go", "go ".repeat(257), "strict").limited, true);
});

test("practice preserves typing on replay, ignores stale completion, and ends without wrapping", () => {
  const start = practice(
    { phase: "off", revision: 0 },
    { type: "start", index: 0, mode: "dictation" },
    2,
  );
  const waiting = practice(
    start,
    { type: "paused", revision: start.revision },
    2,
  );
  const typed = practice(waiting, { type: "edit", text: "hello" }, 2);
  const replay = practice(typed, { type: "replay" }, 2);
  assert.equal(replay.phase === "playing" && replay.draft, "hello");
  assert.equal(
    practice(replay, { type: "paused", revision: start.revision }, 2),
    replay,
  );
  const revealed = practice(replay, { type: "reveal" }, 2);
  const next = practice(revealed, { type: "next" }, 2);
  assert.equal(next.phase === "playing" && next.index, 1);
  const input = practice(next, { type: "paused", revision: next.revision }, 2);
  const passed = practice(
    input,
    {
      type: "submit",
      score: compareAnswer("Try again.", "Try again", "standard"),
    },
    2,
  );
  assert.equal(passed.phase, "passed");
  assert.equal(practice(passed, { type: "next" }, 2).phase, "complete");
});

test("dictation retries blocked playback and ignores callbacks from an exited exercise", () => {
  const startEvent = { type: "start", index: 0, mode: "dictation" } as const;
  const started = practice({ phase: "off", revision: 0 }, startEvent, 1);
  const blocked = practice(
    started,
    { type: "blocked", revision: started.revision },
    1,
  );
  assert.equal(blocked.phase, "blocked");

  const replay = practice(blocked, { type: "replay" }, 1);
  assert.equal(replay.phase, "playing");
  const exited = practice(replay, { type: "stop" }, 1);
  assert.equal(exited.phase, "off");

  const restarted = practice(exited, startEvent, 1);
  for (const type of ["paused", "blocked"] as const) {
    assert.equal(
      practice(restarted, { type, revision: replay.revision }, 1),
      restarted,
    );
  }
  const waiting = practice(
    restarted,
    { type: "paused", revision: restarted.revision },
    1,
  );
  assert.equal(waiting.phase, "input");
});

test("typing matches graphemes in order while keeping original caption offsets", () => {
  const line = "“Cafe\u0301, 42!”";
  assert.deepEqual(matchTyping(line, "CAFÉ"), {
    available: true,
    prefix: "“CAFÉ, ",
    prefixOffsets: [{ from: line.indexOf(","), delta: -1 }],
    incorrect: "",
    matchedEnd: line.indexOf("4"),
    nextEnd: line.indexOf("2"),
    error: false,
    complete: false,
  });
  assert.equal(matchTyping(line, "café, 42").complete, true);
  assert.equal(matchTyping(line, "cap").incorrect, "p");
  assert.equal(matchTyping(line, "cafe42").error, true);
  assert.equal(matchTyping(line, "café421").error, true);
  assert.equal(matchTyping("♪ …", "").complete, false);
  assert.equal(matchTyping("one", "x".repeat(4001)).complete, false);
});

test("typing finishing during playback passes only at the current cue boundary", () => {
  const start = practice(
    { phase: "off", revision: 0 },
    { type: "start", index: 0, mode: "typing" },
    1,
  );
  const typed = practice(
    start,
    { type: "typing", text: "go", match: matchTyping("Go!", "go") },
    1,
  );
  assert.equal(typed.phase, "playing");
  const replay = practice(typed, { type: "replay" }, 1);
  assert.equal(replay.phase === "playing" && replay.draft, "go");
  assert.equal(
    practice(replay, { type: "paused", revision: start.revision }, 1),
    replay,
  );
  const passed = practice(
    replay,
    { type: "paused", revision: replay.revision },
    1,
  );
  assert.equal(passed.phase, "passed");
  assert.equal(practice(passed, { type: "next" }, 1).phase, "complete");
});
