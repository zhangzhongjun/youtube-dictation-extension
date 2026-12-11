import { captionWordKey, observedCue } from "./captions.ts";
import type { Cue } from "./captions.ts";

export interface CaptionFrame {
  text: string;
  language: string;
}

const maxObservedCues = 256;
const timingTolerance = 1000;
const baseLanguage = (value: string) => value.toLowerCase().split("-")[0];

function rollingOverlap(previous: string, text: string) {
  const left = captionWordKey(previous).split(/\s+/u);
  const right = captionWordKey(text).split(/\s+/u);
  for (
    let length = Math.min(left.length, right.length, 12);
    length >= 2;
    length--
  ) {
    if (left.slice(-length).join(" ") === right.slice(0, length).join(" "))
      return true;
  }
  return false;
}

export class ObservedCaptions {
  #cues: Cue[] = [];
  #last: CaptionFrame | undefined;
  #start: number | undefined;

  get cues(): readonly Cue[] {
    return this.#cues;
  }

  interrupt() {
    this.#last = undefined;
    this.#start = undefined;
  }

  clear() {
    this.interrupt();
    this.#cues = [];
  }

  sample(frame: CaptionFrame, time: number) {
    const text = frame.text.trim();
    const previous = this.#last;
    this.#last = { ...frame, text };
    if (!previous) return false; // A caption already present may have started earlier.
    const start = this.#start;
    if (
      text &&
      previous.text &&
      baseLanguage(frame.language) !== baseLanguage(previous.language)
    ) {
      this.#start = undefined;
      return false;
    }
    if (text === previous.text) return false;
    if (text && previous.text) {
      // Native ASR may extend a row or scroll its tail into a new visual line.
      if (text.startsWith(previous.text) || previous.text.startsWith(text))
        return false;
      if (rollingOverlap(previous.text, text)) {
        this.#start = undefined;
        return false;
      }
    }
    this.#start = text ? time : undefined;
    if (start === undefined || time - start < 150 || time - start > 30000)
      return false;
    // Keep existing rows on replay. An overlapping re-observation can move
    // slightly with frame delivery and would make the cue list ambiguous.
    if (
      this.#cues.some(
        (cue) => cue.startMs < time - 100 && cue.endMs > start + 100,
      )
    )
      return false;
    const after = this.#cues.findIndex((cue) => cue.startMs > start);
    const index = after < 0 ? this.#cues.length : after;
    const left = Math.max(start, this.#cues[index - 1]?.endMs ?? 0);
    const right = Math.min(time, this.#cues[index]?.startMs ?? Infinity);
    if (right - left < 150) return false;
    this.#cues.splice(
      index,
      0,
      observedCue(previous.text, previous.language, left, right),
    );
    if (this.#cues.length > maxObservedCues) this.#cues.shift();
    return true;
  }
}

export function refineTranscript(
  cues: readonly Cue[],
  observed: readonly Cue[],
): Cue[] {
  let first = 0;
  return cues.flatMap((cue) => {
    if (cue.trackKind !== "transcript") return [cue];
    while (first < observed.length && observed[first].endMs <= cue.startMs)
      first++;
    const initial = observed[first];
    if (!initial || Math.abs(initial.startMs - cue.startMs) > timingTolerance)
      return [cue];

    const matched: Cue[] = [];
    let wordIndex = 0;
    for (let index = first; index < observed.length; index++) {
      const fragment = observed[index];
      if (
        fragment.startMs >= cue.endMs ||
        fragment.endMs > cue.endMs + timingTolerance ||
        fragment.words.length === 0 ||
        (fragment.language !== "und" &&
          cue.language !== "und" &&
          baseLanguage(fragment.language) !== baseLanguage(cue.language)) ||
        fragment.words.some(
          (word, offset) =>
            captionWordKey(word.text) !==
            captionWordKey(cue.words[wordIndex + offset]?.text ?? ""),
        )
      )
        break;
      matched.push(fragment);
      wordIndex += fragment.words.length;
      if (wordIndex === cue.words.length) break;
    }
    const tail = matched.at(-1);
    if (
      matched.length < 2 ||
      !tail ||
      wordIndex !== cue.words.length ||
      tail.endMs < cue.endMs - timingTolerance ||
      matched[0].endMs <= cue.startMs
    )
      return [cue];
    return matched.map((fragment, index) => {
      const start = index === 0 ? cue.startMs : fragment.startMs;
      const end = index === matched.length - 1 ? cue.endMs : fragment.endMs;
      return {
        ...observedCue(fragment.text, cue.language, start, end),
        id: cue.id + "/observed/" + index,
        startSource: index === 0 ? cue.startSource : fragment.startSource,
        endSource:
          index === matched.length - 1 ? cue.endSource : fragment.endSource,
      };
    });
  });
}
