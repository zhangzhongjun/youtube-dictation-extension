# YouTube Dictation

**Turn a captioned YouTube video into a listening exercise.**

YouTube Dictation is a local-first Chrome extension for practicing English one line at a time. Follow along with synchronized captions, type what you hear, or practice with the text in view.

[![CI](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml)

[Download for Chrome](https://github.com/zhangzhongjun/youtube-dictation-extension/releases/latest/download/youtube-dictation-chrome.zip) · [Quick start](#quick-start) · [User guide](docs/usage.md) · [Changelog](CHANGELOG.md) · [Privacy](docs/privacy.md) · [Contributing](CONTRIBUTING.md)

![The Dictation panel highlights a word to replace and offers controls to replay, reveal, or skip the line](docs/images/dictation.webp)

## What you can do

- **Watch with karaoke captions.** Follow the active word when timing is available. Add an optional second subtitle line. A dotted underline marks estimated word timing.
- **Use the current caption.** Hover over the primary line or focus it with the keyboard to replay it or start either practice mode there. Select an English word for offline Simplified Chinese dictionary senses.
- **Save vocabulary to Notion.** Optionally save words and their original captions from the word card or automatically on selection. [Set up Notion vocabulary](docs/usage.md#notion-vocabulary).
- **Listen and type in Dictation.** The video pauses at the end of each line. Compare your answer word by word, replay without losing your draft, or reveal the line and move on.
- **Type along in Typing Practice.** Get character-level feedback, click a word for its Chinese senses, and advance when your typing matches and the line finishes playing.

## Quick start

You need desktop **Chrome 120 or later** and a YouTube watch page with accessible captions. The prebuilt ZIP does not require Node.js or a build.

1. Download and extract `youtube-dictation-chrome.zip` from the [latest release](https://github.com/zhangzhongjun/youtube-dictation-extension/releases/latest). Use the extension ZIP under **Assets**, not GitHub's **Source code** archive.
2. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Choose the extracted `youtube-dictation` folder that contains `manifest.json`. Keep that folder in place after installation.
3. Open or refresh a captioned YouTube video. Hover over the extension's primary caption to start **Dictation** or **Typing Practice** at that line. The same modes are also available in **YouTube Dictation** in Chrome's toolbar or Extensions menu. Click **YD** next to YouTube's **CC** button to toggle subtitles.

To update, download the new ZIP and replace the files in the folder Chrome already uses. Click **Reload** on the extension card at `chrome://extensions`, then refresh YouTube.

The extension uses captions or transcripts YouTube already provides. It cannot generate captions for videos without a usable track. See the [user guide](docs/usage.md) for shortcuts, settings, and troubleshooting.

## Privacy

Captions, word lookups, and answers are processed in Chrome. Settings and dictation progress stay in local extension storage. Optional Notion saves send only the word, its original caption, and a video link when configured. Typed answers are never sent or saved to disk. Read the [privacy notice](docs/privacy.md).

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

The offline dictionary is already included. To regenerate the subset with Python 3, download both files from the pinned revision and pass them to the generator. [ECDICT CSV](https://raw.githubusercontent.com/skywind3000/ECDICT/39cfb9672c0906b63569e0453c2e6abfb9ab182a/ecdict.csv) · [ECDICT MIT license](https://raw.githubusercontent.com/skywind3000/ECDICT/39cfb9672c0906b63569e0453c2e6abfb9ab182a/LICENSE)

```sh
python3 scripts/generate-dictionary.py /path/to/ecdict.csv /path/to/LICENSE
```

The generator verifies both input hashes. Its output is the compressed dictionary in `data/` and a copy of ECDICT's original notice.

## License

The extension is released under the [MIT License](LICENSE). The included dictionary subset is derived from [ECDICT](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) and ships with its [MIT notice](data/ECDICT-LICENSE.txt).

YouTube Dictation is an independent project and is not affiliated with YouTube or Google.
