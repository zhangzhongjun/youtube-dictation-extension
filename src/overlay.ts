import { CaptionControls } from "./caption-controls.ts";
import type { CaptionControlHandlers } from "./caption-controls.ts";
import { matchingPrefixWords, maxAnswerLength } from "./core/answers.ts";
import type { Score } from "./core/answers.ts";
import type { Cue } from "./core/captions.ts";
import type { Practice, PracticeMode } from "./core/practice.ts";
import {
  defaults,
  shortcutKeys,
  transportActions,
} from "./core/preferences.ts";
import type {
  Preferences,
  Theme,
  TransportAction,
} from "./core/preferences.ts";
import { matchTyping } from "./core/typing.ts";
import type { TypingMatch } from "./core/typing.ts";
import {
  hasArrowReplay,
  practiceShortcutLabel,
  replayArrow,
} from "./shortcuts.ts";
import type { Track, Translation } from "./youtube/protocol.ts";
import { secondLineOptions, studyOptions } from "./youtube/tracks.ts";
import css from "./overlay.css";

export type Action =
  | "start"
  | "start-typing"
  | "resume"
  | "exit"
  | "submit"
  | "reveal"
  | TransportAction
  | "retry"
  | "hide";
interface Handlers {
  captions: CaptionControlHandlers;
  action: (action: Action) => void;
  edit: (text: string) => void;
  segmentationLog: () => string | undefined;
  settings: (patch: Partial<Preferences>) => void;
  source: (trackId: string) => void;
  secondary: (language: string) => void;
}

