import { parseCaptions } from "../core/captions.ts";
import type { Cue } from "../core/captions.ts";
import { isLanguage, maxTranscriptRows, videoIdFrom } from "./protocol.ts";
import type { TranscriptTiming } from "./protocol.ts";

const description = "#description-inline-expander";
const transcriptButton = [
  "ytd-video-description-transcript-section-renderer button",
  'button[aria-label="Show transcript"]',
].join(",");
const panelSelector = "ytd-engagement-panel-section-list-renderer";
const transcriptPanel = [
  '[target-id="engagement-panel-searchable-transcript"]',
  '[target-id="PAmodern_transcript_view"]',
  ':has([data-target-id="PAmodern_transcript_view"])',
]
  .map((selector) => panelSelector + selector)
  .join(",");
const rowSelector =
  "transcript-segment-view-model,ytd-transcript-segment-renderer";
const expanded = "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED";

export interface TranscriptLine {
  startMs: number;
  roundedStart?: boolean;
  text: string;
}

interface Transcript {
  lines: TranscriptLine[];
  language?: string;
  complete: boolean;
}

export function transcriptTime(text: string) {
  const stamp = text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();
  if (!/^\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?$/.test(stamp)) return null;
  const parts = stamp.replace(",", ".").split(":").map(Number);
  if (parts.slice(1).some((part) => part >= 60)) return null;
  return Math.round(parts.reduce((total, part) => total * 60 + part, 0) * 1000);
}

const wholeSecond = (ms: number) => Math.floor(ms / 1000);

function matchTranscriptRanges(
  lines: readonly TranscriptLine[],
  timings: readonly TranscriptTiming[],
) {
  const ends = new Map<number, number | null>();
  for (const { startMs, endMs } of timings) {
    if (ends.has(startMs) && ends.get(startMs) !== endMs)
      ends.set(startMs, null);
    else ends.set(startMs, endMs);
  }
  const startsBySecond = new Map<number, number | null>();
  for (const start of ends.keys()) {
    const second = wholeSecond(start);
    startsBySecond.set(second, startsBySecond.has(second) ? null : start);
  }
  return lines.map((line, index): TranscriptTiming | undefined => {
    let start = line.startMs;
    if (line.roundedStart) {
      // The panel displays e.g. 0:05 for a range starting at 5,472 ms.
      // Match in that whole second only when both sides are unambiguous.
      const second = wholeSecond(start);
      const sharedLabel = [lines[index - 1], lines[index + 1]].some(
        (neighbor) => neighbor && wholeSecond(neighbor.startMs) === second,
      );
      const exact = startsBySecond.get(second);
      if (sharedLabel || exact == null) return;
      start = exact;
    }
    const end = ends.get(start);
    if (end != null) return { startMs: start, endMs: end };
  });
}

export function parseTranscript(
  lines: readonly TranscriptLine[],
  language: string,
  duration: number,
  timings: readonly TranscriptTiming[] = [],
) {
  const ordered = [...lines].sort(
    (left, right) => left.startMs - right.startMs,
  );
  const ranges = matchTranscriptRanges(ordered, timings);
  const starts = ordered.map((line, index) => {
    const range = ranges[index];
    const end = ranges[index - 1]?.endMs;
    // Adjacent modern rows can display the same whole-second portion as the
    // preceding end. Keep that end if the next start has no finer timestamp.
    return line.roundedStart &&
      index > 0 &&
      ordered[index - 1].startMs < line.startMs &&
      (!range || range.startMs === line.startMs) &&
      end !== undefined &&
      end > line.startMs &&
      end < line.startMs + 1000 &&
      (!range || end < range.endMs)
      ? end
      : (range?.startMs ?? line.startMs);
  });
  const nativeEnds = new Map<number, number>();
  const estimatedStarts = new Set<number>();
  const events = ordered.map((line, index) => {
    const start = starts[index];
    const distance = starts[index + 1] - start;
    const estimate = Math.max(850, line.text.length * 80);
    const range = ranges[index];
    const observedEnd = range?.endMs;
    const durationMs =
      observedEnd && observedEnd > start
        ? observedEnd - start
        : distance > 0
          ? Math.min(distance, Math.max(8000, estimate))
          : estimate;
    if (observedEnd) nativeEnds.set(start, observedEnd);
    if (line.roundedStart && range?.startMs !== start)
      estimatedStarts.add(start);
    const available =
      Number.isFinite(duration) && duration > start
        ? duration - start
        : Infinity;
    return {
      tStartMs: start,
      dDurationMs: Math.min(durationMs, available),
      segs: [{ utf8: line.text }],
    };
  });
  return parseCaptions(JSON.stringify({ events }), language, "transcript").map(
    (cue): Cue => ({
      ...cue,
      startSource: estimatedStarts.has(cue.startMs)
        ? "estimated"
        : cue.startSource,
      endSource:
        nativeEnds.get(cue.startMs) === cue.endMs ? "caption" : "estimated",
    }),
  );
}

