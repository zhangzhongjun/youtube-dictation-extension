export type Strictness = "relaxed" | "standard" | "strict";

export interface DiffOperation {
  type: "correct" | "missing" | "extra" | "replace";
  expected: string;
  actual: string;
}

export interface Score {
  operations: DiffOperation[];
  accuracy: number;
  exact: boolean;
  passed: boolean;
  limited: boolean;
}

export const maxAnswerLength = 4000;
const maxTokens = 256;
const functionWords = new Set(
  "a an the and or but to of in at on for by as is am are be was were it this that".split(
    " ",
  ),
);

export function normalize(text: string, mode: Strictness) {
  const value = text.normalize("NFC").trim();
  const tokens =
    mode === "strict"
      ? value.split(/\s+/u).filter(Boolean)
      : (value.match(
          /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’‘][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu,
        ) ?? []);
  return tokens.map((original) => {
    let key =
      mode === "strict"
        ? original
        : original.toLowerCase().replace(/[’‘]/g, "'");
    if (mode === "relaxed") key = key.replaceAll("'", "");
    return { original, key };
  });
}

export function matchingPrefixWords(
  expected: string,
  actual: string,
  mode: Strictness,
): number {
  if (expected.length > maxAnswerLength || actual.length > maxAnswerLength)
    return 0;
  const target = normalize(expected, mode);
  const answer = normalize(actual, mode);
  if (target.length > maxTokens || answer.length > maxTokens) return 0;

  let matched = 0;
  while (
    matched < answer.length &&
    answer[matched].key === target[matched]?.key
  )
    matched++;
  return matched;
}

export function compareAnswer(
  expected: string,
  actual: string,
  mode: Strictness,
): Score {
  const empty = {
    operations: [],
    accuracy: 0,
    exact: false,
    passed: false,
    limited: true,
  };
  if (expected.length > maxAnswerLength || actual.length > maxAnswerLength)
    return empty;
  const target = normalize(expected, mode);
  const answer = normalize(actual, mode);
  if (target.length > maxTokens || answer.length > maxTokens) return empty;

  const width = answer.length + 1;
  const distances = new Uint16Array((target.length + 1) * width);
  const at = (row: number, col: number) => row * width + col;
  for (let row = 0; row <= target.length; row++) distances[at(row, 0)] = row;
  for (let col = 0; col <= answer.length; col++) distances[col] = col;
  for (let row = 1; row <= target.length; row++) {
    for (let col = 1; col <= answer.length; col++) {
      distances[at(row, col)] = Math.min(
        distances[at(row - 1, col)] + 1,
        distances[at(row, col - 1)] + 1,
        distances[at(row - 1, col - 1)] +
          Number(target[row - 1].key !== answer[col - 1].key),
      );
    }
  }

  const operations: DiffOperation[] = [];
  let correct = 0;
  let missingContentWord = false;
  let row = target.length;
  let col = answer.length;
  while (row || col) {
    const left = target[row - 1];
    const right = answer[col - 1];
    const best = distances[at(row, col)];
    if (
      left &&
      right &&
      left.key === right.key &&
      best === distances[at(row - 1, col - 1)]
    ) {
      operations.push({
        type: "correct",
        expected: left.original,
        actual: right.original,
      });
      correct++;
      row--;
      col--;
    } else if (right && best === distances[at(row, col - 1)] + 1) {
      operations.push({ type: "extra", expected: "", actual: right.original });
      col--;
    } else if (left && best === distances[at(row - 1, col)] + 1) {
      operations.push({ type: "missing", expected: left.original, actual: "" });
      missingContentWord ||= !functionWords.has(left.key);
      row--;
    } else {
      operations.push({
        type: "replace",
        expected: left.original,
        actual: right.original,
      });
      row--;
      col--;
    }
  }

  const accuracy = correct / Math.max(target.length, answer.length, 1);
  const exact =
    target.length > 0 && correct === target.length && correct === answer.length;
  const passed =
    mode === "strict"
      ? exact
      : mode === "relaxed"
        ? accuracy >= 0.85
        : accuracy >= 0.95 && !missingContentWord;
  return {
    operations: operations.reverse(),
    accuracy,
    exact,
    passed,
    limited: false,
  };
}
