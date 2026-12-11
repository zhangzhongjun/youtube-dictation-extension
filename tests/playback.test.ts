import assert from "node:assert/strict";
import test from "node:test";
import { CuePlayback } from "../src/core/playback.ts";

function fake() {
  let time = 0;
  let paused = true;
  let rate = 1;
  const changes: string[] = [];
  const video = {
    time: () => time,
    paused: () => paused,
    seeking: () => false,
    rate: () => rate,
    seek: (ms: number) => {
      time = ms;
      changes.push(`seek ${ms}`);
    },
    play: async () => {
      paused = false;
      changes.push("play");
    },
    pause: () => {
      paused = true;
      changes.push("pause");
    },
  };
  let timer: (() => void) | undefined;
  let delay = 0;
  const playback = new CuePlayback(
    video,
    {
      set: (callback, ms) => {
        delay = ms;
        timer = callback;
        return 1;
      },
      clear: () => {
        timer = undefined;
      },
    },
    (revision, outcome) => changes.push(`${revision} ${outcome}`),
  );
  return {
    playback,
    changes,
    step: (ms: number) => {
      time = ms;
      timer?.();
    },
    get delay() {
      return delay;
    },
    updateRate: (value: number) => {
      rate = value;
      playback.reschedule();
    },
  };
}

test("seeks with a bounded lead-in and pauses exactly once after crossing the next cue", async () => {
  const { playback, changes, step } = fake();
  await playback.begin({ startMs: 1000, endMs: 2000 }, 980, 0, 1);
  step(1980);
  assert.deepEqual(changes, ["seek 980", "play"]);
  step(2330);
  playback.sample();
  assert.deepEqual(changes, ["seek 980", "play", "pause", "1 paused"]);
});

test("uses live rate and clears stale boundary callbacks on replay", async () => {
  const state = fake();
  await state.playback.begin({ startMs: 1000, endMs: 2000 }, 0, 0, 1);
  state.updateRate(0.5);
  assert.equal(state.delay, 2200);
  await state.playback.begin({ startMs: 1000, endMs: 2000 }, 0, 0, 2);
  state.step(2200);
  assert.equal(state.changes.includes("1 paused"), false);
  assert.equal(state.changes.at(-1), "2 paused");
});

test("does not start playback for a negative-offset cue wholly before the media start", async () => {
  const { playback, changes } = fake();
  await playback.begin({ startMs: 100, endMs: 300 }, 0, -450, 1);
  assert.deepEqual(changes, ["1 blocked"]);
});
