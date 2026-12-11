const label = "YouTube Dictation subtitles";

export class PlayerSubtitleToggle {
  readonly #button = document.createElement("button");

  constructor(toggle: () => void) {
    const button = this.#button;
    button.type = "button";
    button.className = "ytp-button youtube-dictation-toggle";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.disabled = true;

    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    const style = document.createElement("style");
    style.textContent = `
      :host {
        display: inline-grid;
        width: 100%;
        height: 100%;
        place-items: center;
        vertical-align: top;
      }
      span {
        border: 1px solid currentColor;
        border-radius: 4px;
        color: #fff;
        font: 700 11px/1 Arial, sans-serif;
        padding: 3px;
      }
      :host-context(.youtube-dictation-toggle[aria-pressed="true"]) span {
        background: #9de9ff;
        border-color: #9de9ff;
        color: #102a39;
      }
    `;
    const badge = document.createElement("span");
    badge.textContent = "YD";
    icon.attachShadow({ mode: "open" }).append(style, badge);
    button.append(icon);

    button.addEventListener("click", (event) => {
      event.stopPropagation();
      toggle();
    });
    button.addEventListener("dblclick", (event) => event.stopPropagation());
    // Let the native button handle activation without also running player shortcuts.
    for (const type of ["keydown", "keyup"] as const) {
      button.addEventListener(type, (event) => {
        if (event.key === " " || event.key === "Enter") event.stopPropagation();
      });
    }
  }

  setEnabled(enabled: boolean) {
    this.#button.setAttribute("aria-pressed", String(enabled));
    this.#button.disabled = false;
  }

  focus() {
    this.#button.focus({ preventScroll: true });
  }

  mount(player: HTMLElement) {
    const button = this.#button;
    const controls = player.querySelector(".ytp-right-controls");
    if (!controls) {
      button.remove();
      return;
    }
    // Some player layouts nest the CC button inside a group of right-side controls.
    const captions = controls.querySelector(".ytp-subtitles-button");
    if (captions) {
      if (captions.previousElementSibling !== button) captions.before(button);
    } else if (controls.firstElementChild !== button) {
      controls.prepend(button);
    }
  }

  destroy() {
    this.#button.remove();
  }
}
