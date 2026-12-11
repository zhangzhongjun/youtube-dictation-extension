# YouTube Dictation

**Turn a captioned YouTube video into a listening exercise.**

YouTube Dictation is a local-first Chrome extension for practicing English one line at a time. Follow along with synchronized captions, type what you hear, or practice with the text in view.

[![CI](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml)

[Quick start](#quick-start) · [User guide](docs/usage.md) · [Privacy](docs/privacy.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

![The Dictation panel highlights a word to replace and offers controls to replay, reveal, or skip the line](docs/images/dictation.webp)

## What you can do

- **Watch with karaoke captions.** Follow the active word when timing is available. Add an optional second subtitle line. A dotted underline marks estimated word timing.
- **Listen and type in Dictation.** The video pauses at the end of each line. Compare your answer word by word, replay without losing your draft, or reveal the line and move on.
- **Type along in Typing Practice.** Keep the caption visible, get character-level feedback, and advance when your typing matches and the line finishes playing.

## Quick start

You need desktop **Chrome 120 or later**, **Node.js 22.18 or later**, and a YouTube watch page with accessible captions. The extension is currently installed from source as an unpacked extension.

```sh
git clone https://github.com/zhangzhongjun/youtube-dictation-extension.git
cd youtube-dictation-extension
npm ci
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**.
2. Choose the repository's `dist/` folder, then open or refresh a captioned YouTube video.
3. Open **YouTube Dictation** from Chrome's toolbar or Extensions menu. Choose **Dictation** or **Typing Practice** to start, or click **YD** next to YouTube's **CC** button to toggle the extension's subtitles.

The extension uses captions or transcripts YouTube already provides. It cannot generate captions for videos without a usable track. See the [user guide](docs/usage.md) for shortcuts, settings, and troubleshooting.

## Privacy

Captions and answers are processed in Chrome. Settings and dictation progress stay in local extension storage. Typed answers are not saved to disk or sent anywhere by the extension. No account, analytics, or microphone access. Read the [privacy notice](docs/privacy.md).

## Development

```sh
npm run format:check
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

`npm run format` applies formatting, and `npm run build` builds the unpacked extension. See the [contribution guide](CONTRIBUTING.md) for the test workflow and the [technical design](docs/TDD.md) for the architecture.

## License

The extension is released under the [MIT License](LICENSE).

YouTube Dictation is an independent project and is not affiliated with YouTube or Google.
