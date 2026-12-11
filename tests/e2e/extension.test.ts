import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import type { BrowserContext, Locator, Page, Route } from "playwright";
import type { Progress } from "../../src/core/preferences.ts";

const host = "https://www.youtube.com";
const first = "Fixt0000001";
const second = "Fixt0000002";

async function extension(run: (context: BrowserContext) => Promise<void>) {
  const profile = await mkdtemp(join(tmpdir(), "youtube-dictation-"));
  const directory = resolve("dist");
  let context: BrowserContext | undefined;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: process.env.YTD_HEADED !== "1",
      executablePath: process.env.YTD_CHROMIUM_PATH || undefined,
      args: [
        `--disable-extensions-except=${directory}`,
        `--load-extension=${directory}`,
      ],
    });
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: 10000 }));
    assert.equal(
      await worker.evaluate(() => chrome.runtime.getManifest().name),
      "YouTube Dictation",
    );
    await run(context);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function setPlatform(page: Page, platform: string) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setUserAgentOverride", {
    userAgent: await page.evaluate(() => navigator.userAgent),
    platform,
  });
}

async function openToolbar(context: BrowserContext) {
  // Keep YouTube selected so the popup still targets the watch tab.
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    context.serviceWorkers()[0].evaluate(() =>
      chrome.tabs.create({
        url: chrome.runtime.getURL("popup.html"),
        active: false,
      }),
    ),
  ]);
  await popup.waitForLoadState();
  return popup;
}

const english = [
  {
    tStartMs: 150,
    dDurationMs: 650,
    segs: [
      { utf8: "Hello", tOffsetMs: 0 },
      { utf8: " world!", tOffsetMs: 250 },
    ],
  },
  { tStartMs: 1100, dDurationMs: 650, segs: [{ utf8: "Try again." }] },
  {
    tStartMs: 2050,
    dDurationMs: 700,
    segs: [{ utf8: "<img src=x onerror=alert(1)> stays text." }],
  },
];
const spanish = [
  { tStartMs: 150, dDurationMs: 650, segs: [{ utf8: "¡Hola!" }] },
  { tStartMs: 1110, dDurationMs: 630, segs: [{ utf8: "Inténtalo de nuevo." }] },
];
const other = [
  { tStartMs: 150, dDurationMs: 850, segs: [{ utf8: "Another video." }] },
];

function silentWav() {
  const samples = 8000 * 5;
  const data = Buffer.alloc(44 + samples * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples * 2, 40);
  return data;
}

function mediaResponse(route: Route, data: Buffer) {
  const request = /^bytes=(\d+)-(\d*)$/.exec(
    route.request().headers().range ?? "",
  );
  if (!request) return route.fulfill({ contentType: "audio/wav", body: data });
  const start = Number(request[1]);
  const end = request[2]
    ? Math.min(Number(request[2]), data.length - 1)
    : data.length - 1;
  return route.fulfill({
    status: 206,
    contentType: "audio/wav",
    headers: {
      "content-range": `bytes ${start}-${end}/${data.length}`,
      "accept-ranges": "bytes",
    },
    body: data.subarray(start, end + 1),
  });
}

const fixture = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Caption fixture</title></head><body>
  <button id="fullscreen">Enter test fullscreen</button>
  <ytd-watch-flexy>
    <div id="full-bleed-container" style="width:100%"></div>
    <div id="primary-inner" style="width:900px">
      <div id="player">
        <div id="movie_player" style="position:relative;background:#192232;width:100%;height:510px">
          <video class="html5-main-video" muted preload="auto" src="/fixture.wav" style="width:100%;height:100%"></video>
          <div class="ytp-caption-window-container">Native captions</div>
          <div class="ytp-right-controls" style="position:absolute;bottom:0;right:0">
            <div><button class="ytp-subtitles-button">Native CC</button></div>
            <button class="ytp-settings-button">Native settings</button>
          </div>
        </div>
      </div>
    </div>
  </ytd-watch-flexy>
  <script>
    const player = document.getElementById("movie_player");
    for (const type of ["keydown", "keypress", "keyup"]) {
      window.addEventListener(type, (event) => {
        if (["Space", "ArrowUp"].includes(event.code) && player.dataset.practiceKeyEvents !== undefined)
          player.dataset.practiceKeyEvents += event.code + ":" + type + " ";
      }, true);
    }
    const videoId = () => new URL(location.href).searchParams.get("v");
    const timedText = (lang,kind="manual",path="direct") =>
      "/api/timedtext?v=" + videoId() + "&lang=" + lang + "&kind=" + kind + "&path=" + path;
    const track = (languageCode,label,kind) => ({
      languageCode, name:{simpleText:label}, kind, baseUrl:timedText(languageCode,kind), isTranslatable:languageCode==="en",
    });
    player.getPlayerResponse = () => ({
      videoDetails:{videoId:videoId()},
      captions:{playerCaptionsTracklistRenderer:{
        captionTracks:[track("en","English automatic","asr"),track("en","English","manual"),track("es","Español","manual")],
        translationLanguages:[{languageCode:"fr",languageName:{simpleText:"French"}}],
      }},
    });
    const calls = window.nativeCaptionCalls = [];
    let selected = {};
    player.getOption = () => selected;
    player.loadModule = () => calls.push("load");
    player.unloadModule = () => { selected={};calls.push("unload"); };
    player.setOption = (_module,_key,next) => {
      selected=next;
      calls.push("select:"+next.languageCode);
      localStorage.setItem("yt-player-caption-sticky-language",next.languageCode);
      const request = new XMLHttpRequest();
      request.open("GET",timedText(next.languageCode,next.kind,"native"));
      request.send();
    };
    localStorage.setItem("yt-player-caption-sticky-language","previous-value");
    document.getElementById("fullscreen").onclick = () => player.requestFullscreen();
  </script>
