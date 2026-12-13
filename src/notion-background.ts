import { dictionaryWord } from "./core/dictionary.ts";
import {
  NotionError,
  notionId,
  notionTargetId,
  resolveNotionTarget,
  saveNotionWord,
  trashNotionPage,
} from "./notion-api.ts";
import type { NotionTarget, NotionWord } from "./notion-api.ts";
import { notionMessage, notionPermission } from "./notion-messages.ts";
import type {
  NotionPreferences,
  NotionSaveReply,
  NotionSettingsReply,
  NotionUndoReply,
  NotionWordSettings,
} from "./notion-messages.ts";
import { isVideoId, youtubeOrigin } from "./youtube/protocol.ts";

interface Connection {
  id: string;
  targetId: string;
  database?: string;
  token: string;
  target: NotionTarget;
}

interface Settings extends NotionPreferences {
  connection?: Connection;
}

interface Feedback {
  message: string;
  tested?: { database: string; token: string };
}

const feedbackKey = "notion-settings-feedback";

// Web storage in a content script belongs to the host page. Keep the token in
// the extension's IndexedDB so it never enters content-accessible chrome.storage.
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("notion", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("settings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  }));
}

async function settingsRecord(next?: Settings) {
  const db = await openDatabase();
  return new Promise<Settings | Connection | undefined>((resolve, reject) => {
    const transaction = db.transaction(
      "settings",
      next === undefined ? "readonly" : "readwrite",
    );
    const settings = transaction.objectStore("settings");
    const request =
      next === undefined
        ? settings.get("connection")
        : settings.put(next, "connection");
    transaction.oncomplete = () =>
      resolve(next === undefined ? request.result : undefined);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function loadSettings(): Promise<Settings> {
  const record = await settingsRecord();
  // An existing connection was explicitly configured for auto-save.
  if (record && "targetId" in record)
    return { enabled: true, autoSave: true, connection: record };
  return record ?? { enabled: false, autoSave: false };
}

async function readFeedback(): Promise<Feedback | undefined> {
  const stored = await chrome.storage.session.get<{ [feedbackKey]?: Feedback }>(
    feedbackKey,
  );
  return stored[feedbackKey];
}

function popupSettings(
  settings: Settings,
  feedback?: Feedback,
): NotionSettingsReply {
  const { enabled, autoSave, connection } = settings;
  return {
    enabled,
    autoSave,
    database:
      feedback?.tested?.database ??
      connection?.database ??
      connection?.targetId ??
      "",
    hasToken: Boolean(feedback?.tested?.token || connection?.token),
    feedback: feedback?.message,
  };
}

let settingsUpdates = Promise.resolve();
const pendingSaves = new Map<string, Promise<string>>();

async function settingsReply(
  message: Record<string, unknown>,
  permission?: Promise<boolean>,
): Promise<NotionSettingsReply> {
  const settings = await loadSettings();
  if (message.type === notionMessage.settings)
    return popupSettings(settings, await readFeedback());
  if (message.type === notionMessage.preferences) {
    if (typeof message.enabled === "boolean")
      settings.enabled = message.enabled;
    if (typeof message.autoSave === "boolean")
      settings.autoSave = message.autoSave;
    await settingsRecord(settings);
    return popupSettings(settings);
  }

  const database =
    typeof message.database === "string" ? message.database.trim() : "";
  const targetId = notionTargetId(database);
  if (!targetId)
    throw new NotionError("Enter a Notion database link or data source ID.");
  const tokenInput =
    typeof message.token === "string" ? message.token.trim() : "";
  const token =
    tokenInput ||
    (await readFeedback())?.tested?.token ||
    settings.connection?.token;
  if (!token || !/^[a-zA-Z0-9_-]{1,512}$/.test(token))
    throw new NotionError("Enter a valid Notion internal integration token.");
  if (!(await permission))
    throw new NotionError(
      "Allow access to api.notion.com to connect the database.",
    );

  const target = await resolveNotionTarget(token, targetId);
  const testing = message.type === notionMessage.test;
  const feedback: Feedback = testing
    ? {
        message:
          "Token and database verified. Saving requires Insert content permission. Undo requires Update content permission.",
        tested: { database, token },
      }
    : { message: "Notion settings saved." };
  if (!testing) {
    settings.connection = {
      id: crypto.randomUUID(),
      targetId,
      database,
      token,
      target,
    };
    await settingsRecord(settings);
  }
  // Chrome may close the popup while showing its native permission prompt.
  // Keep the result and a successfully tested draft in trusted session storage.
  await chrome.storage.session.set({ [feedbackKey]: feedback });
  return popupSettings(settings, feedback);
}

function wordFromMessage(
  message: Record<string, unknown>,
): NotionWord | undefined {
  const { word, context, startMs, videoId } = message;
  if (
    !isVideoId(videoId) ||
    typeof word !== "string" ||
    !dictionaryWord(word) ||
    typeof context !== "string" ||
    context.length > 16000 ||
    !context.includes(word) ||
    typeof startMs !== "number" ||
    !Number.isFinite(startMs) ||
    startMs < 0 ||
    startMs > Number.MAX_SAFE_INTEGER
  )
    return;
  return { word, context, startMs, videoId };
}

async function undoReceiptData(
  connection: Connection,
  tabId: number,
  documentId: string,
  pageId: string,
) {
  const encoder = new TextEncoder();
  // Bind each created page to the connection and originating document. The
  // receipt stays verifiable after the worker is suspended without a save log.
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(connection.token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  const data = encoder.encode(
    JSON.stringify([
      notionMessage.undo,
      connection.id,
      tabId,
      documentId,
      pageId,
    ]),
  );
  return { key, data };
}

async function undoReply(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender,
): Promise<NotionUndoReply> {
  const pageId = notionId(message.pageId);
  const { proof } = message;
  const tabId = sender.tab?.id;
  const { documentId } = sender;
  const { enabled, connection } = await loadSettings();
  if (
    !enabled ||
    !connection ||
    !pageId ||
    typeof proof !== "string" ||
    !/^[A-Za-z0-9+/]{43}=$/.test(proof) ||
    tabId === undefined ||
    !documentId
  )
    return { error: "This Notion save can no longer be undone here." };
  const { key, data } = await undoReceiptData(
    connection,
    tabId,
    documentId,
    pageId,
  );
  const signature = Uint8Array.from(atob(proof), (character) =>
    character.charCodeAt(0),
  );
  if (!(await crypto.subtle.verify("HMAC", key, signature, data)))
    return { error: "This Notion save can no longer be undone here." };
  if (!(await chrome.permissions.contains(notionPermission)))
    return {
      error:
        "Test the connection in extension settings to restore Notion access.",
    };
  await trashNotionPage(connection.token, pageId);
  return { undone: true };
}

async function watchReply(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender,
): Promise<NotionWordSettings | NotionSaveReply> {
  const granted =
    message.type === notionMessage.save &&
    (await chrome.permissions.contains(notionPermission));
  const { enabled, autoSave, connection } = await loadSettings();
  if (message.type === notionMessage.connection)
    return {
      enabled,
      autoSave,
      connectionId: enabled ? connection?.id : undefined,
    };
  if (!enabled || (message.mode === "automatic" && !autoSave))
    return { saved: false };
  if (message.mode !== "automatic" && message.mode !== "manual")
    return { saved: false };
  if (!connection)
    return { error: "Add your Notion database in extension settings." };
  if (connection.id !== message.connectionId) return { saved: false };
  const word = wordFromMessage(message);
  if (!word) return { error: "This caption could not be saved to Notion." };
  if (!granted)
    return {
      error:
        "Test the connection in extension settings to restore Notion access.",
    };

  const tabId = sender.tab?.id;
  const { documentId } = sender;
  if (tabId === undefined || !documentId) return { saved: false };
  // YouTube changes videos within one document. sender.url can retain the old
  // watch URL, so ask the originating content script to check its live session.
  const current = await chrome.tabs
    .sendMessage(
      tabId,
      { type: notionMessage.checkVideo, videoId: word.videoId },
      { documentId },
    )
    .catch(() => false);
  if (current !== true)
    return {
      error: "The video changed. Select a word from the current caption.",
    };

  const key = JSON.stringify([connection.id, word]);
  let pending = pendingSaves.get(key);
  if (!pending) {
    pending = saveNotionWord(connection.token, connection.target, word).finally(
      () => pendingSaves.delete(key),
    );
    pendingSaves.set(key, pending);
  }
  const pageId = await pending;
  const receipt = await undoReceiptData(connection, tabId, documentId, pageId);
  const proof = await crypto.subtle.sign("HMAC", receipt.key, receipt.data);
  return {
    saved: true,
    undo: {
      pageId,
      proof: btoa(String.fromCharCode(...new Uint8Array(proof))),
    },
  };
}

export function handleNotionMessage(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender,
  sendResponse: (reply: unknown) => void,
) {
  const feedbackForError = (error: unknown) =>
    error instanceof NotionError
      ? error.message
      : "Notion is unavailable. Try again.";

  if (
    message.type === notionMessage.settings ||
    message.type === notionMessage.preferences ||
    message.type === notionMessage.connect ||
    message.type === notionMessage.test
  ) {
    if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
    const checking =
      message.type === notionMessage.connect ||
      message.type === notionMessage.test;
    // The submit gesture survives one runtime message. Request permission before awaiting storage.
    const permission = checking
      ? chrome.permissions.request(notionPermission).catch(() => false)
      : undefined;
    const result = settingsUpdates.then(async () => {
      try {
        return await settingsReply(message, permission);
      } catch (error) {
        const message = feedbackForError(error);
        if (checking)
          await chrome.storage.session.set({ [feedbackKey]: { message } });
        return { error: message };
      }
    });
    settingsUpdates = result.then(
      () => {},
      () => {},
    );
    void result.then(sendResponse, (error) =>
      sendResponse({ error: feedbackForError(error) }),
    );
    return true;
  }

  if (
    message.type === notionMessage.connection ||
    message.type === notionMessage.save ||
    message.type === notionMessage.undo
  ) {
    if (sender.frameId !== 0 || sender.origin !== youtubeOrigin) return false;
    const result =
      message.type === notionMessage.undo
        ? undoReply(message, sender)
        : watchReply(message, sender);
    void result.then(sendResponse, (error) =>
      sendResponse({ error: feedbackForError(error) }),
    );
    return true;
  }
}
