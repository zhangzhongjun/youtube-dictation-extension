# YouTube Dictation Extension — Technical Design Document

- Status: MVP implemented, with live verification of transcript fallback and karaoke
- Date: 2026-12-08
- Target platform: Chrome desktop, Manifest V3
- Initial video platform: YouTube watch pages

## 1. Summary

This project turns captioned YouTube videos into active English-listening exercises.

During normal playback, the extension displays the current subtitle and highlights the word currently being spoken. In dictation mode, it plays one subtitle cue, pauses at the cue boundary, hides the answer, and waits for the learner to type what they heard. The answer is compared at word level. A passing answer automatically starts the next cue; the learner can also replay, reveal the answer, or skip the cue.

Typing Practice keeps the source caption visible, checks characters as the learner types, and moves to the next cue after a complete match and the end of playback.

The core extension runs locally in the browser and uses no paid API. It depends on caption tracks already available to the YouTube player. An optional personal-use integration saves selected words and their caption context to a user-configured Notion database.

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

#### Undertone dictation interface

Undertone distinguishes visible-text typing practice from blind dictation. The reference screenshot shows Practice with a character-level caret and a second subtitle line. Blind dictation supports replay, partial hints, and explicit reveal. [Undertone dictation guide](https://undertone.day/en/dictation-and-repeat/)

A local copy of the Chrome extension bundle (1.8.1) shows a Shadow DOM subtitle dock inserted after the player wrapper in study mode and mounted inside the player for fullscreen. The dock renders typing practice with character spans. For blind dictation, it draws the caret and uses separate spans for confirmed, wrong, and pending text. Both modes act on the current cue through the playback controller.

In Undertone's English typing path, display characters are split into graphemes. Letters and numbers become the input target, with punctuation and spaces still visible. The key handler updates the matching prefix, marks a mismatch, and allows recovery with Backspace. The practice controller accepts input while the cue plays, pauses at the cue end, and advances after a full match and a short confirmation while paused. [Undertone feature guide](https://undertone.day/)

REA 7 parsed focused excerpts of the YouTube content script for the typing controller, character renderer, and audio engine. Undertone draws the original text once in character spans and updates their pending, matched, error, and caret states. Its feedback engine plays short samples for key and error sounds where available, with synthesized fallbacks. Completion uses an ascending tone sequence. The full minified bundle exceeded REA's alias-analysis budget, so the focused pass covers these functions and the surrounding call sites were checked in the shipped script.

A second REA pass parsed the player mount and stylesheet excerpts. In normal and theater modes, Undertone mounts the bar immediately after the matching YouTube player wrapper and leaves sizing in normal document flow. Its light inline treatment removes the top border and rounds only the bottom corners. Fullscreen uses a separate in-player placement. YouTube Dictation uses the same document-flow principle for its inline practice panel.

This extension projects the typed characters over the original caption line and uses a visually hidden native input at the caret for editing, paste, and IME. The remaining characters keep the original spelling and punctuation. A mismatched character appears at the caret, with a text status explaining how to correct it. Distinct Web Audio tones play on progress, the first mismatch, and completion. Dictation uses its own textarea and word-level alignment.

#### Replay and space during dictation

REA 7 analyzed keyboard excerpts from the locally available Chrome builds. Undertone 1.8.1 handles active YouTube blind dictation in a capture-phase key controller rather than using a native answer field. In that branch, plain Space marks a gap in its own matcher, and Shift+Space seeks back to the line without clearing the active matcher. Its window capture handlers also suppress repeats, `keypress`, and `keyup` for consumed keys. The public guide labels Space as replay and Shift+Space as loop, which differs from the inspected branch. [Undertone dictation guide](https://undertone.day/en/dictation-and-repeat/)

Lexpad 1.0.3 keeps a native text input and uses ArrowUp inside the answer field for Hear again. Its separate browser replay command defaults to Control+Shift+R on macOS and Alt+R elsewhere. The worker forwards that command to the active page, where the open dictation panel replays the line. Its dictation panel stops `keydown`, `keypress`, and `keyup` from bubbling while leaving plain Space to native editing. The extension also has separate capture-phase isolation for explicitly registered controls. This project uses its own narrowly scoped Space isolation and does not reuse either bundle's code. [Lexpad's dictation and keyboard guide](https://lexpad.app/features/dictation-and-shadowing#keys)

#### Undertone player controls

REA 7 analyzed the player-button routine from Undertone 1.8.1's YouTube content script. It creates a separate `button.ytp-button`, looks for `#movie_player .ytp-right-controls`, and inserts the button immediately before `.ytp-subtitles-button`. If the CC button is absent, it prepends to the right-side controls. It checks the mount every second and removes the button outside watch pages. Clicking enables Undertone when it is off, or switches between the in-video and study layouts when enabled. [Undertone for YouTube](https://undertone.day/en/youtube-dual-subtitles/)

#### Viewing mode subtitle treatment

REA 7 parsed focused excerpts from both shipped YouTube content bundles. Lexpad renders light text on a small translucent dark background that follows the text, separately from the subtitles menu. Undertone's in-player shadow style removes the subtitle background and uses shadows for contrast. This extension implements transparent captions with shadows for contrast.

#### Lexpad caption actions and word cards

REA 7 parsed two focused excerpts of the publicly distributed Lexpad 1.0.3 Chrome extension. On YouTube, resting the pointer on a caption for about 350 ms can pause playback. The tools include replay and per-line dictation, placed beside or above the caption according to the available space. A roughly 250 ms exit grace allows pointer transfer and Lexpad can resume a pause it took. Selecting a word opens a player-bounded card with the word and its source line. Its contextual lookup uses a connected account and a server. YouTube Dictation independently implements caption actions and a locally packaged word dictionary within its own overlay. [Chrome Web Store listing](https://chromewebstore.google.com/detail/lexpad-language-learning/cmadljhpbngcceagpjfladgjjjnegikk) · [Dictation guide](https://lexpad.app/features/dictation-and-shadowing) · [Extension guide](https://lexpad.app/features/extension)

#### Undertone caption segmentation

In the YouTube path of the 1.8.1 bundle, English, Japanese, and Chinese tracks can use the local smart-caption pass. The automatic-caption path turns JSON3 segments into a sequence timed by the event start plus the segment offset. The parser carries speaker-change markers into the sequence. The English pass uses local word classification to identify phrase boundaries, then scores combinations using punctuation, inter-word timing gaps, and phrase completeness. It penalizes breaks after words that commonly lead into the next phrase, such as articles and prepositions. The grouping uses a budget of 84 English characters and 7 seconds. It may join nearby short sentences, and it clamps a cue's end against the next cue's start.

The human-caption path preserves ordinary English cues and resegments cues that exceed the length or duration budget. Without word offsets, inner boundaries are estimated from the cue's timing. The worker can fall back to the original cues if resegmentation fails or runs past the request budget. These behaviors are consistent with the documented cleanup of rolling automatic captions. [Undertone for YouTube](https://undertone.day/en/youtube-dual-subtitles/)

REA 7 recovered the smart-caption module and segmenter structure from a local copy of the shipped extension. The complete YouTube content script exceeded REA's alias-analysis budget, so the YouTube loader call sites were checked directly. The loader publishes the processed cues as the primary caption list before rendering or practicing. The following synthetic cases were also run through the shipped smart-caption module.

| Input                                                                       | Undertone 1.8.1                                 | YouTube Dictation                                                                      |
| --------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| “I think we” followed by “should head home.” in consecutive ASR events      | One cue ending at 1,665 ms                      | One cue ending at the source caption end of 1,700 ms                                   |
| “We made it. Let's go.” with 1,050 ms between the start of “it” and “Let's” | One cue                                         | One cue                                                                                |
| The same words with a 1,400 ms interval                                     | Two cues, with “Let's go.” starting at 1,800 ms | Two cues with the same second start. The first ends at an estimated 1,050 ms.          |
| One 10.2-second untimed manual cue with a comma after “some fresh fruit”    | Two cues with a split at about 5.21 s           | Two cues with a split at about 5.03 s. A matching word anchor supersedes the estimate. |

YouTube Dictation uses an independent English segmentation pass on the study track. Subtitle display, Typing Practice, and Dictation use the same cue list and media boundaries. See FR-3 for the rules.

### 3.2 Public GitHub implementations

| Repository                                                                            | Relevant functionality                                                                                       | Browser              | License status            | Reuse decision                                               |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------- | ------------------------- | ------------------------------------------------------------ |
| [aolingge/yt-dual-subs](https://github.com/aolingge/yt-dual-subs)                     | YouTube/Bilibili captions, word-time matching, estimated word timing, moving word highlight, sentence replay | Chrome/Edge MV3      | MIT                       | Best reusable reference or potential base                    |
| [RC-APC/LingoReel](https://github.com/RC-APC/LingoReel)                               | YouTube/Bilibili caption list, cue playback, pause-at-end, shadowing score, local storage                    | Chrome MV3           | MIT                       | Reusable reference for playback and learning UI              |
| [SaarKeynan/dual-sub](https://github.com/SaarKeynan/dual-sub)                         | Listening dictation, hidden captions, cue-range playback, word-level diff                                    | Firefox-oriented MV3 | No declared license found | Study behavior only; do not copy code without permission     |
| [brunobraga95/youtube-dictation](https://github.com/brunobraga95/youtube-dictation)   | YouTube pause-and-type exercises and missing-word dictation                                                  | Chrome               | No declared license found | Study behavior only; do not copy code without permission     |
| [sinminseok/subtwin](https://github.com/sinminseok/subtwin)                           | YouTube/Netflix track capture, dual subtitles, auto-pause, replay and navigation                             | Chrome MV3           | No declared license found | Study architecture only; do not copy code without permission |
| [IsmailAlamKhan/lyrics-extractor](https://github.com/IsmailAlamKhan/lyrics-extractor) | YouTube iframe playback and karaoke sweep for timed LRC lyrics                                               | Web app              | No declared license found | Visual/behavior reference only                               |

Public source without a license is not assumed to grant permission to copy, modify, or redistribute the code. Only clearly licensed code may be incorporated, with its copyright and license obligations preserved.

### 3.3 Recommended implementation strategy

Use a clean implementation under this repository. Reuse or adapt MIT-licensed ideas/code only after recording provenance and retaining required notices. `aolingge/yt-dual-subs` is the strongest reference for caption acquisition and word timing. The typed-dictation state machine and comparison engine are small enough to implement independently.

## 4. User experience

### 4.1 Continuous viewing mode

1. The learner opens a normal YouTube watch page with captions.
2. The extension selects the requested source-language track.
3. The extension hides or coexists with YouTube's native caption layer.
4. The primary and optional secondary captions overlay the video, including theater and fullscreen. Both lines use light text with dark shadows and no persistent background. Only the primary caption and its open controls receive pointer input.
5. The currently spoken word changes color when timing confidence permits. A dotted underline and an accessible description distinguish estimated highlights without an extra onscreen badge. Learners can disable estimated highlights in the Chrome popup.
6. An optional second line shows a YouTube caption track or a translation exposed by the current track. The **Second line** toggle remembers the last selected language when turned off. Turning it on restores that language if available or selects the first available option from the Chrome popup's list. The toggle is disabled when the video has no alternate caption track or translation.
7. Hovering for 350 ms or focusing the primary caption with the keyboard opens a compact group with **Replay line**, **Dictation**, **Typing Practice**, and **Second line**. The extension holds the current cue while the group is in use. Leaving the interaction allows a 250 ms pointer transfer and resumes only playback the extension paused. Replay starts at the cue's offset-adjusted start and plays on. Either practice action starts the displayed cue through the same reducer as the popup.
8. Selecting a word in an English primary caption opens a dismissible card with its Simplified Chinese dictionary senses and the source cue. The cue stays available while reading the card. The card reports loading, a missing entry, or a load error and prefers to open above the caption when space allows. Keyboard activation focuses the Close button. Escape and Close can return focus to the selected word.

Caption actions and lookup apply to extension-rendered viewing captions. The Chrome popup also starts practice, and native CC observation continues to feed its existing practice path.

In all modes, source line breaks do not force visual line breaks. Each subtitle wraps to fit the available width without changing the underlying cue text or timing.

### 4.2 Dictation mode

1. The learner enables Dictation. The practice panel opens below the normal or theater player. In player fullscreen or when the page wrapper is unavailable, it opens inside the player.
2. The extension selects the current or next complete cue.
3. The cue plays from its start to its end.
4. Playback pauses at the cue boundary.
5. Both subtitle lines stay hidden during listening and typing. The input receives focus at the cue boundary.
6. The learner types and submits an answer. Before submission, the panel confirms matching opening words without displaying expected text.
7. Word-level feedback identifies correct, missing, extra, and replaced words.
8. If the configured pass rule is met, the next cue starts automatically.
9. Otherwise, the learner may edit, replay, reveal, or skip. Pass and reveal display the original cue and any available second subtitle line.

### 4.3 Typing Practice

1. **Typing Practice** opens the same panel on the current or next complete cue and focuses the input as playback begins.
2. The original caption and the configured second line are visible during playback and typing. Each typed character replaces its original counterpart in the caption line. The panel underlines matching input and marks the next character or first mismatch.
3. Letters and numbers must match in order. The comparison accepts canonical Unicode equivalents and ignores case, spaces, and punctuation. Captions keep their original text.
4. Matching every letter and number advances automatically after the cue ends and a brief confirmation. Replay keeps the draft. Previous, Next, Skip, and Exit remain available. Cues without letters or numbers or beyond the input limit can be skipped.
5. Typing Practice stays in the current session. Saved **Resume** and aggregate scores apply to dictation.
6. Typing sounds default to on. Settings can turn them off. The extension synthesizes them locally without microphone access or audio downloads.
7. **Copy segmentation log** copies a JSON snapshot of the current Typing Practice line to the clipboard. The panel confirms success or reports a copy failure. The button is not shown in Dictation or on the completion screen.
8. Each English word in the visible practice line opens the same offline Chinese dictionary card as a viewing caption. The lookup uses the original caption word even when the rendered word includes a mismatch or different capitalization. The card preserves the draft, follows the selected word within the viewport, and closes on dismissal, replay, or a change of practice line.
9. Below the player, the original caption and optional second line share a solid background from the extension theme. This keeps both lines and the typing feedback readable when YouTube and the extension use different appearances.

### 4.4 Required controls

- Start dictation or typing practice and exit the active mode.
- Replay current cue.
- Submit answer.
- Reveal answer.
- Skip and continue.
- Previous/next cue.
- Playback speed: at least 0.5×, 0.75×, and 1×.
- Comparison strictness: relaxed, standard, strict.
- Toggle karaoke word highlighting.

The practice panel's compact **Settings** disclosure contains track, language, speed, and dictation strictness selects. Caption delay supports direct entry and 50 ms steps. Word highlighting, estimated timing, and typing sounds use pressed-state buttons. **Practice shortcuts** stores one distinct binding per line action. The Shadow DOM uses `prefers-color-scheme` to follow system appearance. In normal and theater modes, the practice panel fills the space between its top and the viewport bottom. Its contents scroll when needed. Fullscreen uses a bounded in-player panel. Exiting practice from a focused control returns focus to YouTube's **YD** button.

The player's **YD** button toggles the extension's subtitle setting. It reflects that setting with `aria-pressed` and stays available when subtitles are off. Turning subtitles off exits active practice. The Chrome popup shows the same saved setting.

### 4.5 Chrome toolbar

The toolbar action opens an extension popup with the subtitle switch, study-track and second-line selectors, and entry points for dictation and typing practice. The popup shows caption status, offers **Retry** when caption recovery is available, and offers **Resume dictation** when this video has saved progress. The available tracks and controls come from the active YouTube watch session. The popup reports when a video is unavailable and disables video-specific controls until they can be used. A subtitle or appearance preference applies to all open YouTube watch tabs. System appearance is the default for the controls and practice panel. The Settings disclosure also exposes caption timing and practice preferences.

REA 7 parsed the shipped Undertone 1.8.1 popup entry point. Its handlers connect subtitle, language, theme, and individual YouTube tool controls to saved preferences. Other entries open separate pages or request broader access for live captions and the web floating button. YouTube Dictation uses its own interface and only exposes controls for its captioned YouTube workflow.

### 4.6 Keyboard behavior

- `Enter`: submit the current dictation answer. Typing Practice matches automatically.
- `Shift+Enter`: insert a line break only if multiline answers are later supported.
- `ArrowUp`: replay the current line and keep the draft when the answer field is focused in either practice mode. Modified arrows, IME composition, and arrows outside the field are unaffected. Plain Space remains normal text input in either field, even when it is empty. Elsewhere plain Space is left to the page or focused control. The default replay preset keeps the stored `R` assignment as a fallback, so `Control+Shift+R` on macOS or `Alt+R` elsewhere also works outside the field. Choosing another replay letter replaces the preset.
- `P`, `N`, and `S` with `Control+Shift` on macOS or `Alt` on other platforms: previous, next, and skip respectively in both practice modes. macOS leaves Option available for text entry. Settings stores distinct letter assignments, and the picker leaves Chrome's Alt menu and address-bar bindings available. [Chrome keyboard shortcuts](https://support.google.com/chrome/answer/157179)
- `Escape`: exit the current practice mode.
- In viewing mode, use `Tab` to reach caption words and line actions, `Enter` or `Space` to activate a focused button, and `Escape` to close the dictionary card.
- In Typing Practice, the same keys reach and activate words and dismiss their dictionary card. An open card receives Escape before the practice exit shortcut.
- Extension shortcuts must not intercept keys while the learner is typing, except the explicitly supported input actions.

## 5. Functional requirements

### FR-1: Video detection

- Detect the active YouTube `<video>` element on initial load and after YouTube single-page navigation.
- Rebind listeners when the player element is replaced.
- Reset cue and practice state when the video ID changes.

### FR-2: Caption acquisition

- Discover caption tracks made available by the YouTube player.
- Prefer a manually authored source-language track for text accuracy.
- Fetch JSON3 from the current video's player-provided `/api/timedtext` URL.
- If a successful HTTP response has no usable cues, reuse a matching URL observed from the native caption player. If needed, briefly select the requested track, observe the native fetch or XHR request, restore the user's track and caption preferences, then retry once. Keep the selection scoped to the current video and serialize temporary selections.
- If the primary caption track is unavailable, open YouTube’s native Transcript panel through its watch-page controls, read the timestamped lines, and restore any panel or description state the extension changed. Read both desktop transcript layouts. Transcript line timestamps provide cue starts, and the next line or a bounded duration supplies the end. Mark token timing from these cues as estimated.
- Prefer a platform-authored track for the optional second line. If the selected language is offered through YouTube's translation list, request the selected primary track with `tlang`. When that response is empty, temporarily select the source track with `translationLanguage: { languageCode: "zh-Hans" }` for a Simplified Chinese selection, and match the player's observed request by source and `tlang`. If the player emits only a source request, the retry can use that URL with `tlang` added. Align lines by time overlap.
- If the second line fails to load, the popup reports the failure and offers **Retry**. Retrying that line preserves the primary captions, current exercise, and draft.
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
- Join nearby timed English ASR fragments when they form a short phrase. Keep explicit speaker changes separate.
- Split English cues at clear pauses and use an 84-character or seven-second target ceiling for longer cues. Prefer punctuation and clause boundaries, and avoid leaving an article or preposition at the end of a segment where practical.
- Start each inner segment at the next word's native or aligned start when available. For a clear pause, estimate the preceding word's tail within the gap.
- Preserve each native Transcript row as one cue when timed text is unavailable. Use estimates for word highlighting within the row. Split a row only after a sequence of completed on-screen CC fragments matches all of its words in order. Keep the original outer boundaries and mark the inner boundaries as observed.
- Match whole-second Transcript labels to unique millisecond ranges in the same second before estimating boundaries. Use exact timestamps directly when the row exposes them. Do not infer a match from row position or choose between ambiguous ranges.
- If the Transcript is unavailable, practice can use completed captions observed during ordinary playback with YouTube CC enabled. The current unfinished caption cannot start an exercise.
- Record the origin of cue boundaries and the source and confidence of word timings. Keep raw timestamps available for alignment. If better timings arrive during practice, apply the new segmentation when practice exits.

### FR-4: Word timing

Timing priority:

1. Native word/segment offsets from the chosen caption track.
2. Reliable alignment against a same-language automatic track containing word offsets.
3. Estimated word timing within a cue.
4. No word highlight if confidence is below the selected threshold.

Estimated timing must be labeled internally as estimated and must never be presented as exact.

### FR-5: Karaoke rendering

- Display the complete current cue.
- Keep YouTube's native caption layer hidden across gaps within the loaded study track.
- Apply a distinct style to the active word.
- Optionally retain a secondary style for already-spoken words.
- Update correctly after play, pause, seek, and playback-rate changes.
- Work in normal, theater, and browser fullscreen modes.
- Avoid layout jumps when the active word changes.
- Keep English word buttons available regardless of timing or highlight settings, with the original punctuation, cue text, and wrapping.

### FR-6: Cue playback

- Seek to the selected cue with a configurable lead-in, initially 100 ms.
- Play until the effective cue end.
- Clamp the end to avoid leaking a substantial part of the next cue.
- Pause reliably even when the browser skips across the exact end timestamp.
- Replaying must reset the same cue without changing the learner's typed answer unless configured otherwise.
- Suspend the active practice session during a mid-roll ad. When the same video returns, keep its cue and draft. Replay an interrupted cue from its normal lead-in, or keep the existing answer state if its cue had already paused.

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
- per-video last cue index and its media start time. Resume resolves the time against the current cue list. An older index-only record resolves through the original source cue's start time;
- aggregate attempt, pass, replay, reveal, and skip counts.

Do not store full typed answers by default.

### FR-10: Segmentation diagnostics

- On an explicit copy action, export versioned JSON with the extension version and a canonical YouTube watch URL containing only the video ID.
- Include the current Typing Practice cue, its immediate neighbors, and up to five nearby caption cues from before segmentation, using the aligned timings actually applied to the current cue list. Include the track language and kind, cue boundary sources, and word timing provenance and confidence. Cue text and word lists are bounded for unusually long captions.
- Include the current media position, practice phase, rate, offset, and expected pause (`cue.endMs + captionOffsetMs`). Report the latest pause for the current playback attempt as the cue boundary, media end, or an external player pause (such as a manual pause), with the media timestamp and difference from the expected boundary. Use `null` if no pause was recorded. Replay and line changes clear the previous pause.
- Write the log locally from the button click. Do not include typed input, full caption tracks, caption endpoint URLs, or extra page URL parameters. Do not upload or persist the log, and do not request clipboard permissions in the manifest.

### FR-11: Caption actions and offline lookup

- Validate a line action against the current watch session, video, and exact rendered cue. End the interaction without resuming its pause on seek, track or video replacement, ad, disable, teardown, or practice entry.
- Use a lazy, packaged ECDICT subset for English to Simplified Chinese single-word lookup. Normalize case and apostrophes, return senses or useful base-form entries, and show the original cue separately for context.
- Invalidate pending lookup results when the selected word or session changes, the card closes, or viewing ends.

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
  ├─ lazy offline dictionary lookup
  └─ extension lifecycle and commands
```

### 6.1 Main-world bridge

Some YouTube player state is inaccessible from an isolated content script. A minimal main-world script may observe player-provided caption metadata and expose only the necessary values through namespaced `window.postMessage` messages.

The independent implementation follows the observable Undertone 1.8.1 recovery sequence without reusing its code. It reads current-video metadata from `#movie_player.getPlayerResponse()` or `ytInitialPlayerResponse`. The page script validates request IDs, track IDs, video identity, and the YouTube origin. Caption URLs stay in the page world, and caption data returned to the isolated script is bounded. The adapter probes for a native URL only after an empty successful response. The isolated content script can fall back to the native Transcript panel. It reads classic `ytd-transcript-segment-renderer` and modern `transcript-segment-view-model` rows. The modern panel can use a nested `data-target-id="PAmodern_transcript_view"` even when its outer container has no target ID. The fallback scans a virtualized panel within a bounded time and reports a partial transcript when the scan cannot finish.

Modern Transcript rows can display a whole-second start while YouTube's own `get_panel` response supplies millisecond starts and ends under `timedMarkersListSyncEntity.timedListData.sections[].timedSyncDataList`. The page adapter reads those numeric ranges from the already-loaded transcript response and clears them on navigation. For example, a row labeled 0:05 can have a native range of 5,472–16,349 ms while the next appears labeled 0:16 and starts at 16,349 ms. Match each rounded label to its unique range within that second, since some timing rows have no visible text. Otherwise the previous row may be cut off at the next whole-second label. When no finer start is available, a matched preceding end in that second can still supply a shared boundary. Without a usable match, infer the end from the available boundaries and row length and mark it estimated. [Synthetic transcript response](../tests/fixtures/transcript-panel.json)

The bridge must:

- validate message shape and request IDs;
- never execute page-provided code;
- avoid exposing extension secrets;
- limit itself to the active YouTube watch page;
- isolate undocumented YouTube behavior behind a small adapter.

### 6.2 Content script

The content script owns playback and the practice session. A Shadow DOM root prevents YouTube CSS from breaking the overlay and prevents extension styles from leaking into the page.

The isolated script registers window keyboard capture at `document_start`, before YouTube can register its own capture handler. It waits for the document before initializing the watch session. In extension answer fields it stops propagation of Space events without canceling native input. A matched replay arrow cancels the default action and consumes the corresponding repeats and key release, even if replay moves focus. Other editors and plain Space or ArrowUp outside the answer fields are not intercepted.

Caption controls receive native button activation and Tab navigation while the content script keeps their handled key events away from YouTube. The watch session tracks the held caption by video, cue, and media position, including whether it took the pause. Timing upgrades wait until the held interaction and any practice session have ended so they cannot move the selected cue. The overlay tracks the current word-card selection by identity. Late results have to match that selection and the current rendered cue before updating the card. Practice resets the viewing controls before playback starts.

Typing Practice keeps each word button associated with its original caption range as the rendered characters change. The native textarea stays mounted at the visual caret so composition and focus survive these changes. The shared dictionary card opens in Chrome's popover layer to clear the scrolling practice panel.

YouTube's Transcript and on-screen CC can omit language metadata. When a cue has language `und`, viewing and Typing Practice offer offline lookup for words that match the dictionary's key format. The cue retains its recorded language. Notion vocabulary actions require a cue identified as English.

During a mid-roll ad or player replacement on the same watch page, the watch session hides the overlay and cancels the cue boundary and any delayed advance while preserving the practice reducer state. A fullscreen player can detach before exposing its ad class. The watch session keeps the cue and draft through the gap and waits for connected media with metadata and a settled seek. If YouTube clears the ad class before a separate ad source returns to content, the ad source stays suspended. The watch session then re-arms the same cue or restores the paused exercise and any pending advance. Ordinary seeks after recovery, watch-page navigation, and explicit exit still end the active session.

When YouTube marks main video elements, the layout adapter chooses among those elements so a visible preview cannot change the caption clock or close an open word card. Without a main-video marker, it considers all video elements. Within either group, it prefers displayed media. After the ad class clears, it deprioritizes any displayed element still playing or holding a known ad source. This lets practice rebind to the restored content even if the old ad remains rendered earlier in the player DOM. The recorded source is specific to the element, so reusing that element for a different source leaves it eligible.

When timed text is unavailable, a YouTube adapter watches changes inside the native caption container. It reads text from the current caption window and samples the media clock. Rolling growth updates the open caption. A replacement or disappearance closes it. A caption already present when observation begins is ignored, and seeks, ads, and practice discard the open caption. On-screen changes measure display times. They can supply cue boundaries, and word highlights within an observed cue remain estimates. Observation stays local to the watch session. It never turns CC on, and a practice session from observed CC alone applies only to the captured lines.

The YouTube player toggle adapter inserts its own native button in the player control row before the CC button, including when CC is nested. If CC is missing it uses the start of `.ytp-right-controls`, and if the row is missing it waits for the next watch-session sync. The button shell uses YouTube's control sizing and the badge uses Shadow DOM. The existing navigation, fullscreen, and periodic sync paths handle player or control-row replacement. Destroying the watch session removes the button.

YouTube's progress-bar hit area can extend above its visible bottom control row. The layout adapter measures both areas and reserves that space below the viewing caption. The overlay uses its usual inset when those elements are unavailable.

### 6.3 Service worker

The Manifest V3 service worker should remain lightweight. Playback timing must stay in the content script because a service worker can be suspended.

The worker accepts namespaced dictionary requests from this extension's top-level YouTube content script and validates the bounded single-word key. The content script uses the live URL to activate the watch session. Chrome can report the original page URL to the worker after same-document navigation, so the worker checks the YouTube origin and top-level frame. It loads and decompresses the extension-owned asset on demand and reuses it for the life of that worker. Only the word key crosses this internal Chrome message. The manifest does not expose the asset to web pages.

The packaged data is derived from the translation and inflection fields of [ECDICT at revision `39cfb9672c0906b63569e0453c2e6abfb9ab182a`](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a). The generator keeps common single words using corpus frequency and dictionary flags, plus documented inflections and contraction entries with Chinese senses. The build ships the compressed subset and [ECDICT MIT notice](../data/ECDICT-LICENSE.txt). See the [regeneration command](../README.md#development).

### 6.4 Toolbar popup

The extension action declares `popup.html`. The popup queries Chrome for the active tab ID and sends namespaced commands to that tab's top-level content script. The content script checks the extension sender and current video ID before applying commands. It returns caption option labels and readiness for the current session. The service worker validates and serializes preference writes. The popup and content script listen to local storage changes so each reflects edits made from the other.

### 6.5 Notion vocabulary

The toolbar popup contains the Notion connection form and separate feature and auto-save switches. Testing or saving asks for optional Notion host access on the submit gesture. The worker uses the user-provided internal integration token to resolve the original database's data source with the versioned Notion REST API. A database with multiple sources requires an explicit data source ID. Testing checks the title column and `Context` or `上下文` text column without inserting a test row or changing the active connection. Saving remembers the database input and a supported `Source` or `来源` URL column if one exists. The worker retains test feedback and a successfully tested draft in trusted session storage if a Chrome permission prompt closes the popup. Turning the feature off keeps the saved connection and auto-save preference. Earlier connections that explicitly enabled auto-save retain that preference when upgraded.

For a trusted pointer or keyboard word selection in viewing or Typing Practice, the isolated content script checks whether Notion vocabulary is enabled. The word card offers a manual save and automatically starts one if auto-save is on and the database is configured. A save passes the clicked word, original cue text, media start time, and video ID to the worker. The worker checks the sender, payload, current connection ID, both mode preferences and Chrome permission before creating a row. It reads the token from extension-origin IndexedDB. The word card reports progress independently of dictionary lookup. It shows a green check for a confirmed save or a red cross if the save fails or cannot be confirmed, alongside the status text. The card prevents a second save after success and discards results when the selection changes. In-flight duplicates share one write, and unconfirmed writes are not automatically retried.

Chrome may report the original sender URL after YouTube switches videos within the same document. For each save, the worker verifies the top-level YouTube origin and asks the originating document via `tabs.sendMessage` to confirm that the requested video ID still matches its live watch URL and active session. If confirmation fails, the worker sends no Notion write. This requires no additional Chrome permissions.

After a confirmed manual or automatic save, the open word card offers **Undo save**. The worker signs the created page ID for the current Notion connection and originating watch document, and the card keeps that receipt in memory until it closes or the undo succeeds. A trusted click sends the receipt back to the worker, which verifies it before moving that specific page to Notion trash. Undo requires the Notion integration's Update content capability and uses the existing Chrome host permission. A confirmed undo enables saving again, and a failed undo keeps the action available for retry.

## 7. Data model

```ts
type TimingSource = "native-word" | "aligned-auto-track" | "estimated";
type CueBoundarySource = TimingSource | "caption" | "observed";

interface CaptionWord {
  text: string;
  from: number;
  to: number;
  startMs: number;
  endMs: number;
  timingSource: TimingSource;
  confidence: number;
}

interface CaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  startSource: CueBoundarySource;
  endSource: CueBoundarySource;
  text: string;
  words: readonly CaptionWord[];
  language: string;
  trackKind: "manual" | "asr" | "translated" | "transcript" | "observed";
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

The overlay applies a class to one active word. Native word starts have full confidence. Unambiguous sequences from the same-language automatic track receive lower confidence while the manual caption text stays intact. Weighted estimates are on by default and marked with a dotted underline distinct from the color-only highlight for timed words. The estimate setting can be disabled independently of word highlighting.

## 9. Dictation state machine

```text
OFF
  └─ start or resume ──> PLAYING
PLAYING
  ├─ cue end ──> INPUT
  └─ play rejected ──> BLOCKED
INPUT
  ├─ submit with mismatch ──> FEEDBACK
  └─ submit with pass ──> PASSED
FEEDBACK
  └─ edit ──> INPUT
PLAYING, INPUT, FEEDBACK, BLOCKED, REVEALED
  ├─ replay or select another cue ──> PLAYING
  └─ reveal ──> REVEALED
PASSED
  └─ after feedback ──> PLAYING or COMPLETE
ANY ACTIVE PHASE
  ├─ advance beyond the last cue ──> COMPLETE
  └─ exit or manual seek ──> OFF
```

All asynchronous callbacks must carry a session generation ID so callbacks from a previous video, cue, or replay cannot mutate the current session. Manual seeking exits dictation, and switching videos clears the exercise. A short pass state shows feedback before automatic advance. Revealing a cue prevents a subsequent replay of that cue from counting as a pass. The playback controller also schedules a boundary check scaled by the current playback rate and checks again on media events.

Typing Practice uses the same cue playback and session revisions. Edits are accepted in PLAYING and INPUT. If the draft matches when PLAYING reaches the cue boundary, the state goes directly to PASSED. A full match in INPUT also enters PASSED. The optional second caption line follows the exercise cue throughout. Match feedback is independent of the dictation strictness setting.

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

This passes in relaxed mode. Standard mode keeps apostrophes inside words, and strict mode preserves case and punctuation after NFC and whitespace normalization.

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

The Manifest V3 build requests the `storage` API permission. It uses static MAIN and isolated content scripts matched to `https://www.youtube.com/*` to support YouTube's SPA navigation. Runtime checks activate the watch-page experience only for a valid video ID at `/watch`. The page adapter makes same-origin caption requests. The extension requests `https://api.notion.com/*` from the popup's test or save gesture. Dynamic scripting privileges and audio capture are unnecessary.

## 12. Privacy and security

- Caption parsing, answer comparison, and progress calculations run locally.
- No analytics or telemetry in the MVP.
- Typed answers are not transmitted and are not persisted by default.
- No remote executable code.
- The extension ships without any API credentials. An optional user-provided Notion token and its saved database settings stay in extension-origin IndexedDB. A successfully tested draft can also stay in trusted session storage until saved. These values are not exposed to watch scripts. The token authenticates only requests to the fixed Notion REST origin.
- All cross-world messages are schema-validated and namespaced.
- User-supplied and caption text is rendered with `textContent`, never injected as HTML.
- Dictionary lookup uses extension-local data and does not store lookup history. Manual and automatic Notion saves are opt-in and send only the selected word, original cue text, and optional timestamped video link to the configured database.
- Caption-endpoint requests and retained data are documented in the [privacy notice](privacy.md).

## 13. Test-driven development plan

The test suite uses Node's built-in runner for pure modules and fake video clocks, plus Playwright with a temporary Chromium profile for browser integration. GitHub Actions runs the fixture suites on pushes to `main` and pull requests. The README lists the local commands, and the contribution guide describes the opt-in public YouTube smoke test.

### 13.1 Unit tests

#### Caption parser

- Parses an event with `tStartMs`, `dDurationMs`, and `segs`.
- Computes absolute word start times from `tOffsetMs`.
- Computes word end from the next word or cue end.
- Tolerates missing `tOffsetMs`.
- Skips timing-only events.
- Preserves punctuation and meaningful whitespace.
- Deduplicates representative rolling-ASR fixtures.
- Joins timed ASR fragments, separates speaker changes and long pauses, and segments long manual cues with attributed boundaries. Preserves long Transcript rows and their available millisecond ends.
- Matches whole-second Transcript labels to unique millisecond starts, tolerates timing-only rows, and falls back when a rounded label is ambiguous.
- Closes on-screen CC cues on real display transitions, disregards interrupted and overlapping rolling samples, and refines transcript rows only after a complete word match.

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
- Loads the packaged dictionary and tests case, typographic apostrophes, common words, inflected base forms, and missing or invalid keys.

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
- Retries blocked playback and ignores old pause or blocked callbacks after exit and restart.
- Marks revealed and skipped attempts as non-perfect.
- Completes rather than wrapping at the final cue.
- Typing matches Unicode graphemes in order and maps progress back to the original caption. A match during playback waits for the current cue boundary, including after a replay.

#### Segmentation diagnostics

- Exports the source caption and practice split independently, with timing provenance and the offset-adjusted difference between actual and expected pause.
- Bounds the caption excerpt and distinguishes an attempt that has not paused yet.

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
- Manual seek during practice cancels the current exercise.

### 13.4 End-to-end tests

Use Playwright with controlled fixtures where possible and a small opt-in live YouTube smoke suite.

- Extension loads on a YouTube watch page.
- SPA navigation changes the active video without reloading the extension.
- A known caption fixture renders the expected cue.
- Subtitle display, Typing Practice, and Dictation use the same English splits. Dictation pauses at the split cue's end, and legacy resume maps to the corresponding source position.
- Typing Practice copies the actual pause and the source and split captions, without the typed draft or extra watch URL parameters.
- Dictation pauses, accepts input, shows feedback, and continues.
- A correct answer after reveal and replay shows full feedback but requires manual advance. Saved progress counts the attempt, replay, reveal, and skip with only the unrevealed answer counted as a pass.
- Practice binds Control+Shift on macOS and Alt elsewhere. Displayed and accessible shortcut hints match the active modifier, custom letters persist, and Option is not intercepted for line actions on macOS.
- The default ArrowUp binding replays with an empty or populated answer and preserves the draft. A fixture registers an early player capture handler and verifies that input Space and the replay arrow do not reach it, while both keys outside the answer field still do and focused buttons retain native activation.
- Fullscreen preserves the overlay.
- Let a fullscreen ad play to its natural end. Typing Practice restores the current cue, editable draft, and word lookup while both video elements remain rendered. A subsequent player update keeps the content selected.
- Click Skip ad in fullscreen after the player detaches before exposing the ad class. The player clears the ad class before restoring content. Typing Practice restores the same editable draft, and a later manual seek still ends the exercise.
- Idle viewing shows background-free subtitles with no open controls. Caption hover holds playback, allows pointer transfer, and opens replay and exact-cue practice actions. Keyboard activation uses the same actions.
- The caption actions toggle the second line, sync with the popup, and restore the last selected language after a reload.
- The dictionary opens with real bundled senses when highlights are disabled, remains available for reading, and handles keyboard focus, dismissal, seeking, navigation, and stale responses.
- Offline dictionary lookup works after same-document navigation from the YouTube home page to a video.
- A visible preview leaves the main video caption and its word card available while the main video element is temporarily hidden.
- Typing Practice opens the same dictionary from both typed and pending words, looks up original caption text even at a mismatch, and preserves the draft and editing focus on pointer dismissal.
- An empty translated response can recover through a player request for the selected translation. Retrying a failed second line during Typing Practice preserves the cue and draft and restores the native caption preferences.
- A native Transcript without language metadata supports offline dictionary lookup in viewing and Typing Practice while preserving the typed draft.
- Estimated words have a dotted underline without a badge. The Chrome popup retains caption status, retry, and resume.
- The practice panel follows normal and theater player wrappers and moves inside the player in fullscreen. Moving the panel preserves the current draft.
- Live confirmation shows only matching opening word counts. A configured second line stays hidden until pass or reveal.
- Typing Practice shows both caption lines, gives an inline mismatch marker, retains the draft on replay, advances on a full match including after IME composition, and leaves saved dictation progress available.
- On a dark YouTube page, pending text, matching input, mismatches, and the second caption line meet a 4.5:1 contrast ratio in both extension themes.
- Source line breaks do not force a second visual row in captions or Typing Practice when the text fits. Both subtitle lines still wrap in a narrow practice panel.
- Empty timed-caption responses trigger the native Transcript fallback automatically. Word highlighting uses estimates and practice pauses at the exact row end when the native panel provides one, even when the next displayed marker is earlier because it is rounded.
- With timed text unavailable, native CC supports both practice modes on recorded lines and provides observed splits for a fully matching transcript row.
- Disabling the extension restores the page without stale UI.
- The toolbar switches study and second-line tracks, opens dictation, updates a live overlay, retains local preferences across popup reopen, and disables video controls outside a watch page.
- The player button is adjacent to native CC, survives controls being rebuilt without CC, works in fullscreen, shares its enabled state with the Chrome popup, and is removed when SPA navigation leaves the watch page.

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
13. Typing Practice keeps the current caption visible, gives live character-level feedback, and advances only after a complete match and the cue boundary.
14. Chrome's toolbar opens a popup that controls subtitles, track selection, and practice for the active YouTube tab.
15. The YouTube player offers a keyboard-accessible subtitle toggle with the same saved state as the Chrome popup.
16. Long English captions break into shorter phrases. Subtitle display and both practice modes share their start and end times, using word timing to anchor inner boundaries where available.
17. A learner can copy a segmentation report from Typing Practice without sending any data or sharing their typed answer.
18. While watching, the extension shows background-free subtitles. Hovering or focusing the extension-rendered primary caption makes that exact cue available for replay and either practice mode. Caption status, recovery, and practice entry points also remain available from the Chrome popup.
19. Selecting an English primary-caption word shows offline Simplified Chinese senses and the original caption, even with word highlights off. The card closes cleanly when the learner dismisses it or the cue or watch session changes.
20. The popup tests and saves a Notion connection independently of the feature switches. With the feature on, genuine word selections expose a manual save action. With auto-save also on, they write a row immediately. Each save contains the word, original caption, and an optional timestamped video link. After YouTube switches videos within the same document, saves use the new video ID and the previous ID fails the current-video check. Disabled or synthetic selections do not create rows. Turning the feature off retains saved connection settings.
21. After a learner skips a mid-roll ad or lets it play to the end, Typing Practice returns to the same line with the same draft and still pauses at the cue boundary. This includes fullscreen when the old ad remains rendered or the player temporarily detaches before marking the ad. The extension leaves a separate ad source playing when YouTube clears the ad class before restoring the content source.

## 15. Risks and mitigations

| Risk                                                       | Impact                                     | Mitigation                                                                            |
| ---------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------- |
| YouTube changes undocumented player or timed-text behavior | Captions stop loading                      | Isolate access behind adapters; keep captured fixtures; provide visible failure state |
| Manual captions lack word timestamps                       | Karaoke highlight drifts or is unavailable | Align with auto track, distinguish estimates, allow cue-only fallback                 |
| Auto captions contain rolling duplicates                   | Repeated or unstable exercises             | Normalize into immutable cues before practice begins                                  |
| Cue boundaries overlap the next speaker                    | Dictation leaks the answer to the next cue | Clamp end, support configurable tail padding, test real samples                       |
| `timeupdate` is too coarse                                 | Late highlight/pause                       | Use video-frame callbacks plus explicit boundary timer/recovery check                 |
| Background-tab throttling                                  | Late pause                                 | Document foreground-only guarantee for MVP; recompute state on visibility change      |
| Fullscreen moves the rendering root                        | Overlay disappears                         | Attach to the fullscreen-capable player container and observe replacement             |
| Quadratic diff on very long input                          | UI freeze                                  | Limit tokens/characters and keep exercises short                                      |
| Unlicensed public code is copied accidentally              | Legal risk                                 | Record provenance; copy only compatible licensed code; implement dictation cleanly    |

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

## 17. Decisions and remaining verification

- The extension is an independent TypeScript implementation with no runtime dependencies.
- Standard mode retains apostrophes. A mismatch shows feedback when the learner checks the answer.
- Estimated highlights are on by default, including for existing installs that saved the former default. The current Estimated timing setting records future choices.
- The practice panel follows the player layout. Exiting dictation restores the previous playback rate if the extension still owns the selected rate.
- Progress holds a resume index and aggregate counters for up to 200 videos. Answer text is cleared on exit or navigation.
- Foreground synchronization, caption access across a wider set of real videos, and theater/fullscreen behavior should be checked on real YouTube playback before distribution.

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
