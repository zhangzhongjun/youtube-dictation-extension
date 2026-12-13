export const notionPermission = { origins: ["https://api.notion.com/*"] };

export const notionMessage = {
  settings: "youtube-dictation:notion-settings",
  preferences: "youtube-dictation:notion-preferences",
  connect: "youtube-dictation:notion-connect",
  test: "youtube-dictation:notion-test",
  connection: "youtube-dictation:notion-connection",
  save: "youtube-dictation:notion-save",
  undo: "youtube-dictation:notion-undo",
  checkVideo: "youtube-dictation:notion-check-video",
} as const;

export interface NotionPreferences {
  enabled: boolean;
  autoSave: boolean;
}

export type NotionSettingsReply =
  | (NotionPreferences & {
      database: string;
      hasToken: boolean;
      feedback?: string;
    })
  | { error: string };

export interface NotionWordSettings extends NotionPreferences {
  connectionId?: string;
}

export type NotionSaveMode = "manual" | "automatic";
export interface NotionUndoReceipt {
  pageId: string;
  proof: string;
}
export type NotionSaveReply =
  | { saved: true; undo: NotionUndoReceipt }
  | { saved: false }
  | { error: string };
export type NotionUndoReply = { undone: true } | { error: string };
