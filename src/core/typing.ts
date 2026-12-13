import { maxAnswerLength } from "./answers.ts";

export interface TypingMatch {
  available: boolean;
  prefix: string;
  prefixOffsets: ReadonlyArray<{ from: number; delta: number }>;
  incorrect: string;
  matchedEnd: number;
  nextEnd: number;
  error: boolean;
  complete: boolean;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function* lettersAndNumbers(text: string) {
  for (const part of graphemes.segment(text)) {
    if (/[\p{L}\p{N}]/u.test(part.segment)) yield part;
  }
}

const key = (character: string) => character.normalize("NFC").toLowerCase();

export function matchTyping(expected: string, draft: string): TypingMatch {
  if (expected.length > maxAnswerLength || draft.length > maxAnswerLength)
    return {
      available: false,
      prefix: "",
      prefixOffsets: [],
      incorrect: "",
      matchedEnd: 0,
      nextEnd: 0,
      error: false,
      complete: false,
    };

  const answer = lettersAndNumbers(draft);
  let end = 0;
  let prefix = "";
  const prefixOffsets: { from: number; delta: number }[] = [];
  for (const part of lettersAndNumbers(expected)) {
    const typed = answer.next().value;
    prefix += expected.slice(end, part.index);
    if (!typed || key(typed.segment) !== key(part.segment)) {
      return {
        available: true,
        prefix,
        prefixOffsets,
        incorrect: typed?.segment ?? "",
        matchedEnd: part.index,
        nextEnd: part.index + part.segment.length,
        error: !!typed,
        complete: false,
      };
    }
    prefix += typed.segment;
    end = part.index + part.segment.length;
    // The draft may use a different Unicode representation for the same grapheme.
    if (typed.segment.length !== part.segment.length)
      prefixOffsets.push({ from: end, delta: prefix.length - end });
  }

  const available = end > 0;
  const incorrect = available ? (answer.next().value?.segment ?? "") : "";
  return {
    available,
    prefix: available ? prefix + expected.slice(end) : "",
    prefixOffsets,
    incorrect,
    matchedEnd: available ? expected.length : 0,
    nextEnd: available ? expected.length : 0,
    error: !!incorrect,
    complete: available && !incorrect,
  };
}
