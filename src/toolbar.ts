import type { CaptionOption } from "./youtube/tracks.ts";

export const toolbarNamespace = "youtube-dictation:toolbar";

export interface ToolbarStatus {
  videoId: string;
  status: string;
  canStart: boolean;
  canResume: boolean;
  canRetry: boolean;
  practicing: boolean;
  source: string;
  secondary: string;
  studyTracks: CaptionOption[];
  secondLines: CaptionOption[];
}

export type ToolbarAction =
  | { kind: "study" | "second-line"; value: string }
  | { kind: "dictation" | "typing" | "resume" | "retry" };

export type ToolbarCommand =
  | { kind: "status" }
  | (ToolbarAction & { videoId: string });
