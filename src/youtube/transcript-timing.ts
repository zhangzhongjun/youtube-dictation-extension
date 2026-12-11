import { isRecord, isTranscriptTiming, maxTranscriptRows } from "./protocol.ts";
import type { TranscriptTiming } from "./protocol.ts";

export function parseTranscriptTimings(body: string): TranscriptTiming[] {
  let response: unknown;
  try {
    response = JSON.parse(body);
  } catch {
    return [];
  }
  if (!isRecord(response) || !isRecord(response.frameworkUpdates)) return [];
  const batch = response.frameworkUpdates.entityBatchUpdate;
  if (!isRecord(batch) || !Array.isArray(batch.mutations)) return [];
  const payloads = batch.mutations.flatMap((mutation: unknown) =>
    isRecord(mutation) && isRecord(mutation.payload) ? [mutation.payload] : [],
  );
  const isTranscript = payloads.some(
    ({ markersEngagementPanelSyncEntity: entity }) =>
      isRecord(entity) && entity.panelId === "PAmodern_transcript_view",
  );
  if (!isTranscript) return [];
  const rows: TranscriptTiming[] = [];
  for (const { timedMarkersListSyncEntity: entity } of payloads) {
    if (!isRecord(entity) || !isRecord(entity.timedListData)) continue;
    const { sections } = entity.timedListData;
    if (!Array.isArray(sections)) continue;
    for (const section of sections) {
      if (!isRecord(section) || !Array.isArray(section.timedSyncDataList))
        continue;
      for (const value of section.timedSyncDataList) {
        if (!isRecord(value)) continue;
        const { videoTimeMs, endTimeMs } = value;
        if (
          typeof videoTimeMs !== "string" ||
          !/^\d+$/.test(videoTimeMs) ||
          typeof endTimeMs !== "string" ||
          !/^\d+$/.test(endTimeMs)
        )
          continue;
        const row = { startMs: Number(videoTimeMs), endMs: Number(endTimeMs) };
        if (isTranscriptTiming(row)) rows.push(row);
        if (rows.length === maxTranscriptRows) return rows;
      }
    }
  }
  return rows;
}
