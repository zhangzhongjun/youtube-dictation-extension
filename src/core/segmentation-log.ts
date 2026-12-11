import { nextCue } from "./captions.ts";
import type { Cue } from "./captions.ts";
import type { Practice } from "./practice.ts";

export interface SegmentationPause {
  reason: "cue-boundary" | "manual-or-player" | "media-ended";
  mediaTimeMs: number;
  playbackRate: number;
}

interface Snapshot {
  videoUrl: string;
  extensionVersion: string;
  cues: readonly Cue[];
  sourceCues: readonly Cue[];
  index: number;
  offsetMs: number;
  phase: Extract<Practice, { index: number }>["phase"];
  mediaTimeMs: number;
  paused: boolean;
  playbackRate: number;
  pause: SegmentationPause | null;
}

const contextOnEachSide = 2;
const maxText = 2000;
const wordsOnEachEnd = 50;

function summarize(cue: Cue) {
  return {
    text: cue.text.slice(0, maxText),
    textTruncated: cue.text.length > maxText,
    startMs: cue.startMs,
    endMs: cue.endMs,
    startSource: cue.startSource,
    endSource: cue.endSource,
  };
}

function withWords(cue: Cue) {
  const omittedWords = Math.max(0, cue.words.length - wordsOnEachEnd * 2);
  const words = omittedWords
    ? [
        ...cue.words.slice(0, wordsOnEachEnd),
        ...cue.words.slice(-wordsOnEachEnd),
      ]
    : cue.words;
  return {
    ...summarize(cue),
    words: words.map((word) => ({
      text: word.text.slice(0, 100),
      from: word.from,
      to: word.to,
      startMs: word.startMs,
      endMs: word.endMs,
      timingSource: word.timingSource,
      confidence: word.confidence,
    })),
    omittedWords,
  };
}

export function segmentationLog(snapshot: Snapshot) {
  const { cues, sourceCues, index, pause } = snapshot;
  const cue = cues[index];
  const previous = cues[index - 1];
  const next = cues[index + 1];
  const sourceAt = nextCue(sourceCues, cue.startMs);
  const anchor = sourceAt < 0 ? sourceCues.length - 1 : sourceAt;
  const expectedPauseMs = cue.endMs + snapshot.offsetMs;
  return {
    schemaVersion: 1,
    extensionVersion: snapshot.extensionVersion,
    videoUrl: snapshot.videoUrl,
    track: { language: cue.language, kind: cue.trackKind },
    playback: {
      phase: snapshot.phase,
      mediaTimeMs: Math.round(snapshot.mediaTimeMs),
      paused: snapshot.paused,
      playbackRate: snapshot.playbackRate,
      captionOffsetMs: snapshot.offsetMs,
      expectedPauseMs,
      pause: pause
        ? {
            reason: pause.reason,
            mediaTimeMs: Math.round(pause.mediaTimeMs),
            playbackRate: pause.playbackRate,
            deltaFromExpectedMs: Math.round(
              pause.mediaTimeMs - expectedPauseMs,
            ),
          }
        : null,
    },
    currentCue: { line: index + 1, totalLines: cues.length, ...withWords(cue) },
    previousCue: previous ? summarize(previous) : null,
    nextCue: next ? summarize(next) : null,
    sourceCues: sourceCues
      .slice(
        Math.max(0, anchor - contextOnEachSide),
        anchor + contextOnEachSide + 1,
      )
      .map(withWords),
  };
}
