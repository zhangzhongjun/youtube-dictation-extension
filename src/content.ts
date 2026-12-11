import { compareAnswer } from "./core/answers.ts";
import {
  activeCue,
  activeWord,
  alignWordTimings,
  nextCue,
  parseCaptions,
  translationAt,
} from "./core/captions.ts";
import type { Cue } from "./core/captions.ts";
import {
  ObservedCaptions,
  refineTranscript,
} from "./core/observed-captions.ts";
import { CuePlayback } from "./core/playback.ts";
import { practice } from "./core/practice.ts";
import type { Practice } from "./core/practice.ts";
import {
  defaults,
  transportActions,
  validatedSettings,
} from "./core/preferences.ts";
import type {
  Preferences,
  Progress,
  ProgressAction,
} from "./core/preferences.ts";
import { segmentationLog } from "./core/segmentation-log.ts";
import type { SegmentationPause } from "./core/segmentation-log.ts";
import { segmentEnglishCues } from "./core/segmentation.ts";
import { matchTyping } from "./core/typing.ts";
import { Overlay } from "./overlay.ts";
import type { Action } from "./overlay.ts";
import {
  hasArrowReplay,
  isReplayArrow,
  isSpaceKey,
  practiceShortcutAction,
  replayArrow,
} from "./shortcuts.ts";
import { toolbarNamespace } from "./toolbar.ts";
import type { ToolbarStatus } from "./toolbar.ts";
import { TypingSound } from "./typing-sound.ts";
import { discoverTracks, queryPage } from "./youtube/client.ts";
import { studyAnchor } from "./youtube/layout.ts";
import { NativeCaptionObserver } from "./youtube/observed-captions.ts";
import { PlayerSubtitleToggle } from "./youtube/player-toggle.ts";
import { isRecord, videoIdFrom, youtubeOrigin } from "./youtube/protocol.ts";
import type { Track, Translation } from "./youtube/protocol.ts";
import {
  chooseSource,
  sameLanguage,
  secondLineOptions,
  studyOptions,
} from "./youtube/tracks.ts";
import { parseTranscript, readTranscript } from "./youtube/transcript.ts";

const nativeCaptionAttribute = "data-youtube-dictation-captions";

