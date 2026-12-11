export type TrackKind =
  | "manual"
  | "asr"
  | "translated"
  | "transcript"
  | "observed";
export type TimingSource = "native-word" | "aligned-auto-track" | "estimated";
export type CueBoundarySource = TimingSource | "caption" | "observed";

export interface Word {
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly timingSource: TimingSource;
  readonly confidence: number;
}

export interface Cue {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly startSource: CueBoundarySource;
  readonly endSource: CueBoundarySource;
  readonly text: string;
  readonly words: readonly Word[];
  readonly language: string;
  readonly trackKind: TrackKind;
}

interface Segment {
  text: string;
  offset?: number;
}

interface CaptionEvent {
  start: number;
  end: number;
  segments: Segment[];
  text: string;
  windowId: number | undefined;
  append: boolean;
}

const wordPattern =
  /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
export const captionWordKey = (text: string) =>
  text.normalize("NFC").toLowerCase().replace(/[’‘]/g, "'");
const baseLanguage = (language: string) => language.toLowerCase().split("-")[0];
const milliseconds = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function readEvents(input: string): CaptionEvent[] {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return [];
  }
  if (
    !value ||
    typeof value !== "object" ||
    !("events" in value) ||
    !Array.isArray(value.events)
  )
    return [];

  return value.events
    .flatMap((event): CaptionEvent[] => {
      if (!event || !milliseconds(event.tStartMs) || !Array.isArray(event.segs))
        return [];
      const segments: Segment[] = event.segs.flatMap((segment: unknown) => {
        if (
          !segment ||
          typeof segment !== "object" ||
          !("utf8" in segment) ||
          typeof segment.utf8 !== "string"
        )
          return [];
        const text = segment.utf8.replace(/[\u200b\ufeff]/g, "");
        const offset =
          "tOffsetMs" in segment && milliseconds(segment.tOffsetMs)
            ? segment.tOffsetMs
            : undefined;
        return [{ text, offset }];
      });
      const text = segments.map((segment) => segment.text).join("");
      if (!text.trim()) return [];
      const duration =
        milliseconds(event.dDurationMs) && event.dDurationMs > 0
          ? event.dDurationMs
          : 0;
      return [
        {
          start: event.tStartMs,
          end: event.tStartMs + duration,
          segments,
          text,
          windowId: typeof event.wWinId === "number" ? event.wWinId : undefined,
          append: event.aAppend === 1,
        },
      ];
    })
    .sort((left, right) => left.start - right.start);
}

function normalizeEvents(
  events: CaptionEvent[],
  kind: TrackKind,
): CaptionEvent[] {
  const normalized: CaptionEvent[] = [];
  for (const event of events) {
    const previous = normalized.at(-1);
    if (!previous) {
      normalized.push(event);
      continue;
    }
    const priorText = previous.text.trim();
    const text = event.text.trim();
    const overlaps =
      event.start < previous.end || event.start === previous.start;
    if (previous.start === event.start && priorText === text) {
      previous.end = Math.max(previous.end, event.end);
      if (event.segments.some((segment) => segment.offset !== undefined))
        previous.segments = event.segments;
      continue;
    }
    if (
      kind === "asr" &&
      overlaps &&
      event.start === previous.start &&
      text.startsWith(priorText + " ")
    ) {
      normalized[normalized.length - 1] = {
        ...event,
        end: Math.max(previous.end, event.end),
      };
      continue;
    }
    if (
      kind === "asr" &&
      overlaps &&
      event.append &&
      event.windowId !== undefined &&
      event.windowId === previous.windowId
    ) {
      previous.segments.push(
        ...event.segments.map((segment) => ({
          ...segment,
          offset:
            segment.offset === undefined
              ? undefined
              : segment.offset + event.start - previous.start,
        })),
      );
      previous.text += event.text;
      previous.end = Math.max(previous.end, event.end);
      continue;
    }
    if (previous.start === event.start) {
      // Simultaneous lines are one exercise. Inserts retain both lines' original offsets.
      previous.segments.push({ text: "\n" }, ...event.segments);
      previous.text += "\n" + event.text;
      previous.end = Math.max(previous.end, event.end);
      continue;
    }
    normalized.push(event);
  }
  return normalized;
}

function timedWords(event: CaptionEvent, text: string, end: number): Word[] {
  const anchors = new Map<number, number>();
  const trimStart = event.text.length - event.text.trimStart().length;
  let cursor = -trimStart;
  for (const segment of event.segments) {
    const firstWord = segment.text.search(wordPattern);
    if (firstWord >= 0 && segment.offset !== undefined) {
      const time = event.start + segment.offset;
      if (time < end) anchors.set(cursor + firstWord, time);
    }
    cursor += segment.text.length;
  }
  const words = [...text.matchAll(wordPattern)];
  if (!words.length) return [];
  const bounds: { index: number; time: number }[] = [];
  for (const [index, word] of words.entries()) {
    const anchor = anchors.get(word.index);
    if (anchor !== undefined && anchor >= (bounds.at(-1)?.time ?? event.start))
      bounds.push({ index, time: anchor });
  }

  const weights = [0];
  for (const word of words)
    weights.push(weights.at(-1)! + Math.max(2, word[0].length));
  const starts = words.map(() => event.start);
  const exact = new Set(bounds.map((bound) => bound.index));
  let left = { index: 0, time: event.start };
  for (const right of [...bounds, { index: words.length, time: end }]) {
    const span = weights[right.index] - weights[left.index];
    for (let index = left.index; index < right.index; index++) {
      starts[index] =
        left.time +
        ((right.time - left.time) * (weights[index] - weights[left.index])) /
          span;
    }
    left = right;
  }
  return words.map((word, index) => ({
    text: word[0],
    from: word.index,
    to: word.index + word[0].length,
    startMs: starts[index],
    endMs: starts[index + 1] ?? end,
    timingSource: exact.has(index) ? "native-word" : "estimated",
    confidence: exact.has(index) ? 1 : 0.45,
  }));
}

