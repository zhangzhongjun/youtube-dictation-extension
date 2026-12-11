import { transportActions } from "./core/preferences.ts";
import type { PracticeShortcuts } from "./core/preferences.ts";

const mac = navigator.platform.startsWith("Mac");

export function practiceShortcutLabel(key: string, compact = false) {
  return `${mac ? (compact ? "⌃⇧" : "Control+Shift+") : "Alt+"}${key}`;
}

export const replayArrow = "ArrowUp";

export function hasArrowReplay(key: string) {
  // Existing settings store R, which is also the fallback when typing a draft.
  return key === "R";
}

export function isSpaceKey(event: KeyboardEvent) {
  return event.code === "Space" || event.key === " ";
}

export function isReplayArrow(event: KeyboardEvent) {
  return (
    event.key === replayArrow &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.getModifierState("AltGraph")
  );
}

export function practiceShortcutAction(
  event: KeyboardEvent,
  shortcuts: PracticeShortcuts,
) {
  const matchesModifier = mac
    ? event.ctrlKey && event.shiftKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.shiftKey;
  if (!matchesModifier || event.metaKey || event.getModifierState("AltGraph"))
    return;
  return transportActions.find(
    (action) => event.code === `Key${shortcuts[action]}`,
  );
}
