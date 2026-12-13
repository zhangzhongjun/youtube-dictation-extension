import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  dictionaryLookup,
  dictionaryWord,
  readDictionary,
} from "../src/core/dictionary.ts";

test("normalizes English keys and rejects phrases, markup and overlong input", () => {
  assert.equal(dictionaryWord("DON’T"), "don't");
  assert.equal(dictionaryWord("Café"), "café");
  assert.equal(dictionaryWord("two words"), undefined);
  assert.equal(dictionaryWord("<img>"), undefined);
  assert.equal(dictionaryWord("a".repeat(49)), undefined);
});

test("reads the packaged Chinese dictionary with common words and inflections", async () => {
  const file = new URL("../data/ecdict.json.gz", import.meta.url);
  const asset = new Response(new Uint8Array(await readFile(file)));
  const dictionary = await readDictionary(asset);
  const world = dictionaryLookup(dictionary, "world");
  assert.equal(world.kind, "found");
  assert.match(world.senses.join(" "), /世界/u);
  const tried = dictionaryLookup(dictionary, "tried");
  assert.equal(tried.kind, "found");
  assert.equal(tried.base?.word, "try");
  assert.match(tried.base.senses.join(" "), /尝试/u);
  assert.equal(dictionaryLookup(dictionary, "don't").kind, "found");
  assert.equal(dictionaryLookup(dictionary, "madeupwordzzz").kind, "miss");
  assert.equal(dictionaryLookup({}, "constructor").kind, "miss");
});
