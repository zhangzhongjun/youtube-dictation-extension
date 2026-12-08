# YouTube Dictation Extension — Technical Design Document

- Status: Draft
- Date: 2026-12-08
- Target platform: Chrome desktop, Manifest V3
- Initial video platform: YouTube watch pages

## 1. Summary

This project turns captioned YouTube videos into active English-listening exercises.

During normal playback, the extension displays the current subtitle and highlights the word currently being spoken. In dictation mode, it plays one subtitle cue, pauses at the cue boundary, hides the answer, and waits for the learner to type what they heard. The answer is compared at word level. A passing answer automatically starts the next cue; the learner can also replay, reveal the answer, or skip the cue.

The MVP should run locally in the browser, require no account, and use no paid API. It depends on caption tracks already available to the YouTube player.

## 2. Goals

### 2.1 Product goals

1. Display readable subtitles synchronized with the current YouTube video.
2. Highlight the currently spoken word when reliable word timing is available.
3. Provide a continuous listen → type → check → continue workflow.
4. Give useful word-level feedback rather than a single correct/incorrect result.
5. Keep the learner in control with replay, reveal, and skip actions.
6. Store settings and lightweight progress locally.

### 2.2 Non-goals for the MVP

- Netflix, Bilibili, TED, local video files, or arbitrary HTML5 players.
- OCR of subtitles burned into video pixels.
- Generating captions for videos without a caption track.
- Cloud sync, accounts, payments, vocabulary review, or spaced repetition.
- Pronunciation scoring or microphone-based shadowing.
- Exact word timing when the source data has only sentence-level timestamps.

## 3. Prior-art research

Research was performed against public GitHub repositories and product documentation in December 2026.

### 3.1 Closest products

