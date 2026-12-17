import { defaults, validatedSettings } from "./core/preferences.ts";
import type { Preferences } from "./core/preferences.ts";
import "./notion-popup.ts";
import { toolbarNamespace } from "./toolbar.ts";
import type {
  ToolbarAction,
  ToolbarCommand,
  ToolbarStatus,
} from "./toolbar.ts";
import type { CaptionOption } from "./youtube/tracks.ts";

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const enabled = element<HTMLButtonElement>("enabled");
const enabledLabel = element("enabled-label");
const statusText = element("status");
const study = element<HTMLSelectElement>("study-track");
const second = element<HTMLSelectElement>("second-line");
const dictation = element<HTMLButtonElement>("dictation");
const typing = element<HTMLButtonElement>("typing");
const resume = element<HTMLButtonElement>("resume");
const retry = element<HTMLButtonElement>("retry");
const preferences = element<HTMLFieldSetElement>("preferences");
const theme = element<HTMLSelectElement>("theme");
const speed = element<HTMLSelectElement>("speed");
const strictness = element<HTMLSelectElement>("strictness");
const delay = element<HTMLInputElement>("delay");
const karaoke = element<HTMLInputElement>("karaoke");
const estimates = element<HTMLInputElement>("estimates");
const sounds = element<HTMLInputElement>("sounds");
const error = element("error");
const dark = matchMedia("(prefers-color-scheme: dark)");

let settings: Preferences = { ...defaults };
let video: ToolbarStatus | null | undefined;
let tabId: number | undefined;
let checking = false;
let sending = false;

function setError(message = "") {
  error.textContent = message;
  error.hidden = !message;
}

function setOptions(
  select: HTMLSelectElement,
  options: CaptionOption[],
  value: string,
  fallback: CaptionOption,
) {
  const choices = options.length ? options : [fallback];
  const signature = JSON.stringify(choices);
  if (signature !== select.dataset.options) {
    select.replaceChildren(
      ...choices.map(([value, label]) => new Option(label, value)),
    );
    select.dataset.options = signature;
  }
  const selected = choices.some(([option]) => option === value)
    ? value
    : choices[0][0];
  if (select.value !== selected) select.value = selected;
}

function renderVideo() {
  let description = "Checking the active tab…";
  if (video === null)
    description = "Open a YouTube video to use captions and practice.";
  if (video) {
    description = "Captions are ready.";
    if (video.status) description = video.status;
    if (video.practicing && !video.canRetry)
      description = "Practice is open on YouTube.";
    if (!settings.enabled) description = "Subtitles are off.";
  }
  if (statusText.textContent !== description)
    statusText.textContent = description;

  const studyTracks = settings.enabled ? (video?.studyTracks ?? []) : [];
  const secondLines = settings.enabled ? (video?.secondLines ?? []) : [];
  const available = settings.enabled && !sending;
  study.disabled = !available || !studyTracks.length;
  second.disabled = !available || secondLines.length < 2;
  if (!sending) {
    setOptions(study, studyTracks, video?.source ?? "", ["", "Unavailable"]);
    setOptions(second, secondLines, video?.secondary ?? "", ["", "Off"]);
  }
  dictation.disabled = typing.disabled = !available || !video?.canStart;
  resume.hidden = !settings.enabled || !video?.canResume;
  retry.hidden = !settings.enabled || !video?.canRetry;
  resume.disabled = retry.disabled = !available;
}

function renderSettings() {
  enabled.setAttribute("aria-checked", String(settings.enabled));
  enabledLabel.textContent = settings.enabled ? "On" : "Off";
  theme.value = settings.theme;
  speed.value = String(settings.speed);
  strictness.value = settings.strictness;
  if (document.activeElement !== delay) delay.value = String(settings.offsetMs);
  karaoke.checked = settings.karaoke;
  estimates.checked = settings.useEstimatedTiming;
  estimates.disabled = !settings.karaoke;
  sounds.checked = settings.typingSounds;
  document.documentElement.dataset.theme =
    settings.theme === "system"
      ? dark.matches
        ? "dark"
        : "light"
      : settings.theme;
  renderVideo();
}

async function save(patch: Partial<Preferences>) {
  setError();
  try {
    const reply = await chrome.runtime.sendMessage({ type: "settings", patch });
    if (!reply?.ok) throw new Error();
  } catch {
    setError("Couldn’t save the setting. Try again.");
    renderSettings();
  }
}

function send(command: ToolbarCommand) {
  if (tabId === undefined) return Promise.resolve(null);
  return chrome.tabs.sendMessage(
    tabId,
    { namespace: toolbarNamespace, ...command },
    { frameId: 0 },
  );
}

async function refresh() {
  if (checking || sending) return;
  checking = true;
  try {
    video = (await send({ kind: "status" })) ?? null;
  } catch {
    video = null;
  } finally {
    checking = false;
    renderVideo();
  }
}

async function run(action: ToolbarAction) {
  if (!video || sending) return;
  const videoId = video.videoId;
  sending = true;
  const practice =
    action.kind === "dictation" ||
    action.kind === "typing" ||
    action.kind === "resume";
  setError();
  renderVideo();
  try {
    const reply = await send({ ...action, videoId });
    if (!reply?.ok) throw new Error();
    if (practice && !(await chrome.tabs.getCurrent())) window.close();
  } catch {
    setError(
      practice
        ? "Open the video and try starting practice again."
        : action.kind === "retry"
          ? "Couldn’t retry loading subtitles. Try again."
          : "Couldn’t change the subtitle track. Try again.",
    );
  } finally {
    sending = false;
    void refresh();
  }
}

enabled.addEventListener("click", async () => {
  enabled.disabled = true;
  await save({ enabled: !settings.enabled });
  enabled.disabled = false;
});
theme.addEventListener("change", () =>
  save({ theme: theme.value as Preferences["theme"] }),
);
speed.addEventListener("change", () => save({ speed: Number(speed.value) }));
strictness.addEventListener("change", () =>
  save({
    strictness: strictness.value as Preferences["strictness"],
  }),
);
delay.addEventListener("change", () => {
  if (delay.value === "") delay.value = String(settings.offsetMs);
  else void save({ offsetMs: delay.valueAsNumber });
});
karaoke.addEventListener("change", () => save({ karaoke: karaoke.checked }));
estimates.addEventListener("change", () =>
  save({ useEstimatedTiming: estimates.checked }),
);
sounds.addEventListener("change", () => save({ typingSounds: sounds.checked }));
study.addEventListener("change", () =>
  run({ kind: "study", value: study.value }),
);
second.addEventListener("change", () =>
  run({ kind: "second-line", value: second.value }),
);
dictation.addEventListener("click", () => run({ kind: "dictation" }));
typing.addEventListener("click", () => run({ kind: "typing" }));
resume.addEventListener("click", () => run({ kind: "resume" }));
retry.addEventListener("click", () => run({ kind: "retry" }));
dark.addEventListener("change", renderSettings);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  settings = { ...defaults, ...validatedSettings(changes.settings.newValue) };
  renderSettings();
});

async function initialize() {
  renderSettings();
  try {
    const stored = await chrome.storage.local.get("settings");
    settings = { ...defaults, ...validatedSettings(stored.settings) };
    enabled.disabled = preferences.disabled = false;
    renderSettings();
  } catch {
    setError("Couldn’t read settings. Close and reopen the toolbar.");
  }
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    tabId = tab?.id;
  } catch {
    setError("Couldn’t check the active tab.");
  }
  void refresh();
  window.setInterval(refresh, 750);
}

void initialize();