</body></html>`;

async function move(page: Page, time: number) {
  await page.locator("video").evaluate((video: HTMLVideoElement, seconds) => {
    video.currentTime = seconds;
  }, time);
  await page.waitForFunction(() => !document.querySelector("video")?.seeking);
}

function withNativeCaptions(html: string, rows: [number, string][]) {
  return html.replace(
    "</body>",
    `<script>
      const nativeRows = ${JSON.stringify(rows)};
      const nativeVideo = player.querySelector("video");
      const cc = player.querySelector(".ytp-subtitles-button");
      const nativeContainer = player.querySelector(".ytp-caption-window-container");
      let shown;
      cc.setAttribute("aria-pressed", "false");
      cc.onclick = () => cc.setAttribute("aria-pressed", "true");
      function paintNative() {
        const cue = nativeRows.findLast(([start]) => start <= nativeVideo.currentTime);
        const text = cc.getAttribute("aria-pressed") === "true" ? cue?.[1] ?? "" : "";
        if (text !== shown) {
          shown = text;
          nativeContainer.replaceChildren();
          if (text) {
            const window = document.createElement("div");
            window.className = "caption-window";
            window.lang = "en";
            const segment = document.createElement("span");
            segment.className = "ytp-caption-segment";
            segment.textContent = text;
            const layout = document.createElement("span");
            layout.className = "ytp-caption-segment";
            layout.style.visibility = "hidden";
            layout.textContent = " This upcoming caption is reserved for layout.";
            window.append(segment, layout);
            nativeContainer.append(window);
          }
        }
        requestAnimationFrame(paintNative);
      }
      paintNative();
    </script></body>`,
  );
}

test(
  "collects displayed native captions for practice after timed text and Transcript fail",
  { timeout: 22000 },
  async () => {
    await extension(async (context) => {
      const nativeFixture = withNativeCaptions(fixture, [
        [0.25, "We made"],
        [0.55, "We made it."],
        [1.05, "Let's go."],
        [1.8, ""],
      ]);
      const data = silentWav();
      await context.route(host + "/**", async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/watch")
          return route.fulfill({
            contentType: "text/html",
            body: nativeFixture,
          });
        if (pathname === "/fixture.wav") return mediaResponse(route, data);
        if (pathname === "/api/timedtext") return route.fulfill({ body: "" });
        return route.abort();
      });
      const page = await context.newPage();
      await page.goto(host + "/watch?v=" + first);
      const overlay = page.locator("youtube-dictation");
      const popup = await openToolbar(context);
      const recovery = popup
        .getByRole("status")
        .filter({ hasText: /turn on youtube cc|no usable captions/i });
      await recovery.waitFor({ timeout: 12000 });
      const retry = popup.getByRole("button", { name: "Retry" });
      await retry.click();
      await recovery.waitFor({ timeout: 12000 });
      const typing = popup.getByRole("button", {
        name: "Typing Practice",
        exact: true,
      });
      const dictation = popup.getByRole("button", {
        name: "Dictation",
        exact: true,
      });
      assert.equal(await typing.isDisabled(), true);
      await page.locator(".ytp-subtitles-button").click();
      await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => video.play());
      await page.waitForFunction(
        () => document.querySelector("video")!.currentTime >= 2.1,
      );
      await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => video.pause());
      await typing.click();
      assert.equal(
        await overlay.locator(".typing-display").textContent(),
        "Let's go.",
      );
      await page.waitForFunction(
        () =>
          document
            .querySelector("youtube-dictation")
            ?.getAttribute("data-phase") === "input",
      );
      const time = await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => video.currentTime);
      assert(time >= 1.8 && time < 2.1, String(time));
      await overlay.getByRole("button", { name: "Exit", exact: true }).click();

      await move(page, 0.7);
      await dictation.click();
      await overlay
        .getByRole("textbox", { name: "Type what you heard" })
        .waitFor();
      await overlay
        .getByRole("button", { name: "Reveal", exact: true })
        .click();
      await overlay.getByText("We made it.", { exact: true }).waitFor();
    });
  },
);

test(
  "shares a word-aligned split across captions, typing and dictation, and maps legacy resume",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      const data = silentWav();
      const events = [
        {
          tStartMs: 150,
          dDurationMs: 2700,
          segs: [
            { utf8: "We", tOffsetMs: 0 },
            { utf8: " made", tOffsetMs: 130 },
            { utf8: " it.", tOffsetMs: 300 },
            { utf8: " Let's", tOffsetMs: 1690 },
            { utf8: " go.", tOffsetMs: 2030 },
          ],
        },
        { tStartMs: 3300, dDurationMs: 800, segs: [{ utf8: "Goodbye." }] },
      ];
      const worker = context.serviceWorkers()[0];
      await worker.evaluate(
        (videoId) =>
          chrome.storage.local.set({
            settings: { speed: 0.5 },
            ["progress:" + videoId]: {
              lastCue: 1,
              completed: false,
              updatedAt: 1234,
            },
          }),
        first,
      );
      await context.route(host + "/**", async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/watch")
          return route.fulfill({ contentType: "text/html", body: fixture });
        if (pathname === "/fixture.wav") return mediaResponse(route, data);
        if (pathname === "/api/timedtext")
          return route.fulfill({ json: { events } });
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(3500);
      await page.goto(host + "/watch?v=" + first + "&list=private#fragment");
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );
      const overlay = page.locator("youtube-dictation");
      const primary = overlay.locator(".primary");
      const exit = overlay.getByRole("button", { name: "Exit", exact: true });
      const popup = await openToolbar(context);
      await move(page, 0.55);
      await primary.getByText("made", { exact: true }).waitFor();
      assert.equal(await primary.textContent(), "We made it.");
      await move(page, 1.45);
      await primary.waitFor({ state: "hidden" });
      assert.equal(
        await page.locator(".ytp-caption-window-container").isVisible(),
        false,
      );
      await move(page, 1.92);
      await primary.getByText("Let's", { exact: true }).waitFor();
      assert.equal(await primary.textContent(), "Let's go.");

      await popup
        .getByRole("button", { name: "Typing Practice", exact: true })
        .click();
      assert.equal(
        await overlay.locator(".typing-display").textContent(),
        "Let's go.",
      );
      const copy = overlay.getByRole("button", {
        name: "Copy segmentation log",
      });
      const copied = overlay.getByText("Segmentation log copied.", {
        exact: true,
      });
      const copyLog = async () => {
        await copy.click();
        await copied.waitFor();
        // Verify the normal click can write without any permission overrides.
        await context.grantPermissions(["clipboard-read"], { origin: host });
        try {
          return await page.evaluate(() => navigator.clipboard.readText());
        } finally {
          await context.clearPermissions();
        }
      };
      const phase = overlay.locator(':scope[data-phase="input"]');
      await phase.waitFor();
      await overlay
        .getByRole("textbox", { name: "Copy the caption" })
        .fill("private draft");
      const clipboard = await copyLog();
      const log = JSON.parse(clipboard);
      assert.equal(log.videoUrl, host + "/watch?v=" + first);
      assert.equal(log.currentCue.text, "Let's go.");
      assert.equal(log.previousCue.text, "We made it.");
      assert.equal(log.nextCue.text, "Goodbye.");
      assert.equal(log.sourceCues[0].text, "We made it. Let's go.");
      assert.equal(log.currentCue.startSource, "native-word");
      assert.equal(log.playback.expectedPauseMs, 2850);
      assert.equal(log.playback.pause.reason, "cue-boundary");
      assert(
        log.playback.pause.mediaTimeMs >= 2850 &&
          log.playback.pause.mediaTimeMs < 3000,
      );
      assert.equal(clipboard.includes("private draft"), false);

      await overlay
        .getByRole("button", { name: "Replay", exact: true })
        .click();
      assert.equal(await copied.isVisible(), false);
      assert.equal(JSON.parse(await copyLog()).playback.pause, null);
      await page.locator("video").evaluate(async (video: HTMLVideoElement) => {
        const paused = new Promise<void>((resolve) =>
          video.addEventListener("pause", () => resolve(), { once: true }),
        );
        video.pause();
        await paused;
      });
      const manual = JSON.parse(await copyLog());
      assert.equal(manual.playback.pause.reason, "manual-or-player");
      assert(manual.playback.pause.deltaFromExpectedMs < 0);

      await exit.click();
      await popup
        .getByRole("button", { name: "Resume dictation", exact: true })
        .click();
      await overlay.getByText("Line 3 of 3", { exact: true }).waitFor();
      await exit.click();

      await move(page, 0.55);
      await popup
        .getByRole("button", { name: "Dictation", exact: true })
        .click();
      const answer = overlay.getByRole("textbox", {
        name: "Type what you heard",
      });
      await answer.waitFor();
      assert.equal(await copy.isVisible(), false);
      const pause = await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => ({
          paused: video.paused,
          time: video.currentTime,
        }));
      assert(
        pause.paused && pause.time >= 1.1 && pause.time < 1.25,
        JSON.stringify(pause),
      );
      assert.equal(await primary.isVisible(), false);
      await answer.fill("We made it.");
      await overlay.getByRole("button", { name: "Check", exact: true }).click();
      await overlay.getByText("Line 2 of 3", { exact: true }).waitFor();
    });
  },
);

test(
  "Chrome popup and YouTube player controls share local preferences",
  { timeout: 30000 },
  async () => {
    await extension(async (context) => {
      const worker = context.serviceWorkers()[0];
      const action = await worker.evaluate(
        () => chrome.runtime.getManifest().action?.default_popup,
      );
      assert.equal(action, "popup.html");
      const data = silentWav();
      await context.route(host + "/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/watch")
          return route.fulfill({ contentType: "text/html", body: fixture });
        if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
        if (url.pathname === "/api/timedtext") {
          const events =
            url.searchParams.get("lang") === "es" ? spanish : english;
          return route.fulfill({ json: { events } });
        }
        return route.fulfill({
          contentType: "text/html",
          body: "<title>YouTube</title>",
        });
      });
      const page = await context.newPage();
      await page.goto(host + "/watch?v=" + first);
      const overlay = page.locator("youtube-dictation");
      const playerButton = page.getByRole("button", {
        name: "YouTube Dictation subtitles",
      });
      const rightControls = page.locator("#movie_player .ytp-right-controls");
      await playerButton.waitFor({ timeout: 5000 });
      assert.equal(
        await playerButton.evaluate(
          (button) => button.nextElementSibling?.className,
        ),
        "ytp-subtitles-button",
      );
      await move(page, 0.27);
      const caption = overlay.locator(".primary");
      await caption.waitFor();
      assert.deepEqual(
        await caption.evaluate((element) => {
          const css = getComputedStyle(element);
          return [css.backgroundColor, css.color, css.pointerEvents];
        }),
        ["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)", "none"],
      );
      assert.notEqual(
        await caption.evaluate(
          (element) => getComputedStyle(element).textShadow,
        ),
        "none",
      );
      for (const label of ["Dictation", "Typing Practice", "Resume", "Retry"])
        assert.equal(
          await overlay
            .getByRole("button", { name: label, exact: true })
            .count(),
          0,
        );
      assert.equal(
        await overlay.getByText("Settings", { exact: true }).isVisible(),
        false,
      );
      assert.equal(
        await overlay.locator("button:visible, summary:visible").count(),
        0,
      );
      assert.equal(
        await caption
          .locator("mark.current")
          .evaluate((element) => getComputedStyle(element).textDecorationLine),
        "none",
      );

      const popup = await openToolbar(context);
      const subtitles = popup.getByRole("switch", { name: "Video subtitles" });
      const study = popup.getByLabel("Study track");
      const secondLine = popup.getByLabel("Second line");
      await study
        .locator("option")
        .getByText("Español", { exact: true })
        .waitFor({ state: "attached" });
      await secondLine.selectOption({ label: "Español" });
      const translation = overlay.locator(".secondary");
      await translation.waitFor();
      assert.equal(
        await translation.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        ),
        "rgba(0, 0, 0, 0)",
      );
      await secondLine.selectOption({ label: "Off" });
      await overlay.locator(".secondary").waitFor({ state: "hidden" });
      await study.selectOption({ label: "Español" });
      await overlay
        .locator(".primary")
        .getByText("Hola", { exact: true })
        .waitFor();
      assert.equal(
        await study.locator("option:checked").textContent(),
        "Español",
      );

      await popup.getByText("Settings", { exact: true }).click();
      await popup.getByLabel("Appearance").selectOption("dark");
      await page.waitForFunction(
        () =>
          document
            .querySelector("youtube-dictation")
            ?.getAttribute("data-theme") === "dark",
      );
      await popup.getByLabel("Word highlight").uncheck();
      await overlay.locator("mark.current").waitFor({ state: "detached" });
      await popup.getByLabel("Word highlight").check();
      await overlay.locator("mark.current").waitFor();

      await playerButton.press("Space");
      await overlay.waitFor({ state: "hidden" });
      await popup.locator('#enabled[aria-checked="false"]').waitFor();
      assert.equal(await playerButton.getAttribute("aria-pressed"), "false");
      assert.equal(
        await page.locator(".ytp-caption-window-container").isVisible(),
        true,
      );
      await popup.close();
      const reopened = await openToolbar(context);
      const savedToggle = reopened.getByRole("switch", {
        name: "Video subtitles",
      });
      await reopened.getByText("Subtitles are off.", { exact: true }).waitFor();
      assert.equal(await savedToggle.getAttribute("aria-checked"), "false");
      assert.equal(
        await reopened.locator("html").getAttribute("data-theme"),
        "dark",
      );
      await savedToggle.click();
      await rightControls
        .getByRole("button", {
          name: "YouTube Dictation subtitles",
          pressed: true,
        })
        .waitFor();
      await overlay
        .locator(".primary")
        .getByText("Hola", { exact: true })
        .waitFor();
      await reopened
        .getByRole("button", { name: "Dictation", exact: true })
        .click();
      await overlay
        .getByRole("textbox", { name: "Type what you heard" })
        .waitFor();

      // YouTube can rebuild the controls without another navigation event.
      await rightControls.evaluate((controls) => {
        const replacement = controls.cloneNode(false) as HTMLElement;
        replacement.append(controls.querySelector(".ytp-settings-button")!);
        controls.replaceWith(replacement);
      });
      await playerButton.waitFor();
      assert.equal(
        await rightControls
          .locator(":scope > :first-child")
          .getAttribute("aria-label"),
        "YouTube Dictation subtitles",
      );
      await page.getByRole("button", { name: "Enter test fullscreen" }).click();
      await page.waitForFunction(
        () =>
          !!document.fullscreenElement?.querySelector(".ytp-right-controls"),
      );
      await playerButton.click();
      await overlay.waitFor({ state: "hidden" });
      await page.evaluate(() => document.exitFullscreen());

      await page.evaluate((next) => {
        history.pushState({}, "", `/watch?v=${next}`);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      }, second);
      await playerButton.waitFor();
      assert.equal(await playerButton.count(), 1);
      assert.equal(await playerButton.getAttribute("aria-pressed"), "false");
      await page.evaluate(() => {
        history.pushState({}, "", "/");
        document.dispatchEvent(new Event("yt-navigate-finish"));
      });
      await playerButton.waitFor({ state: "detached" });
      await reopened
        .getByText("Open a YouTube video to use captions and practice.")
        .waitFor();
      assert.equal(await reopened.getByLabel("Study track").isDisabled(), true);
    });
  },
);

test(
  "renders karaoke and a second track, runs dictation, restores fullscreen and survives navigation",
  { timeout: 45000 },
  async () => {
    await extension(async (context) => {
      const data = silentWav();
      const downloads: {
        id: string | null;
        language: string | null;
        path: string | null;
        translation: string | null;
      }[] = [];
      await context.route(host + "/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/" || url.pathname === "/watch") {
          return route.fulfill({ contentType: "text/html", body: fixture });
        }
        if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
        if (url.pathname !== "/api/timedtext") return route.abort();
        const id = url.searchParams.get("v");
        const language = url.searchParams.get("lang");
        const path = url.searchParams.get("path");
        const translation = url.searchParams.get("tlang");
        downloads.push({ id, language, path, translation });
        if (id === second && path === "direct")
          return route.fulfill({ status: 200, body: "" });
        const events =
          translation === "fr"
            ? [
                {
                  tStartMs: 150,
                  dDurationMs: 650,
                  segs: [{ utf8: "Bonjour !" }],
                },
              ]
            : id === second
              ? other
              : language === "es"
                ? spanish
                : english;
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ events }),
        });
      });
      const page = await context.newPage();
      await setPlatform(page, "Win32");
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(host + "/");
      assert.equal(await page.locator("youtube-dictation").count(), 0);
      await page.evaluate((videoId) => {
        history.pushState({}, "", "/watch?v=" + videoId);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      }, first);
      const overlay = page.locator("youtube-dictation");
      const primary = overlay.locator(".primary");
      const secondLine = overlay.locator(".secondary");
      const popup = await openToolbar(context);
      const start = popup.getByRole("button", {
        name: "Dictation",
        exact: true,
      });
      await start.waitFor();
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );
      await move(page, 0.27);
      await primary.getByText("Hello", { exact: true }).waitFor();
      assert.equal(
        await primary.locator("mark.current").textContent(),
        "Hello",
      );
      await move(page, 0.53);
      assert.equal(
        await primary.locator("mark.current").textContent(),
        "world",
      );
      assert.equal(
        await page.locator(".ytp-caption-window-container").isVisible(),
        false,
      );

      const secondTrack = popup.getByLabel("Second line");
      await secondTrack.selectOption("es");
      await secondLine.getByText("¡Hola!", { exact: true }).waitFor();
      await secondTrack.selectOption("fr");
      await secondLine.getByText("Bonjour !", { exact: true }).waitFor();
      assert(downloads.some((request) => request.translation === "fr"));
      await secondTrack.selectOption("es");
      await secondLine.getByText("¡Hola!", { exact: true }).waitFor();

      await popup.getByText("Settings", { exact: true }).click();
      const delay = popup.getByRole("spinbutton", {
        name: "Subtitle delay (ms)",
      });
      await delay.press("ArrowUp");
      assert.equal(await delay.inputValue(), "50");
      await delay.press("ArrowDown");
      assert.equal(await delay.inputValue(), "0");

      await start.click();
      const input = overlay.getByRole("textbox", {
        name: "Type what you heard",
      });
      await input.waitFor();
      assert.equal(
        await input.evaluate(
          (element) =>
            element.getRootNode() instanceof ShadowRoot &&
            (element.getRootNode() as ShadowRoot).activeElement === element,
        ),
        true,
      );
      await overlay.getByText("Settings", { exact: true }).click();
      const settings = overlay.getByRole("group", {
        name: "Caption and practice options",
      });
      const speed = settings.getByLabel("Practice speed");
      await speed.selectOption("0.75");
      assert.equal(
        await page
          .locator("video")
          .evaluate((video: HTMLVideoElement) => video.playbackRate),
        0.75,
      );
      await speed.selectOption("1");
      await settings.getByLabel("Answer check").selectOption("strict");
      await settings.getByLabel("Answer check").selectOption("standard");
      assert.equal(
        await page
          .locator("#primary-inner > #player + youtube-dictation")
          .count(),
        1,
      );
      const paused = await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => ({
          paused: video.paused,
          time: video.currentTime,
        }));
      assert(
        paused.paused && paused.time >= 0.8 && paused.time <= 0.95,
        JSON.stringify(paused),
      );
      assert.equal(await primary.isVisible(), false);
      assert.equal(await secondLine.isVisible(), false);
      assert.equal(
        await page.locator(".ytp-caption-window-container").isVisible(),
        false,
      );

      const replay = overlay.getByRole("button", {
        name: "Replay",
        exact: true,
      });
      assert.equal(
        await replay.getAttribute("aria-keyshortcuts"),
        "ArrowUp Alt+R",
      );
      const player = page.locator("#movie_player");
      await player.evaluate((element) =>
        element.setAttribute("data-practice-key-events", ""),
      );
      await input.press("Space");
      assert.equal(await input.inputValue(), " ");
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      assert.equal(await player.getAttribute("data-practice-key-events"), "");
      await input.press("Backspace");
      await input.press("ArrowUp");
      await overlay.getByText("Listen to the line.", { exact: true }).waitFor();
      await input.waitFor();
      assert.equal(await input.inputValue(), "");
      assert.equal(await player.getAttribute("data-practice-key-events"), "");

      await input.pressSequentially("Hello there");
      assert.equal(await player.getAttribute("data-practice-key-events"), "");
      await overlay
        .getByText("✓ 1 opening word matches", { exact: true })
        .waitFor();
      assert.equal(await overlay.locator(".answer").isVisible(), false);
      assert.equal(
        await overlay.getByText("there → world", { exact: true }).count(),
        0,
      );

      await page.evaluate(() => {
        document
          .querySelector("#full-bleed-container")!
          .append(document.querySelector("#movie_player")!);
        document.querySelector("ytd-watch-flexy")!.setAttribute("theater", "");
        document.dispatchEvent(new Event("yt-page-data-updated"));
      });
      await page.locator("#full-bleed-container + youtube-dictation").waitFor();
      await page.getByRole("button", { name: "Enter test fullscreen" }).click();
      await page.waitForFunction(
        () => !!document.fullscreenElement?.querySelector("youtube-dictation"),
      );
      assert.equal(await input.inputValue(), "Hello there");
      assert.equal(await speed.isVisible(), true);
      await page.evaluate(() => document.exitFullscreen());
      await page.locator("#full-bleed-container + youtube-dictation").waitFor();

      await overlay
        .getByRole("button", { name: "Check", exact: true })
        .press("Space");
      await overlay.getByText("there → world", { exact: true }).waitFor();
      await overlay.locator(".practice-title").click();
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowUp");
      assert.equal(await overlay.getAttribute("data-phase"), "feedback");
      assert.match(
        (await player.getAttribute("data-practice-key-events")) ?? "",
        /Space:keydown.*Space:keyup.*ArrowUp:keydown.*ArrowUp:keyup/u,
      );
      await player.evaluate((element) =>
        element.setAttribute("data-practice-key-events", ""),
      );
      await input.focus();
      await page.keyboard.down("ArrowUp");
      await page.keyboard.down("ArrowUp");
      await page.keyboard.up("ArrowUp");
      await overlay.getByText("Listen to the line.", { exact: true }).waitFor();
      await input.waitFor();
      assert.equal(await input.inputValue(), "Hello there");
      assert.equal(await player.getAttribute("data-practice-key-events"), "");

      await input.press("Alt+r");
      await overlay.getByText("Listen to the line.", { exact: true }).waitFor();
      await input.waitFor();
      assert.equal(await input.inputValue(), "Hello there");
      assert.equal(
        await overlay.getByText("there → world", { exact: true }).count(),
        0,
      );
      await input.fill("hello world");
      await input.press("Enter");
      await overlay
        .getByText("Correct. Starting the next line…", { exact: true })
        .waitFor();
      await overlay.getByText("Line 2 of 3", { exact: true }).waitFor();
      await input.waitFor();

      await overlay
        .getByRole("button", { name: "Reveal", exact: true })
        .click();
      await overlay
        .locator(".answer")
        .getByText("Try again.", { exact: true })
        .waitFor();
      await overlay.getByText("Inténtalo de nuevo.", { exact: true }).waitFor();
      await overlay.getByRole("button", { name: "Next", exact: true }).click();
      await input.waitFor();
      await overlay.getByRole("button", { name: "Skip", exact: true }).click();
      await overlay.getByText("Session complete", { exact: true }).waitFor();
      await overlay.getByRole("button", { name: "Exit", exact: true }).click();
      assert.equal(
        await page
          .locator(".youtube-dictation-toggle")
          .evaluate((button) => document.activeElement === button),
        true,
      );
      assert.equal(
        await page.locator("#movie_player > youtube-dictation").count(),
        1,
      );
      await secondTrack.selectOption("");

      await move(page, 2.3);
      await primary.getByText("stays", { exact: true }).waitFor();
      assert.match(
        (await primary.textContent()) ?? "",
        /<img src=x onerror=alert\(1\)> stays text/,
      );
      assert.equal(await primary.locator("img").count(), 0);
      await page.getByRole("button", { name: "Enter test fullscreen" }).click();
      await page.waitForFunction(
        () => !!document.fullscreenElement?.querySelector("youtube-dictation"),
      );
      await primary.waitFor();
      assert.equal(
        await overlay.locator("button:visible, summary:visible").count(),
        0,
      );
      await page.evaluate(() => document.exitFullscreen());

      await page.evaluate((videoId) => {
        document.dispatchEvent(new Event("yt-navigate-start"));
        history.pushState({}, "", "/watch?v=" + videoId);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      }, second);
      await move(page, 0.4);
      await primary
        .getByText("Another", { exact: true })
        .waitFor({ timeout: 10000 });
      const native = await page.evaluate(() => ({
        calls: (window as Window & { nativeCaptionCalls?: string[] })
          .nativeCaptionCalls,
        sticky: localStorage.getItem("yt-player-caption-sticky-language"),
      }));
      assert.deepEqual(native.calls, ["load", "select:en", "unload"]);
      assert.equal(native.sticky, "previous-value");
      assert(
        downloads.some(
          (request) => request.id === second && request.path === "native",
        ),
      );
      assert(
        downloads.some(
          (request) =>
            request.id === first &&
            request.path === "direct" &&
            request.language === "en",
        ),
      );

      const worker = context.serviceWorkers()[0];
      const saved = await worker.evaluate(async (videoId) => {
        const key = "progress:" + videoId;
        return (await chrome.storage.local.get(key))[key] as Progress;
      }, first);
      assert.equal(saved?.attempts, 2);
      assert.equal(saved?.passes, 1);
      assert.equal(saved?.replays, 3);
      assert.equal(saved?.reveals, 1);
      assert.equal(saved?.skips, 1);
      assert.equal(saved?.completed, true);
      assert.doesNotMatch(JSON.stringify(saved), /hello|world|answer|draft/i);

      await popup.getByRole("switch", { name: "Video subtitles" }).click();
      await overlay.waitFor({ state: "hidden" });
      assert.equal(
        await page.locator(".ytp-caption-window-container").isVisible(),
        true,
      );
      assert.deepEqual(errors, []);
    });
  },
);

test(
  "wraps caption text only when it runs out of room",
  { timeout: 30000 },
  async () => {
    await extension(async (context) => {
      const source = "There's plenty of room\nfor this caption to fit.";
      const translation =
        "Hay espacio suficiente\npara que quepa este subtítulo.";
      const data = silentWav();
      await context.route(host + "/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/watch")
          return route.fulfill({
            contentType: "text/html",
            body: fixture.replace("width:900px", "width:min(900px, 100%)"),
          });
        if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
        if (url.pathname !== "/api/timedtext") return route.abort();
        const text =
          url.searchParams.get("lang") === "es" ? translation : source;
        return route.fulfill({
          json: {
            events: [
              { tStartMs: 150, dDurationMs: 1500, segs: [{ utf8: text }] },
            ],
          },
        });
      });
      const page = await context.newPage();
      await page.setViewportSize({ width: 1100, height: 900 });
      await page.goto(host + "/watch?v=" + first);
      page.setDefaultTimeout(8000);
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );

      const lineCount = async (caption: Locator) => {
        await caption.waitFor();
        return caption.evaluate((element) => {
          const tops = new Set<number>();
          const walker = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT,
          );
          const range = document.createRange();
          while (walker.nextNode()) {
            range.selectNodeContents(walker.currentNode);
            for (const rect of range.getClientRects())
              if (rect.width > 0) tops.add(rect.top);
          }
          return tops.size;
        });
      };
      const overlay = page.locator("youtube-dictation");
      const popup = await openToolbar(context);
      await popup.getByLabel("Second line").selectOption("es");
      await move(page, 0.27);
      assert.equal(await lineCount(overlay.locator(".primary")), 1);
      assert.equal(await lineCount(overlay.locator(".secondary")), 1);

      await popup
        .getByRole("button", { name: "Typing Practice", exact: true })
        .click();
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      await input.pressSequentially("There's plenty of r");
      const typing = overlay.locator(".typing-display");
      const secondLine = overlay.locator(".answer-translation");
      assert.equal(await typing.textContent(), source);
      assert.equal(await secondLine.textContent(), translation);
      assert.equal(await lineCount(typing), 1);
      assert.equal(await lineCount(secondLine), 1);

      await page.setViewportSize({ width: 300, height: 900 });
      assert((await lineCount(typing)) > 1);
      assert((await lineCount(secondLine)) > 1);
    });
  },
);

test(
  "types against visible captions, replays the draft, and advances automatically",
  { timeout: 30000 },
  async () => {
    await extension(async (context) => {
      const data = silentWav();
      const worker = context.serviceWorkers()[0];
      const saved = { lastCue: 1, completed: false, updatedAt: 1234 };
      const progressKey = "progress:" + first;
      await worker.evaluate(
        ([key, progress]) => chrome.storage.local.set({ [key]: progress }),
        [progressKey, saved] as const,
      );
      await context.route(host + "/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/watch")
          return route.fulfill({ contentType: "text/html", body: fixture });
        if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
        if (url.pathname !== "/api/timedtext") return route.abort();
        const events =
          url.searchParams.get("lang") === "es" ? spanish : english;
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ events }),
        });
      });
      const page = await context.newPage();
      await setPlatform(page, "MacIntel");
      await page.goto(host + "/watch?v=" + first);
      page.setDefaultTimeout(8000);
      const audio = await context.newCDPSession(page);
      await audio.send("WebAudio.enable");
      const oscillators: string[] = [];
      audio.on("WebAudio.audioNodeCreated", ({ node }) => {
        if (node.nodeType === "Oscillator") oscillators.push(node.nodeId);
      });
      const overlay = page.locator("youtube-dictation");
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector("youtube-dictation")!)
            .colorScheme === "light",
      );
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector("youtube-dictation")!)
            .colorScheme === "dark",
      );
      const settings = overlay.getByText("Settings", { exact: true });
      assert.equal(await overlay.getByLabel("Second line").isVisible(), false);
      const popup = await openToolbar(context);
      await popup.getByLabel("Second line").selectOption("es");
      await popup.getByText("Settings", { exact: true }).click();
      await popup.getByLabel("Practice speed").selectOption("0.5");
      const startTyping = popup.getByRole("button", {
        name: "Typing Practice",
        exact: true,
      });
      await startTyping.click();
      await settings.click();
      const sounds = overlay.getByRole("button", { name: "Typing sounds" });
      assert.equal(await sounds.getAttribute("aria-pressed"), "true");
      await sounds.click();
      assert.equal(await sounds.getAttribute("aria-pressed"), "false");
      await sounds.click();
      assert.equal(
        await overlay
          .getByLabel("Replay shortcut")
          .locator("option:checked")
          .textContent(),
        "↑ in answer / Control+Shift+R",
      );
      const shortcuts = {
        Previous: "Y",
        Next: "J",
        Replay: "G",
        Skip: "K",
      };
      for (const [action, key] of Object.entries(shortcuts)) {
        const select = overlay.getByLabel(`${action} shortcut`);
        await select.selectOption(key);
        assert.equal(await select.inputValue(), key);
        assert.equal(
          await select.locator("option:checked").textContent(),
          `Control+Shift+${key}`,
        );
      }
      assert.equal(
        await overlay
          .getByLabel("Replay shortcut")
          .locator('option[value="J"]')
          .evaluate((option: HTMLOptionElement) => option.disabled),
        true,
      );
      await settings.click();

      const target = overlay.locator(".typing-target");
      const input = target.getByRole("textbox", { name: "Copy the caption" });
      const caption = target.locator(".typing-display");
      await caption.waitFor();
      for (const section of [overlay.locator(".practice"), target]) {
        const style = await section.evaluate((element) => {
          const value = getComputedStyle(element);
          return {
            border: value.borderInlineStartWidth,
            background: value.backgroundColor,
            outline: value.outlineStyle,
          };
        });
        assert.deepEqual(style, {
          border: "0px",
          background: "rgba(0, 0, 0, 0)",
          outline: "none",
        });
      }
      const replay = overlay.getByRole("button", {
        name: "Replay",
        exact: true,
      });
      assert.equal(
        await replay.getAttribute("aria-keyshortcuts"),
        "Control+Shift+G",
      );
      assert.equal(await replay.locator("kbd").textContent(), "⌃⇧G");
      assert.equal(await overlay.locator("form").isVisible(), false);
      assert.equal(
        await input.evaluate((element) => getComputedStyle(element).position),
        "absolute",
      );
      assert.equal(await caption.textContent(), "Hello world!");
      assert.equal(await overlay.getAttribute("data-phase"), "playing");
      await overlay.getByText("¡Hola!", { exact: true }).waitFor();
      await input.pressSequentially("helx");
      assert.equal(await caption.locator(".typed").textContent(), "hel");
      assert.equal(await caption.locator(".typing-next").textContent(), "x");
      assert.equal(await caption.textContent(), "helxo world!");
      await overlay.getByText("Correct the character at the marker.").waitFor();
      await input.press("z");
      assert.equal(await input.inputValue(), "helx");
      await input.press("Backspace");
      await page.locator('youtube-dictation[data-phase="input"]').waitFor();
      await input.press("Space");
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      assert.equal(await input.inputValue(), "hel ");
      await input.press("Backspace");
      assert.equal(
        await input.evaluate((element) =>
          element.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "©",
              code: "KeyG",
              altKey: true,
              bubbles: true,
              composed: true,
              cancelable: true,
            }),
          ),
        ),
        true,
      );
      await input.press("Control+Shift+KeyG");
      assert.equal(await overlay.getAttribute("data-phase"), "playing");
      assert.equal(await input.inputValue(), "hel");
      await input.pressSequentially("loworld");
      assert.equal(await overlay.getAttribute("data-phase"), "playing");
      await overlay.getByText("Line 2 of 3", { exact: true }).waitFor();
      assert(oscillators.length >= 5, "expected key, error, and pass tones");
      for (const [shortcut, lineNumber] of [
        ["Control+Shift+KeyJ", 3],
        ["Control+Shift+KeyY", 2],
        ["Control+Shift+KeyK", 3],
        ["Control+Shift+KeyY", 2],
      ] as const) {
        await page.waitForFunction(() => {
          const video = document.querySelector("video");
          return (
            video &&
            !video.seeking &&
            video.readyState >= video.HAVE_FUTURE_DATA
          );
        });
        await input.press(shortcut);
        await overlay
          .getByText(`Line ${lineNumber} of 3`, { exact: true })
          .waitFor();
      }
      assert.equal(await caption.textContent(), "Try again.");
      assert.equal(await input.inputValue(), "");
      await page.setViewportSize({ width: 1280, height: 880 });
      await page.waitForFunction(() => {
        const box = document
          .querySelector("youtube-dictation")
          ?.getBoundingClientRect();
        const player = document
          .querySelector("#player")
          ?.getBoundingClientRect();
        return (
          box &&
          player &&
          Math.abs(box.top - player.bottom) < 1 &&
          Math.abs(box.bottom - window.innerHeight) < 1
        );
      });
      await input.evaluate((element: HTMLTextAreaElement) => {
        element.dispatchEvent(new CompositionEvent("compositionstart"));
        element.value = "tryagain";
        element.dispatchEvent(new InputEvent("input", { isComposing: true }));
      });
      await page.waitForFunction(
        () =>
          document
            .querySelector("youtube-dictation")
            ?.getAttribute("data-phase") === "input",
      );
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      assert.equal(await input.inputValue(), "tryagain");
      assert.equal(await caption.locator(".typed").textContent(), "");
      await input.dispatchEvent("compositionend");
      await overlay.getByText("Line 3 of 3", { exact: true }).waitFor();
      assert.equal(
        await caption.textContent(),
        "<img src=x onerror=alert(1)> stays text.",
      );
      assert.equal(await caption.locator("img").count(), 0);
      await input.fill("img src x onerror alert 1 stays text");
      await overlay.getByText("Session complete", { exact: true }).waitFor();
      await overlay.getByRole("button", { name: "Exit", exact: true }).click();
      await popup
        .getByRole("button", { name: "Resume dictation", exact: true })
        .waitFor();
      const stored = await worker.evaluate(
        async (key) => (await chrome.storage.local.get(key))[key],
        progressKey,
      );
      assert.deepEqual(stored, saved);
      await page.reload();
      await popup
        .getByRole("status")
        .getByText("Captions are ready.")
        .waitFor();
      await startTyping.click();
      await settings.click();
      for (const [action, key] of Object.entries(shortcuts))
        assert.equal(
          await overlay.getByLabel(`${action} shortcut`).inputValue(),
          key,
        );
    });
  },
);

const transcriptFixture = fixture.replace(
  "</body>",
  `
  <div id="description">
    <ytd-text-inline-expander id="description-inline-expander">
      <button id="expand">Show more</button><button id="collapse" hidden>Show less</button>
      <ytd-video-description-transcript-section-renderer hidden>
        <button>Show transcript</button>
      </ytd-video-description-transcript-section-renderer>
    </ytd-text-inline-expander>
  </div>
  <ytd-engagement-panel-section-list-renderer hidden visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
    <div id="header"><button aria-label="Close">Close</button></div>
    <yt-section-list-renderer data-target-id="PAmodern_transcript_view"></yt-section-list-renderer>
  </ytd-engagement-panel-section-list-renderer>
  <script>
    window.transcriptOpens = 0;
    const expander = document.querySelector('#description-inline-expander');
    const section = expander.querySelector('ytd-video-description-transcript-section-renderer');
    const expand = expander.querySelector('#expand');
    const collapse = expander.querySelector('#collapse');
    expand.onclick = () => {
      expand.hidden = true;
      section.hidden = false;
      collapse.hidden = false;
      expander.setAttribute('is-expanded', '');
    };
    collapse.onclick = () => {
      section.hidden = true;
      collapse.hidden = true;
      expand.hidden = false;
      expander.removeAttribute('is-expanded');
    };
    const transcript = document.querySelector('ytd-engagement-panel-section-list-renderer');
    const list = transcript.querySelector('yt-section-list-renderer');
    transcript.querySelector('#header button').onclick = () => {
      transcript.hidden = true;
      transcript.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    };
    section.querySelector('button').onclick = () => {
      window.transcriptOpens++;
      void fetch('/youtubei/v1/get_panel', {method: 'POST'});
      transcript.hidden = false;
      transcript.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
      setTimeout(() => {
        for (const [stamp, text] of [['0:00', 'Hello there.'], ['0:02', 'The next line.'], ['0:03', 'Finished.']]) {
          const row = document.createElement('transcript-segment-view-model');
          const time = document.createElement('span');
          time.className = 'ytwTranscriptSegmentViewModelTimestamp';
          time.textContent = stamp;
          const content = document.createElement('span');
          content.setAttribute('role', 'text');
          content.textContent = text;
          row.append(time, content);
          list.append(row);
        }
      }, 80);
    };
  </script>
