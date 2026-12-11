type Feedback = "key" | "error" | "pass";

const tones = {
  key: [{ frequency: 680, gain: 0.035, delay: 0, duration: 0.035 }],
  error: [{ frequency: 205, gain: 0.055, delay: 0, duration: 0.09 }],
  pass: [
    { frequency: 523, gain: 0.04, delay: 0, duration: 0.075 },
    { frequency: 784, gain: 0.035, delay: 0.065, duration: 0.11 },
  ],
};

export class TypingSound {
  #context: AudioContext | undefined;

  warm() {
    try {
      this.#context ??= new AudioContext();
      if (this.#context.state === "suspended")
        void this.#context.resume().catch(() => {});
    } catch {
      // Audio can be unavailable under browser or device policy.
    }
  }

  play(feedback: Feedback) {
    const audio = this.#context;
    if (!audio || audio.state !== "running") return;
    for (const tone of tones[feedback]) {
      const start = audio.currentTime + tone.delay;
      const end = start + tone.duration;
      const oscillator = audio.createOscillator();
      const volume = audio.createGain();
      oscillator.type = feedback === "pass" ? "sine" : "triangle";
      oscillator.frequency.value = tone.frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(tone.gain, start + 0.006);
      volume.gain.linearRampToValueAtTime(0, end);
      oscillator.connect(volume).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(end);
    }
  }

  close() {
    const audio = this.#context;
    this.#context = undefined;
    if (audio && audio.state !== "closed") void audio.close().catch(() => {});
  }
}
