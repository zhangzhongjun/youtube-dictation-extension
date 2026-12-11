import { captionUrl, isLanguage, isRecord } from "./protocol.ts";
import type { Track, Translation } from "./protocol.ts";

export interface PageTrack extends Track {
  url: URL;
}

interface Metadata {
  tracks: PageTrack[];
  translations: Translation[];
}

const primary = (language: string) => language.toLowerCase().split("-")[0];
export const sameLanguage = (left: string, right: string) =>
  primary(left) === primary(right);

function label(value: unknown, fallback: string) {
  if (!isRecord(value)) return fallback;
  const text =
    typeof value.simpleText === "string"
      ? value.simpleText
      : Array.isArray(value.runs)
        ? value.runs
            .slice(0, 20)
            .flatMap((run) =>
              isRecord(run) && typeof run.text === "string" ? [run.text] : [],
            )
            .join("")
        : "";
  return text.trim().slice(0, 100) || fallback;
}

export function readPlayerResponse(
  value: unknown,
  videoId: string,
): Metadata | null {
  if (
    !isRecord(value) ||
    !isRecord(value.videoDetails) ||
    value.videoDetails.videoId !== videoId
  )
    return null;
  const renderer = isRecord(value.captions)
    ? value.captions.playerCaptionsTracklistRenderer
    : null;
  if (!isRecord(renderer)) return { tracks: [], translations: [] };

  const seen = new Set<string>();
  const tracks = (
    Array.isArray(renderer.captionTracks)
      ? renderer.captionTracks.slice(0, 200)
      : []
  ).flatMap((track: unknown): PageTrack[] => {
    if (
      !isRecord(track) ||
      !isLanguage(track.languageCode) ||
      typeof track.baseUrl !== "string"
    )
      return [];
    const url = captionUrl(track.baseUrl, videoId);
    if (!url) return [];
    const language = track.languageCode;
    const kind = track.kind === "asr" ? "asr" : "manual";
    const name = label(track.name, language);
    const variant =
      typeof track.vssId === "string"
        ? track.vssId
        : (url.searchParams.get("name") ?? name);
    const id = `${language}:${kind}:${variant.slice(0, 120)}`;
    if (seen.has(id)) return [];
    seen.add(id);
    return [
      {
        id,
        language,
        kind,
        label: name,
        translatable: track.isTranslatable === true,
        url,
      },
    ];
  });

  const translations = (
    Array.isArray(renderer.translationLanguages)
      ? renderer.translationLanguages.slice(0, 250)
      : []
  ).flatMap((item: unknown): Translation[] =>
    isRecord(item) && isLanguage(item.languageCode)
      ? [
          {
            language: item.languageCode,
            label: label(item.languageName, item.languageCode),
          },
        ]
      : [],
  );
  return { tracks, translations };
}

export function chooseSource(
  tracks: readonly Track[],
  preferred = "en",
): Track | undefined {
  const language = tracks.filter((track) =>
    sameLanguage(track.language, preferred),
  );
  const english = tracks.filter((track) => sameLanguage(track.language, "en"));
  return [language, english, tracks]
    .map((group) => group.find((track) => track.kind === "manual") ?? group[0])
    .find((track) => track !== undefined);
}

export type CaptionOption = [value: string, label: string];

export function studyOptions(tracks: readonly Track[]): CaptionOption[] {
  return tracks.map((track) => [
    track.id,
    `${track.label}${track.kind === "asr" ? " (auto)" : ""}`,
  ]);
}

export function secondLineOptions(
  tracks: readonly Track[],
  translations: readonly Translation[],
  source: Track | undefined,
): CaptionOption[] {
  const options: CaptionOption[] = [["", "Off"]];
  const seen = new Set([source?.language.toLowerCase()]);
  for (const track of [...tracks].sort(
    (left, right) => Number(left.kind === "asr") - Number(right.kind === "asr"),
  )) {
    const key = track.language.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    options.push([track.language, track.label]);
  }
  if (source?.translatable) {
    for (const translation of translations) {
      const key = translation.language.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      options.push([
        translation.language,
        `${translation.label} (YouTube translation)`,
      ]);
    }
  }
  return options;
}
