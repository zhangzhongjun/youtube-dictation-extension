import type { Cue } from "./core/captions.ts";
import { dictionaryMessage, dictionaryWord } from "./core/dictionary.ts";
import type { DictionaryResult } from "./core/dictionary.ts";
import { notionMessage } from "./notion-messages.ts";
import type {
  NotionSaveMode,
  NotionSaveReply,
  NotionUndoReceipt,
  NotionUndoReply,
  NotionWordSettings,
} from "./notion-messages.ts";
import { playerControlsInset } from "./youtube/layout.ts";

export type CaptionAction = "replay" | "dictation" | "typing" | "second-line";

export interface CaptionControlHandlers {
  hold: (cue: Cue) => boolean;
  release: (cue: Cue) => void;
  valid: (cue: Cue) => boolean;
  action: (cue: Cue, action: CaptionAction) => void;
  saveWord: (
    cue: Cue,
    word: string,
    mode: NotionSaveMode,
    connectionId?: string,
  ) => Promise<NotionSaveReply>;
}

interface WordSelection {
  button: HTMLButtonElement;
  typing: boolean;
  returnTo: HTMLElement;
  cue: Cue;
  text: string;
  notion?: NotionWordSettings;
  undo?: NotionUndoReceipt;
}

const hoverDelay = 350;
const exitDelay = 250;
const englishLanguage = /^en(?:-|$)/i;

