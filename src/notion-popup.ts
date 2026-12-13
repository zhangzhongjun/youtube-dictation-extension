import { notionMessage } from "./notion-messages.ts";
import type {
  NotionPreferences,
  NotionSettingsReply,
} from "./notion-messages.ts";

const panel = document.querySelector<HTMLDetailsElement>("#notion-panel")!;
const form = document.querySelector<HTMLFormElement>("#notion-form")!;
const fields = document.querySelector<HTMLFieldSetElement>("#notion-settings")!;
const database = document.querySelector<HTMLInputElement>("#notion-database")!;
const token = document.querySelector<HTMLInputElement>("#notion-token")!;
const enabled = document.querySelector<HTMLInputElement>("#notion-enabled")!;
const autoSave = document.querySelector<HTMLInputElement>("#notion-auto")!;
const test = document.querySelector<HTMLButtonElement>("#notion-test")!;
const status = document.querySelector("#notion-status")!;

let preferences: NotionPreferences = { enabled: false, autoSave: false };

function renderPreferences(next: NotionPreferences) {
  preferences = { enabled: next.enabled, autoSave: next.autoSave };
  enabled.checked = next.enabled;
  autoSave.checked = next.autoSave;
  autoSave.disabled = !next.enabled;
}

function settingsStatus() {
  if (!preferences.enabled) return "Notion vocabulary is off.";
  return preferences.autoSave
    ? "Notion vocabulary and auto-save are on."
    : "Notion vocabulary is on. Use Save to Notion in the word card.";
}

function renderSettings(reply: NotionSettingsReply) {
  if ("error" in reply) {
    status.textContent = reply.error;
    return;
  }
  renderPreferences(reply);
  database.value = reply.database;
  token.value = "";
  token.required = !reply.hasToken;
  token.placeholder = reply.hasToken ? "Leave blank to keep current token" : "";
  status.textContent = reply.feedback ?? settingsStatus();
}

async function updatePreference(patch: Partial<NotionPreferences>) {
  fields.disabled = true;
  try {
    const reply: NotionSettingsReply = await chrome.runtime.sendMessage({
      type: notionMessage.preferences,
      ...patch,
    });
    if ("error" in reply) throw new Error(reply.error);
    renderPreferences(reply);
    status.textContent = settingsStatus();
  } catch {
    renderPreferences(preferences);
    status.textContent = "Could not change the Notion setting. Try again.";
  } finally {
    fields.disabled = false;
  }
}

enabled.addEventListener("change", () =>
  updatePreference({ enabled: enabled.checked }),
);
autoSave.addEventListener("change", () =>
  updatePreference({ autoSave: autoSave.checked }),
);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const testing = event.submitter === test;
  const message = {
    type: testing ? notionMessage.test : notionMessage.connect,
    database: database.value,
    token: token.value,
  };
  fields.disabled = true;
  status.textContent = "Checking your Notion database…";
  try {
    renderSettings(await chrome.runtime.sendMessage(message));
  } catch {
    status.textContent = "Could not check Notion. Try again.";
  } finally {
    fields.disabled = false;
  }
});

void chrome.runtime
  .sendMessage({ type: notionMessage.settings })
  .then((reply: NotionSettingsReply) => {
    if (!("error" in reply) && reply.feedback) panel.open = true;
    renderSettings(reply);
  })
  .catch(() => {
    status.textContent =
      "Could not read Notion settings. Reopen the popup and try again.";
  })
  .finally(() => {
    fields.disabled = false;
  });