interface TypingPart {
  from: number;
  to: number;
  element: HTMLElement;
  typed: HTMLElement;
  rest: Text;
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function options(
  select: HTMLSelectElement,
  values: readonly [string, string][],
  selected: string,
) {
  select.replaceChildren(
    ...values.map(([value, label]) => new Option(label, value)),
  );
  select.value = selected;
}

export class Overlay {
  readonly host = document.createElement("youtube-dictation");
  readonly #root = this.host.attachShadow({ mode: "open" });
  readonly #captions = node("div", "captions");
  readonly #primary = node("div", "primary");
  readonly #secondary = node("div", "secondary");
  readonly captionControls: CaptionControls;
  readonly #practice = node("section", "practice");
  readonly #title = node("h2", "practice-title", "Dictation");
  readonly #line = node("strong");
  readonly #copyLog = node("button", undefined, "Copy segmentation log");
  readonly #copyStatus = node("span", "status");
  readonly #prompt = node("p", "hint");
  readonly #typingCaptions = node("div", "typing-captions");
  readonly #typingTarget = node("div", "typing-target");
  readonly #typingCaption = node("span", "visually-hidden");
  readonly #typingInput = node("textarea", "typing-input");
  readonly #typingDisplay = node("span", "typing-display");
  readonly #typingNext = node("span", "typing-next");
  readonly #typingResize = new ResizeObserver(() =>
    this.#positionTypingCursor(),
  );
  readonly #answer = node("p", "answer");
  readonly #answerTranslation = node("p", "answer-translation");
  readonly #form = node("form");
  readonly #check = node("div", "check");
  readonly #input = node("textarea");
  readonly #live = node("span", "live-match");
  readonly #feedback = node("ul", "diff");
  readonly #source = node("select");
  readonly #secondarySelect = node("select");
  readonly #speed = node("select");
  readonly #strict = node("select");
  readonly #offset = node("input");
  readonly #karaoke = node("button", "setting-button", "Word highlight");
  readonly #useEstimatedTiming = node(
    "button",
    "setting-button",
    "Estimated timing",
  );
  readonly #typingSounds = node("button", "setting-button", "Typing sounds");
  readonly #settings = node("div", "settings-bar");
  readonly #settingsMenu = node("details", "settings-menu");
  readonly #buttons = new Map<Action, HTMLButtonElement>();
  readonly #shortcutSelects = new Map<TransportAction, HTMLSelectElement>();
  readonly #shortcutHints = new Map<TransportAction, HTMLElement>();
  readonly #dark = matchMedia("(prefers-color-scheme: dark)");
  #answerBeforeAd: HTMLTextAreaElement | undefined;
  readonly #applyTheme = () => {
    this.host.dataset.theme =
      this.#theme === "system"
        ? this.#dark.matches
          ? "dark"
          : "light"
        : this.#theme;
  };
  #theme: Theme = defaults.theme;
  #shortcuts = defaults.shortcuts;
  #anchor: HTMLElement | null = null;
  #layoutEvents: AbortController | undefined;
  #layoutResize: ResizeObserver | undefined;
  #cue: Cue | undefined;
  #translation = "";
  #marks: HTMLElement[] = [];
  #word = -1;
  #phase: Practice["phase"] = "off";
  #mode: PracticeMode = "dictation";
  #revision = 0;
  #copyingLog = false;
  #compositionRevision: number | undefined;
  #typingCue: Cue | undefined;
  #typingParts: TypingPart[] = [];
  #typingError = false;
  #score: Score | undefined;

  constructor(handlers: Handlers) {
    this.#dark.addEventListener("change", this.#applyTheme);
    const button = (action: Action, label: string, className?: string) => {
      const element = node("button", className, label);
      element.type = action === "submit" ? "submit" : "button";
      if (action !== "submit")
        element.addEventListener("click", () => handlers.action(action));
      this.#buttons.set(action, element);
      return element;
    };

    const style = node("style");
    style.textContent = css;
    this.#root.append(style);
    const station = node("div", "station");
    const timing = node("span", undefined, "Estimated timing");
    timing.id = "estimated-timing";
    timing.hidden = true;
    this.#captions.append(this.#primary, this.#secondary, timing);
    this.captionControls = new CaptionControls(
      this.#root,
      this.#captions,
      this.#primary,
      handlers.captions,
      this.#typingTarget,
      this.#typingInput,
    );
    this.#primary.dir = "auto";
    this.#secondary.dir = "auto";
    this.#secondary.hidden = true;
    this.#captions.hidden = true;
    this.#practice.hidden = true;
    this.#answerTranslation.hidden = true;
    this.#feedback.hidden = true;
    this.#practice.setAttribute("aria-label", "Dictation practice");
    this.#prompt.setAttribute("role", "status");
    this.#prompt.id = "practice-status";
    this.#typingCaption.id = "typing-caption";
    this.#typingTarget.dir = "auto";
    this.#typingCaptions.hidden = true;
    this.#typingNext.setAttribute("aria-hidden", "true");
    this.#typingTarget.append(
      this.#typingCaption,
      this.#typingInput,
      this.#typingDisplay,
    );
    this.#typingCaptions.append(this.#typingTarget);
    this.#typingResize.observe(this.#typingTarget);

    this.#input.rows = 2;
    this.#typingInput.rows = 1;
    for (const input of [this.#input, this.#typingInput]) {
      input.maxLength = maxAnswerLength;
      input.spellcheck = false;
      input.autocapitalize = "off";
      input.setAttribute("autocomplete", "off");
    }
    this.#input.setAttribute("aria-label", "Type what you heard");
    this.#input.setAttribute("aria-describedby", this.#prompt.id);
    this.#input.placeholder = "Type what you heard";
    this.#typingInput.setAttribute("aria-label", "Copy the caption");
    this.#typingInput.setAttribute(
      "aria-describedby",
      `${this.#typingCaption.id} ${this.#prompt.id}`,
    );
    this.#typingTarget.addEventListener("click", (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".dictionary-card")
      )
        return;
      if (!this.#typingInput.hidden)
        this.#typingInput.focus({ preventScroll: true });
    });
    this.#typingInput.addEventListener("compositionstart", () => {
      this.#compositionRevision = this.#revision;
    });
    this.#typingInput.addEventListener("compositionend", () => {
      const revision = this.#compositionRevision;
      this.#compositionRevision = undefined;
      if (this.#mode === "typing" && revision === this.#revision)
        handlers.edit(this.#typingInput.value);
    });
    this.#typingInput.addEventListener("beforeinput", (event) => {
      const input = this.#typingInput;
      if (
        this.#typingError &&
        event instanceof InputEvent &&
        !event.isComposing &&
        event.inputType === "insertText" &&
        input.selectionStart === input.value.length
      )
        event.preventDefault();
    });
    this.#typingInput.addEventListener("input", (event) => {
      if (
        this.#compositionRevision === this.#revision ||
        (event instanceof InputEvent && event.isComposing)
      )
        return;
      this.#compositionRevision = undefined;
      handlers.edit(this.#typingInput.value);
    });
    this.#typingInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229)
        event.preventDefault();
    });
    this.#input.addEventListener("input", () =>
      handlers.edit(this.#input.value),
    );
    this.#form.addEventListener("submit", (event) => {
      event.preventDefault();
      handlers.action("submit");
    });
    this.#input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229)
        return;
      event.preventDefault();
      if (!event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey)
        this.#form.requestSubmit();
    });
    this.#root.addEventListener("keydown", (event) => event.stopPropagation());

    this.#check.append(this.#live, button("submit", "Check", "accent"));
    this.#form.append(this.#input, this.#check);
    const header = node("header");
    const heading = node("div", "practice-heading");
    heading.append(this.#title, this.#line);
    const tools = node("div", "control-group");
    this.#copyLog.type = "button";
    this.#copyLog.hidden = true;
    this.#copyLog.title =
      "Copies the video link, nearby captions, and playback timing without your typing.";
    this.#copyStatus.setAttribute("role", "status");
    this.#copyStatus.hidden = true;
    this.#copyLog.addEventListener(
      "click",
      () => void this.#copySegmentationLog(handlers.segmentationLog),
    );
    tools.append(this.#copyLog, this.#copyStatus, button("exit", "Exit"));
    header.append(heading, tools);
    const controls = node("div", "controls");
    const transport = node("div", "control-group");
    transport.append(
      button("previous", "Previous"),
      button("replay", "Replay", "replay"),
      button("next", "Next"),
    );
    const decisions = node("div", "control-group");
    decisions.append(button("reveal", "Reveal"), button("skip", "Skip"));
    controls.append(transport, decisions);
    this.#practice.append(
      header,
      this.#prompt,
      this.#typingCaptions,
      this.#form,
      this.#feedback,
      this.#answer,
      this.#answerTranslation,
      controls,
    );

    this.#settings.setAttribute("role", "group");
    this.#settings.setAttribute("aria-label", "Caption and practice options");
    this.#settingsMenu.append(
      node("summary", undefined, "Settings"),
      this.#settings,
    );
    const selectPill = (label: string, select: HTMLSelectElement) => {
      const pill = node("label", "select-pill");
      pill.append(node("span", undefined, label), select);
      return pill;
    };
    this.#karaoke.type = "button";
    this.#useEstimatedTiming.type = "button";
    this.#typingSounds.type = "button";
    this.#offset.type = "number";
    this.#offset.min = "-2000";
    this.#offset.max = "2000";
    this.#offset.step = "50";
    const setOffset = () =>
      handlers.settings({ offsetMs: Number(this.#offset.value) });
    const stepper = node("div", "offset-pill");
    const stepperLabel = node("label", undefined, "Delay");
    stepperLabel.htmlFor = "subtitle-offset";
    this.#offset.id = stepperLabel.htmlFor;
    this.#offset.setAttribute("aria-label", "Subtitle delay (ms)");
    const step = (direction: "down" | "up") => {
      const control = node(
        "button",
        "offset-step",
        direction === "up" ? "+" : "−",
      );
      control.type = "button";
      const label =
        direction === "up"
          ? "Increase subtitle delay"
          : "Decrease subtitle delay";
      control.setAttribute("aria-label", label);
      control.title = `${label} by 50 ms`;
      control.addEventListener("click", () => {
        if (direction === "up") this.#offset.stepUp();
        else this.#offset.stepDown();
        setOffset();
      });
      return control;
    };
    stepper.append(
      stepperLabel,
      step("down"),
      this.#offset,
      node("span", "unit", "ms"),
      step("up"),
    );
    this.#source.disabled = true;
    this.#secondarySelect.disabled = true;
    options(this.#source, [["", "Unavailable"]], "");
    options(this.#secondarySelect, [["", "Off"]], "");
    options(
      this.#speed,
      [
        ["0.5", "0.5×"],
        ["0.75", "0.75×"],
        ["1", "1×"],
      ],
      "1",
    );
    options(
      this.#strict,
      [
        ["relaxed", "Relaxed"],
        ["standard", "Standard"],
        ["strict", "Strict"],
      ],
      "standard",
    );
    this.#settings.append(
      selectPill("Study track", this.#source),
      selectPill("Second line", this.#secondarySelect),
      selectPill("Practice speed", this.#speed),
      selectPill("Answer check", this.#strict),
      stepper,
      this.#karaoke,
      this.#useEstimatedTiming,
      this.#typingSounds,
      button("hide", "Hide on YouTube", "setting-button"),
    );
    const shortcuts = node("fieldset", "shortcuts");
    shortcuts.append(node("legend", undefined, "Practice shortcuts"));
    for (const action of transportActions) {
      const control = this.#buttons.get(action)!;
      const label = control.textContent!;
      const hint = node("kbd", "shortcut-key");
      hint.setAttribute("aria-hidden", "true");
      control.append(hint);
      const select = node("select");
      select.setAttribute("aria-label", `${label} shortcut`);
      options(
        select,
        shortcutKeys.map((key) => [
          key,
          `${action === "replay" && hasArrowReplay(key) ? "↑ in answer / " : ""}${practiceShortcutLabel(key)}`,
        ]),
        this.#shortcuts[action],
      );
      select.addEventListener("change", () => {
        handlers.settings({
          shortcuts: { ...this.#shortcuts, [action]: select.value },
        });
      });
      this.#shortcutSelects.set(action, select);
      this.#shortcutHints.set(action, hint);
      shortcuts.append(selectPill(label, select));
    }
    this.#settings.append(shortcuts);
    this.#source.addEventListener("change", () =>
      handlers.source(this.#source.value),
    );
    this.#secondarySelect.addEventListener("change", () =>
      handlers.secondary(this.#secondarySelect.value),
    );
    this.#speed.addEventListener("change", () =>
      handlers.settings({ speed: Number(this.#speed.value) }),
    );
    this.#strict.addEventListener("change", () =>
      handlers.settings({
        strictness: this.#strict.value as Preferences["strictness"],
      }),
    );
    this.#offset.addEventListener("change", setOffset);
    this.#karaoke.addEventListener("click", () =>
      handlers.settings({
        karaoke: this.#karaoke.getAttribute("aria-pressed") !== "true",
      }),
    );
    this.#useEstimatedTiming.addEventListener("click", () =>
      handlers.settings({
        useEstimatedTiming:
          this.#useEstimatedTiming.getAttribute("aria-pressed") !== "true",
      }),
    );
    this.#typingSounds.addEventListener("click", () =>
      handlers.settings({
        typingSounds:
          this.#typingSounds.getAttribute("aria-pressed") !== "true",
      }),
    );
    this.#practice.append(this.#settingsMenu);
    station.append(this.#captions, this.#practice);
    this.#root.append(station);
    this.renderPractice({ phase: "off", revision: 0 }, []);
  }

  mount(player: HTMLElement, anchor: HTMLElement | null) {
    this.host.toggleAttribute("data-below-player", !!anchor);
    this.#observeLayout(anchor);
    this.captionControls.mount(player);
    if (
      anchor
        ? anchor.nextElementSibling === this.host
        : this.host.parentElement === player
    ) {
      this.#fitPanel();
      return;
    }

    const focused = this.#root.activeElement;
    if (anchor) anchor.after(this.host);
    else player.append(this.host);
    this.#fitPanel();
    this.captionControls.placeTypingDictionary();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }

  #observeLayout(anchor: HTMLElement | null) {
    if (anchor === this.#anchor) return;
    this.#anchor = anchor;
    this.#layoutEvents?.abort();
    this.#layoutResize?.disconnect();
    if (!anchor) {
      this.host.style.removeProperty("--study-height");
      return;
    }
    this.#layoutEvents = new AbortController();
    const options = { signal: this.#layoutEvents.signal, passive: true };
    window.addEventListener("scroll", this.#fitPanel, options);
    window.addEventListener("resize", this.#fitPanel, options);
    window.visualViewport?.addEventListener("resize", this.#fitPanel, options);
    window.visualViewport?.addEventListener("scroll", this.#fitPanel, options);
    this.#layoutResize ??= new ResizeObserver(this.#fitPanel);
    this.#layoutResize.observe(anchor);
  }

  #fitPanel = () => {
    if (!this.#anchor || this.host.hidden) return;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? window.innerHeight;
    const panelTop = Math.max(top, this.host.getBoundingClientRect().top);
    const available = top + height - panelTop;
    if (available > 0) {
      const value = `${available}px`;
      if (this.host.style.getPropertyValue("--study-height") !== value)
        this.host.style.setProperty("--study-height", value);
    } else {
      this.host.style.removeProperty("--study-height");
    }
  };

  destroy() {
    this.captionControls.destroy();
    this.#typingResize.disconnect();
    this.#dark.removeEventListener("change", this.#applyTheme);
    this.#observeLayout(null);
    this.host.remove();
  }

  settings(settings: Preferences) {
    this.#theme = settings.theme;
    this.#applyTheme();
    this.#speed.value = String(settings.speed);
    this.#strict.value = settings.strictness;
    this.#offset.value = String(settings.offsetMs);
    this.#karaoke.setAttribute("aria-pressed", String(settings.karaoke));
    this.#useEstimatedTiming.setAttribute(
      "aria-pressed",
      String(settings.useEstimatedTiming),
    );
    this.#useEstimatedTiming.disabled = !settings.karaoke;
    this.#typingSounds.setAttribute(
      "aria-pressed",
      String(settings.typingSounds),
    );
    this.#shortcuts = settings.shortcuts;
    const assigned = new Set(Object.values(this.#shortcuts));
    for (const action of transportActions) {
      const key = this.#shortcuts[action];
      const select = this.#shortcutSelects.get(action)!;
      select.value = key;
      for (const option of select.options)
        option.disabled = option.value !== key && assigned.has(option.value);
      const withArrow = action === "replay" && hasArrowReplay(key);
      const label = practiceShortcutLabel(key);
      const button = this.#buttons.get(action)!;
      this.#shortcutHints.get(action)!.textContent =
        `${withArrow ? "↑ / " : ""}${practiceShortcutLabel(key, true)}`;
      button.setAttribute(
        "aria-keyshortcuts",
        withArrow ? `${replayArrow} ${label}` : label,
      );
      if (withArrow)
        button.title = `Replay and keep your draft with ↑ in the answer field or ${label}.`;
      else button.removeAttribute("title");
    }
  }

  isAnswerInput(target: EventTarget | undefined) {
    return target === this.#input || target === this.#typingInput;
  }

  suspendForAd(suspended: boolean) {
    if (this.host.hasAttribute("data-ad") === suspended) return;
    if (suspended) {
      this.#compositionRevision = undefined;
      const focused = this.#root.activeElement;
      if (focused instanceof HTMLTextAreaElement && this.isAnswerInput(focused))
        this.#answerBeforeAd = focused;
      this.captionControls.reset();
    }
    this.host.toggleAttribute("data-ad", suspended);
    if (!suspended) {
      const answer = this.#answerBeforeAd;
      this.#answerBeforeAd = undefined;
      if (answer && !answer.hidden && document.activeElement === document.body)
        answer.focus({ preventScroll: true });
    }
  }

  tracks(
    tracks: Track[],
    translations: Translation[],
    primary: Track | undefined,
    secondary: string,
  ) {
    options(
      this.#source,
      tracks.length ? studyOptions(tracks) : [["", "Unavailable"]],
      primary?.id ?? "",
    );
    this.#source.disabled = tracks.length === 0;
    const second = secondLineOptions(tracks, translations, primary);
    const selected = second.some(([language]) => language === secondary)
      ? secondary
      : "";
    options(this.#secondarySelect, second, selected);
    this.#secondarySelect.disabled = second.length < 2;
    this.captionControls.secondLine(!!selected, second.length > 1);
  }

  renderCaption(cue: Cue | undefined, translation: string, word: number) {
    if (translation !== this.#translation) {
      this.#translation = translation;
      this.#secondary.textContent = translation;
      this.#secondary.hidden = !translation;
    }
    if (cue !== this.#cue) {
      this.#cue = cue;
      this.captionControls.setCue(cue);
      this.#word = -1;
      this.#marks = [];
      this.#captions.hidden = !cue;
      this.#primary.removeAttribute("aria-describedby");
      this.#primary.replaceChildren();
      if (cue) {
        this.#primary.lang = cue.language;
        let start = 0;
        for (const part of cue.words) {
          this.#primary.append(cue.text.slice(start, part.from));
          const mark = node("mark", undefined, part.text);
          mark.classList.toggle("estimated", part.timingSource === "estimated");
          this.#marks.push(mark);
          this.#primary.append(this.captionControls.word(mark, cue));
          start = part.to;
        }
        this.#primary.append(cue.text.slice(start));
      }
    }
    if (word !== this.#word) {
      this.#marks[this.#word]?.classList.remove("current");
      this.#marks[word]?.classList.add("current");
      if (cue?.words[word]?.timingSource === "estimated")
        this.#primary.setAttribute("aria-describedby", "estimated-timing");
      else this.#primary.removeAttribute("aria-describedby");
      this.#word = word;
    }
  }

  renderPractice(state: Practice, cues: readonly Cue[]) {
    const active = "index" in state;
    const previousPhase = this.#phase;
    const revisionChanged = this.#revision !== state.revision;
    this.#revision = state.revision;
    this.#phase = state.phase;
    this.host.dataset.phase = state.phase;
    const off = state.phase === "off";
    const typing = "mode" in state && state.mode === "typing";
    this.host.toggleAttribute("data-typing", typing);
    if ("mode" in state && state.mode !== this.#mode) {
      this.#mode = state.mode;
      this.#title.textContent = typing ? "Typing Practice" : "Dictation";
      this.#practice.setAttribute(
        "aria-label",
        typing ? "Typing practice" : "Dictation practice",
      );
      (typing ? this.#typingTarget : this.#answer).after(
        this.#answerTranslation,
      );
    }
    const restoreFocus =
      off && previousPhase !== "off" && !!this.#root.activeElement;
    this.#practice.hidden = off;
    this.#strict.closest("label")!.hidden = typing;
    if (off) this.#settingsMenu.open = false;
    this.#line.textContent = active
      ? `Line ${state.index + 1} of ${cues.length}`
      : "Session complete";
    const cue = active ? cues[state.index] : undefined;
    this.#copyLog.hidden = this.#copyStatus.hidden = !typing || !cue;
    if (revisionChanged) {
      this.#copyingLog = false;
      this.#copyStatus.textContent = "";
    }
    const typingMatch =
      typing && active && cue
        ? (state.typing ?? matchTyping(cue.text, ""))
        : undefined;
    const typingCue = typingMatch ? cue : undefined;
    this.captionControls.setTypingCue(typingCue, state.revision);
    this.#renderTyping(typingCue, typingMatch);
    const editable = typing
      ? !!typingMatch?.available &&
        (state.phase === "playing" || state.phase === "input")
      : state.phase === "input" || state.phase === "feedback";
    this.#form.hidden = typing || !editable;
    this.#typingInput.hidden = !typing || !editable;
    const input = typing ? this.#typingInput : this.#input;
    const draft = active ? state.draft : "";
    const composing =
      typing && editable && this.#compositionRevision === state.revision;
    if (!composing && input.value !== draft) input.value = draft;
    if (!active) this.#typingInput.value = "";
    const showAnswer =
      !typing && (state.phase === "revealed" || state.phase === "passed");
    this.#answer.hidden = !showAnswer;
    this.#answer.textContent =
      showAnswer && active ? (cues[state.index]?.text ?? "") : "";
    const matched =
      !typing && state.phase === "input" && !state.shown
        ? matchingPrefixWords(
            cues[state.index]?.text ?? "",
            state.draft,
            this.#strict.value as Preferences["strictness"],
          )
        : 0;
    const liveText = matched
      ? `✓ ${matched} opening ${matched === 1 ? "word matches" : "words match"}`
      : "";
    if (liveText !== this.#live.textContent) this.#live.textContent = liveText;
    const score =
      state.phase === "feedback" || state.phase === "passed"
        ? state.score
        : undefined;
    if (score !== this.#score) {
      this.#score = score;
      this.#feedback.hidden = !score || score.operations.length === 0;
      this.#feedback.replaceChildren(
        ...(score?.operations ?? []).map((operation) => {
          const text = {
            correct: `✓ ${operation.expected}`,
            missing: `Missing: ${operation.expected}`,
            extra: `Extra: ${operation.actual}`,
            replace: `${operation.actual} → ${operation.expected}`,
          }[operation.type];
          const item = node("li", undefined, text);
          item.dataset.kind = operation.type;
          if (operation.type === "replace")
            item.setAttribute(
              "aria-label",
              `Replace ${operation.actual} with ${operation.expected}`,
            );
          return item;
        }),
      );
    }
    const prompts = {
      off: "",
      playing: "Listen to the line.",
      input:
        state.phase === "input" && state.shown
          ? "Answer already revealed. Practice it and choose Next."
          : "Type the line, then press Enter.",
      feedback: score?.limited
        ? "This answer exceeds the comparison limit."
        : `${Math.round((score?.accuracy ?? 0) * 100)}% matched.`,
      revealed: "Answer revealed. Replay it or continue.",
      passed: "Correct. Starting the next line…",
      blocked: "Playback could not start. Select Replay to try again.",
      complete: "You reached the last line.",
    };
    let prompt = prompts[state.phase];
    if (typingMatch && (state.phase === "playing" || state.phase === "input")) {
      if (!typingMatch.available)
        prompt = "This line cannot be typed. Choose Next.";
      else if (typingMatch.error)
        prompt =
          typingMatch.matchedEnd === typingMatch.nextEnd
            ? "Remove the extra characters at the end."
            : "Correct the character at the marker.";
      else if (typingMatch.complete)
        prompt = "Line matched. Waiting for playback to finish.";
      else
        prompt =
          "Copy the letters and numbers. Spaces and punctuation are optional.";
    }
    if (this.#prompt.textContent !== prompt) this.#prompt.textContent = prompt;
    for (const action of [
      "previous",
      "replay",
      "reveal",
      "skip",
      "next",
    ] as const) {
      this.#buttons.get(action)!.hidden =
        !active || state.phase === "passed" || (typing && action === "reveal");
    }
    this.#buttons.get("previous")!.disabled = !active || state.index === 0;
    this.#buttons.get("reveal")!.disabled = active && state.shown;
    if (
      editable &&
      !this.captionControls.typingDictionaryOpen &&
      ((typing && state.phase === "playing" && revisionChanged) ||
        (state.phase === "input" &&
          previousPhase !== "input" &&
          previousPhase !== "feedback" &&
          this.#root.activeElement !== input))
    ) {
      input.focus({ preventScroll: true });
      if (this.host.hasAttribute("data-below-player"))
        (typing ? this.#typingTarget : input).scrollIntoView({
          block: "nearest",
          inline: "nearest",
        });
    }
    if (state.phase === "complete" && previousPhase !== "complete") {
      this.#buttons.get("exit")?.focus({ preventScroll: true });
    }
    return restoreFocus;
  }

  async #copySegmentationLog(snapshot: Handlers["segmentationLog"]) {
    if (this.#copyingLog) return;
    const revision = this.#revision;
    this.#copyingLog = true;
    this.#copyStatus.textContent = "";
    let status: string;
    try {
      const log = snapshot();
      if (log) {
        await navigator.clipboard.writeText(log);
        status = "Segmentation log copied.";
      } else {
        status = "No practice line to copy.";
      }
    } catch {
      status = "Could not copy the log. Try again.";
    }
    if (revision === this.#revision) {
      this.#copyingLog = false;
      this.#copyStatus.textContent = status;
    }
  }

  #renderTyping(cue: Cue | undefined, match: TypingMatch | undefined) {
    this.#typingError = !!match?.error;
    this.#typingCaptions.hidden = !match;
    if (cue !== this.#typingCue) {
      this.#typingCue = cue;
      this.#typingCaption.textContent = cue?.text ?? "";
      this.#typingParts = [];
      this.#typingDisplay.replaceChildren();
      if (cue) {
        this.#typingTarget.lang = cue.language;
        let start = 0;
        for (const word of cue.words) {
          if (start < word.from) this.#addTypingPart(start, word.from);
          this.#addTypingPart(
            word.from,
            word.to,
            this.captionControls.typingWord(cue, word.text),
          );
          start = word.to;
        }
        if (start < cue.text.length)
          this.#addTypingPart(start, cue.text.length);
        this.#addTypingPart(cue.text.length, cue.text.length);
      }
    }
    if (!cue || !match) return;
    const { matchedEnd, nextEnd } = match;
    const prefixOffset = (index: number) =>
      index +
      (match.prefixOffsets.findLast(({ from }) => from <= index)?.delta ?? 0);
    for (const { from, to, element, typed, rest } of this.#typingParts) {
      const matched = match.prefix.slice(
        prefixOffset(Math.min(from, matchedEnd)),
        prefixOffset(Math.min(to, matchedEnd)),
      );
      if (typed.textContent !== matched) typed.textContent = matched;
      typed.hidden = !matched;
      if (
        from <= matchedEnd &&
        (matchedEnd < to || (from === to && from === matchedEnd))
      ) {
        const next = match.incorrect || cue.text.slice(matchedEnd, nextEnd);
        if (this.#typingNext.textContent !== next)
          this.#typingNext.textContent = next;
        if (this.#typingNext.parentElement !== element)
          element.insertBefore(this.#typingNext, rest);
      }
      const pending = cue.text.slice(Math.max(from, nextEnd), to);
      if (rest.data !== pending) rest.data = pending;
    }
    this.#typingNext.classList.toggle("wrong", this.#typingError);
    this.#positionTypingCursor();
    this.captionControls.placeTypingDictionary();
  }

  #addTypingPart(from: number, to: number, element = node("span")) {
    const typed = node("span", "typed");
    const rest = document.createTextNode("");
    if (!(element instanceof HTMLButtonElement))
      element.setAttribute("aria-hidden", "true");
    element.append(typed, rest);
    this.#typingParts.push({ from, to, element, typed, rest });
    this.#typingDisplay.append(element);
  }

  #positionTypingCursor() {
    if (this.#typingCaptions.hidden) return;
    // The editor stays mounted while the visual marker moves between words.
    const target = this.#typingTarget.getBoundingClientRect();
    const marker = this.#typingNext.getBoundingClientRect();
    this.#typingInput.style.left = `${marker.left - target.left - this.#typingTarget.clientLeft}px`;
    this.#typingInput.style.top = `${marker.top - target.top - this.#typingTarget.clientTop}px`;
  }

  renderPracticeTranslation(translation: string) {
    if (translation === this.#answerTranslation.textContent) return;
    this.#answerTranslation.textContent = translation;
    this.#answerTranslation.hidden = !translation;
  }
}
