# AGENTS.md

## Project purpose

Build a desktop Chrome Manifest V3 extension that turns captioned YouTube videos into English-listening exercises.

The MVP has two core experiences:

1. Karaoke subtitles that highlight the currently spoken word when timing data is reliable.
2. Dictation practice that plays one caption cue, pauses, accepts typed input, gives word-level feedback, and resumes after a pass or explicit skip.

The technical design in `docs/TDD.md` is the source of truth for product scope, architecture, data models, state transitions, acceptance criteria, and test coverage. Read it before making architectural or product changes.

## Current phase

The repository is in the design phase. It does not yet have an established implementation stack or build system.

When starting implementation:

- prefer TypeScript for non-trivial modules;
- use Chrome Manifest V3 APIs;
- keep browser-specific behavior behind adapters;
- choose a lightweight test runner that works for pure TypeScript modules and DOM components;
- document new commands in `README.md` in the same change that introduces them;
- do not add a framework or runtime dependency unless it materially reduces complexity.

Do not claim commands, tests, browser support, or functionality that does not exist in the repository.

## MVP boundaries

Keep the first release limited to:

- desktop Chrome;
- ordinary `youtube.com/watch` pages;
- videos with an accessible caption track;
- local caption processing, answer comparison, settings, and progress;
- normal, theater, and browser fullscreen modes.

The following are out of scope unless the user explicitly expands the project:

- Netflix, Bilibili, TED, local files, or arbitrary video sites;
- OCR for burned-in subtitles;
- speech-to-text generation for videos without captions;
- microphone capture or pronunciation scoring;
- cloud accounts, sync, subscriptions, or paid APIs;
- vocabulary decks and spaced repetition.

## Required architecture

Preserve the separation described in `docs/TDD.md`:

```text
Main-world YouTube adapter
  -> validated window messages
Content script
  -> caption pipeline, playback controller, practice state, UI
Extension service worker
  -> lifecycle, commands, and local persistence
```

Architecture rules:

- Isolate undocumented YouTube behavior in a small replaceable adapter.
- Keep playback timing in the content script; service workers can be suspended.
- Render extension UI in Shadow DOM so YouTube styles cannot break it.
- Treat `video.currentTime` as the playback clock.
- Prefer `requestVideoFrameCallback()` for karaoke updates, with a tested fallback.
- Use binary search for active cue and word lookup.
- Keep raw caption timestamps immutable; apply user offsets at lookup/render time.
- Model dictation as an explicit state machine rather than scattered booleans.
- Attach a generation/session ID to asynchronous work so stale callbacks cannot mutate a new video or exercise.
- Keep parsing, timing, normalization, diffing, and state transitions as pure modules where practical.

## Caption and timing rules

- Prefer manually authored captions for visible text accuracy.
- Prefer native word offsets for karaoke timing when available.
- A same-language automatic track may be used as a timing source without replacing the selected manual text.
- Estimated timing must be represented as estimated in the data model.
- Never present estimated word timing as exact.
- If timing confidence is below the configured threshold, show a synchronized cue without an active-word highlight.
- Preserve original caption text and punctuation for display.
- Normalize rolling ASR fragments into stable immutable cues before starting an exercise.
- Parsers must tolerate missing or additional fields because YouTube caption formats are undocumented.

## Dictation behavior

The supported flow is:

```text
prepare cue
-> play cue
-> pause at effective cue end
-> hide answer and focus input
-> compare submitted text
-> pass and advance, or remain for edit/replay
```

The learner must always have explicit replay, reveal, skip, previous, next, and exit controls.

Behavioral rules:

- A replay keeps the current typed answer unless a future product decision says otherwise.
- Reveal and skip must not count as a perfect pass.
- Passing automatically advances and plays the next cue.
- The final cue completes the session; it must not wrap silently.
- Cue-end detection must handle playback stepping over the exact boundary.
- Do not leak a substantial part of the next cue before pausing.
- Keyboard shortcuts must not interfere with text entry.

## Answer comparison