function supportsLookup(language: string, text: string) {
  return (
    englishLanguage.test(language) ||
    (language === "und" && dictionaryWord(text) !== undefined)
  );
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function fit(value: number, start: number, end: number) {
  return Math.max(start, Math.min(value, end));
}

export class CaptionControls {
  readonly #lifetime = new AbortController();
  readonly #toolbar = element("div", "caption-actions");
  readonly #secondLine = element("button", "setting-button", "Second line");
  readonly #card = element("section", "dictionary-card");
  readonly #heading = element("h2");
  readonly #close = element("button", "dictionary-close", "Close");
  readonly #status = element("p", "status");
  readonly #senses = element("div", "dictionary-senses");
  readonly #context = element("p", "dictionary-context");
  readonly #notionSave = element("button", "notion-save", "Save to Notion");
  readonly #notionUndo = element("button", "notion-undo", "Undo save");
  readonly #notionStatus = element("p", "status notion-save-status");
  readonly #resize = new ResizeObserver(() => this.#place());
  #player: HTMLElement | undefined;
  #cue: Cue | undefined;
  #selection: WordSelection | undefined;
  #typingCue: Cue | undefined;
  #typingRevision = 0;
  #hoverTimer: number | undefined;
  #exitTimer: number | undefined;
  #pointerInside = false;
  #keyboardFocus = false;

  constructor(
    private readonly root: ShadowRoot,
    private readonly captions: HTMLElement,
    private readonly primary: HTMLElement,
    private readonly handlers: CaptionControlHandlers,
    private readonly typingTarget: HTMLElement,
    private readonly typingInput: HTMLTextAreaElement,
  ) {
    this.#toolbar.hidden = true;
    this.#toolbar.setAttribute("role", "group");
    this.#toolbar.setAttribute("aria-label", "Caption actions");
    this.secondLine(false, false);
    const actions = [
      ["replay", element("button", undefined, "Replay line")],
      ["dictation", element("button", undefined, "Dictation")],
      ["typing", element("button", undefined, "Typing Practice")],
      ["second-line", this.#secondLine],
    ] as const;
    for (const [action, button] of actions) {
      button.type = "button";
      button.addEventListener("click", () => {
        if (this.#cue && !this.#toolbar.hidden)
          this.handlers.action(this.#cue, action);
      });
      this.#toolbar.append(button);
    }

    this.#card.hidden = true;
    this.#card.id = "word-dictionary";
    this.#card.setAttribute("role", "dialog");
    this.#card.setAttribute("aria-labelledby", "dictionary-word");
    const header = element("header");
    this.#heading.id = "dictionary-word";
    this.#close.type = "button";
    this.#close.setAttribute("aria-label", "Close dictionary");
    this.#close.addEventListener("click", () => this.#closeCard(true));
    header.append(this.#heading, this.#close);
    this.#status.setAttribute("role", "status");
    this.#context.dir = "auto";
    this.#notionSave.hidden = true;
    this.#notionSave.type = "button";
    this.#notionSave.addEventListener("click", (event) => {
      if (event.isTrusted && this.#selection)
        void this.#saveToNotion(this.#selection, "manual");
    });
    this.#notionUndo.hidden = true;
    this.#notionUndo.type = "button";
    this.#notionUndo.addEventListener("click", (event) => {
      if (event.isTrusted && this.#selection)
        void this.#undoNotionSave(this.#selection);
    });
    this.#notionStatus.hidden = true;
    this.#notionStatus.setAttribute("role", "status");
    this.#card.append(
      header,
      element("p", "dictionary-label", "English–Chinese dictionary senses"),
      this.#status,
      this.#senses,
      element("p", "dictionary-label", "Caption"),
      this.#context,
      this.#notionSave,
      this.#notionUndo,
      this.#notionStatus,
    );
    this.captions.append(this.#toolbar, this.#card);

    this.captions.addEventListener("pointerenter", this.#pointerEnter);
    this.captions.addEventListener("pointermove", this.#pointerEnter);
    this.captions.addEventListener("pointerleave", () => {
      this.#pointerInside = false;
      this.#clearHover();
      this.#scheduleExit();
    });
    this.captions.addEventListener("focusin", (event) => {
      if (
        !(event.target instanceof HTMLElement) ||
        !event.target.matches(":focus-visible")
      )
        return;
      this.#keyboardFocus = true;
      this.#showToolbar();
    });
    this.captions.addEventListener("focusout", (event) => {
      if (this.contains(event.relatedTarget)) return;
      this.#keyboardFocus = false;
      this.#scheduleExit();
    });
    window.addEventListener(
      "pointerdown",
      (event) => {
        const path = event.composedPath();
        if (path.includes(this.captions)) this.#keyboardFocus = false;
        if (
          this.#selection &&
          !path.includes(this.#card) &&
          !path.includes(this.#selection.button)
        )
          this.#closeCard(false);
      },
      { capture: true, signal: this.#lifetime.signal },
    );
    const layout = { passive: true, signal: this.#lifetime.signal };
    window.addEventListener("resize", this.placeTypingDictionary, layout);
    window.addEventListener("scroll", this.placeTypingDictionary, layout);
    this.root.addEventListener("scroll", this.placeTypingDictionary, {
      ...layout,
      capture: true,
    });
  }

  mount(player: HTMLElement) {
    if (this.#player !== player) {
      this.#player = player;
      this.#resize.disconnect();
      for (const target of [player, this.captions, this.#toolbar, this.#card])
        this.#resize.observe(target);
    }
    this.#place();
  }

  setCue(cue: Cue | undefined) {
    this.reset();
    this.#cue = cue;
    if (cue) this.primary.tabIndex = 0;
    else this.primary.removeAttribute("tabindex");
  }

  secondLine(enabled: boolean, available: boolean) {
    this.#secondLine.setAttribute("aria-pressed", String(enabled));
    this.#secondLine.disabled = !available;
  }

  word(mark: HTMLElement, cue: Cue) {
    const text = mark.textContent ?? "";
    if (!supportsLookup(cue.language, text)) return mark;
    this.primary.removeAttribute("tabindex");
    const button = this.#wordButton(cue, text, false);
    button.append(mark);
    return button;
  }

  setTypingCue(cue: Cue | undefined, revision: number) {
    if (this.#typingCue === cue && this.#typingRevision === revision) return;
    if (this.#selection?.typing) this.#closeCard(false);
    this.#typingCue = cue;
    this.#typingRevision = revision;
  }

  get typingDictionaryOpen() {
    return this.#selection?.typing === true;
  }

  typingWord(cue: Cue, text: string): HTMLElement {
    if (!supportsLookup(cue.language, text)) return element("span");
    const button = this.#wordButton(cue, text, true);
    button.setAttribute("aria-label", text);
    button.addEventListener("pointerdown", (event) => {
      // Keep the native typing field and its selection on pointer lookup.
      if (event.button === 0) event.preventDefault();
    });
    return button;
  }

  #wordButton(cue: Cue, text: string, typing: boolean) {
    const button = element("button", "caption-word");
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", (event) => {
      if (typing) event.stopPropagation();
      if ((typing ? this.#typingCue : this.#cue) === cue)
        void this.#lookup(
          button,
          cue,
          text,
          event.detail === 0,
          typing,
          event.isTrusted,
        );
    });
    return button;
  }

  contains(target: EventTarget | null | undefined) {
    return (
      target instanceof Node &&
      (this.captions.contains(target) ||
        this.#card.contains(target) ||
        (target instanceof Element &&
          !!target.closest(".typing-display .caption-word")))
    );
  }

  isCardScrollKey(target: EventTarget | undefined, key: string) {
    return (
      target instanceof Node &&
      this.#card.contains(target) &&
      ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(
        key,
      )
    );
  }

  dismissDictionary() {
    if (!this.#selection) return false;
    this.#closeCard(true);
    return true;
  }

  #pointerEnter = (event: PointerEvent) => {
    if (this.#pointerInside || event.pointerType === "touch" || !this.#cue)
      return;
    this.#pointerInside = true;
    this.#clearExit();
    if (this.#toolbar.hidden)
      this.#hoverTimer = window.setTimeout(() => {
        this.#hoverTimer = undefined;
        this.#showToolbar();
      }, hoverDelay);
  };

  #clearHover() {
    window.clearTimeout(this.#hoverTimer);
    this.#hoverTimer = undefined;
  }

  #clearExit() {
    window.clearTimeout(this.#exitTimer);
    this.#exitTimer = undefined;
  }

  #scheduleExit() {
    if (
      this.#pointerInside ||
      this.#keyboardFocus ||
      (this.#selection && !this.#selection.typing) ||
      this.#toolbar.hidden
    )
      return;
    this.#clearExit();
    this.#exitTimer = window.setTimeout(() => {
      this.#exitTimer = undefined;
      this.#toolbar.hidden = true;
      if (this.#cue) this.handlers.release(this.#cue);
    }, exitDelay);
  }

  #showToolbar() {
    this.#clearHover();
    this.#clearExit();
    if (!this.#cue || !this.handlers.hold(this.#cue)) return false;
    this.#toolbar.hidden = false;
    this.#place();
    return true;
  }

  async #lookup(
    button: HTMLButtonElement,
    cue: Cue,
    text: string,
    keyboard: boolean,
    typing: boolean,
    trusted: boolean,
  ) {
    if (!typing && !this.#showToolbar()) return;
    this.#closeCard(false);
    const returnTo = typing && !keyboard ? this.typingInput : button;
    const selection: WordSelection = { button, typing, returnTo, cue, text };
    this.#selection = selection;
    this.#clearExit();
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-controls", this.#card.id);
    this.#heading.textContent = text;
    this.#context.textContent = cue.text;
    this.#context.lang = cue.language;
    this.#card.hidden = false;
    this.#card.scrollTop = 0;
    this.#status.textContent = "Loading dictionary…";
    if (typing) {
      this.#card.setAttribute("popover", "manual");
      this.typingTarget.append(this.#card);
    }
    this.#place();
    if (keyboard) this.#close.focus({ preventScroll: true });

    const word = dictionaryWord(text);
    let result: DictionaryResult = { kind: "miss" };
    if (word) {
      if (trusted && englishLanguage.test(cue.language))
        void this.#prepareNotion(selection);
      try {
        result = (await chrome.runtime.sendMessage({
          type: dictionaryMessage,
          word,
        })) ?? { kind: "error" };
      } catch {
        result = { kind: "error" };
      }
    }
    if (
      this.#selection !== selection ||
      (typing ? this.#typingCue !== cue : !this.handlers.valid(cue))
    )
      return;
    if (result.kind === "found") {
      this.#addSenses(result.senses);
      if (result.base) {
        this.#senses.append(
          element("p", "dictionary-label", `Base form · ${result.base.word}`),
        );
        this.#addSenses(result.base.senses);
      }
      this.#status.textContent = "Dictionary senses loaded.";
      this.#status.classList.add("visually-hidden");
    } else
      this.#status.textContent =
        result.kind === "miss"
          ? "No Chinese dictionary entry for this word."
          : "The offline dictionary could not load. Try selecting the word again.";
    this.#place();
  }

  async #prepareNotion(selection: WordSelection) {
    let settings: NotionWordSettings | undefined;
    try {
      settings = await chrome.runtime.sendMessage({
        type: notionMessage.connection,
      });
    } catch {
      return;
    }
    if (this.#selection !== selection || !settings?.enabled) return;
    selection.notion = settings;
    this.#notionSave.hidden = false;
    this.#place();
    if (settings.autoSave && settings.connectionId)
      void this.#saveToNotion(selection, "automatic");
  }

  async #saveToNotion(selection: WordSelection, mode: NotionSaveMode) {
    if (
      this.#selection !== selection ||
      !selection.notion ||
      this.#notionSave.disabled
    )
      return;
    this.#notionSave.disabled = true;
    delete this.#notionStatus.dataset.result;
    this.#notionStatus.hidden = false;
    this.#notionStatus.textContent = "Saving to Notion…";
    this.#place();

    let result: NotionSaveReply;
    try {
      result = (await this.handlers.saveWord(
        selection.cue,
        selection.text,
        mode,
        selection.notion.connectionId,
      )) ?? { saved: false };
    } catch {
      result = {
        error: "Could not confirm the save. Check Notion before trying again.",
      };
    }
    if (this.#selection !== selection) return;
    const saved = "saved" in result && result.saved;
    this.#notionSave.disabled = saved;
    if ("undo" in result) {
      selection.undo = result.undo;
      this.#notionUndo.hidden = false;
    }
    this.#notionStatus.dataset.result = saved ? "success" : "failure";
    this.#notionStatus.textContent =
      "error" in result
        ? result.error
        : saved
          ? "Saved to Notion."
          : "Notion settings changed. Select the word again to save it.";
    this.#place();
  }

  async #undoNotionSave(selection: WordSelection) {
    if (!selection.undo || this.#notionUndo.disabled) return;
    const hadFocus = this.root.activeElement === this.#notionUndo;
    this.#notionUndo.disabled = true;
    delete this.#notionStatus.dataset.result;
    this.#notionStatus.textContent = "Undoing Notion save…";
    this.#place();

    const unconfirmed = {
      error:
        "Could not confirm the undo. Check the entry in Notion before trying again.",
    };
    let result: NotionUndoReply;
    try {
      result =
        (await chrome.runtime.sendMessage({
          type: notionMessage.undo,
          ...selection.undo,
        })) ?? unconfirmed;
    } catch {
      result = unconfirmed;
    }
    if (this.#selection !== selection) return;
    const undone = "undone" in result;
    this.#notionUndo.disabled = false;
    if (undone) {
      delete selection.undo;
      this.#notionUndo.hidden = true;
      this.#notionSave.disabled = false;
    }
    this.#notionStatus.dataset.result = undone ? "success" : "failure";
    this.#notionStatus.textContent =
      "error" in result ? result.error : "Notion save undone.";
    const active = this.root.activeElement;
    if (hadFocus && (!active || active === this.#notionUndo))
      (undone ? this.#notionSave : this.#notionUndo).focus({
        preventScroll: true,
      });
    this.#place();
  }

  #addSenses(senses: string[]) {
    if (!senses.length) return;
    const list = element("ul");
    list.lang = "zh-Hans";
    for (const sense of senses) list.append(element("li", undefined, sense));
    this.#senses.append(list);
  }

  #closeCard(restoreFocus: boolean) {
    const selection = this.#selection;
    if (!selection) return;
    const focusInCard = this.#card.contains(this.root.activeElement);
    this.#selection = undefined;
    selection.button.setAttribute("aria-expanded", "false");
    selection.button.removeAttribute("aria-controls");
    if (selection.typing) {
      this.#card.hidePopover();
      this.#card.removeAttribute("popover");
      this.captions.append(this.#card);
    }
    this.#card.hidden = true;
    this.#heading.textContent = "";
    this.#status.textContent = "";
    this.#status.classList.remove("visually-hidden");
    this.#senses.replaceChildren();
    this.#context.textContent = "";
    this.#notionSave.hidden = true;
    this.#notionSave.disabled = false;
    this.#notionUndo.hidden = true;
    this.#notionUndo.disabled = false;
    this.#notionStatus.hidden = true;
    delete this.#notionStatus.dataset.result;
    this.#notionStatus.textContent = "";
    if (restoreFocus && (focusInCard || selection.typing)) {
      const target = selection.returnTo.hidden
        ? selection.button
        : selection.returnTo;
      target.focus({ preventScroll: true });
    }
    if (!selection.typing) this.#scheduleExit();
  }

  placeTypingDictionary = () => {
    const selection = this.#selection;
    if (!selection?.typing || !this.#card.isConnected) return;
    // Moving the practice overlay for fullscreen removes its popover from the top layer.
    if (!this.#card.matches(":popover-open")) this.#card.showPopover();
    const anchor = selection.button.getBoundingClientRect();
    const width = this.#card.offsetWidth;
    const height = document.documentElement.clientHeight;
    const left = fit(
      (anchor.left + anchor.right - width) / 2,
      8,
      document.documentElement.clientWidth - width - 8,
    );
    const upperEdge = fit(anchor.top - 6, 8, height - 8);
    const lowerEdge = fit(anchor.bottom + 6, 8, height - 8);
    const above = upperEdge - 8;
    const below = height - 8 - lowerEdge;
    const desired = Math.min(280, this.#card.scrollHeight + 2);
    const placeAbove = above >= desired || above >= below;
    this.#card.style.maxHeight = `${fit(placeAbove ? above : below, 0, 280)}px`;
    this.#card.style.left = `${left}px`;
    this.#card.style.top = `${placeAbove ? upperEdge - this.#card.offsetHeight : lowerEdge}px`;
  };

  #place() {
    const host = this.root.host;
    if (!this.#player || !(host instanceof HTMLElement)) return;
    const player = this.#player.getBoundingClientRect();
    const bottomInset = playerControlsInset(this.#player, player) + 8;
    const offset = `${bottomInset}px`;
    if (host.style.getPropertyValue("--caption-controls-inset") !== offset)
      host.style.setProperty("--caption-controls-inset", offset);
    if (this.#selection?.typing) {
      this.placeTypingDictionary();
      return;
    }
    if (this.#toolbar.hidden) return;
    const captions = this.captions.getBoundingClientRect();
    const primary = this.primary.getBoundingClientRect();
    const left = player.left + 8;
    const right = player.right - 8;
    const top = player.top + 8;
    const bottom = player.bottom - Math.max(48, bottomInset);
    const width = this.#toolbar.offsetWidth;
    const height = this.#toolbar.offsetHeight;
    const roomOnRight = right - primary.right >= width;
    const roomOnLeft = primary.left - left >= width;
    const toolbarLeft = roomOnRight
      ? primary.right
      : roomOnLeft
        ? primary.left - width
        : fit((primary.left + primary.right - width) / 2, left, right - width);
    const toolbarTop = fit(
      roomOnRight || roomOnLeft
        ? (primary.top + primary.bottom - height) / 2
        : primary.top - height,
      top,
      bottom - height,
    );
    this.#toolbar.style.left = `${toolbarLeft - captions.left}px`;
    this.#toolbar.style.top = `${toolbarTop - captions.top}px`;

    if (!this.#selection) return;
    const anchor = this.#selection.button.getBoundingClientRect();
    const cardWidth = this.#card.offsetWidth;
    const cardLeft = fit(
      (anchor.left + anchor.right - cardWidth) / 2,
      left,
      right - cardWidth,
    );
    const overlapsToolbar =
      cardLeft < toolbarLeft + width && cardLeft + cardWidth > toolbarLeft;
    const upperEdge =
      Math.min(primary.top, overlapsToolbar ? toolbarTop : primary.top) - 6;
    const lowerEdge =
      Math.max(captions.bottom, overlapsToolbar ? toolbarTop + height : 0) + 6;
    const above = upperEdge - top;
    const below = bottom - lowerEdge;
    const desired = Math.min(280, this.#card.scrollHeight + 2);
    const placeAbove = above >= desired || above >= below;
    const maxHeight = Math.max(0, Math.min(280, placeAbove ? above : below));
    this.#card.style.maxHeight = `${maxHeight}px`;
    this.#card.style.left = `${cardLeft - captions.left}px`;
    this.#card.style.top = `${(placeAbove ? upperEdge - this.#card.offsetHeight : lowerEdge) - captions.top}px`;
  }

  reset() {
    this.#toolbar.hidden = true;
    this.#closeCard(false);
    this.#clearHover();
    this.#clearExit();
    this.#pointerInside = false;
    this.#keyboardFocus = false;
  }

  destroy() {
    this.reset();
    this.#lifetime.abort();
    this.#resize.disconnect();
  }
}