function visible(element: Element) {
  return (
    element instanceof HTMLElement &&
    element.isConnected &&
    element.getClientRects().length > 0 &&
    !element.closest(
      '[hidden],[aria-hidden="true"],[visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"]',
    )
  );
}

function control(scope: Document | Element, selector: string) {
  return [...scope.querySelectorAll<HTMLElement>(selector)].find(visible);
}

async function waitFor<T>(
  read: () => T | undefined,
  ms: number,
  signal: AbortSignal,
) {
  const deadline = Date.now() + ms;
  do {
    signal.throwIfAborted();
    const result = read();
    if (result !== undefined) return result;
    await new Promise((resolve) => setTimeout(resolve, 80));
  } while (Date.now() < deadline);
  signal.throwIfAborted();
  return undefined;
}

function readRows(panel: HTMLElement) {
  return [...panel.querySelectorAll<HTMLElement>(rowSelector)].flatMap(
    (row): TranscriptLine[] => {
      const stamp = row.querySelector(
        ".ytwTranscriptSegmentViewModelTimestamp,.segment-timestamp",
      );
      const line = row.querySelector('span[role="text"],.segment-text');
      const text = line?.textContent?.trim();
      const exactMs = row.getAttribute("data-start-ms");
      const exact = exactMs !== null && /^\d+$/.test(exactMs);
      const startMs = exact
        ? Number(exactMs)
        : transcriptTime(stamp?.textContent ?? "");
      return text && text.length <= 4000 && startMs !== null
        ? [
            {
              startMs,
              text,
              roundedStart: !exact && !/[.,]\d/.test(stamp?.textContent ?? ""),
            },
          ]
        : [];
    },
  );
}

function visibleTranscript() {
  return (
    control(document, transcriptPanel) ??
    [...document.querySelectorAll<HTMLElement>(panelSelector)].find(
      (panel) => visible(panel) && panel.querySelector(rowSelector),
    )
  );
}

function close(panel: HTMLElement) {
  const header = panel.querySelector(
    "#header,ytd-engagement-panel-title-header-renderer,engagement-panel-title-header-view-model",
  );
  if (!header) return;
  const button = control(
    header,
    '#visibility-button button,#close-button button,button[aria-label^="Close"],button[aria-label="关闭"],button[aria-label="關閉"]',
  );
  if (button) {
    button.click();
    return;
  }
  const buttons = [
    ...header.querySelectorAll<HTMLButtonElement>('button:not([role="tab"])'),
  ].filter(visible);
  if (buttons.length === 1) buttons[0].click();
}

