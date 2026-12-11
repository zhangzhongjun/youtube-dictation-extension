import type { Score } from "./answers.ts";
import type { TypingMatch } from "./typing.ts";

export type PracticeMode = "dictation" | "typing";

interface Active {
  mode: PracticeMode;
  revision: number;
  index: number;
  draft: string;
  shown: boolean;
  typing?: TypingMatch;
}

export type Practice =
  | { phase: "off"; revision: number }
  | { phase: "complete"; revision: number; mode: PracticeMode }
  | (Active & { phase: "playing" | "input" | "revealed" | "blocked" })
  | (Active & { phase: "feedback"; score: Score })
  | (Active & { phase: "passed"; score?: Score });

type Event =
  | { type: "start"; index: number; mode: PracticeMode }
  | { type: "paused" | "blocked"; revision: number }
  | { type: "edit"; text: string }
  | { type: "typing"; text: string; match: TypingMatch }
  | { type: "submit"; score: Score }
  | { type: "replay" | "reveal" | "next" | "previous" | "stop" };

export function practice(
  state: Practice,
  event: Event,
  count: number,
): Practice {
  const revision = state.revision + 1;
  if (event.type === "stop") return { phase: "off", revision };
  if (event.type === "start") {
    return event.index >= 0 && event.index < count
      ? {
          phase: "playing",
          index: event.index,
          mode: event.mode,
          revision,
          draft: "",
          shown: false,
        }
      : state;
  }
  if (!("index" in state)) return state;
  switch (event.type) {
    case "blocked":
      return state.phase === "playing" && event.revision === state.revision
        ? { ...state, phase: "blocked" }
        : state;
    case "paused":
      return state.phase === "playing" && event.revision === state.revision
        ? { ...state, phase: state.typing?.complete ? "passed" : "input" }
        : state;
    case "edit":
      return state.mode === "dictation" &&
        (state.phase === "input" || state.phase === "feedback")
        ? { ...state, phase: "input", draft: event.text }
        : state;
    case "typing":
      return state.mode === "typing" &&
        (state.phase === "playing" || state.phase === "input")
        ? {
            ...state,
            phase:
              state.phase === "input" && event.match.complete
                ? "passed"
                : state.phase,
            draft: event.text,
            typing: event.match,
          }
        : state;
    case "submit":
      return state.mode === "dictation" &&
        (state.phase === "input" || state.phase === "feedback")
        ? {
            ...state,
            phase: event.score.passed && !state.shown ? "passed" : "feedback",
            score: event.score,
          }
        : state;
    case "replay":
      return state.phase !== "passed"
        ? { ...state, phase: "playing", revision }
        : state;
    case "reveal":
      return state.mode === "dictation" && state.phase !== "passed"
        ? { ...state, phase: "revealed", shown: true }
        : state;
    case "previous":
    case "next": {
      const index = state.index + (event.type === "next" ? 1 : -1);
      if (index < 0) return state;
      return index < count
        ? {
            phase: "playing",
            mode: state.mode,
            revision,
            index,
            draft: "",
            shown: false,
          }
        : { phase: "complete", mode: state.mode, revision };
    }
  }
}
