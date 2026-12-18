import {
  dictionaryLookup,
  dictionaryMessage,
  dictionaryWord,
  readDictionary,
} from "./core/dictionary.ts";
import {
  defaults,
  progressActions,
  validatedSettings,
} from "./core/preferences.ts";
import type { Progress, ProgressAction } from "./core/preferences.ts";
import { handleNotionMessage } from "./notion-background.ts";
import { isRecord, isVideoId, youtubeOrigin } from "./youtube/protocol.ts";

let dictionary: ReturnType<typeof readDictionary> | undefined;
function loadDictionary() {
  return (dictionary ??= fetch(chrome.runtime.getURL("ecdict.json.gz"))
    .then(readDictionary)
    .catch((error: unknown) => {
      dictionary = undefined;
      throw error;
    }));
}

let updates = Promise.resolve();
function write<T>(update: () => Promise<T>) {
  const result = updates.then(update);
  updates = result.then(
    () => {},
    () => {},
  );
  return result;
}

chrome.runtime.onMessage.addListener(
  (message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !isRecord(message)) return false;
    const notion = handleNotionMessage(message, sender, sendResponse);
    if (notion !== undefined) return notion;
    const fromPopup = sender.url === chrome.runtime.getURL("popup.html");
    const fromYouTube =
      sender.url?.startsWith(youtubeOrigin + "/") && sender.frameId === 0;
    if (!fromPopup && !fromYouTube) return false;

    if (message.type === dictionaryMessage) {
      // After YouTube navigates to a video in the same document, Chrome can
      // still report the original page URL. The content script checks the live URL.
      if (!fromYouTube) return false;
      const word =
        typeof message.word === "string" && dictionaryWord(message.word);
      if (!word) return false;
      void loadDictionary()
        .then((entries) => dictionaryLookup(entries, word))
        .then(sendResponse, () => sendResponse({ kind: "error" }));
      return true;
    }

    if (fromYouTube && message.type === "load" && isVideoId(message.videoId)) {
      const progressKey = "progress:" + message.videoId;
      void updates
        .then(() => chrome.storage.local.get(["settings", progressKey]))
        .then(
          (result) =>
            sendResponse({
              settings: { ...defaults, ...validatedSettings(result.settings) },
              progress: result[progressKey],
            }),
          () => sendResponse({ error: true }),
        );
      return true;
    }

    if (message.type === "settings") {
      const patch = validatedSettings(message.patch);
      void write(async () => {
        const { settings } = await chrome.storage.local.get("settings");
        await chrome.storage.local.set({
          settings: { ...defaults, ...validatedSettings(settings), ...patch },
        });
      }).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ error: true }),
      );
      return true;
    }

    if (
      fromYouTube &&
      message.type === "progress" &&
      isVideoId(message.videoId) &&
      typeof message.index === "number" &&
      Number.isSafeInteger(message.index) &&
      message.index >= 0 &&
      typeof message.cueStartMs === "number" &&
      Number.isFinite(message.cueStartMs) &&
      message.cueStartMs >= 0 &&
      typeof message.completed === "boolean" &&
      Array.isArray(message.actions) &&
      message.actions.length <= 2 &&
      message.actions.every((action) => progressActions.includes(action))
    ) {
      const key = "progress:" + message.videoId;
      const { index, cueStartMs, completed } = message;
      const actions = new Set<ProgressAction>(message.actions);
      void write(async () => {
        const stored = await chrome.storage.local.get(key);
        const previous = stored[key] as Progress | undefined;
        const progress: Progress = {
          ...previous,
          lastCue: index,
          cueStartMs,
          completed,
          updatedAt: Date.now(),
        };
        for (const action of actions)
          progress[action] = (progress[action] ?? 0) + 1;
        await chrome.storage.local.set({ [key]: progress });
        const records = await chrome.storage.local.get();
        const keys = Object.keys(records).filter((item) =>
          item.startsWith("progress:"),
        );
        if (keys.length > 200) {
          const updatedAt = (name: string) => {
            const record = records[name];
            return isRecord(record) && typeof record.updatedAt === "number"
              ? record.updatedAt
              : 0;
          };
          keys.sort((left, right) => updatedAt(left) - updatedAt(right));
          await chrome.storage.local.remove(keys.slice(0, keys.length - 200));
        }
      }).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ error: true }),
      );
      return true;
    }
    return false;
  },
);