class WatchSession {
  readonly #id: string;
  readonly #overlay: Overlay;
  readonly #playerToggle: PlayerSubtitleToggle;
  readonly #lifetime = new AbortController();
  readonly #typingSound = new TypingSound();
  readonly #observed = new ObservedCaptions();
  readonly #nativeCaptions = new NativeCaptionObserver(() =>
    this.#sampleNative(),
  );
  #player: HTMLElement;
  #video: HTMLVideoElement | null = null;
  #videoEvents = new AbortController();
  #sourceRequest = new AbortController();
  #secondaryRequest = new AbortController();
  #playback: CuePlayback | undefined;
  #frame: { id: number; kind: "video" | "animation" } | undefined;
  #settings: Preferences = { ...defaults };
  #initialSettings: Preferences | undefined;
  #tracks: Track[] = [];
  #translations: Translation[] = [];
  #primary: Track | undefined;
  #cues: Cue[] = [];
  #sourceCues: Cue[] = [];
  #betterTimings: { sourceCues: Cue[]; cues: Cue[] } | undefined;
  #captureNative = false;
  #captionSource: "transcript" | "observed" | undefined;
  #second: Cue[] = [];
  #paired = new Map<Cue, string>();
  #practice: Practice = { phase: "off", revision: 0 };
  #answerSpaceHeld = false;
  #replayArrowHeld = false;
  #typingPause: SegmentationPause | null = null;
  #passTimer: number | undefined;
  #saved: Progress | undefined;
  #starting = true;
  #ready = false;
  #retry = false;
  #status = "";
  #originalRate: number | undefined;
  #appliedRate: number | undefined;

  constructor(id: string, player: HTMLElement) {
    this.#id = id;
    this.#player = player;
    this.#playerToggle = new PlayerSubtitleToggle(() => {
      if (videoIdFrom(new URL(location.href)) === this.#id)
        void this.#updateSettings({ enabled: !this.#settings.enabled });
    });
    this.#overlay = new Overlay({
      action: (action) => this.action(action),
      edit: (text) => this.#edit(text),
      segmentationLog: () => this.#segmentationLog(),
      settings: (patch) => this.#updateSettings(patch),
      source: (id) => {
        const track = this.#tracks.find((candidate) => candidate.id === id);
        if (track)
          void this.#updateSettings({ sourceLanguage: track.language }, track);
      },
      secondary: (language) =>
        this.#updateSettings({ secondaryLanguage: language }),
    });
    this.#overlay.host.hidden = true;
    this.mount(player);
    void this.#initialize();
  }

  get videoId() {
    return this.#id;
  }

  async #initialize() {
    try {
      const saved = await chrome.runtime.sendMessage({
        type: "load",
        videoId: this.#id,
      });
      if (this.#lifetime.signal.aborted) return;
      this.#settings = { ...defaults, ...validatedSettings(saved?.settings) };
      this.#saved = saved?.progress;
    } catch {
      if (this.#lifetime.signal.aborted) return;
    }
    if (this.#initialSettings) this.#settings = this.#initialSettings;
    this.#initialSettings = undefined;
    this.#starting = false;
    this.#playerToggle.setEnabled(this.#settings.enabled);
    this.#overlay.host.hidden = !this.#settings.enabled;
    this.#overlay.settings(this.#settings);
    if (this.#settings.enabled) void this.#loadTracks();
  }

  mount(player: HTMLElement) {
    if (player !== this.#player) {
      this.#player.removeAttribute(nativeCaptionAttribute);
      this.#player = player;
    }
    this.#playerToggle.mount(player);
    this.#placeOverlay();
    const video =
      player.querySelector("video.html5-main-video") ??
      player.querySelector("video");
    if (video instanceof HTMLVideoElement && video !== this.#video)
      this.#bindVideo(video);
    else if (!video && this.#video) this.#unbindVideo();
    if (this.#isAd() && this.#practice.phase !== "off") {
      this.#endPractice(false);
    }
    this.#mountNative();
    this.#paint();
  }

  #placeOverlay() {
    const full = document.fullscreenElement;
    const target =
      full instanceof HTMLElement &&
      !(full instanceof HTMLVideoElement) &&
      this.#player.contains(full)
        ? full
        : this.#player;
    const anchor =
      !full && this.#practice.phase !== "off"
        ? studyAnchor(this.#player)
        : null;
    this.#overlay.mount(target, anchor);
  }

  #unbindVideo() {
    this.#endPractice(false);
    this.#observed.interrupt();
    this.#nativeCaptions.mount(null);
    this.#videoEvents.abort();
    this.#cancelFrame();
    this.#playback?.cancel();
    this.#playback = undefined;
    this.#video = null;
  }

  #bindVideo(video: HTMLVideoElement) {
    this.#unbindVideo();
    this.#video = video;
    this.#videoEvents = new AbortController();
    const { signal } = this.#videoEvents;
    this.#playback = new CuePlayback(
      {
        time: () => video.currentTime * 1000,
        paused: () => video.paused,
        seeking: () => video.seeking || this.#isAd(),
        rate: () => video.playbackRate,
        seek: (ms) => {
          video.currentTime = ms / 1000;
        },
        play: () => video.play(),
        pause: () => {
          const reason = video.ended
            ? "media-ended"
            : video.paused
              ? "manual-or-player"
              : "cue-boundary";
          video.pause();
          this.#recordTypingPause(reason, video);
        },
      },
      {
        set: window.setTimeout.bind(window),
        clear: window.clearTimeout.bind(window),
      },
      (revision, outcome) => {
        this.#dispatch({ type: outcome, revision });
      },
    );
    video.addEventListener(
      "seeking",
      () => {
        this.#observed.interrupt();
        if (this.#practice.phase !== "off" && !this.#playback?.ownSeek)
          this.#endPractice(false);
        this.#paint();
      },
      { signal },
    );
    video.addEventListener(
      "seeked",
      () => {
        this.#playback?.seeked();
        this.#onClock();
      },
      { signal },
    );
    video.addEventListener(
      "play",
      () => {
        if ("index" in this.#practice && this.#practice.phase !== "playing")
          video.pause();
        this.#onClock();
      },
      { signal },
    );
    for (const event of ["playing", "ratechange", "pause", "ended"] as const) {
      video.addEventListener(
        event,
        () => {
          if (event === "playing" || event === "ended") this.#sampleNative();
          if (
            event === "pause" &&
            video.paused &&
            !video.ended &&
            this.#practice.phase === "playing"
          )
            this.#recordTypingPause("manual-or-player", video);
          if (event === "ended" && this.#practice.phase === "playing") {
            this.#recordTypingPause("media-ended", video);
            this.#playback?.cancel();
            this.#dispatch({
              type: "paused",
              revision: this.#practice.revision,
            });
          }
          this.#playback?.reschedule();
          this.#onClock();
        },
        { signal },
      );
    }
    video.addEventListener("timeupdate", () => this.#onClock(), { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) this.#observed.interrupt();
        else this.#sampleNative();
        this.#playback?.reschedule();
        this.#onClock();
      },
      { signal },
    );
    this.#onClock();
  }

  #cancelFrame() {
    if (!this.#frame) return;
    if (this.#frame.kind === "video")
      this.#video?.cancelVideoFrameCallback(this.#frame.id);
    else cancelAnimationFrame(this.#frame.id);
    this.#frame = undefined;
  }

  #onClock() {
    if (this.#isAd()) {
      this.#observed.interrupt();
      if (this.#practice.phase !== "off") this.#endPractice(false);
    }
    this.#playback?.sample();
    this.#paint();
    const video = this.#video;
    if (
      !video ||
      video.paused ||
      video.ended ||
      !this.#settings.enabled ||
      !this.#cues.length
    ) {
      this.#cancelFrame();
      return;
    }
    if (this.#frame) return;
    const tick = () => {
      this.#frame = undefined;
      this.#onClock();
    };
    this.#frame =
      typeof video.requestVideoFrameCallback === "function"
        ? { id: video.requestVideoFrameCallback(tick), kind: "video" }
        : { id: requestAnimationFrame(tick), kind: "animation" };
  }

  #isAd() {
    return (
      this.#player.classList.contains("ad-showing") ||
      this.#player.classList.contains("ad-interrupting")
    );
  }

  #paint() {
    if (!this.#settings.enabled || this.#starting) return;
    const ad = this.#isAd();
    const practicing = this.#practice.phase !== "off";
    const showOverlayCaptions = this.#captionSource !== "observed";
    const time = (this.#video?.currentTime ?? 0) * 1000;
    const captionTime = time - this.#settings.offsetMs;
    const index =
      !ad && !practicing && this.#video && showOverlayCaptions
        ? activeCue(this.#cues, captionTime)
        : -1;
    const cue = this.#cues[index];
    const first = this.#cues[0];
    const last = this.#cues.at(-1);
    const coversTime =
      this.#video &&
      first &&
      last &&
      captionTime >= first.startMs &&
      captionTime < last.endMs;
    this.#player.toggleAttribute(
      nativeCaptionAttribute,
      !ad && ((showOverlayCaptions && !!coversTime) || practicing),
    );
    const word =
      cue && this.#settings.karaoke
        ? activeWord(
            cue,
            captionTime,
            this.#settings.useEstimatedTiming ? 0.4 : 0.7,
          )
        : -1;
    this.#overlay.renderCaption(cue, this.#translationFor(cue), word);
    const state = this.#practice;
    const answerCue =
      "index" in state &&
      (state.mode === "typing" ||
        state.phase === "revealed" ||
        state.phase === "passed")
        ? this.#cues[state.index]
        : undefined;
    this.#overlay.renderPracticeTranslation(this.#translationFor(answerCue));
  }

  #translationFor(cue: Cue | undefined) {
    if (!cue || !this.#second.length) return "";
    const known = this.#paired.get(cue);
    if (known !== undefined) return known;
    const translation = translationAt(this.#second, cue);
    this.#paired.set(cue, translation);
    return translation;
  }

  #available(status: string, retry = false) {
    this.#status = status;
    this.#retry = retry;
  }

  #resumeIndex() {
    const saved = this.#saved;
    if (
      this.#captionSource === "observed" ||
      !saved ||
      saved.completed ||
      saved.lastCue <= 0
    )
      return -1;
    const start = saved.cueStartMs ?? this.#sourceCues[saved.lastCue]?.startMs;
    return start === undefined ? -1 : nextCue(this.#cues, start);
  }

  #setSourceCues(cues: Cue[]) {
    this.#sourceCues = cues;
    this.#cues = segmentEnglishCues(cues);
  }

  #mountNative() {
    const player = this.#captureNative && this.#video ? this.#player : null;
    if (this.#nativeCaptions.mount(player)) {
      this.#observed.interrupt();
      this.#sampleNative();
    }
  }

  #sampleNative() {
    const video = this.#video;
    if (
      !this.#captureNative ||
      !video ||
      video.seeking ||
      this.#isAd() ||
      document.hidden ||
      this.#practice.phase !== "off" ||
      videoIdFrom(new URL(location.href)) !== this.#id
    ) {
      this.#observed.interrupt();
      return;
    }
    const language = this.#primary?.language ?? this.#settings.sourceLanguage;
    const frame = this.#nativeCaptions.read(language);
    if (!frame) {
      this.#observed.interrupt();
      return;
    }
    if (video.paused && !video.ended) return;
    const displayed = video.ended ? { ...frame, text: "" } : frame;
    if (this.#observed.sample(displayed, Math.round(video.currentTime * 1000)))
      this.#refreshObserved();
  }

  #refreshObserved() {
    if (this.#captionSource === "transcript") {
      const refined = refineTranscript(this.#cues, this.#observed.cues);
      if (refined.length === this.#cues.length) return;
      this.#cues = refined;
      this.#paired.clear();
      this.#renderPractice();
    } else if (this.#captionSource === "observed") {
      const firstCapture = !this.#ready;
      this.#cues = [...this.#observed.cues];
      this.#ready = this.#cues.length > 0;
      this.#available(
        this.#ready
          ? "YouTube CC · observed lines"
          : "Turn on YouTube CC and play a line.",
        true,
      );
      if (firstCapture && this.#ready) void this.#loadSecondary();
    }
  }

  #useObservedCaptions() {
    this.#captionSource = "observed";
    this.#refreshObserved();
  }

  #clearTracks() {
    this.#sourceRequest.abort();
    this.#secondaryRequest.abort();
    this.#sourceRequest = new AbortController();
    this.#endPractice(true);
    this.#captureNative = false;
    this.#nativeCaptions.mount(null);
    this.#observed.clear();
    this.#captionSource = undefined;
    this.#primary = undefined;
    this.#cues = [];
    this.#sourceCues = [];
    this.#betterTimings = undefined;
    this.#setSecond([]);
    this.#ready = false;
    this.#cancelFrame();
    this.#paint();
  }

  async #loadTracks() {
    this.#clearTracks();
    const { signal } = this.#sourceRequest;
    this.#available("Finding caption tracks…");
    try {
      const response = await discoverTracks(this.#id, signal);
      if (signal.aborted) return;
      this.#tracks = response.tracks;
      this.#translations = response.translations;
    } catch {
      if (signal.aborted) return;
      this.#tracks = [];
      this.#translations = [];
    }
    const source = chooseSource(this.#tracks, this.#settings.sourceLanguage);
    if (source) void this.#loadTrack(source);
    else {
      this.#overlay.tracks([], [], undefined, "");
      await this.#loadTranscript(signal);
    }
  }

  async #loadTranscript(signal: AbortSignal, track?: Track) {
    this.#captureNative = true;
    this.#mountNative();
    this.#available("Reading the YouTube transcript…");
    try {
      const transcript = await readTranscript(this.#id, signal);
      if (signal.aborted) return;
      if (transcript) {
        const automatic = this.#tracks.filter(
          (candidate) => candidate.kind === "asr",
        );
        const candidates = automatic.length ? automatic : this.#tracks;
        const first = candidates[0]?.language;
        const inferred =
          first &&
          candidates.every((candidate) =>
            sameLanguage(candidate.language, first),
          )
            ? first
            : undefined;
        const language = transcript.language ?? inferred;
        if (track && language && !sameLanguage(language, track.language)) {
          this.#useObservedCaptions();
          return;
        }
        const timing = await queryPage(
          this.#id,
          { kind: "transcript-timing" },
          signal,
        ).catch(() => undefined);
        if (signal.aborted) return;
        this.#setSourceCues(
          parseTranscript(
            transcript.lines,
            language ?? "und",
            (this.#video?.duration ?? 0) * 1000,
            timing?.rows,
          ),
        );
        this.#ready = this.#cues.length > 0;
        if (this.#ready) {
          this.#captionSource = "transcript";
          this.#available(
            transcript.complete
              ? "YouTube transcript"
              : "Partial YouTube transcript",
          );
          this.#refreshObserved();
          this.#onClock();
          void this.#loadSecondary();
          return;
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    this.#useObservedCaptions();
  }

  async #fetch(
    track: Track,
    signal: AbortSignal,
    fallback: boolean,
    translation?: string,
  ) {
    const response = await queryPage(
      this.#id,
      { kind: "caption", trackId: track.id, fallback, translation },
      signal,
    );
    signal.throwIfAborted();
    if (!response.ok) throw new Error(response.error);
    const cues = parseCaptions(
      response.body,
      translation ?? track.language,
      translation ? "translated" : track.kind,
    );
    if (!cues.length)
      throw new Error(
        "YouTube returned empty captions. Play the video and retry.",
      );
    return cues;
  }

  async #loadTrack(track: Track) {
    this.#clearTracks();
    this.#primary = track;
    const { signal } = this.#sourceRequest;
    this.#overlay.tracks(
      this.#tracks,
      this.#translations,
      track,
      this.#settings.secondaryLanguage,
    );
    this.#available("Loading captions…");
    let cues: Cue[];
    try {
      cues = await this.#fetch(track, signal, true);
      if (signal.aborted) return;
      this.#setSourceCues(cues);
    } catch {
      if (!signal.aborted) await this.#loadTranscript(signal, track);
      return;
    }
    this.#ready = true;
    this.#available("");
    this.#onClock();
    void this.#loadSecondary();
    const auto = this.#tracks.find(
      (candidate) =>
        candidate.kind === "asr" &&
        sameLanguage(candidate.language, track.language),
    );
    if (
      track.kind === "manual" &&
      auto &&
      cues.some(
        (cue) =>
          cue.words.length >= 2 &&
          cue.words.every((word) => word.timingSource !== "native-word"),
      )
    ) {
      try {
        const timing = await this.#fetch(auto, signal, false);
        if (signal.aborted) return;
        const aligned = alignWordTimings(cues, timing);
        if (aligned.every((cue, index) => cue === cues[index])) return;
        const segmented = segmentEnglishCues(aligned);
        if (this.#practice.phase === "off") {
          this.#sourceCues = aligned;
          this.#cues = segmented;
          this.#paired.clear();
          this.#renderPractice();
          this.#paint();
        } else {
          this.#betterTimings = { sourceCues: aligned, cues: segmented };
        }
      } catch {
        // A missing timing track leaves the selected captions intact.
      }
    }
  }

  #setSecond(cues: Cue[]) {
    this.#second = cues;
    this.#paired.clear();
  }

  async #loadSecondary() {
    this.#secondaryRequest.abort();
    this.#secondaryRequest = new AbortController();
    const { signal } = this.#secondaryRequest;
    this.#setSecond([]);
    const primary = this.#primary;
    const language = this.#settings.secondaryLanguage;
    this.#paint();
    if (!this.#ready || !primary) return;
    if (!language || language.toLowerCase() === primary.language.toLowerCase())
      return;
    const matching = this.#tracks.filter(
      (track) => track.language.toLowerCase() === language.toLowerCase(),
    );
    const native =
      matching.find((track) => track.kind === "manual") ?? matching[0];
    const translatable =
      primary.translatable &&
      this.#translations.some((option) => option.language === language);
    if (!native && !translatable) return;
    try {
      const cues = native
        ? await this.#fetch(native, signal, true)
        : await this.#fetch(primary, signal, true, language);
      if (signal.aborted) return;
      this.#setSecond(cues);
      this.#paint();
    } catch {
      if (!signal.aborted)
        this.#available("The second subtitle line is unavailable.");
    }
  }

  settingsChanged(oldValue: unknown, newValue: unknown) {
    const previous = { ...defaults, ...validatedSettings(oldValue) };
    const current = { ...defaults, ...validatedSettings(newValue) };
    if (this.#starting) {
      this.#initialSettings = current;
      return;
    }
    const changed = Object.fromEntries(
      Object.entries(current).filter(
        ([key, value]) =>
          key !== "shortcuts" && previous[key as keyof Preferences] !== value,
      ),
    );
    if (
      transportActions.some(
        (action) => previous.shortcuts[action] !== current.shortcuts[action],
      )
    ) {
      changed.shortcuts = current.shortcuts;
    }
    this.#applySettings(changed);
  }

  #updateSettings(patch: Partial<Preferences>, track?: Track) {
    const safe = validatedSettings(patch);
    this.#applySettings(safe, track);
    return chrome.runtime.sendMessage({ type: "settings", patch: safe }).then(
      (reply) => reply?.ok === true,
      () => false,
    );
  }

  #applySettings(safe: Partial<Preferences>, track?: Track) {
    const previous = this.#settings;
    const offsetChanged =
      safe.offsetMs !== undefined && safe.offsetMs !== previous.offsetMs;
    if (offsetChanged && this.#practice.phase !== "off")
      this.#endPractice(true);
    this.#settings = { ...previous, ...safe };
    if (safe.typingSounds === false) this.#typingSound.close();
    this.#overlay.settings(this.#settings);
    if (safe.speed !== undefined && "index" in this.#practice) this.#setRate();
    if (safe.strictness !== undefined && this.#practice.phase === "input")
      this.#renderPractice();
    if (this.#settings.enabled !== previous.enabled) {
      this.#playerToggle.setEnabled(this.#settings.enabled);
      this.#overlay.host.hidden = !this.#settings.enabled;
      if (this.#settings.enabled) void this.#loadTracks();
      else {
        this.#clearTracks();
        this.#player.removeAttribute(nativeCaptionAttribute);
      }
      return;
    }
    if (!this.#settings.enabled) return;
    if (!track && this.#settings.sourceLanguage !== previous.sourceLanguage)
      track = chooseSource(this.#tracks, this.#settings.sourceLanguage);
    if (track && track.id !== this.#primary?.id) {
      void this.#loadTrack(track);
      return;
    }
    if (this.#settings.secondaryLanguage !== previous.secondaryLanguage) {
      this.#overlay.tracks(
        this.#tracks,
        this.#translations,
        this.#primary,
        this.#settings.secondaryLanguage,
      );
      void this.#loadSecondary();
    }
    this.#onClock();
  }

  toolbarStatus(): ToolbarStatus {
    const enabled = this.#settings.enabled && !this.#starting;
    const practicing = this.#practice.phase !== "off";
    const canStart =
      enabled && this.#ready && !!this.#video && !this.#isAd() && !practicing;
    return {
      videoId: this.#id,
      status: this.#starting ? "Connecting to the video…" : this.#status,
      canStart,
      canResume: canStart && this.#resumeIndex() >= 0,
      canRetry: enabled && this.#retry && !practicing,
      practicing,
      source: this.#primary?.id ?? "",
      secondary: this.#settings.secondaryLanguage,
      studyTracks: enabled && this.#primary ? studyOptions(this.#tracks) : [],
      secondLines:
        enabled && this.#primary
          ? secondLineOptions(this.#tracks, this.#translations, this.#primary)
          : [],
    };
  }

  async toolbarAction(kind: unknown, value?: unknown): Promise<boolean> {
    if (this.#starting || !this.#settings.enabled) return false;
    if (kind === "study") {
      const track = this.#tracks.find((candidate) => candidate.id === value);
      return (
        !!track &&
        this.#updateSettings({ sourceLanguage: track.language }, track)
      );
    }
    if (kind === "second-line" && typeof value === "string") {
      const options = secondLineOptions(
        this.#tracks,
        this.#translations,
        this.#primary,
      );
      return (
        options.some(([language]) => language === value) &&
        this.#updateSettings({ secondaryLanguage: value })
      );
    }
    if (this.#practice.phase !== "off") return false;
    if (kind === "retry" && this.#retry) {
      this.action("retry");
      return true;
    }
    if (kind === "resume" && this.#resumeIndex() >= 0) this.action("resume");
    else if (kind === "dictation") this.action("start");
    else if (kind === "typing") this.action("start-typing");
    else return false;
    return this.#practice.phase !== "off";
  }

  #setRate() {
    if (!this.#video) return;
    this.#originalRate ??= this.#video.playbackRate;
    this.#appliedRate = this.#settings.speed;
    this.#video.playbackRate = this.#appliedRate;
  }

  #restoreRate() {
    if (
      this.#video &&
      this.#originalRate !== undefined &&
      this.#video.playbackRate === this.#appliedRate
    ) {
      this.#video.playbackRate = this.#originalRate;
    }
    this.#originalRate = undefined;
    this.#appliedRate = undefined;
  }

  #record(index: number, actions: ProgressAction[] = [], completed = false) {
    if (this.#captionSource === "observed") return;
    const cueStartMs = this.#cues[index].startMs;
    this.#saved = {
      lastCue: index,
      cueStartMs,
      completed,
      updatedAt: Date.now(),
    };
    void chrome.runtime
      .sendMessage({
        type: "progress",
        videoId: this.#id,
        index,
        cueStartMs,
        actions,
        completed,
      })
      .catch(() => {});
  }

  #renderPractice() {
    this.#placeOverlay();
    if (this.#overlay.renderPractice(this.#practice, this.#cues))
      this.#playerToggle.focus();
    this.#paint();
  }

  #recordTypingPause(
    reason: SegmentationPause["reason"],
    video: HTMLVideoElement,
  ) {
    const state = this.#practice;
    if (state.phase !== "playing" || state.mode !== "typing") return;
    this.#typingPause = {
      reason,
      mediaTimeMs: video.currentTime * 1000,
      playbackRate: video.playbackRate,
    };
  }

  #segmentationLog() {
    const state = this.#practice;
    const video = this.#video;
    if (
      !video ||
      this.#isAd() ||
      videoIdFrom(new URL(location.href)) !== this.#id ||
      !("index" in state) ||
      state.mode !== "typing" ||
      !this.#cues[state.index]
    )
      return;
    return JSON.stringify(
      segmentationLog({
        videoUrl: `${youtubeOrigin}/watch?v=${this.#id}`,
        extensionVersion: chrome.runtime.getManifest().version,
        cues: this.#cues,
        sourceCues:
          this.#captionSource === "observed" ? this.#cues : this.#sourceCues,
        index: state.index,
        offsetMs: this.#settings.offsetMs,
        phase: state.phase,
        mediaTimeMs: video.currentTime * 1000,
        paused: video.paused,
        playbackRate: video.playbackRate,
        pause: this.#typingPause,
      }),
      null,
      2,
    );
  }

  #edit(text: string) {
    const state = this.#practice;
    if ("index" in state && state.mode === "typing") {
      if (
        state.draft === text ||
        (state.phase !== "playing" && state.phase !== "input")
      )
        return;
      const target = this.#cues[state.index].text;
      const match = matchTyping(target, text);
      if (this.#settings.typingSounds) {
        this.#typingSound.warm();
        const previous = state.typing ?? matchTyping(target, "");
        if (match.error && !previous.error) this.#typingSound.play("error");
        else if (
          !match.error &&
          (match.prefix !== previous.prefix || previous.error)
        )
          this.#typingSound.play("key");
      }
      this.#dispatch({ type: "typing", text, match });
    } else {
      this.#dispatch({ type: "edit", text });
    }
  }

  #dispatch(event: Parameters<typeof practice>[1]) {
    const previous = this.#practice;
    const state = practice(previous, event, this.#cues.length);
    if (state === previous) return;
    this.#practice = state;
    if (state.revision !== previous.revision) this.#typingPause = null;
    this.#observed.interrupt();

    clearTimeout(this.#passTimer);
    if (state.phase === "playing" && state.revision !== previous.revision) {
      if (state.mode === "dictation")
        this.#record(state.index, event.type === "replay" ? ["replays"] : []);
      this.#setRate();
      void this.#playback?.begin(
        this.#cues[state.index],
        this.#cues[state.index - 1]?.endMs ?? 0,
        this.#settings.offsetMs,
        state.revision,
      );
    } else if (state.phase === "passed") {
      if (state.mode === "dictation")
        this.#record(state.index, ["attempts", "passes"]);
      else if (this.#settings.typingSounds) this.#typingSound.play("pass");
      this.#passTimer = window.setTimeout(() => {
        if (this.#practice === state) this.#dispatch({ type: "next" });
      }, 600);
    } else if (state.phase === "feedback") {
      if (!state.score.limited) this.#record(state.index, ["attempts"]);
    } else if (state.phase === "revealed") {
      this.#playback?.cancel();
      this.#video?.pause();
      this.#record(state.index, ["reveals"]);
    } else if (state.phase === "complete") {
      this.#playback?.cancel();
      this.#video?.pause();
      this.#restoreRate();
      if (state.mode === "dictation")
        this.#record(this.#cues.length - 1, [], true);
    }
    this.#renderPractice();
  }

  #endPractice(pause: boolean) {
    if (this.#practice.phase === "off") return;
    this.#typingSound.close();
    this.#playback?.cancel();
    if (pause) this.#video?.pause();
    clearTimeout(this.#passTimer);
    this.#restoreRate();
    this.#practice = practice(
      this.#practice,
      { type: "stop" },
      this.#cues.length,
    );
    this.#typingPause = null;
    if (this.#betterTimings) {
      this.#cues = this.#betterTimings.cues;
      this.#sourceCues = this.#betterTimings.sourceCues;
      this.#betterTimings = undefined;
      this.#paired.clear();
    }
    this.#renderPractice();
  }

  action(action: Action) {
    if (!this.#settings.enabled) return;
    if (action === "hide") {
      void this.#updateSettings({ enabled: false });
      return;
    }
    if (action === "retry") {
      if (this.#primary) void this.#loadTrack(this.#primary);
      else void this.#loadTracks();
      return;
    }
    if (action === "exit") return this.#endPractice(true);
    if (!this.#ready || !this.#video || this.#isAd()) return;

    if (
      action === "start" ||
      action === "start-typing" ||
      action === "resume"
    ) {
      if (this.#practice.phase !== "off") return;
      const resume = action === "resume" ? this.#resumeIndex() : -1;
      const mediaTime =
        this.#video.currentTime * 1000 - this.#settings.offsetMs;
      const index =
        resume >= 0
          ? resume
          : this.#captionSource === "observed"
            ? Math.max(
                0,
                this.#cues.findLastIndex((cue) => cue.startMs <= mediaTime),
              )
            : nextCue(this.#cues, mediaTime);
      if (index < 0)
        return this.#available("No upcoming line. Seek back to start.");
      if (action === "start-typing" && this.#settings.typingSounds)
        this.#typingSound.warm();
      if (this.#captionSource !== "observed") this.#available("");
      this.#dispatch({
        type: "start",
        index,
        mode: action === "start-typing" ? "typing" : "dictation",
      });
      return;
    }
    const state = this.#practice;
    if (!("index" in state) || state.phase === "passed") return;
    if (action === "submit") {
      if (
        state.mode === "dictation" &&
        (state.phase === "input" || state.phase === "feedback")
      ) {
        this.#dispatch({
          type: "submit",
          score: compareAnswer(
            this.#cues[state.index].text,
            state.draft,
            this.#settings.strictness,
          ),
        });
      }
    } else if (action === "skip") {
      if (state.mode === "dictation") this.#record(state.index, ["skips"]);
      this.#dispatch({ type: "next" });
    } else if (action !== "reveal" || !state.shown) {
      this.#dispatch({ type: action });
    }
  }

  #keyboardAction(
    event: KeyboardEvent,
    target: EventTarget | undefined,
    answerFocused: boolean,
  ): Action | undefined {
    if (
      this.#practice.phase === "off" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat
    )
      return;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest("input,textarea,select,[role=textbox]")) &&
      !answerFocused
    )
      return;
    if (
      event.key === "Escape" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    )
      return "exit";
    if ("index" in this.#practice && this.#practice.phase !== "passed") {
      const shortcuts = this.#settings.shortcuts;
      if (
        answerFocused &&
        hasArrowReplay(shortcuts.replay) &&
        isReplayArrow(event)
      )
        return "replay";
      return practiceShortcutAction(event, shortcuts);
    }
  }

  clearHeldKeys() {
    this.#answerSpaceHeld = false;
    this.#replayArrowHeld = false;
  }

  key(event: KeyboardEvent) {
    const target = event.composedPath()[0];
    const answerFocused = this.#overlay.isAnswerInput(target);
    const down = event.type === "keydown";
    const released = event.type === "keyup";
    if (isSpaceKey(event)) {
      if (down && !event.repeat) this.#answerSpaceHeld = answerFocused;
      // YouTube can listen in capture and on keyup. Keep native input, not propagation.
      if (answerFocused || this.#answerSpaceHeld)
        event.stopImmediatePropagation();
      if (released) this.#answerSpaceHeld = false;
      return;
    }
    const arrow = event.key === replayArrow;
    if (arrow) {
      if (down && !event.repeat) this.#replayArrowHeld = false;
      if (this.#replayArrowHeld) {
        // Replay can hide the answer field before the key is released.
        if (released) this.#replayArrowHeld = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }
    if (!down) return;
    const action = this.#keyboardAction(event, target, answerFocused);
    if (action) {
      if (arrow) this.#replayArrowHeld = true;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.action(action);
    }
  }

  destroy() {
    this.#lifetime.abort();
    this.#sourceRequest.abort();
    this.#secondaryRequest.abort();
    this.#unbindVideo();
    this.#player.removeAttribute(nativeCaptionAttribute);
    this.#playerToggle.destroy();
    this.#overlay.destroy();
  }
}

let session: WatchSession | undefined;
const lifetime = new AbortController();
const { signal } = lifetime;
function sync() {
  if (!globalThis.chrome?.runtime?.id) {
    session?.destroy();
    session = undefined;
    window.clearInterval(poll);
    lifetime.abort();
    return;
  }
  if (document.readyState === "loading") return;
  const id = videoIdFrom(new URL(location.href));
  const player = id
    ? document.querySelector<HTMLElement>("#movie_player")
    : null;
  if (session && (!player || session.videoId !== id)) {
    session.destroy();
    session = undefined;
  }
  if (!id || !player) return;
  if (!session) session = new WatchSession(id, player);
  else session.mount(player);
}

document.addEventListener("yt-navigate-finish", sync, { signal });
document.addEventListener("yt-page-data-updated", sync, { signal });
document.addEventListener("fullscreenchange", sync, { signal });
window.addEventListener("popstate", sync, { signal });
for (const type of ["keydown", "keypress", "keyup"] as const)
  window.addEventListener(type, (event) => session?.key(event), {
    capture: true,
    signal,
  });
window.addEventListener("blur", () => session?.clearHeldKeys(), { signal });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings)
    session?.settingsChanged(
      changes.settings.oldValue,
      changes.settings.newValue,
    );
});
chrome.runtime.onMessage.addListener(
  (message: unknown, sender, sendResponse) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL("popup.html") ||
      !isRecord(message) ||
      message.namespace !== toolbarNamespace
    )
      return false;
    const currentId = videoIdFrom(new URL(location.href));
    if (!currentId || session?.videoId !== currentId) {
      sendResponse(null);
      return false;
    }
    if (message.kind === "status") {
      sendResponse(session.toolbarStatus());
      return false;
    }
    if (message.videoId !== currentId) {
      sendResponse({ ok: false });
      return false;
    }
    void session.toolbarAction(message.kind, message.value).then(
      (ok) => sendResponse({ ok }),
      () => sendResponse({ ok: false }),
    );
    return true;
  },
);
const poll = window.setInterval(sync, 650);
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", sync, { once: true, signal });
else sync();
