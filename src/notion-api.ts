import { isRecord, youtubeOrigin } from "./youtube/protocol.ts";

const api = "https://api.notion.com/v1";
const idPattern =
  /[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;

export interface NotionTarget {
  dataSourceId: string;
  wordProperty: string;
  contextProperty: string;
  sourceProperty?: string;
}

export interface NotionWord {
  word: string;
  context: string;
  videoId: string;
  startMs: number;
}

export class NotionError extends Error {}

export function notionId(value: unknown) {
  if (typeof value !== "string" || value.match(idPattern)?.[0] !== value)
    return;
  const id = value.replaceAll("-", "").toLowerCase();
  return [
    id.slice(0, 8),
    id.slice(8, 12),
    id.slice(12, 16),
    id.slice(16, 20),
    id.slice(20),
  ].join("-");
}

export function notionTargetId(input: unknown) {
  if (typeof input !== "string" || input.length > 2048) return;
  const value = input.trim();
  const id = notionId(value);
  if (id) return id;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !(
      url.hostname === "notion.so" ||
      url.hostname.endsWith(".notion.so") ||
      url.hostname === "app.notion.com" ||
      url.hostname === "notion.site" ||
      url.hostname.endsWith(".notion.site")
    )
  )
    return;
  const lastSegment = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const suffix = lastSegment.match(
    new RegExp(`(?:^|-)(${idPattern.source})$`, "i"),
  );
  if (suffix) return notionId(suffix[1]);
}

type NotionMethod = "GET" | "POST" | "PATCH";

function apiError(status: number, method: NotionMethod) {
  if (status === 401)
    return "Notion rejected the token. Update it in extension settings.";
  if (status === 429 || status === 529)
    return "Notion is busy. Try again in a moment.";
  if (method === "PATCH") {
    if (status === 403)
      return "Check that the Notion integration has Update content access to undo this save.";
    return "Notion did not confirm the undo. Check the entry in Notion before trying again.";
  }
  if (status === 403)
    return "Check that the Notion integration has Read content and Insert content access.";
  if (status === 404)
    return "Notion could not find the database. Open the original database and add the integration under Connections.";
  if (status === 400 && method === "POST")
    return "Notion rejected the row. Reconnect the database to check its fields.";
  return method === "POST"
    ? "Notion did not confirm the save. Check Notion before trying again."
    : "Could not validate the Notion database. Check the link and try again.";
}

async function requestNotion(
  request: typeof fetch,
  token: string,
  path: string,
  mutation?: { method: "POST" | "PATCH"; body: object },
) {
  const method = mutation?.method ?? "GET";
  let response: Response;
  try {
    response = await request(api + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Notion-Version": "2026-12-01",
        "Content-Type": "application/json",
      },
      body: mutation ? JSON.stringify(mutation.body) : undefined,
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new NotionError(apiError(0, method));
  }
  if (response.status === 404 && method === "GET") return;
  if (!response.ok) throw new NotionError(apiError(response.status, method));
  return response.json().catch(() => {
    throw new NotionError(apiError(0, method));
  }) as Promise<unknown>;
}

export async function resolveNotionTarget(
  token: string,
  id: string,
  request = fetch,
): Promise<NotionTarget> {
  const database = await requestNotion(request, token, `/databases/${id}`);
  let dataSourceId = id;
  if (isRecord(database)) {
    const sources = Array.isArray(database.data_sources)
      ? database.data_sources
      : [];
    if (sources.length > 1)
      throw new NotionError(
        "This database has multiple sources. In Notion, use Manage data sources → Copy data source ID and paste that ID here.",
      );
    const source = sources[0];
    const resolvedId =
      isRecord(source) && typeof source.id === "string" && notionId(source.id);
    if (!resolvedId)
      throw new NotionError("No data source was found in this database.");
    dataSourceId = resolvedId;
  }
  const source = await requestNotion(
    request,
    token,
    `/data_sources/${dataSourceId}`,
  );
  if (!source) throw new NotionError(apiError(404, "GET"));
  const properties =
    isRecord(source) && isRecord(source.properties) ? source.properties : {};
  const propertiesOfType = (type: string, names?: string[]) =>
    Object.entries(properties).find(
      ([name, value]) =>
        (!names || names.includes(name)) &&
        isRecord(value) &&
        value.type === type,
    )?.[1];
  const propertyId = (value: unknown) =>
    isRecord(value) && typeof value.id === "string" && value.id
      ? value.id
      : undefined;
  const wordProperty = propertyId(propertiesOfType("title"));
  const contextProperty = propertyId(
    propertiesOfType("rich_text", ["Context", "上下文"]),
  );
  const sourceProperty = propertyId(
    propertiesOfType("url", ["Source", "来源"]),
  );
  if (!wordProperty || !contextProperty)
    throw new NotionError(
      "The database needs a title column for the word and a Text column named Context (or 上下文).",
    );
  return { dataSourceId, wordProperty, contextProperty, sourceProperty };
}

const richText = (value: string) =>
  value.match(/[\s\S]{1,1000}/gu)?.map((content) => ({
    type: "text",
    text: { content },
  })) ?? [];

export async function saveNotionWord(
  token: string,
  target: NotionTarget,
  word: NotionWord,
  request = fetch,
) {
  const url = new URL("/watch", youtubeOrigin);
  url.searchParams.set("v", word.videoId);
  url.searchParams.set("t", `${Math.floor(word.startMs / 1000)}s`);
  const page = await requestNotion(request, token, "/pages", {
    method: "POST",
    body: {
      parent: { type: "data_source_id", data_source_id: target.dataSourceId },
      properties: {
        [target.wordProperty]: { title: richText(word.word) },
        [target.contextProperty]: { rich_text: richText(word.context) },
        ...(target.sourceProperty
          ? { [target.sourceProperty]: { url: url.href } }
          : {}),
      },
    },
  });
  const id = isRecord(page) && page.object === "page" && notionId(page.id);
  if (!id) throw new NotionError(apiError(0, "POST"));
  return id;
}

export async function trashNotionPage(
  token: string,
  pageId: string,
  request = fetch,
) {
  const id = notionId(pageId);
  if (!id) throw new NotionError(apiError(0, "PATCH"));
  const page = await requestNotion(request, token, `/pages/${id}`, {
    method: "PATCH",
    body: { in_trash: true },
  });
  if (
    !isRecord(page) ||
    page.object !== "page" ||
    notionId(page.id) !== id ||
    page.in_trash !== true
  )
    throw new NotionError(apiError(0, "PATCH"));
}