- Apply Unicode normalization before token comparison.
- Keep normalization policies explicit for relaxed, standard, and strict modes.
- Use token-level edit-distance alignment to classify `correct`, `missing`, `extra`, and `replace` operations.
- Feedback must not rely on color alone.
- Limit input size and token count before running quadratic dynamic programming.
- Preserve a deterministic alignment for repeated words and cover it with fixtures.
- Do not use an LLM or network service for answer checking.

## Privacy and security

The MVP is local-first.

- Do not add analytics or telemetry.
- Do not transmit typed answers.
- Do not persist full typed answers by default.
- Do not add API keys or developer-operated backend services.
- Do not add remote executable code.
- Request only the minimum Chrome permissions needed for YouTube and local storage.
- Validate and namespace every cross-world message.
- Render caption and user text with `textContent`, never unsanitized HTML.
- Never log full caption tracks or typed answers in production builds.
- Update the privacy documentation whenever data flow or permissions change.

## Third-party code and licensing

Publicly visible source is not automatically reusable.

- Do not copy code from a repository that has no declared compatible license.
- `SaarKeynan/dual-sub`, `brunobraga95/youtube-dictation`, `sinminseok/subtwin`, and `IsmailAlamKhan/lyrics-extractor` are behavioral references only unless their licensing changes or permission is obtained.
- MIT-licensed projects such as `aolingge/yt-dual-subs` and `RC-APC/LingoReel` may be studied or adapted only with required copyright and license notices preserved.
- Record the source and license of copied or adapted material in the same commit.
- Do not add a repository license without an explicit project-owner decision.

## Test-driven workflow

For behavior changes:

1. Add or update a failing test that expresses the intended behavior.
2. Implement the smallest change that passes it.
3. Refactor while tests remain green.
4. Run the narrow test first, then the full relevant suite.
5. Update `docs/TDD.md` when behavior, architecture, permissions, or acceptance criteria change.

Testing priorities:

- Pure unit tests for caption parsing, cue lookup, word lookup, normalization, diffing, and the practice reducer/state machine.
- Integration tests against a deterministic fake video adapter for play, pause, seek, rate, and time advancement.
- Component tests for focus, keyboard behavior, accessible feedback, and HTML-injection resistance.
- Playwright coverage for extension loading, YouTube SPA navigation, fullscreen, and the dictation happy path.
- Captured caption fixtures for deterministic tests; live YouTube tests are smoke tests only.

Every bug fix should include a regression test when the affected layer is testable.

## Verification expectations

Before considering a change complete:

- run formatting, type checking, unit tests, and relevant integration/end-to-end tests when those commands exist;
- run `git diff --check`;
- inspect the final diff for unrelated changes and sensitive data;
- manually test YouTube behavior when changing page integration or playback timing;
- report exactly what was run and any verification that could not be performed.

Do not weaken or delete tests merely to make a change pass.

## Documentation

- Keep `README.md` concise and accurate for setup and current status.
- Keep detailed product and architectural decisions in `docs/TDD.md`.
- Add comments for non-obvious YouTube compatibility workarounds, including the observed failure mode and fallback.
- When using undocumented YouTube fields, document a representative fixture and graceful fallback.
- Use English for source identifiers and repository documentation unless a localized document is intentionally added.

## Git and change discipline

- Preserve user changes and unrelated worktree modifications.
- Keep commits focused and use imperative Conventional Commit-style subjects when practical, for example `feat: add caption parser` or `test: cover repeated-word alignment`.
- Do not commit secrets, browser profiles, captured cookies, API tokens, large model files, build output, or personal viewing data.
- Do not rewrite published history or force-push unless explicitly requested.
- Avoid broad refactors while fixing a narrow bug.

## Decision hierarchy

When instructions conflict, use this order:

1. Explicit user request.
2. This `AGENTS.md`.
3. `docs/TDD.md`.
4. `README.md` and implementation conventions.

If a requested change materially expands the MVP, introduces a server or paid API, broadens Chrome permissions, or changes privacy behavior, stop and surface the tradeoff before implementing it.
