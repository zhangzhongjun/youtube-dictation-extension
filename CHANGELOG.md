# Changelog

This file records notable changes to YouTube Dictation. It follows [Keep a Changelog](https://keepachangelog.com/en/2.0.0/).

## [Unreleased]

## [0.2.5] - 2026-12-17

### Added

- Toggle the second subtitle line by hovering over or focusing the primary caption. Turning it back on restores the last language when available.

### Fixed

- Keep both subtitle lines readable in Typing Practice below the player, even when YouTube and the extension use different themes.

## [0.2.4] - 2026-12-17

### Fixed

- Open the offline Chinese dictionary from viewing captions and Typing Practice when YouTube omits the caption language.
- Recover the second subtitle line using the player's own translation request when available. Retrying a failed second line preserves the current practice line and typing draft.

## [0.2.3] - 2026-12-16

### Fixed

- Restore the current fullscreen Typing Practice line and draft after skipping a mid-roll ad or letting it play to the end, including when the old ad remains rendered or the player briefly detaches.

## [0.2.2] - 2026-12-16

### Fixed

- Keep captions and offline word lookup attached to the main video when a visible preview appears in the player.

## [0.2.1] - 2026-12-16

### Changed

- Updated the README with current practice instructions and new Typing Practice and Dictation screenshots.

### Fixed

- Typing Practice restores the current line and draft after a fullscreen mid-roll ad when a hidden ad video remains in the player.

## [0.2.0] - 2026-12-13

### Added

- Hover over or focus the primary caption to replay the current line or start Dictation or Typing Practice at that exact line.
- Select English words while watching or in Typing Practice to see offline Simplified Chinese definitions and the original caption.
- Optionally save selected words and their original captions to a Notion database, with automatic saving and an undo action. A configured URL column can also receive a timestamped YouTube link. Notion saving and auto-save are off by default. See the [Notion setup guide](docs/usage.md#notion-vocabulary) and [privacy notice](docs/privacy.md).

### Changed

- Viewing captions use shadowed text without a persistent background and leave room for YouTube's progress bar and player controls.

### Fixed

- Practice keeps the current line and typing draft when the video returns after a mid-roll ad.

## [0.1.1] - 2026-12-11

### Added

- First public Chrome extension ZIP, with synchronized karaoke captions and an optional second subtitle line.
- Dictation with per-line playback, replay, and word-level feedback.
- Typing Practice with visible captions and character-level feedback.
- Local settings and dictation progress.

[Unreleased]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.2.5...HEAD
[0.2.5]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/zhangzhongjun/youtube-dictation-extension/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/zhangzhongjun/youtube-dictation-extension/releases/tag/v0.1.1
