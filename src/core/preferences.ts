import type { Strictness } from "./answers.ts";

export const transportActions = ["previous", "next", "replay", "skip"] as const;
export type TransportAction = (typeof transportActions)[number];
export type PracticeShortcuts = Record<TransportAction, string>;
export type Theme = "system" | "light" | "dark";
// Alt+D opens the address bar, and Alt+E/F open Chrome's menu.
export const shortcutKeys = Array.from("ABCGHIJKLMNOPQRSTUVWXYZ");

const defaultShortcuts: PracticeShortcuts = {
  previous: "P",
  next: "N",
  replay: "R",
  skip: "S",
};

export interface Preferences {
  enabled: boolean;
  karaoke: boolean;
  useEstimatedTiming: boolean;
  typingSounds: boolean;
  offsetMs: number;
  speed: number;
  strictness: Strictness;
  sourceLanguage: string;
  secondaryLanguage: string;
  lastSecondaryLanguage: string;
  shortcuts: PracticeShortcuts;
  theme: Theme;
}

export const defaults: Preferences = {
  enabled: true,
  karaoke: true,
  useEstimatedTiming: true,
  typingSounds: true,
  offsetMs: 0,
  speed: 1,
  strictness: "standard",
  sourceLanguage: "en",
  secondaryLanguage: "",
  lastSecondaryLanguage: "",
  shortcuts: defaultShortcuts,
  theme: "system",
};

function validatedShortcuts(value: unknown): PracticeShortcuts | undefined {
  if (value === null || typeof value !== "object") return;
  const input = value as Record<string, unknown>;
  const result = { ...defaultShortcuts };
  const used = new Set<string>();
  for (const action of transportActions) {
    const key = input[action];
    if (typeof key !== "string" || !shortcutKeys.includes(key) || used.has(key))
      return;
    used.add(key);
    result[action] = key;
  }
  return result;
}

export function validatedSettings(value: unknown): Partial<Preferences> {
  if (value === null || typeof value !== "object") return {};
  const input = value as Record<string, unknown>;
  const result: Partial<Preferences> = {};
  for (const key of [
    "enabled",
    "karaoke",
    "useEstimatedTiming",
    "typingSounds",
  ] as const) {
    if (typeof input[key] === "boolean") result[key] = input[key];
  }
  if (typeof input.offsetMs === "number" && Number.isFinite(input.offsetMs)) {
    result.offsetMs = Math.max(
      -2000,
      Math.min(2000, Math.round(input.offsetMs)),
    );
  }
  if (input.speed === 0.5 || input.speed === 0.75 || input.speed === 1)
    result.speed = input.speed;
  if (
    input.strictness === "standard" ||
    input.strictness === "relaxed" ||
    input.strictness === "strict"
  ) {
    result.strictness = input.strictness;
  }
  for (const key of [
    "sourceLanguage",
    "secondaryLanguage",
    "lastSecondaryLanguage",
  ] as const) {
    const code = input[key];
    if (
      typeof code === "string" &&
      (code === "" || /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/iu.test(code))
    ) {
      result[key] = code;
    }
  }
  const shortcuts = validatedShortcuts(input.shortcuts);
  if (shortcuts) result.shortcuts = shortcuts;
  if (
    input.theme === "system" ||
    input.theme === "light" ||
    input.theme === "dark"
  )
    result.theme = input.theme;
  return result;
}

export const progressActions = [
  "attempts",
  "passes",
  "replays",
  "reveals",
  "skips",
] as const;
export type ProgressAction = (typeof progressActions)[number];

export type Progress = Partial<Record<ProgressAction, number>> & {
  lastCue: number;
  cueStartMs?: number;
  completed: boolean;
  updatedAt: number;
};