export function parseCaptions(
  input: string,
  language: string,
  trackKind: TrackKind,
): Cue[] {
  const events = normalizeEvents(readEvents(input), trackKind);
  return events.map((event, index) => {
    const next = events[index + 1]?.start;
    const hasEnd = event.end > event.start;
    let end = event.end;
    if (!hasEnd) {
      // A missing duration can still accompany valid offsets late in the event.
      const lastOffset = event.segments.reduce(
        (last, segment) =>
          segment.offset !== undefined && segment.text.search(wordPattern) >= 0
            ? Math.max(last, segment.offset)
            : last,
        0,
      );
      end =
        event.start +
        Math.max(next === undefined ? 2000 : 4500, lastOffset + 650);
    }
    end = Math.min(end, next ?? Infinity);
    const text = event.text.trim();
    return {
      id: `${event.start}:${index}`,
      startMs: event.start,
      endMs: end,
      startSource: "caption",
      endSource: hasEnd ? "caption" : "estimated",
      text,
      words: trackKind === "translated" ? [] : timedWords(event, text, end),
      language,
      trackKind,
    };
  });
}

export function observedCue(
  text: string,
  language: string,
  startMs: number,
  endMs: number,
): Cue {
  return {
    id: "observed:" + startMs,
    startMs,
    endMs,
    startSource: "observed",
    endSource: "observed",
    text,
    words: timedWords(
      {
        start: startMs,
        end: endMs,
        text,
        segments: [],
        windowId: undefined,
        append: false,
      },
      text,
      endMs,
    ),
    language,
    trackKind: "observed",
  };
}

function lastAtOrBefore<T>(
  items: readonly T[],
  time: number,
  start: (item: T) => number,
) {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (start(items[mid]) <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function activeCue(cues: readonly Cue[], mediaMs: number, offsetMs = 0) {
  const time = mediaMs - offsetMs;
  const index = lastAtOrBefore(cues, time, (cue) => cue.startMs);
  return index >= 0 && time < cues[index].endMs ? index : -1;
}

export function nextCue(cues: readonly Cue[], mediaMs: number, offsetMs = 0) {
  const current = activeCue(cues, mediaMs, offsetMs);
  if (current >= 0) return current;
  const index =
    lastAtOrBefore(cues, mediaMs - offsetMs, (cue) => cue.startMs) + 1;
  return index < cues.length ? index : -1;
}

export function activeWord(cue: Cue, time: number, threshold: number) {
  const index = lastAtOrBefore(cue.words, time, (word) => word.startMs);
  const word = cue.words[index];
  return word && time < word.endMs && word.confidence >= threshold ? index : -1;
}

export function alignWordTimings(
  manual: readonly Cue[],
  automatic: readonly Cue[],
): Cue[] {
  const source = automatic.flatMap((cue) => cue.words);
  return manual.map((cue) => {
    if (
      !automatic[0] ||
      baseLanguage(cue.language) !== baseLanguage(automatic[0].language) ||
      cue.words.length < 2 ||
      cue.words.some((word) => word.timingSource === "native-word")
    )
      return cue;
    const length = cue.words.length;
    const first = Math.max(
      0,
      lastAtOrBefore(source, cue.startMs - 1, (word) => word.startMs) + 1,
    );
    let match = -1;
    for (
      let index = first;
      index + length <= source.length && source[index].startMs < cue.endMs;
      index++
    ) {
      if (source[index + length - 1].startMs >= cue.endMs) break;
      const same = cue.words.every((word, offset) => {
        const candidate = source[index + offset];
        return (
          candidate.timingSource === "native-word" &&
          captionWordKey(candidate.text) === captionWordKey(word.text)
        );
      });
      if (!same) continue;
      if (match >= 0) return cue; // A repeated candidate is ambiguous.
      match = index;
    }
    if (match < 0) return cue;
    const words: Word[] = cue.words.map((word, index) => ({
      ...word,
      startMs: source[match + index].startMs,
      endMs:
        index + 1 === length ? cue.endMs : source[match + index + 1].startMs,
      timingSource: "aligned-auto-track",
      confidence: 0.85,
    }));
    return { ...cue, words };
  });
}

export function translationAt(cues: readonly Cue[], cue: Cue): string {
  const start = Math.max(
    0,
    lastAtOrBefore(cues, cue.startMs, (line) => line.startMs),
  );
  const lines: string[] = [];
  let mostOverlap = 0;
  let closest = "";
  for (
    let index = start;
    index < cues.length && cues[index].startMs < cue.endMs;
    index++
  ) {
    const line = cues[index];
    const overlap =
      Math.min(line.endMs, cue.endMs) - Math.max(line.startMs, cue.startMs);
    if (overlap > mostOverlap) {
      mostOverlap = overlap;
      closest = line.text;
    }
    if (
      overlap > 0 &&
      overlap >= Math.min(200, (line.endMs - line.startMs) / 2) &&
      lines.at(-1) !== line.text
    ) {
      lines.push(line.text);
    }
  }
  return lines.join(" ") || closest;
}
