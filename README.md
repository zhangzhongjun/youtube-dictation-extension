# YouTube Dictation

**Turn a captioned YouTube video into a listening exercise.**

YouTube Dictation is a local-first Chrome extension for practicing English one line at a time. Follow along with synchronized captions, type what you hear, or practice with the text in view.

[![CI](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml)

[Download for Chrome](https://github.com/zhangzhongjun/youtube-dictation-extension/releases/latest/download/youtube-dictation-chrome.zip) · [Quick start](#quick-start) · [User guide](docs/usage.md) · [Privacy](docs/privacy.md) · [Contributing](CONTRIBUTING.md)

![The Dictation panel highlights a word to replace and offers controls to replay, reveal, or skip the line](docs/images/dictation.webp)

## What you can do

- **Watch with karaoke captions.** Follow the active word when timing is available. Add an optional second subtitle line. A dotted underline marks estimated word timing.
- **Listen and type in Dictation.** The video pauses at the end of each line. Compare your answer word by word, replay without losing your draft, or reveal the line and move on.
- **Type along in Typing Practice.** Keep the caption visible, get character-level feedback, and advance when your typing matches and the line finishes playing.

## Quick start

You need desktop **Chrome 120 or later** and a YouTube watch page with accessible captions. The prebuilt ZIP does not require Node.js or a build.

1. Download and extract `youtube-dictation-chrome.zip` from the [latest release](https://github.com/zhangzhongjun/youtube-dictation-extension/releases/latest). Use the extension ZIP under **Assets**, not GitHub's **Source code** archive.
2. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Choose the extracted `youtube-dictation` folder that contains `manifest.json`. Keep that folder in place after installation.
3. Open or refresh a captioned YouTube video. Open **YouTube Dictation** from Chrome's toolbar or Extensions menu to start **Dictation** or **Typing Practice**, or click **YD** next to YouTube's **CC** button to toggle subtitles.

To update, download the new ZIP and replace the files in the folder Chrome already uses. Click **Reload** on the extension card at `chrome://extensions`, then refresh YouTube.

The extension uses captions or transcripts YouTube already provides. It cannot generate captions for videos without a usable track. See the [user guide](docs/usage.md) for shortcuts, settings, and troubleshooting.

## Privacy

Captions and answers are processed in Chrome. Settings and dictation progress stay in local extension storage. Typed answers are not saved to disk or sent anywhere by the extension. No account, analytics, or microphone access. Read the [privacy notice](docs/privacy.md).

## Development

Install Node.js 22.18 or later, then build from source.

```sh
git clone https://github.com/zhangzhongjun/youtube-dictation-extension.git
cd youtube-dictation-extension
npm ci
npm run build
```

Load `dist/` as the unpacked extension instead of the folder from the downloaded ZIP.

```sh
npm run format:check
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

`npm run format` applies formatting. See the [contribution guide](CONTRIBUTING.md) for the test workflow and the [technical design](docs/TDD.md) for the architecture.

## License

The extension is released under the [MIT License](LICENSE).

YouTube Dictation is an independent project and is not affiliated with YouTube or Google.