- [Undertone](https://undertone.day/en/youtube-dual-subtitles/) provides phrase-group karaoke highlighting, automatic line pauses, repetition, typing practice, and dictation. It is proprietary and uses a subscription model.
- [Lexpad](https://lexpad.app/features/dictation-and-shadowing) provides a very close listen/type/check/continue workflow. It is proprietary and uses a free/pro subscription model.

These products validate the interaction model, but their code cannot be reused.

### 3.2 Public GitHub implementations

| Repository | Relevant functionality | Browser | License status | Reuse decision |
| --- | --- | --- | --- | --- |
| [aolingge/yt-dual-subs](https://github.com/aolingge/yt-dual-subs) | YouTube/Bilibili captions, word-time matching, estimated word timing, moving word highlight, sentence replay | Chrome/Edge MV3 | MIT | Best reusable reference or potential base |
| [RC-APC/LingoReel](https://github.com/RC-APC/LingoReel) | YouTube/Bilibili caption list, cue playback, pause-at-end, shadowing score, local storage | Chrome MV3 | MIT | Reusable reference for playback and learning UI |
| [SaarKeynan/dual-sub](https://github.com/SaarKeynan/dual-sub) | Listening dictation, hidden captions, cue-range playback, word-level diff | Firefox-oriented MV3 | No declared license found | Study behavior only; do not copy code without permission |
| [brunobraga95/youtube-dictation](https://github.com/brunobraga95/youtube-dictation) | YouTube pause-and-type exercises and missing-word dictation | Chrome | No declared license found | Study behavior only; do not copy code without permission |
| [sinminseok/subtwin](https://github.com/sinminseok/subtwin) | YouTube/Netflix track capture, dual subtitles, auto-pause, replay and navigation | Chrome MV3 | No declared license found | Study architecture only; do not copy code without permission |
| [IsmailAlamKhan/lyrics-extractor](https://github.com/IsmailAlamKhan/lyrics-extractor) | YouTube iframe playback and karaoke sweep for timed LRC lyrics | Web app | No declared license found | Visual/behavior reference only |

Public source without a license is not assumed to grant permission to copy, modify, or redistribute the code. Only clearly licensed code may be incorporated, with its copyright and license obligations preserved.

### 3.3 Recommended implementation strategy

Use a clean implementation under this repository. Reuse or adapt MIT-licensed ideas/code only after recording provenance and retaining required notices. `aolingge/yt-dual-subs` is the strongest reference for caption acquisition and word timing. The typed-dictation state machine and comparison engine are small enough to implement independently.

## 4. User experience

### 4.1 Continuous viewing mode

1. The learner opens a normal YouTube watch page with captions.
2. The extension selects the requested source-language track.
3. The extension hides or coexists with YouTube's native caption layer.
4. It renders one clean subtitle overlay.
5. The currently spoken word is highlighted when timing confidence permits.

### 4.2 Dictation mode

1. The learner enables Dictation.
2. The extension selects the current or next complete cue.
3. The cue plays from its start to its end.
4. Playback pauses at the cue boundary.
5. The subtitle answer is hidden and the input receives focus.
6. The learner types and submits an answer.
7. Word-level feedback identifies correct, missing, extra, and replaced words.
8. If the configured pass rule is met, the next cue starts automatically.
9. Otherwise, the learner may edit, replay, reveal, or skip.

### 4.3 Required controls

- Start/stop dictation mode.
- Replay current cue.
- Submit answer.
- Reveal answer.
- Skip and continue.
- Previous/next cue.
- Playback speed: at least 0.5×, 0.75×, and 1×.
- Comparison strictness: relaxed, standard, strict.
- Toggle karaoke word highlighting.

### 4.4 Keyboard behavior

- `Enter`: submit the current answer.
- `Shift+Enter`: insert a line break only if multiline answers are later supported.
- `Alt+R`: replay current cue.
- `Alt+S`: skip current cue.
- `Escape`: exit dictation mode.
- Extension shortcuts must not intercept keys while the learner is typing, except the explicitly supported input actions.

## 5. Functional requirements

### FR-1: Video detection

- Detect the active YouTube `<video>` element on initial load and after YouTube single-page navigation.
- Rebind listeners when the player element is replaced.
- Reset cue and practice state when the video ID changes.

### FR-2: Caption acquisition

- Discover caption tracks made available by the YouTube player.
- Prefer a manually authored source-language track for text accuracy.
- Fetch a machine-readable timed-text representation, preferably JSON3.
- Parse cue start, duration, text segments, and word/segment offsets when present.
- Avoid duplicate rolling fragments in auto-generated captions.
- Fail visibly and safely when no usable caption track exists.

Observed JSON3 fields used by the design:

```json
{
  "events": [
    {
      "tStartMs": 12400,
      "dDurationMs": 4400,
      "segs": [
        { "utf8": "to", "tOffsetMs": 0 },
        { "utf8": " call", "tOffsetMs": 180 }
      ]
    }
  ]
}
```

YouTube timed-text fields and access paths are undocumented implementation details. The parser must tolerate missing fields and the acquisition layer must be replaceable.

### FR-3: Cue normalization

- Convert raw caption events into stable, non-overlapping cues.
- Preserve the original visible text and punctuation.
- Merge rolling ASR fragments into readable cues where possible.
- Record the origin and confidence of every timing value.

### FR-4: Word timing

Timing priority:

1. Native word/segment offsets from the chosen caption track.
2. Reliable alignment against a same-language automatic track containing word offsets.
3. Estimated word timing within a cue.
4. No word highlight if confidence is below the selected threshold.

Estimated timing must be labeled internally as estimated and must never be presented as exact.

### FR-5: Karaoke rendering

- Display the complete current cue.
- Apply a distinct style to the active word.
- Optionally retain a secondary style for already-spoken words.
- Update correctly after play, pause, seek, and playback-rate changes.
- Work in normal, theater, and browser fullscreen modes.
- Avoid layout jumps when the active word changes.

### FR-6: Cue playback

- Seek to the selected cue with a configurable lead-in, initially 100 ms.
- Play until the effective cue end.
- Clamp the end to avoid leaking a substantial part of the next cue.
- Pause reliably even when the browser skips across the exact end timestamp.
- Replaying must reset the same cue without changing the learner's typed answer unless configured otherwise.

### FR-7: Answer comparison

- Normalize expected and actual text according to the selected strictness.
- Align token sequences using edit-distance dynamic programming.
- Return ordered operations: correct, missing, extra, replace.
- Calculate both token accuracy and exact-match status.
- Render accessible feedback without relying on color alone.

### FR-8: Progression

- A passing answer automatically advances and plays the next cue.
- Skip advances without marking the answer correct.
- Reveal shows the answer and disables a perfect result for that attempt.
- Reaching the last cue ends the session without restarting the video.

### FR-9: Local persistence

Store locally:

- display and strictness settings;
- last selected caption language;
- per-video last cue index;
- aggregate attempt, pass, replay, reveal, and skip counts.

Do not store full typed answers by default.

## 6. Technical architecture

```text
YouTube page (MAIN world)
  ├─ player/caption discovery bridge
  └─ player API adapter
            │ window.postMessage
            ▼
Content script (isolated world)
  ├─ caption acquisition coordinator
  ├─ caption parser and cue normalizer
  ├─ word-timing resolver
  ├─ playback controller
  ├─ practice state machine
  ├─ answer comparison engine
  └─ Shadow DOM user interface
            │ chrome.runtime messaging
            ▼
Extension service worker
  ├─ settings/progress persistence
  └─ extension lifecycle and commands
```

### 6.1 Main-world bridge

Some YouTube player state is inaccessible from an isolated content script. A minimal main-world script may observe player-provided caption metadata and expose only the necessary values through namespaced `window.postMessage` messages.

The bridge must:

- validate message shape and request IDs;
- never execute page-provided code;
- avoid exposing extension secrets;
- limit itself to the active YouTube watch page;
- isolate undocumented YouTube behavior behind a small adapter.

### 6.2 Content script

The content script owns all learner-facing behavior. A Shadow DOM root prevents YouTube CSS from breaking the overlay and prevents extension styles from leaking into the page.

### 6.3 Service worker

The Manifest V3 service worker should remain lightweight. Playback timing must stay in the content script because a service worker can be suspended.

## 7. Data model

```ts
type TimingSource =
  | "native-word"
  | "aligned-auto-track"
  | "estimated"
  | "cue-only";

interface CaptionWord {
  id: string;
  text: string;
  startMs: number | null;
  endMs: number | null;
  timingSource: TimingSource;
  confidence: number;
}

interface CaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  words: CaptionWord[];
  language: string;
  trackKind: "manual" | "asr" | "translated";
}

type DiffOperation =
  | { type: "correct"; expected: string; actual: string }
  | { type: "missing"; expected: string; actual: "" }
  | { type: "extra"; expected: ""; actual: string }
  | { type: "replace"; expected: string; actual: string };
```

## 8. Karaoke synchronization algorithm

### 8.1 Selecting the active cue

- Read `video.currentTime * 1000` as the source of truth.
- Use binary search over sorted cue intervals.
- Apply the user's subtitle offset only at comparison time; do not mutate source timestamps.

### 8.2 Selecting the active word

- Use binary search over the current cue's word intervals.
- The last word ends at the next word start or at the cue end.
- Do not highlight a word before its start.
- Seeking must recompute the active cue and word immediately.

### 8.3 Update loop

Prefer `HTMLVideoElement.requestVideoFrameCallback()` while playing. Fall back to `requestAnimationFrame()` where needed. `timeupdate` is useful as a recovery signal but is too infrequent to be the only animation clock.

The loop must stop when the video pauses or the extension is disabled.

### 8.4 Rendering styles

The first implementation should switch a CSS class on the active word. A later enhancement may render a continuous left-to-right fill using two identical text layers and a clipped foreground layer.

## 9. Dictation state machine

```text
OFF
  └─ enable ──> PREPARING
PREPARING
  └─ cue ready ──> PLAYING_CUE
PLAYING_CUE
  ├─ cue end ──> WAITING_FOR_INPUT
  └─ stop ──> OFF
WAITING_FOR_INPUT
  ├─ submit ──> SHOWING_FEEDBACK
  ├─ replay ──> PLAYING_CUE
  ├─ reveal ──> REVEALED
  ├─ skip ──> ADVANCING
  └─ stop ──> OFF
SHOWING_FEEDBACK
  ├─ pass ──> ADVANCING
  ├─ edit ──> WAITING_FOR_INPUT
  ├─ replay ──> PLAYING_CUE
  └─ skip ──> ADVANCING
REVEALED
  ├─ replay ──> PLAYING_CUE
  ├─ continue ──> ADVANCING
  └─ stop ──> OFF
ADVANCING
  ├─ next cue ──> PLAYING_CUE
  └─ no next cue ──> COMPLETE
COMPLETE
  └─ close/restart ──> OFF/PREPARING
```

All asynchronous callbacks must carry a session generation ID so callbacks from a previous video, cue, or replay cannot mutate the current session.

## 10. Answer normalization and scoring

### 10.1 Standard mode

The default mode should:

- apply Unicode NFC normalization;
- lowercase using the cue language where practical;
- normalize curly apostrophes to straight apostrophes;
- ignore surrounding punctuation;
- collapse whitespace;
- retain apostrophes inside words;
- treat common unpunctuated contractions as configurable equivalents, not universal truth.

Example:

```text
Expected: I don't know what you're talking about.
Actual:   i dont know what youre talking about
```

This should pass in relaxed mode and display normalization details when requested. Standard mode may require apostrophes depending on the final product decision; strict mode requires the normalized visible form exactly.

### 10.2 Alignment

Use Wagner–Fischer dynamic programming over token sequences. Backtracking produces the ordered diff operations.

```text
accuracy = correctTokens / max(expectedTokens, actualTokens, 1)
```

Initial pass rules:

- Relaxed: accuracy ≥ 0.85.
- Standard: accuracy ≥ 0.95 and no missing content word.
- Strict: exact normalized token sequence.

Thresholds are hypotheses and should be validated with learner testing.

## 11. Manifest and permissions

Proposed minimum permissions:

```json
{
  "manifest_version": 3,
  "permissions": ["storage"],
  "host_permissions": ["https://www.youtube.com/*"]
}
```

Use the narrowest host and API permissions that still support reliable caption acquisition. Avoid `tabs`, `<all_urls>`, microphone, and `tabCapture` in the MVP.

## 12. Privacy and security

- Caption parsing, answer comparison, and progress calculations run locally.
- No analytics or telemetry in the MVP.
- Typed answers are not transmitted and are not persisted by default.
- No remote executable code.
- No API keys.
- All cross-world messages are schema-validated and namespaced.
- User-supplied and caption text is rendered with `textContent`, never injected as HTML.
- Document any request made to YouTube's caption endpoints in the privacy notice.

## 13. Test-driven development plan

Implementation should proceed from pure modules toward browser integration. Each feature begins with failing tests that encode the acceptance behavior.

### 13.1 Unit tests

#### Caption parser

- Parses an event with `tStartMs`, `dDurationMs`, and `segs`.
- Computes absolute word start times from `tOffsetMs`.
- Computes word end from the next word or cue end.
- Tolerates missing `tOffsetMs`.
- Skips timing-only events.
- Preserves punctuation and meaningful whitespace.
- Deduplicates representative rolling-ASR fixtures.

#### Cue lookup

- Finds the first, middle, and last cue at exact boundaries.
- Returns no cue in a gap.
- Behaves correctly after backward and forward seeks.
- Applies a positive or negative display offset without mutating cues.

#### Word lookup

- Selects the correct native-timed word.
- Does not select future words.
- Handles the last word in a cue.
- Disables highlighting when timing confidence is below threshold.

#### Text normalization

- Handles case, punctuation, whitespace, Unicode apostrophes, and accented text.
- Produces different results for relaxed, standard, and strict modes.
- Does not remove meaningful letters or numbers.

#### Diff engine

- Identifies an exact match.
- Identifies one missing word.
- Identifies one extra word.
- Identifies one replacement.
- Produces a stable alignment for repeated words.
- Handles empty expected and actual input safely.
- Enforces a reasonable token limit to prevent quadratic-memory abuse.

#### Practice reducer/state machine

- Follows every legal transition in Section 9.
- Rejects or ignores illegal transitions.
- Invalidates callbacks from old session generations.
- Marks revealed and skipped attempts as non-perfect.
- Completes rather than wrapping at the final cue.

### 13.2 Component tests

- Overlay renders caption words without HTML injection.
- Only one word receives the active class.
- Dictation input receives focus after automatic pause.
- Feedback is understandable without color.
- Keyboard shortcuts do not interfere with normal typing.
- UI remains mounted across non-video YouTube DOM updates.

### 13.3 Integration tests with a fake player

Provide a deterministic `FakeVideoAdapter` supporting play, pause, seek, rate, and time advancement.

- Playing across a cue end triggers exactly one pause.
- A large time step that jumps past the cue end still pauses.
- Replay seeks to the configured lead-in and preserves the answer.
- Passing advances and plays the next cue.
- Failing stays on the current cue.
- Skip advances without a pass.
- Seek during practice cancels or reselects according to the chosen UX rule.

### 13.4 End-to-end tests

Use Playwright with controlled fixtures where possible and a small opt-in live YouTube smoke suite.

- Extension loads on a YouTube watch page.
- SPA navigation changes the active video without reloading the extension.
- A known caption fixture renders the expected cue.
- Dictation pauses, accepts input, shows feedback, and continues.
- Fullscreen preserves the overlay.
- Disabling the extension restores the page without stale UI.

Live YouTube tests must not be the only coverage because captions and internal endpoints are unstable.

## 14. Acceptance criteria for MVP

The MVP is complete when all of the following are true:

1. On a supported public YouTube video, the extension loads an English caption track without requiring an account or API key.
2. The displayed cue changes within 150 ms of the expected cue boundary during normal playback on the test machine.
3. When word timings are available, the active word follows playback and updates after seeking.
4. Dictation mode plays exactly one selected cue and pauses no later than 150 ms after its effective end under normal foreground-tab conditions.
5. The subtitle answer is hidden while the learner types.
6. Submitting an answer returns ordered word-level feedback.
7. A passing answer automatically begins the next cue.
8. Replay, reveal, skip, previous, next, and exit actions work without leaving stale timers.
9. The workflow survives YouTube SPA navigation to another video.
10. Unit and integration tests cover caption parsing, cue timing, comparison, and all state-machine transitions.
11. No typed answer, audio, or caption text is sent to a developer-controlled server.
12. The extension requests no permissions beyond those documented and required.

## 15. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| YouTube changes undocumented player or timed-text behavior | Captions stop loading | Isolate access behind adapters; keep captured fixtures; provide visible failure state |
| Manual captions lack word timestamps | Karaoke highlight drifts or is unavailable | Align with auto track; label estimates; allow cue-only fallback |
| Auto captions contain rolling duplicates | Repeated or unstable exercises | Normalize into immutable cues before practice begins |
| Cue boundaries overlap the next speaker | Dictation leaks the answer to the next cue | Clamp end, support configurable tail padding, test real samples |
| `timeupdate` is too coarse | Late highlight/pause | Use video-frame callbacks plus explicit boundary timer/recovery check |
| Background-tab throttling | Late pause | Document foreground-only guarantee for MVP; recompute state on visibility change |
| Fullscreen moves the rendering root | Overlay disappears | Attach to the fullscreen-capable player container and observe replacement |
| Quadratic diff on very long input | UI freeze | Limit tokens/characters and keep exercises short |
| Unlicensed public code is copied accidentally | Legal risk | Record provenance; copy only compatible licensed code; implement dictation cleanly |

## 16. Delivery phases

### Phase 0: Repository and fixtures

- Establish license, contribution guide, formatter, test runner, and captured caption fixtures.
- Decide whether to implement cleanly or formally fork an MIT-licensed base.

### Phase 1: Caption foundation

- Detect YouTube video changes.
- Acquire and parse one English caption track.
- Render sentence-level synchronized subtitles.

### Phase 2: Karaoke highlighting

- Parse native word timing.
- Implement active cue/word binary search.
- Add estimated-timing fallback with visible confidence behavior.

### Phase 3: Dictation loop

- Implement the state machine and fake-player tests.
- Add automatic cue-end pause, input UI, diff feedback, replay, reveal, and skip.
- Add automatic progression after pass.

### Phase 4: Hardening

- SPA navigation, fullscreen, ads, seeking, playback-rate changes, accessibility, and performance.
- Live YouTube smoke tests and manual QA matrix.

### Phase 5: Distribution

- Privacy policy, store assets, reproducible package, release checklist, and Chrome Web Store review.

## 17. Open decisions

1. Clean-room implementation versus forking `aolingge/yt-dual-subs` under MIT.
2. Whether standard comparison should accept missing apostrophes such as `dont`.
3. Whether a failed attempt should show feedback immediately or only after an explicit check.
4. Whether estimated word timing should be enabled by default.
5. Whether seeking during an exercise cancels the exercise or selects the cue at the new position.
6. Whether the answer input belongs over the video or in a side panel.
7. Exact cue lead-in/tail padding defaults after real-video testing.

## 18. References

- [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [WebVTT karaoke timestamp example](https://webplatform.github.io/docs/concepts/VTT_Captioning/)
- [YouTube JSON3 caption parser example](https://github.com/ArthurFDLR/yt-cc)
- [aolingge/yt-dual-subs](https://github.com/aolingge/yt-dual-subs)
- [RC-APC/LingoReel](https://github.com/RC-APC/LingoReel)
- [SaarKeynan/dual-sub](https://github.com/SaarKeynan/dual-sub)
- [brunobraga95/youtube-dictation](https://github.com/brunobraga95/youtube-dictation)
- [sinminseok/subtwin](https://github.com/sinminseok/subtwin)

