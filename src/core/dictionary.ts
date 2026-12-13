import { captionWordKey } from "./captions.ts";

export const dictionaryMessage = "youtube-dictation:dictionary-lookup";

export type DictionaryResult =
  | {
      kind: "found";
      senses: string[];
      base?: { word: string; senses: string[] };
    }
  | { kind: "miss" }
  | { kind: "error" };

type Dictionary = Record<string, string | [senses: string, lemma: string]>;

export function dictionaryWord(text: string) {
  if (text.length > 48) return;
  const word = captionWordKey(text);
  if (/^[a-zà-öø-ÿā-ž]+(?:['-][a-zà-öø-ÿā-ž]+)*$/u.test(word)) return word;
}

export async function readDictionary(asset: Response): Promise<Dictionary> {
  if (!asset.ok || !asset.body) throw new Error("Dictionary is unavailable");
  return new Response(
    asset.body.pipeThrough(new DecompressionStream("gzip")),
  ).json();
}

function entry(dictionary: Dictionary, word: string) {
  return Object.hasOwn(dictionary, word) ? dictionary[word] : undefined;
}

function senses(value: string | [string, string] | undefined) {
  const text = Array.isArray(value) ? value[0] : value;
  return text ? text.split("\n") : [];
}

export function dictionaryLookup(
  dictionary: Dictionary,
  word: string,
): DictionaryResult {
  const value = entry(dictionary, word);
  const listed = senses(value);
  if (Array.isArray(value)) {
    const lemma = value[1];
    const base = senses(entry(dictionary, lemma));
    if (base.length && base.join("\n") !== listed.join("\n"))
      return {
        kind: "found",
        senses: listed,
        base: { word: lemma, senses: base },
      };
  }
  return listed.length ? { kind: "found", senses: listed } : { kind: "miss" };
}
