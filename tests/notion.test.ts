import assert from "node:assert/strict";
import { test } from "node:test";
import {
  notionTargetId,
  resolveNotionTarget,
  saveNotionWord,
  trashNotionPage,
} from "../src/notion-api.ts";

const database = "11111111-1111-1111-1111-111111111111";
const source = "22222222-2222-2222-2222-222222222222";
const otherSource = "33333333-3333-3333-3333-333333333333";
const pageId = "44444444-4444-4444-4444-444444444444";
const notion = "https://api.notion.com/v1";
const schema = {
  properties: {
    Word: { id: "title", type: "title" },
    Context: { id: "a%3Ab", type: "rich_text" },
    Source: { id: "source", type: "url" },
  },
};

test("accepts Notion database links and raw IDs and ignores view query IDs", () => {
  assert.equal(
    notionTargetId(
      `https://www.notion.so/My-Words-${database.replaceAll("-", "")}?v=${source}`,
    ),
    database,
  );
  assert.equal(
    notionTargetId(`https://example.notion.site/${database}`),
    database,
  );
  assert.equal(
    notionTargetId(
      `https://app.notion.com/p/${database.replaceAll("-", "")}?v=${source}`,
    ),
    database,
  );
  assert.equal(notionTargetId(source.toUpperCase()), source);
  assert.equal(
    notionTargetId(`https://notion.so.example.com/${database}`),
    undefined,
  );
  assert.equal(
    notionTargetId(`https://www.notion.so/?v=${database}`),
    undefined,
  );
});

test("resolves the actual data source and writes the selected word and original cue", async () => {
  const calls: string[] = [];
  let request: RequestInit | undefined;
  const fetchNotion: typeof fetch = async (input, init) => {
    calls.push(String(input));
    if (String(input).endsWith(database))
      return Response.json({ data_sources: [{ id: source }] });
    if (String(input).endsWith(source)) return Response.json(schema);
    request = init;
    return Response.json({ object: "page", id: pageId });
  };
  const target = await resolveNotionTarget(
    "fixture-token",
    database,
    fetchNotion,
  );
  const savedPage = await saveNotionWord(
    "fixture-token",
    target,
    {
      word: "Hello",
      context: "Hello, world!",
      videoId: "Fixt0000001",
      startMs: 3499,
    },
    fetchNotion,
  );
  assert.equal(savedPage, pageId);
  assert.deepEqual(calls, [
    `${notion}/databases/${database}`,
    `${notion}/data_sources/${source}`,
    `${notion}/pages`,
  ]);
  assert.equal(
    new Headers(request?.headers).get("Authorization"),
    "Bearer fixture-token",
  );
  assert.equal(request?.redirect, "error");
  assert.equal(request?.credentials, "omit");
  assert.equal(request?.method, "POST");
  assert.deepEqual(JSON.parse(String(request?.body)), {
    parent: { type: "data_source_id", data_source_id: source },
    properties: {
      title: { title: [{ type: "text", text: { content: "Hello" } }] },
      "a%3Ab": {
        rich_text: [{ type: "text", text: { content: "Hello, world!" } }],
      },
      source: { url: "https://www.youtube.com/watch?v=Fixt0000001&t=3s" },
    },
  });
});

test("moves only the saved page to Notion trash and verifies the result", async () => {
  await trashNotionPage("fixture-token", pageId, async (input, init) => {
    assert.equal(String(input), `${notion}/pages/${pageId}`);
    assert.equal(init?.method, "PATCH");
    assert.deepEqual(JSON.parse(String(init?.body)), { in_trash: true });
    return Response.json({ object: "page", id: pageId, in_trash: true });
  });
  await assert.rejects(
    trashNotionPage("fixture-token", pageId, async () =>
      Response.json({ object: "page", id: pageId, in_trash: false }),
    ),
    /did not confirm the undo/,
  );
  await assert.rejects(
    trashNotionPage(
      "fixture-token",
      pageId,
      async () => new Response(null, { status: 403 }),
    ),
    /Update content/,
  );
});

test("requires an explicit ID for multiple data sources and checks the Context field", async () => {
  await assert.rejects(
    resolveNotionTarget("fixture-token", database, async () =>
      Response.json({ data_sources: [{ id: source }, { id: otherSource }] }),
    ),
    /Copy data source ID/,
  );
  const target = await resolveNotionTarget(
    "fixture-token",
    source,
    async (input) =>
      String(input).includes("/data_sources/")
        ? Response.json(schema)
        : new Response(null, { status: 404 }),
  );
  assert.equal(target.dataSourceId, source);
  await assert.rejects(
    resolveNotionTarget("fixture-token", source, async (input) =>
      String(input).includes("/data_sources/")
        ? Response.json({ properties: { Word: schema.properties.Word } })
        : new Response(null, { status: 404 }),
    ),
    /Text column named Context/,
  );
});

test("does not return Notion's raw error bodies or retry an uncertain write", async () => {
  const target = {
    dataSourceId: source,
    wordProperty: "title",
    contextProperty: "ctx",
  };
  let calls = 0;
  await assert.rejects(
    saveNotionWord(
      "fixture-token",
      target,
      {
        word: "Hello",
        context: "Hello, world!",
        videoId: "Fixt0000001",
        startMs: 0,
      },
      async () => {
        calls++;
        return Response.json({ message: "private details" }, { status: 503 });
      },
    ),
    (error: Error) =>
      /check Notion/i.test(error.message) &&
      !error.message.includes("private details"),
  );
  assert.equal(calls, 1);
});
