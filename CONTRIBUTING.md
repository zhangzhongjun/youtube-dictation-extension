# Contributing

Bug reports, reproducible caption examples, and focused pull requests are welcome. The [technical design](docs/TDD.md) describes the current scope, and [AGENTS.md](AGENTS.md) records the repository's engineering conventions.

## Report an issue

Use [GitHub Issues](https://github.com/zhangzhongjun/youtube-dictation-extension/issues/new/choose) for bugs and feature requests. For playback or caption bugs, include the extension and Chrome versions, the caption language, the mode, and a public video link with a timestamp if possible. Remove private links and personal data. Report security issues using the private channel in [SECURITY.md](SECURITY.md).

## Work on the extension

1. Install Node.js 22.18 or later, run `npm ci`, and follow the [quick start](README.md#quick-start) to load `dist/` in Chrome.
2. Add a focused regression test for behavior changes. Prefer synthetic captions and a deterministic fake player to live YouTube in automated tests.
3. Run `npm run format:check`, `npm run typecheck`, `npm test`, and `git diff --check`. Use `npm run format` to fix formatting.
4. Run `npx playwright install chromium` and `npm run test:e2e` for extension and playback integration changes. On Linux, use `npx playwright install --with-deps chromium` if browser dependencies are missing.
5. Rebuild with `npm run build`, reload the extension, and refresh the YouTube tab for manual checks. Describe what you verified in the pull request. Update the technical design or privacy notice when the change affects them.

The browser suite runs against controlled fixtures by default. Set `YTD_CHROMIUM_PATH` to use an existing Chromium or Chrome for Testing binary. To run the optional public YouTube smoke test, use `YTD_LIVE_VIDEO=<video-id> npm run test:e2e`. Set `YTD_HEADED=1` for a visible browser with a temporary profile.