</body>`,
);

test(
  "uses a complete native observation to split a matching transcript row",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      const html = withNativeCaptions(transcriptFixture, [
        [0.25, "Hello"],
        [1.05, "there."],
        [2, ""],
      ]);
      const data = silentWav();
      await context.route(host + "/**", async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/watch")
          return route.fulfill({ contentType: "text/html", body: html });
        if (pathname === "/fixture.wav") return mediaResponse(route, data);
        if (pathname === "/api/timedtext") return route.fulfill({ body: "" });
        return route.abort();
      });
      const page = await context.newPage();
      await page.goto(host + "/watch?v=" + first);
      const overlay = page.locator("youtube-dictation");
      const primary = overlay.locator(".primary");
      const popup = await openToolbar(context);
      await popup.getByText("YouTube transcript", { exact: true }).waitFor();
      await page.locator(".ytp-subtitles-button").click();
      await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => video.play());
      await page.waitForFunction(
        () => document.querySelector("video")!.currentTime >= 0.6,
      );
      assert.equal(await primary.textContent(), "Hello there.");
      await page.waitForFunction(
        () => document.querySelector("video")!.currentTime >= 2.2,
      );
      await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => video.pause());
      await move(page, 0.65);
      await primary.getByText("Hello", { exact: true }).waitFor();
      assert.equal(await primary.textContent(), "Hello");
      await popup
        .getByRole("button", { name: "Typing Practice", exact: true })
        .click();
      assert.equal(
        await overlay.locator(".typing-display").textContent(),
        "Hello",
      );
      await page.waitForFunction(
        () =>
          document
            .querySelector("youtube-dictation")
            ?.getAttribute("data-phase") === "input",
      );
      const time = await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => video.currentTime);
      assert(time >= 1.05 && time < 1.25, String(time));
    });
  },
);

test(
  "reads an exact pause from the native transcript response and highlights its words by default",
  { timeout: 25000 },
  async () =>
    extension(async (context) => {
      const data = silentWav();
      const transcriptTiming = readFileSync(
        new URL("../fixtures/transcript-panel.json", import.meta.url),
        "utf8",
      );
      const worker = context.serviceWorkers()[0];
      await worker.evaluate(() =>
        chrome.storage.local.set({
          settings: { karaoke: true, estimates: false },
        }),
      );
      await context.route(host + "/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/watch")
          return route.fulfill({
            contentType: "text/html",
            body: transcriptFixture,
          });
        if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
        if (url.pathname === "/api/timedtext")
          return route.fulfill({ status: 200, body: "" });
        if (url.pathname === "/youtubei/v1/get_panel")
          return route.fulfill({
            contentType: "application/json",
            body: transcriptTiming,
          });
        return route.abort();
      });
      const page = await context.newPage();
      await page.goto(host + "/watch?v=" + first);
      const overlay = page.locator("youtube-dictation");
      const active = overlay.locator("mark.current");
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );
      await move(page, 0.2);
      await overlay
        .locator('mark.current:text-is("Hello")')
        .waitFor({ timeout: 9000 });
      assert.equal(
        await active.evaluate(
          (element) => getComputedStyle(element).textDecorationStyle,
        ),
        "dotted",
      );
      assert.equal(
        await overlay.locator(".primary").getAttribute("aria-describedby"),
        "estimated-timing",
      );
      assert.equal(
        await overlay.locator("#estimated-timing").isVisible(),
        false,
      );
      await move(page, 1.4);
      await overlay.locator('mark.current:text-is("there")').waitFor();
      await move(page, 2.1);
      await overlay
        .locator(".primary")
        .getByText("next", { exact: true })
        .waitFor();
      assert.equal(
        await page.evaluate(
          () =>
            (window as Window & { transcriptOpens?: number }).transcriptOpens,
        ),
        1,
      );
      assert.equal(
        await page
          .locator("ytd-engagement-panel-section-list-renderer")
          .isVisible(),
        false,
      );
      assert.equal(
        await page
          .locator("#description-inline-expander")
          .getAttribute("is-expanded"),
        null,
      );
      const popup = await openToolbar(context);
      const karaoke = popup.getByLabel("Word highlight");
      const estimates = popup.getByLabel("Estimated timing");
      await popup.getByText("Settings", { exact: true }).click();
      await karaoke.uncheck();
      await active.waitFor({ state: "detached" });
      assert.equal(await estimates.isDisabled(), true);
      await karaoke.check();
      assert.equal(await estimates.isChecked(), true);
      await estimates.uncheck();
      await active.waitFor({ state: "detached" });
      await estimates.check();
      await active.waitFor();
      await move(page, 0.2);
      await popup
        .getByRole("button", { name: "Typing Practice", exact: true })
        .click();
      await page.waitForFunction(
        () =>
          document
            .querySelector("youtube-dictation")
            ?.getAttribute("data-phase") === "input",
      );
      const stopped = await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => ({
          time: video.currentTime,
          paused: video.paused,
        }));
      assert(
        stopped.paused && stopped.time >= 2.085 && stopped.time < 2.235,
        JSON.stringify(stopped),
      );
      await overlay.getByRole("button", { name: "Next", exact: true }).click();
      assert.equal(
        await overlay.locator("#typing-caption").textContent(),
        "The next line.",
      );
      await overlay.locator(':scope[data-phase="input"]').waitFor();
      const nextStopped = await page
        .locator("video")
        .evaluate((video: HTMLVideoElement) => ({
          time: video.currentTime,
          paused: video.paused,
        }));
      assert(
        nextStopped.paused &&
          nextStopped.time >= 3.175 &&
          nextStopped.time < 3.325,
        JSON.stringify(nextStopped),
      );
    }),
);

test(
  "loads captions, follows spoken words, and advances typing practice on public YouTube",
  { timeout: 65000, skip: !process.env.YTD_LIVE_VIDEO },
  async () => {
    await extension(async (context) => {
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(
        host + "/watch?v=" + encodeURIComponent(process.env.YTD_LIVE_VIDEO!),
        { waitUntil: "domcontentloaded", timeout: 26000 },
      );
      const overlay = page.locator("youtube-dictation");
      const popup = await openToolbar(context);
      const elapsed = Date.now() + 32000;
      const button = popup.getByRole("button", {
        name: "Dictation",
        exact: true,
      });
      let retried = false;
      const media = page.locator("#movie_player video").first();
      while (Date.now() < elapsed) {
        const playing = await media
          .evaluate(
            (video: HTMLVideoElement) => {
              if (video.paused) {
                video.muted = true;
                void video.play().catch(() => {});
              }
              return !video.paused && video.currentTime > 0;
            },
            undefined,
            { timeout: 800 },
          )
          .catch(() => false);
        if (
          playing &&
          (await button.isEnabled({ timeout: 800 }).catch(() => false))
        ) {
          const active = overlay.locator(".primary mark.current");
          await active.waitFor({ timeout: 15000 });
          const firstWord = await active.textContent();
          await page.waitForFunction(
            (previous) => {
              const current = document
                .querySelector("youtube-dictation")
                ?.shadowRoot?.querySelector(
                  ".primary mark.current",
                )?.textContent;
              return !!current && current !== previous;
            },
            firstWord,
            { timeout: 12000 },
          );
          await button.click();
          const answer = overlay.getByRole("textbox", {
            name: "Type what you heard",
          });
          await answer.waitFor();
          await answer.press("Space");
          await answer.pressSequentially("one two three");
          assert.equal(await answer.inputValue(), " one two three");
          assert.equal(
            await media.evaluate((video: HTMLVideoElement) => video.paused),
            true,
          );
          await answer.press("ArrowUp");
          await overlay
            .getByText("Listen to the line.", { exact: true })
            .waitFor();
          await answer.waitFor();
          assert.equal(await answer.inputValue(), " one two three");
          await overlay
            .getByRole("button", { name: "Exit", exact: true })
            .click();
          await popup
            .getByRole("button", { name: "Typing Practice", exact: true })
            .click();
          await page.waitForFunction(
            () => {
              const panel = document.querySelector("youtube-dictation");
              const practice = panel?.shadowRoot?.querySelector(".practice");
              return (
                panel?.hasAttribute("data-below-player") &&
                practice &&
                getComputedStyle(practice).borderInlineStartWidth === "0px" &&
                Math.abs(
                  panel.getBoundingClientRect().bottom - window.innerHeight,
                ) < 1
              );
            },
            undefined,
            { timeout: 8000 },
          );
          const caption = overlay.locator("#typing-caption");
          const line = overlay.locator(".practice-heading strong");
          const before = await line.textContent();
          await overlay
            .getByRole("button", { name: "Copy segmentation log" })
            .click();
          await overlay
            .getByText("Segmentation log copied.", { exact: true })
            .waitFor();
          await overlay
            .getByRole("textbox", { name: "Copy the caption" })
            .fill((await caption.textContent()) ?? "");
          await page.waitForFunction(
            (previous) => {
              const current = document
                .querySelector("youtube-dictation")
                ?.shadowRoot?.querySelector(
                  ".practice-heading strong",
                )?.textContent;
              return current && current !== previous;
            },
            before,
            { timeout: 12000 },
          );
          return;
        }
        const retry = popup.getByRole("button", {
          name: "Retry",
          exact: true,
        });
        if (!retried && playing && (await retry.isVisible())) {
          retried = true;
          await retry.click();
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      const message = await popup
        .getByRole("status")
        .textContent({ timeout: 2000 });
      const player = await page.evaluate(() => {
        const video = document.querySelector<HTMLVideoElement>(
          "#movie_player video",
        );
        return {
          ready: video?.readyState ?? null,
          progress: Math.floor(video?.currentTime ?? 0),
        };
      });
      assert.fail(
        `${message || "Captions unavailable"} (media readiness ${player.ready}, advanced to ${player.progress}s, retried: ${retried})`,
      );
    });
  },
);
