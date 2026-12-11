import type { Cue, CueBoundarySource, Word } from "./captions.ts";

const maxCharacters = 84;
const maxDuration = 7000;
const sentencePause = 1250;
const phrasePause = 950;
const dangling =
  /^(?:a|an|the|my|your|its|their|our|of|to|in|at|on|for|with|by|from|and|or|but|if|because|that)$/i;
const clause = /^(?:and|but|or|so|because|although|while|when|if|unless)$/i;
const abbreviation = /(?:\b(?:mr|mrs|ms|dr|prof|st|vs)\.|(?:^|\s)[a-z]\.)$/i;

const isTimed = (word: Word) => word.timingSource !== "estimated";
const wordGap = (left: Word, right: Word) =>
  isTimed(left) && isTimed(right) ? right.startMs - left.startMs : 0;
const spokenTail = (word: Word) =>
  Math.max(650, Math.min(1200, 170 + word.text.length * 75));

function sentenceEnd(text: string) {
  const plain = text.replace(/["'”’)\]]+$/u, "");
  return /[.!?…]$/u.test(plain) && !abbreviation.test(plain);
}

function canJoin(left: Cue, right: Cue) {
  const last = left.words.at(-1);
  const first = right.words[0];
  if (
    left.trackKind !== "asr" ||
    right.trackKind !== "asr" ||
    left.language !== right.language ||
    !last ||
    !first ||
    !isTimed(last) ||
    right.startMs - left.endMs > 350 ||
    /^\s*>>/u.test(right.text)
  )
    return false;
  // Some ASR events omit the first offset while timing later words.
  if (
    !isTimed(first) &&
    (first.startMs !== right.startMs || !right.words.some(isTimed))
  )
    return false;
  const gap = first.startMs - last.startMs;
  if (sentenceEnd(left.text))
    return gap < sentencePause && left.text.length + right.text.length <= 42;
  return gap < Math.max(phrasePause, spokenTail(last) + 200);
}

function combine(cues: Cue[]): Cue {
  const first = cues[0];
  if (cues.length === 1) return first;
  const words: Word[] = [];
  let offset = 0;
  for (const cue of cues) {
    for (const word of cue.words) {
      words.push({ ...word, from: word.from + offset, to: word.to + offset });
    }
    offset += cue.text.length + 1;
  }
  const last = cues.at(-1)!;
  return {
    ...first,
    text: cues.map((cue) => cue.text).join(" "),
    words,
    endMs: last.endMs,
    endSource: last.endSource,
  };
}

interface Cut {
  offset: number;
  score: number;
  hard: boolean;
  pause: boolean;
}

function cutBefore(cue: Cue, index: number): Cut | undefined {
  const left = cue.words[index - 1];
  const right = cue.words[index];
  const separator = cue.text.slice(left.to, right.from);
  if (left.startMs >= right.startMs || !/\s/u.test(separator)) return;

  const speaker = separator.indexOf(">>");
  let offset = speaker >= 0 ? left.to + speaker : right.from;
  while (offset > left.to && '"“‘(['.includes(cue.text[offset - 1])) offset--;
  const ending = cue.text.slice(left.from, offset).trimEnd();
  const sentence = sentenceEnd(ending);
  const comma = /[,;:—–]$/u.test(ending);
  const gap = wordGap(left, right);
  const dangles = dangling.test(left.text);
  const pause = sentence
    ? gap >= sentencePause
    : cue.trackKind === "asr" &&
      !dangles &&
      gap >= Math.max(phrasePause, spokenTail(left) + 200);
  const score =
    (sentence ? 7 : comma ? 5 : clause.test(right.text) ? 2 : 0) +
    (gap >= 550 ? 2 : 0) -
    (dangles && !sentence && !comma ? 6 : 0);
  return { offset, score, hard: speaker >= 0 || pause, pause };
}

function split(cue: Cue): Cue[] {
  const { words, text } = cue;
  if (words.length < 2) return [cue];
  const cuts = words.map((_, index) =>
    index ? cutBefore(cue, index) : undefined,
  );
  const result: Cue[] = [];
  let first = 0;
  let from = 0;
  let startMs = cue.startMs;
  let startSource = cue.startSource;

  function emit(last: number, endMs: number, endSource: CueBoundarySource) {
    const to = cuts[last]?.offset ?? text.length;
    if (first === 0 && last === words.length) {
      result.push(cue);
      return;
    }
    const display = text.slice(from, to);
    const trimStart = from + display.length - display.trimStart().length;
    result.push({
      ...cue,
      id: first === 0 ? cue.id : cue.id + "/" + first,
      text: display.trim(),
      startMs,
      endMs,
      startSource,
      endSource,
      words: words.slice(first, last).map((word, index, slice) => ({
        ...word,
        from: word.from - trimStart,
        to: word.to - trimStart,
        endMs: Math.min(slice[index + 1]?.startMs ?? endMs, endMs),
      })),
    });
    if (last === words.length) return;
    first = last;
    from = to;
    startMs = words[last].startMs;
    startSource = words[last].timingSource;
  }

  function emitSpan(last: number) {
    const next = words[last];
    const finalWord = words[last - 1];
    const cut = cuts[last];
    const endMs = next
      ? cut?.pause
        ? Math.min(next.startMs, finalWord.startMs + spokenTail(finalWord))
        : next.startMs
      : cue.endMs;
    const endSource = next
      ? endMs < next.startMs
        ? "estimated"
        : next.timingSource
      : cue.endSource;

    while (
      last - first >= 4 &&
      ((cut?.offset ?? text.length) - from > maxCharacters ||
        endMs - startMs > maxDuration)
    ) {
      let best: number | undefined;
      let bestScore = -Infinity;
      for (let index = first + 1; index < last; index++) {
        const candidate = cuts[index];
        if (!candidate || words[index].startMs <= startMs) continue;
        const length = candidate.offset - from;
        const duration = words[index].startMs - startMs;
        if (
          best !== undefined &&
          (length > maxCharacters || duration > maxDuration)
        )
          break;
        const shortSide = index - first < 3 || last - index < 3;
        const score =
          candidate.score -
          (shortSide ? 8 : 0) -
          Math.abs(length - 54) / 14 -
          Math.abs(duration - 4200) / 2300;
        if (score > bestScore) {
          best = index;
          bestScore = score;
        }
      }
      if (best === undefined) break;
      emit(best, words[best].startMs, words[best].timingSource);
    }
    emit(last, endMs, endSource);
  }

  for (let index = 1; index < words.length; index++) {
    if (cuts[index]?.hard) emitSpan(index);
  }
  emitSpan(words.length);
  return result;
}

export function segmentEnglishCues(cues: readonly Cue[]): Cue[] {
  const result: Cue[] = [];
  for (let index = 0; index < cues.length; index++) {
    const first = cues[index];
    if (
      first.trackKind === "transcript" ||
      first.trackKind === "observed" ||
      first.trackKind === "translated" ||
      !/^en(?:-|$)/i.test(first.language)
    ) {
      result.push(first);
      continue;
    }
    const group = [first];
    let characters = first.text.length;
    while (index + 1 < cues.length) {
      const next = cues[index + 1];
      if (
        characters + 1 + next.text.length > maxCharacters ||
        next.endMs - first.startMs > maxDuration ||
        !canJoin(cues[index], next)
      )
        break;
      group.push(next);
      characters += 1 + next.text.length;
      index++;
    }
    for (const cue of split(combine(group))) result.push(cue);
  }
  return result;
}
