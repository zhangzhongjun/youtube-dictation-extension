# YouTube Dictation

A local-first Chrome extension for practicing English with captioned YouTube videos.

[![CI](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml)

[Download for Chrome](https://github.com/zhangzhongjun/youtube-dictation-extension/releases/latest/download/youtube-dictation-chrome.zip) · [Quick start](#quick-start) · [User guide](docs/usage.md) · [Changelog](CHANGELOG.md) · [Privacy](docs/privacy.md) · [Contributing](CONTRIBUTING.md)

![Typing Practice underlines the matching characters, marks the next character, and shows a Chinese second subtitle line](docs/images/typing-practice.webp)

## What you can do

- **Typing Practice** keeps the caption in view and checks each character as you type. The next line starts once your answer matches and playback reaches the end of the line.
- **Dictation** hides the answer, plays one line, and pauses for you to type. Check your answer word by word, replay with your draft intact, or reveal the caption. The Chrome popup can resume saved dictation progress.
- **Karaoke subtitles** highlight the active word when timing is available. A dotted underline marks estimated timing. Add a second caption track or an available YouTube translation.
- **Caption actions and offline lookup** let you replay a line or start either practice mode by hovering over or focusing the primary caption. Select an English word while watching or in Typing Practice to look up its Simplified Chinese meanings.
- **Optional Notion vocabulary** saves selected words and their original captions to your own database, either from the dictionary card or automatically on selection. [Set up Notion vocabulary](docs/usage.md#notion-vocabulary)

![Dictation reports 86 percent matched and suggests replacing “that” with “this”](docs/images/dictation.webp)

## Quick start

You need desktop **Chrome 120 or later** and a YouTube watch page with accessible captions. The prebuilt ZIP does not require Node.js or a build.

1. Download `youtube-dictation-chrome.zip` from **Assets** and extract it. [Latest release](https://github.com/zhangzhongjun/youtube-dictation-extension/releases/latest)
2. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Choose the extracted `youtube-dictation` folder that contains `manifest.json`. Keep that folder in place after installation.
3. Open or refresh a captioned YouTube video. Start **Dictation** or **Typing Practice** from the caption or from **YouTube Dictation** in Chrome's toolbar or Extensions menu. Click **YD** next to YouTube's **CC** button to toggle the extension's subtitles.

The practice panel sits below the video in normal and theater modes and moves inside the player in YouTube fullscreen. Press **↑** in either answer field to replay the current line with your draft intact. [User guide](docs/usage.md#practice)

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

GitHub Actions runs the format check, type check, unit and fake-player tests, and Chromium end-to-end tests on every push to `main` and on pull requests. Chromium uses local fixtures for karaoke, Dictation, Typing Practice, fullscreen, and YouTube navigation. The public YouTube smoke test is opt-in. [CI runs](https://github.com/zhangzhongjun/youtube-dictation-extension/actions/workflows/ci.yml)

The offline dictionary is already included. To regenerate the subset with Python 3, download both files from the pinned revision and pass them to the generator. [ECDICT CSV](https://raw.githubusercontent.com/skywind3000/ECDICT/39cfb9672c0906b63569e0453c2e6abfb9ab182a/ecdict.csv) · [ECDICT MIT license](https://raw.githubusercontent.com/skywind3000/ECDICT/39cfb9672c0906b63569e0453c2e6abfb9ab182a/LICENSE)

```sh
python3 scripts/generate-dictionary.py /path/to/ecdict.csv /path/to/LICENSE
```

The generator verifies both input hashes. Its output is the compressed dictionary in `data/` and a copy of ECDICT's original notice.

## License

The extension is released under the [MIT License](LICENSE). The included dictionary subset is derived from [ECDICT](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) and ships with its [MIT notice](data/ECDICT-LICENSE.txt).

YouTube Dictation is an independent project and is not affiliated with YouTube or Google.