async function collect(panel: HTMLElement, signal: AbortSignal) {
  const collected = new Map<string, TranscriptLine>();
  const sample = () => {
    const rows = readRows(panel);
    for (const row of rows) collected.set(`${row.startMs}:${row.text}`, row);
    return rows;
  };
  const initial = sample();
  const firstRow = panel.querySelector<HTMLElement>(rowSelector);
  let list = firstRow?.parentElement;
  while (
    list &&
    list !== panel &&
    !(
      list.clientHeight > 0 &&
      list.scrollHeight > list.clientHeight + 4 &&
      /auto|scroll/.test(getComputedStyle(list).overflowY)
    )
  ) {
    list = list.parentElement;
  }
  if (!list || list === panel) return { lines: initial, complete: true };

  // Some versions mount the full list. Others recycle the visible rows on scroll.
  // Test both ends before doing a bounded pass through a virtualized list.
  const saved = list.scrollTop;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 80));
  const at = async (top: number) => {
    signal.throwIfAborted();
    list.scrollTop = top;
    await pause();
    signal.throwIfAborted();
    return sample();
  };
  try {
    const top = await at(0);
    const bottom = await at(list.scrollHeight);
    const sameRows =
      top.length === bottom.length &&
      top.every(
        (row, index) =>
          row.startMs === bottom[index].startMs &&
          row.text === bottom[index].text,
      );
    if (sameRows) return { lines: [...collected.values()], complete: true };

    const limit = Date.now() + 10000;
    const step = Math.max(40, Math.floor(list.clientHeight * 0.75));
    let position = step;
    while (
      position < list.scrollHeight - list.clientHeight &&
      Date.now() < limit &&
      collected.size < maxTranscriptRows
    ) {
      await at(position);
      position += step;
    }
    return {
      lines: [...collected.values()],
      complete: position >= list.scrollHeight - list.clientHeight,
    };
  } finally {
    if (list.isConnected) list.scrollTop = saved;
  }
}

export async function readTranscript(
  videoId: string,
  signal: AbortSignal,
): Promise<Transcript | null> {
  const currentVideo = () => videoIdFrom(new URL(location.href)) === videoId;
  if (!currentVideo()) return null;
  const navigation = new AbortController();
  const active = AbortSignal.any([signal, navigation.signal]);
  document.addEventListener("yt-navigate-start", () => navigation.abort(), {
    once: true,
    signal: active,
  });
  const openPanels = new Set(
    document.querySelectorAll(`${panelSelector}[visibility="${expanded}"]`),
  );
  let panel = visibleTranscript();
  let opening = false;
  let expandedDescription = false;

  try {
    if (!panel) {
      let show = control(document, transcriptButton);
      if (!show) {
        const entry = await waitFor(
          () => {
            const button = control(document, transcriptButton);
            if (button) return { button, expand: false };
            const more = control(
              document,
              `${description}:not([is-expanded]) #expand,#description #expand`,
            );
            return more ? { button: more, expand: true } : undefined;
          },
          3500,
          active,
        );
        if (!entry || !currentVideo()) return null;
        if (!entry.expand) {
          show = entry.button;
        } else {
          expandedDescription = true;
          entry.button.click();
          show = await waitFor(
            () => control(document, transcriptButton),
            4000,
            active,
          );
        }
      }
      if (!show || !currentVideo()) return null;
      opening = true;
      show.click();
      panel = await waitFor(visibleTranscript, 7000, active);
    }
    if (!panel || !currentVideo()) return null;
    const ready = await waitFor(
      () => {
        if (!panel || !readRows(panel).length) return undefined;
        return panel;
      },
      7000,
      active,
    );
    if (!ready || !currentVideo()) return null;
    const output = await collect(ready, active);
    const firstRow = ready.querySelector(rowSelector);
    const languageElement =
      firstRow?.querySelector("[lang]") ?? firstRow?.closest("[lang]");
    // Only an explicit language on the panel or its content describes the transcript.
    const localLanguage =
      ready.getAttribute("lang") ??
      (languageElement && ready.contains(languageElement)
        ? languageElement.getAttribute("lang")
        : undefined);
    return currentVideo() && output.lines.length
      ? {
          ...output,
          language: isLanguage(localLanguage) ? localLanguage : undefined,
        }
      : null;
  } finally {
    if (currentVideo() && !navigation.signal.aborted) {
      panel ??= opening ? visibleTranscript() : undefined;
      if (opening && panel && !openPanels.has(panel)) close(panel);
      if (expandedDescription)
        control(
          document,
          `${description}[is-expanded] #collapse,#description #collapse`,
        )?.click();
    }
    navigation.abort();
  }
}
