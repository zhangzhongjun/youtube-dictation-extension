import type { CaptionFrame } from "../core/observed-captions.ts";
import { isLanguage } from "./protocol.ts";
import { sameLanguage } from "./tracks.ts";

const containerSelector = ".ytp-caption-window-container";
const windowSelector = ".caption-window";
const segmentSelector = ".ytp-caption-segment";

export class NativeCaptionObserver {
  readonly #observer: MutationObserver;
  #container: Element | null = null;
  #button: Element | null = null;

  constructor(changed: () => void) {
    this.#observer = new MutationObserver(changed);
  }

  mount(player: HTMLElement | null) {
    const container = player?.querySelector(containerSelector) ?? null;
    const button = player?.querySelector(".ytp-subtitles-button") ?? null;
    if (container === this.#container && button === this.#button) return false;
    this.#observer.disconnect();
    this.#container = container;
    this.#button = button;
    if (container)
      this.#observer.observe(container, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["lang", "hidden", "style"],
      });
    if (button)
      this.#observer.observe(button, {
        attributes: true,
        attributeFilter: ["aria-pressed"],
      });
    return true;
  }

  read(preferred: string): CaptionFrame | null {
    if (
      !this.#container ||
      this.#button?.getAttribute("aria-pressed") === "false"
    )
      return null;
    const windows = [
      ...this.#container.querySelectorAll<HTMLElement>(windowSelector),
    ].filter(
      (window) =>
        window.getClientRects().length &&
        // The CC language and settings hint uses a caption window with an SVG gear.
        !window.querySelector(segmentSelector + " svg"),
    );
    if (!windows.length) return { text: "", language: preferred };
    if (windows.length !== 1) return null;
    const [window] = windows;
    const language = isLanguage(window.lang) ? window.lang : "und";
    if (
      language !== "und" &&
      preferred &&
      preferred !== "und" &&
      !sameLanguage(language, preferred)
    )
      return null;
    const lines = [...window.querySelectorAll(".caption-visual-line")];
    const text = (lines.length ? lines : [window])
      .map((line) =>
        [...line.querySelectorAll<HTMLElement>(segmentSelector)]
          // YouTube inserts future words with inline visibility:hidden to
          // size the window. Our stylesheet can also hide the whole window,
          // so inherited visibility is not a signal that a word is future text.
          .filter(
            (segment) =>
              segment.style.visibility !== "hidden" &&
              !segment.closest("[hidden]") &&
              segment.getClientRects().length > 0,
          )
          .map((segment) => segment.textContent ?? "")
          .join(""),
      )
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim();
    return text.length <= 4000 ? { text, language } : null;
  }
}
