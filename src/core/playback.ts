interface PlaybackAdapter {
  time(): number;
  paused(): boolean;
  seeking(): boolean;
  rate(): number;
  seek(ms: number): void;
  play(): Promise<void>;
  pause(): void;
}

interface Timer {
  set(callback: () => void, delay: number): number;
  clear(handle: number): void;
}

type Finished = (revision: number, outcome: "paused" | "blocked") => void;

interface Boundary {
  revision: number;
  start: number;
  end: number;
  pendingSeek: boolean;
}

export class CuePlayback {
  readonly #video: PlaybackAdapter;
  readonly #timer: Timer;
  readonly #finished: Finished;
  #boundary: Boundary | null = null;
  #handle: number | null = null;

  constructor(video: PlaybackAdapter, timer: Timer, finished: Finished) {
    this.#video = video;
    this.#timer = timer;
    this.#finished = finished;
  }

  async begin(
    cue: { startMs: number; endMs: number },
    priorEnd: number,
    offsetMs: number,
    revision: number,
  ) {
    this.cancel();
    const start = Math.max(0, Math.max(cue.startMs - 100, priorEnd) + offsetMs);
    const boundary = {
      revision,
      start,
      end: cue.endMs + offsetMs,
      pendingSeek: true,
    };
    this.#boundary = boundary;
    try {
      if (start >= boundary.end) throw new Error("Cue outside video");
      this.#video.seek(start);
      boundary.pendingSeek = this.#video.seeking();
      await this.#video.play();
      if (this.#boundary === boundary) this.sample();
    } catch {
      if (this.#boundary !== boundary) return;
      this.cancel();
      this.#finished(revision, "blocked");
    }
  }

  get ownSeek() {
    const boundary = this.#boundary;
    return (
      !!boundary?.pendingSeek &&
      Math.abs(this.#video.time() - boundary.start) < 100
    );
  }

  seeked() {
    if (this.#boundary) this.#boundary.pendingSeek = false;
    this.sample();
  }

  sample() {
    const boundary = this.#boundary;
    if (!boundary || this.#video.seeking() || boundary.pendingSeek) return;
    const remaining = boundary.end - this.#video.time();
    if (remaining <= 0) {
      this.cancel();
      this.#video.pause();
      this.#finished(boundary.revision, "paused");
    } else if (
      !this.#video.paused() &&
      this.#video.rate() > 0 &&
      this.#handle === null
    ) {
      this.#handle = this.#timer.set(
        () => {
          this.#handle = null;
          if (this.#boundary === boundary) this.sample();
        },
        Math.max(8, remaining / this.#video.rate()),
      );
    }
  }

  reschedule() {
    this.#clearTimer();
    this.sample();
  }

  #clearTimer() {
    if (this.#handle === null) return;
    this.#timer.clear(this.#handle);
    this.#handle = null;
  }

  cancel() {
    this.#clearTimer();
    this.#boundary = null;
  }
}
