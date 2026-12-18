import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import type { BrowserContext, Locator, Page, Route } from "playwright";
import type { Preferences, Progress } from "../../src/core/preferences.ts";
import { notionMessage } from "../../src/notion-messages.ts";

const host = "https://www.youtube.com";
const first = "Fixt0000001";
const second = "Fixt0000002";

type DictionaryTestWorker = typeof globalThis & {
  dictionaryFixture: { release: () => void; fail: () => void; reads: number };
};

type NotionTestWorker = typeof globalThis & {
  notionFixture: {
    writes: unknown[];
    rejectWrites: boolean;
    rejectUndo: boolean;
    trashed: string[];
    reads: number;
  };
};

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

test(
  "toggles the second line from caption actions and remembers the selected language",
  { timeout: 25000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      const overlay = page.locator("youtube-dictation");
      const caption = overlay.locator(".primary");
      const translation = overlay.locator(".secondary");
      const actions = overlay.getByRole("group", { name: "Caption actions" });
      const secondLine = (pressed: boolean) =>
        actions.getByRole("button", { name: "Second line", pressed });

      await move(page, 0.65);
      await caption.getByText("world", { exact: true }).hover();
      await secondLine(false).click();
      await translation.getByText("¡Hola!").waitFor();

      const popup = await openToolbar(context);
      popup.setDefaultTimeout(5000);
      const language = popup.getByLabel("Second line");
      await language.selectOption("fr");
      await translation.getByText("Bonjour !", { exact: true }).waitFor();

      await caption.getByText("world", { exact: true }).hover();
      await secondLine(true).click();
      await translation.waitFor({ state: "hidden" });
      await language.locator('option:checked[value=""]').waitFor({
        state: "attached",
      });
      await popup.close();

      await page.reload();
      await move(page, 0.65);
      const word = caption.getByRole("button", { name: "world", exact: true });
      await word.focus();
      await secondLine(false).focus();
      await secondLine(false).press("Space");
      await translation.getByText("Bonjour !", { exact: true }).waitFor();
      await secondLine(true).waitFor();
      assert.equal(
        await page
          .locator("video")
          .evaluate((video: HTMLVideoElement) => video.paused),
        true,
      );
    });
  },
);

test(
  "holds a caption for line actions and starts both practice modes at that cue",
  { timeout: 25000 },
  async () => {
    await extension(async (context) => {
      let deliverTiming = () => {};
      const timing = new Promise<void>((resolve) => {
        deliverTiming = resolve;
      });
      await routeInteractiveCaptions(context, timing);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      const video = page.locator("video");
      const overlay = page.locator("youtube-dictation");
      const caption = overlay.locator(".primary");
      const actions = overlay.getByRole("group", { name: "Caption actions" });
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );
      await move(page, 0.65);
      await caption.getByText("world", { exact: true }).waitFor();
      assert.equal(await actions.isVisible(), false);
      const progress = page.getByRole("button", { name: "Native progress" });
      const captionBounds = await caption.boundingBox();
      const progressBounds = await progress.boundingBox();
      assert(
        captionBounds &&
          progressBounds &&
          captionBounds.y + captionBounds.height <= progressBounds.y,
        `the caption must clear the native progress bar hit area: ${JSON.stringify({ captionBounds, progressBounds })}`,
      );
      await progress.click();

      await video.evaluate((media: HTMLVideoElement) => media.play());
      await caption.hover();
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        false,
      );
      await actions.waitFor({ timeout: 3000 });
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );
      const replay = actions.getByRole("button", { name: "Replay line" });
      await replay.hover();
      await page.waitForTimeout(320);
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );
      await page.locator("h1").hover();
      await page.waitForFunction(
        () => !document.querySelector("video")!.paused,
      );

      await move(page, 0.9);
      await caption.hover();
      await replay.click();
      const replayed = await video.evaluate((media: HTMLVideoElement) => ({
        time: media.currentTime,
        paused: media.paused,
      }));
      assert(replayed.time >= 0.4 && replayed.time < 0.7 && !replayed.paused);

      await move(page, 2.65);
      await caption.getByText("tried", { exact: true }).hover();
      await actions.waitFor();
      const timingResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/api/timedtext") &&
          response.url().includes("kind=asr"),
      );
      deliverTiming();
      await timingResponse;
      await page.waitForTimeout(150);
      assert.equal(
        await actions.isVisible(),
        true,
        "late word timing should preserve the held line",
      );
      await actions
        .getByRole("button", { name: "Dictation", exact: true })
        .click();
      assert.equal(await caption.isVisible(), false);
      const answer = overlay.getByRole("textbox", {
        name: "Type what you heard",
      });
      await answer.waitFor();
      assert.match(
        await overlay.locator(".practice-heading").innerText(),
        /Line 2 of 3/,
      );
      assert(
        !(await overlay.locator(".practice").innerText()).includes(
          "We tried again.",
        ),
      );
      await answer.fill("We tried again.");
      await answer.press("Enter");
      await page.waitForFunction(() =>
        document
          .querySelector("youtube-dictation")
          ?.shadowRoot?.querySelector(".practice-heading")
          ?.textContent?.includes("Line 3 of 3"),
      );
      await overlay.getByRole("button", { name: "Exit", exact: true }).click();

      await move(page, 2.65);
      await page
        .getByRole("button", { name: "Native settings", exact: true })
        .focus();
      await page.keyboard.press("Tab");
      assert.equal(
        await caption
          .getByRole("button", { name: "We", exact: true })
          .evaluate((button) => button.matches(":focus")),
        true,
      );
      await actions.waitFor();
      const typing = actions.getByRole("button", { name: "Typing Practice" });
      await typing.press("Enter");
      await overlay
        .getByRole("textbox", { name: "Copy the caption" })
        .waitFor();
      assert.match(
        await overlay.locator(".practice-heading").innerText(),
        /Line 2 of 3/,
      );
      assert.equal(
        await overlay.locator(".typing-display").textContent(),
        "We tried again.",
      );
      await overlay.getByRole("button", { name: "Exit", exact: true }).click();

      await move(page, 2.65);
      await video.evaluate((media: HTMLVideoElement) => media.play());
      await caption.getByText("tried", { exact: true }).hover();
      await actions.waitFor();
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );
      await page
        .locator("#movie_player")
        .evaluate((player) => player.classList.add("ad-showing"));
      await actions.waitFor({ state: "hidden" });
      await page.locator("h1").hover();
      await page
        .locator("#movie_player")
        .evaluate((player) => player.classList.remove("ad-showing"));
      await page.waitForTimeout(300);
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );
    });
  },
);

test(
  "looks up real offline senses without highlights and isolates keyboard and lifecycle events",
  { timeout: 25000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const worker = context.serviceWorkers()[0];
      await worker.evaluate(() => {
        const fetchAsset = globalThis.fetch;
        let release: () => void = () => {};
        let fail: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const failure = new Promise<void>((resolve) => {
          fail = resolve;
        });
        const dictionary = { release, fail, reads: 0 };
        Object.assign(globalThis, { dictionaryFixture: dictionary });
        globalThis.fetch = async (...args) => {
          dictionary.reads += 1;
          if (dictionary.reads === 1) {
            await failure;
            throw new Error("Fixture dictionary read failed");
          }
          await gate;
          return fetchAsset(...args);
        };
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      const video = page.locator("video.html5-main-video");
      const overlay = page.locator("youtube-dictation");
      const caption = overlay.locator(".primary");
      const card = overlay.getByRole("dialog");
      await page.waitForFunction(
        () => document.querySelector("video")!.readyState >= 2,
      );
      await move(page, 0.65);
      const hello = caption.getByRole("button", { name: "Hello", exact: true });
      const world = caption.getByRole("button", { name: "world", exact: true });
      await hello.waitFor();
      const dictionaryAsset = await worker.evaluate(() => ({
        url: chrome.runtime.getURL("ecdict.json.gz"),
        reads: (globalThis as DictionaryTestWorker).dictionaryFixture.reads,
      }));
      assert.equal(dictionaryAsset.reads, 0);
      assert.equal(
        await page.evaluate(
          (url) =>
            fetch(url).then(
              (response) => response.ok,
              () => false,
            ),
          dictionaryAsset.url,
        ),
        false,
      );
      assert.equal(await caption.textContent(), "Hello world!");
      assert.equal(await caption.locator(".current").count(), 0);
      await hello.click();
      await card.getByText("Loading dictionary…").waitFor();
      await worker.evaluate(() =>
        (globalThis as DictionaryTestWorker).dictionaryFixture.fail(),
      );
      await card
        .getByText("The offline dictionary could not load.", { exact: false })
        .waitFor();
      await hello.click();
      await card.getByText("Loading dictionary…").waitFor();
      await world.click();
      await card.getByRole("heading", { name: "world", exact: true }).waitFor();
      await worker.evaluate(() =>
        (globalThis as DictionaryTestWorker).dictionaryFixture.release(),
      );
      await card.getByText(/世界/).first().waitFor();
      assert(!(await card.innerText()).includes("喂, 嘿"));
      await card.getByText("Hello world!", { exact: true }).waitFor();
      const bounds = await card.boundingBox();
      const line = await caption.boundingBox();
      assert(bounds && line && bounds.y + bounds.height <= line.y);

      await video.evaluate((media: HTMLVideoElement) => {
        const preview = document.createElement("video");
        preview.id = "fixture-preview";
        preview.src = media.currentSrc;
        preview.style.cssText =
          "position:absolute;inset:0 auto auto 0;width:160px;height:90px";
        media.hidden = true;
        media.after(preview);
        document.dispatchEvent(new Event("yt-page-data-updated"));
      });
      assert(
        await card.isVisible(),
        "A visible preview must not close the main video's word card",
      );
      await hello.click();
      await card.getByText(/喂/).first().waitFor();
      await video.evaluate((media: HTMLVideoElement) => {
        document.querySelector("#fixture-preview")?.remove();
        media.hidden = false;
      });

      await page.locator("h1").click();
      await card.waitFor({ state: "hidden" });
      await page.waitForTimeout(300);
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );

      await world.focus();
      await page.keyboard.press("Space");
      await card.getByText(/世界/).first().waitFor();
      const close = card.getByRole("button", { name: "Close dictionary" });
      assert.equal(
        await close.evaluate((button) => button.matches(":focus")),
        true,
      );
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
      assert.equal(
        await world.evaluate((button) => button.matches(":focus")),
        true,
      );
      assert.equal(
        await page
          .locator("#movie_player")
          .getAttribute("data-caption-key-events"),
        "",
      );

      await video.evaluate((media: HTMLVideoElement) => media.play());
      await world.click();
      await card.getByText(/世界/).first().waitFor();
      await page.locator("h1").hover();
      await page.waitForTimeout(300);
      assert.equal(await card.isVisible(), true);
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );
      await move(page, 2.65);
      await card.waitFor({ state: "hidden" });
      assert.equal(
        await video.evaluate((media: HTMLVideoElement) => media.paused),
        true,
      );

      await page.getByRole("button", { name: "Enter test fullscreen" }).click();
      await page.waitForFunction(
        () => !!document.fullscreenElement?.querySelector("youtube-dictation"),
      );
      await move(page, 4.1);
      await caption
        .getByRole("button", { name: "madeupwordzzz", exact: true })
        .click();
      await card
        .getByText("No Chinese dictionary entry for this word.")
        .waitFor();
      await card.getByRole("button", { name: "Close dictionary" }).click();
      await card.waitFor({ state: "hidden" });
      await page.evaluate(() => document.exitFullscreen());
      await page.evaluate(() => {
        document
          .querySelector("#full-bleed-container")!
          .append(document.querySelector("#player")!);
        document.querySelector("ytd-watch-flexy")!.setAttribute("theater", "");
      });
      await move(page, 2.65);
      await caption.getByRole("button", { name: "tried", exact: true }).click();
      await card.getByRole("heading", { name: "tried", exact: true }).waitFor();
      await page.evaluate((id) => {
        history.pushState({}, "", "/watch?v=" + id);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      }, second);
      await card.waitFor({ state: "hidden" });
      await move(page, 0.65);
      await caption.getByText("Another", { exact: true }).waitFor();
      const cc = page.getByRole("button", { name: "Native CC" });
      assert(await cc.isVisible());
      assert.equal(
        await worker.evaluate(
          () => (globalThis as DictionaryTestWorker).dictionaryFixture.reads,
        ),
        2,
      );
    });
  },
);

test(
  "looks up offline senses after opening a video from the YouTube home page",
  { timeout: 15000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.route(host + "/", (route) =>
        route.fulfill({ contentType: "text/html", body: fixture }),
      );
      await page.goto(host + "/");
      await page.evaluate((id) => {
        history.pushState({}, "", `/watch?v=${id}`);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      }, first);

      await move(page, 0.65);
      const overlay = page.locator("youtube-dictation");
      await overlay
        .locator(".primary")
        .getByRole("button", { name: "world", exact: true })
        .click();
      await overlay.getByRole("dialog").getByText(/世界/).first().waitFor();
    });
  },
);

test(
  "tests and saves Notion settings in the popup and keeps manual and automatic saves independent",
  { timeout: 25000 },
  () =>
    extension(async (context) => {
      await routeInteractiveCaptions(context);
      const worker = context.serviceWorkers()[0];
      const database = "11111111-1111-1111-1111-111111111111";
      const source = "22222222-2222-2222-2222-222222222222";
      const token = "fixture-token";
      await worker.evaluate(
        ({ database, source, token }) => {
          const fixture = {
            writes: [] as unknown[],
            rejectWrites: false,
            rejectUndo: false,
            trashed: [] as string[],
            reads: 0,
          };
          Object.assign(globalThis, { notionFixture: fixture });
          chrome.permissions.request = (async (
            requested: chrome.permissions.Permissions,
          ) =>
            requested.origins?.join() === "https://api.notion.com/*" &&
            chrome.runtime.getManifest().optional_host_permissions?.join() ===
              "https://api.notion.com/*") as typeof chrome.permissions.request;
          chrome.permissions.contains = (async () =>
            true) as typeof chrome.permissions.contains;
          const fetchAsset = globalThis.fetch;
          globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (!url.startsWith("https://api.notion.com/"))
              return fetchAsset(input, init);
            if (
              new Headers(init?.headers).get("Authorization") !==
              `Bearer ${token}`
            )
              return new Response(null, { status: 401 });
            if (url.endsWith(`/databases/${database}`)) {
              fixture.reads++;
              return Response.json({ data_sources: [{ id: source }] });
            }
            if (url.endsWith(`/data_sources/${source}`))
              return Response.json({
                properties: {
                  Word: { type: "title", id: "title" },
                  Context: { type: "rich_text", id: "ctx" },
                  Source: { type: "url", id: "src" },
                },
              });
            if (url.endsWith("/pages")) {
              if (fixture.rejectWrites)
                return new Response(null, { status: 403 });
              fixture.writes.push(JSON.parse(String(init?.body)));
              const id = `44444444-4444-4444-4444-${String(fixture.writes.length).padStart(12, "0")}`;
              return Response.json({ object: "page", id });
            }
            if (init?.method === "PATCH" && url.includes("/pages/")) {
              if (fixture.rejectUndo)
                return new Response(null, { status: 403 });
              const id = url.split("/").at(-1)!;
              if (JSON.parse(String(init.body)).in_trash === true)
                fixture.trashed.push(id);
              return Response.json({ object: "page", id, in_trash: true });
            }
            return new Response(null, { status: 404 });
          };
        },
        { database, source, token },
      );
      const writes = () =>
        worker.evaluate(
          () => (globalThis as NotionTestWorker).notionFixture.writes,
        );
      const trashed = () =>
        worker.evaluate(
          () => (globalThis as NotionTestWorker).notionFixture.trashed,
        );

      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(`${host}/watch?v=${first}&list=private#fragment`);
      await move(page, 0.65);
      const overlay = page.locator("youtube-dictation");
      const card = overlay.getByRole("dialog");
      const hello = overlay
        .locator(".primary")
        .getByRole("button", { name: "Hello", exact: true });
      await hello.click();
      await card.locator(".dictionary-senses li").first().waitFor();
      assert.deepEqual(await writes(), []);
      await card.getByRole("button", { name: "Close dictionary" }).click();

      const popup = await openToolbar(context);
      popup.setDefaultTimeout(5000);
      await popup.getByText("Notion vocabulary", { exact: true }).click();
      const enabled = popup.getByRole("switch", {
        name: "Enable Notion vocabulary",
      });
      const auto = popup.getByRole("switch", {
        name: "Auto-save selected words",
      });
      const input = popup.getByLabel("Notion database link or ID");
      const tokenField = popup.getByLabel("Internal integration token");
      const testConnection = popup.getByRole("button", {
        name: "Test connection",
      });
      const saveSettings = popup.getByRole("button", {
        name: "Save Notion settings",
      });
      const link = `https://app.notion.com/p/${database.replaceAll("-", "")}?v=${source}`;
      assert.equal(await enabled.isChecked(), false);
      await input.fill(link);
      await tokenField.fill("wrong-token");
      await testConnection.click();
      await popup.getByText(/Notion rejected the token/).waitFor();
      await tokenField.fill(token);
      await testConnection.click();
      await popup.getByText(/Token and database verified/).waitFor();
      assert.equal(await enabled.isChecked(), false);
      assert.deepEqual(await writes(), []);
      assert.equal(
        await worker.evaluate(
          () => (globalThis as NotionTestWorker).notionFixture.reads,
        ),
        1,
      );
      await popup.reload();
      await popup.getByText(/Token and database verified/).waitFor();
      assert.equal(await input.inputValue(), link);
      assert.equal(await tokenField.inputValue(), "");
      await saveSettings.click();
      await popup.getByText("Notion settings saved.").waitFor();
      assert.equal(await tokenField.inputValue(), "");
      assert.equal(
        await worker.evaluate(async () =>
          JSON.stringify(await chrome.storage.local.get()).includes(
            "fixture-token",
          ),
        ),
        false,
      );

      await enabled.check();
      await auto.waitFor();
      await page.bringToFront();
      await hello.evaluate((button: HTMLButtonElement) => button.click());
      await card.locator(".dictionary-senses li").first().waitFor();
      assert.deepEqual(await writes(), []);
      await hello.click();
      const saveWord = card.getByRole("button", { name: "Save to Notion" });
      const undoSave = card.getByRole("button", { name: "Undo save" });
      const saveStatus = card.locator(".notion-save-status");
      const saveIcon = () =>
        saveStatus.evaluate((status) => {
          const icon = getComputedStyle(status, "::before");
          return icon.content;
        });
      await saveWord.waitFor();
      assert.equal(await undoSave.isVisible(), false);
      assert.equal(await saveIcon(), "none");
      assert.deepEqual(await writes(), []);
      await saveWord.evaluate((button: HTMLButtonElement) => button.click());
      assert.deepEqual(await writes(), []);
      await saveWord.click();
      await card.getByText("Saved to Notion.").waitFor();
      assert.match(await saveIcon(), /^"✓"/);
      assert.equal(await saveWord.isDisabled(), true);
      assert.deepEqual(await writes(), [
        {
          parent: { type: "data_source_id", data_source_id: source },
          properties: {
            title: { title: [{ type: "text", text: { content: "Hello" } }] },
            ctx: {
              rich_text: [{ type: "text", text: { content: "Hello world!" } }],
            },
            src: { url: `${host}/watch?v=${first}&t=0s` },
          },
        },
      ]);
      await undoSave.evaluate((button: HTMLButtonElement) => button.click());
      assert.deepEqual(await trashed(), []);
      await worker.evaluate(() => {
        (globalThis as NotionTestWorker).notionFixture.rejectUndo = true;
      });
      await undoSave.click();
      await card.getByText(/Update content/).waitFor();
      assert.equal(await undoSave.isEnabled(), true);
      assert.equal(await saveWord.isDisabled(), true);
      assert.deepEqual(await trashed(), []);
      await worker.evaluate(() => {
        (globalThis as NotionTestWorker).notionFixture.rejectUndo = false;
      });
      await undoSave.click();
      await card.getByText("Notion save undone.").waitFor();
      assert.equal(await undoSave.isVisible(), false);
      assert.equal(await saveWord.isEnabled(), true);
      assert.deepEqual(await trashed(), [
        "44444444-4444-4444-4444-000000000001",
      ]);

      await worker.evaluate(() => {
        (globalThis as NotionTestWorker).notionFixture.rejectWrites = true;
      });
      await auto.check();
      await popup
        .getByText("Notion vocabulary and auto-save are on.")
        .waitFor();
      await page.bringToFront();
      await hello.focus();
      await page.keyboard.press("Enter");
      await card.getByText(/Check that the Notion integration/).waitFor();
      assert.match(await saveIcon(), /^"✕"/);
      assert.equal(await undoSave.isVisible(), false);
      assert.equal(await saveWord.isEnabled(), true);
      await card.locator(".dictionary-senses li").first().waitFor();

      await worker.evaluate(() => {
        (globalThis as NotionTestWorker).notionFixture.rejectWrites = false;
      });
      await card.getByRole("button", { name: "Close dictionary" }).click();
      await popup.getByRole("button", { name: "Typing Practice" }).click();
      const draft = overlay.getByRole("textbox", { name: "Copy the caption" });
      await draft.pressSequentially("hellx");
      const typingWord = overlay
        .locator(".typing-display")
        .getByRole("button", { name: "world", exact: true });
      await typingWord.click();
      await card.getByText("Saved to Notion.").waitFor();
      assert.match(await saveIcon(), /^"✓"/);
      assert.equal(await draft.inputValue(), "hellx");
      const saved = await writes();
      assert.equal(saved.length, 2);
      assert.match(JSON.stringify(saved[1]), /Hello world!/);
      assert.doesNotMatch(JSON.stringify(saved[1]), /hellx/);
      await undoSave.click();
      await card.getByText("Notion save undone.").waitFor();
      assert.equal(await draft.inputValue(), "hellx");
      assert.deepEqual(await trashed(), [
        "44444444-4444-4444-4444-000000000001",
        "44444444-4444-4444-4444-000000000002",
      ]);

      await enabled.uncheck();
      await popup.getByText("Notion vocabulary is off.").waitFor();
      await popup.reload();
      if (
        !(await popup
          .locator("#notion-panel")
          .evaluate((panel: HTMLDetailsElement) => panel.open))
      )
        await popup.getByText("Notion vocabulary", { exact: true }).click();
      await input.waitFor();
      assert.equal(await input.inputValue(), link);
      assert.equal(await tokenField.inputValue(), "");
      await testConnection.click();
      await popup.getByText(/Token and database verified/).waitFor();
      await page.bringToFront();
      await typingWord.click();
      await card.locator(".dictionary-senses li").first().waitFor();
      assert.equal(await saveWord.isVisible(), false);
      assert.deepEqual(await writes(), saved);

      await enabled.check();
      await popup
        .getByText("Notion vocabulary and auto-save are on.")
        .waitFor();
      await page.bringToFront();
      await page.evaluate((id) => {
        history.pushState({}, "", `/watch?v=${id}`);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      }, second);
      await card.waitFor({ state: "hidden" });
      await move(page, 0.65);
      await overlay
        .locator(".primary")
        .getByRole("button", { name: "Another", exact: true })
        .click();
      await card
        .getByRole("heading", { name: "Another", exact: true })
        .waitFor();
      const status = card.locator(".notion-save-status");
      await status.filter({ hasText: /^(?!Saving to Notion).+/ }).waitFor();
      assert.equal(await status.textContent(), "Saved to Notion.");
      assert.deepEqual((await writes()).slice(saved.length), [
        {
          parent: { type: "data_source_id", data_source_id: source },
          properties: {
            title: { title: [{ type: "text", text: { content: "Another" } }] },
            ctx: {
              rich_text: [
                { type: "text", text: { content: "Another video." } },
              ],
            },
            src: { url: `${host}/watch?v=${second}&t=0s` },
          },
        },
      ]);
      const videoChecks = await worker.evaluate(
        async ({ type, videoIds }) => {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          return Promise.all(
            videoIds.map((videoId) =>
              chrome.tabs.sendMessage(
                tab.id!,
                { type, videoId },
                { frameId: 0 },
              ),
            ),
          );
        },
        { type: notionMessage.checkVideo, videoIds: [first, second] },
      );
      assert.deepEqual(videoChecks, [false, true]);
    }),
);

async function routeInteractiveCaptions(
  context: BrowserContext,
  timing?: Promise<void>,
) {
  const data = silentWav();
  await context
    .serviceWorkers()[0]
    .evaluate(() =>
      chrome.storage.local.set({ settings: { karaoke: false, offsetMs: 250 } }),
    );
  await context.route(host + "/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/watch")
      return route.fulfill({
        contentType: "text/html",
        body: fixture
          .replace(
            "<ytd-watch-flexy>",
            "<h1>Watch fixture</h1><ytd-watch-flexy>",
          )
          .replace(
            '<div class="ytp-right-controls"',
            `<div class="ytp-chrome-bottom" style="position:absolute;inset:auto 0 0;height:34px;z-index:100;pointer-events:none">
                <button class="ytp-progress-bar-padding" style="position:absolute;inset:auto 0 30px;height:64px;opacity:0;pointer-events:auto">Native progress</button>
              </div>
              <div class="ytp-right-controls"`,
          )
          .replace(
            'const player = document.getElementById("movie_player");',
            `
            const player = document.getElementById("movie_player");
            player.dataset.captionKeyEvents = "";
            for (const type of ["keydown", "keypress", "keyup"])
              window.addEventListener(type, (event) => {
                if (["Space", "Escape"].includes(event.code))
                  player.dataset.captionKeyEvents += event.code + ":" + type + " ";
              }, true);
          `,
          ),
      });
    if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
    if (url.pathname !== "/api/timedtext") return route.abort();
    if (url.searchParams.get("lang") === "es")
      return route.fulfill({ json: { events: spanish } });
    if (url.searchParams.get("tlang") === "fr")
      return route.fulfill({
        json: { events: [{ ...spanish[0], segs: [{ utf8: "Bonjour !" }] }] },
      });
    const automatic = url.searchParams.get("kind") === "asr";
    if (automatic) await timing;
    const events =
      url.searchParams.get("v") === second
        ? other
        : [
            { ...english[0], dDurationMs: 1500 },
            {
              tStartMs: 2050,
              dDurationMs: 1500,
              segs: automatic
                ? [
                    { utf8: "We", tOffsetMs: 0 },
                    { utf8: " tried", tOffsetMs: 350 },
                    { utf8: " again.", tOffsetMs: 850 },
                  ]
                : [{ utf8: "We tried again." }],
            },
            {
              tStartMs: 3650,
              dDurationMs: 750,
              segs: [{ utf8: "A madeupwordzzz." }],
            },
          ];
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ events }),
    });
  });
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
          return [
            css.backgroundColor,
            css.color,
            css.pointerEvents,
            getComputedStyle(element.parentElement!).pointerEvents,
          ];
        }),
        ["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)", "auto", "none"],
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
        await overlay
          .locator("button:visible:not(.caption-word), summary:visible")
          .count(),
        0,
      );
      assert.equal(
        await caption
          .getByRole("button", { name: "world", exact: true })
          .count(),
        1,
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
  "retries a native YouTube translation without resetting Typing Practice",
  { timeout: 24000 },
  async () => {
    await extension(async (context) => {
      const html = fixture.replace(
        'request.open("GET",timedText(next.languageCode,next.kind,"native"));',
        `const translation = next.translationLanguage?.languageCode;
         const url = timedText(next.languageCode, next.kind, translation ? "native-translation" : "native");
         request.open("GET", url + (translation ? "&tlang=" + translation : ""));`,
      );
      const data = silentWav();
      let translationAvailable = false;
      await context.route(host + "/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/watch")
          return route.fulfill({ contentType: "text/html", body: html });
        if (url.pathname === "/fixture.wav") return mediaResponse(route, data);
        if (url.pathname !== "/api/timedtext") return route.abort();
        const target = url.searchParams.get("tlang");
        const translated =
          translationAvailable &&
          target === "fr" &&
          url.searchParams.get("path") === "native-translation";
        const events = target
          ? translated
            ? [
                {
                  tStartMs: 150,
                  dDurationMs: 650,
                  segs: [{ utf8: "Bonjour !" }],
                },
              ]
            : []
          : english;
        return route.fulfill({ json: { events } });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      await page.goto(host + "/watch?v=" + first);
      await move(page, 0.5);
      const overlay = page.locator("youtube-dictation");
      const popup = await openToolbar(context);
      popup.setDefaultTimeout(6000);
      await popup.getByLabel("Second line").selectOption("fr");
      await popup
        .getByText("The second subtitle line is unavailable.")
        .waitFor();

      await popup.getByRole("button", { name: "Typing Practice" }).click();
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      await input.fill("hell");
      const line = await overlay
        .locator(".practice-heading strong")
        .textContent();
      translationAvailable = true;
      const retry = popup.getByRole("button", { name: "Retry" });
      await retry.click();
      await overlay
        .locator(".answer-translation")
        .getByText("Bonjour !")
        .waitFor();
      assert.equal(await input.inputValue(), "hell");
      assert.equal(
        await overlay.locator(".practice-heading strong").textContent(),
        line,
      );
      await retry.waitFor({ state: "hidden" });
      assert.equal(
        await page.evaluate(() =>
          localStorage.getItem("yt-player-caption-sticky-language"),
        ),
        "previous-value",
      );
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

      await replay.click();
      await input.waitFor();
      await input.fill("Try again.");
      await input.press("Enter");
      await overlay.getByText("100% matched.", { exact: true }).waitFor();
      assert.equal(await overlay.getAttribute("data-phase"), "feedback");
      await overlay.getByText("Line 2 of 3", { exact: true }).waitFor();

      await overlay.getByRole("button", { name: "Next", exact: true }).click();
      await overlay.getByText("Line 3 of 3", { exact: true }).waitFor();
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
        await overlay
          .locator("button:visible:not(.caption-word), summary:visible")
          .count(),
        0,
      );
      assert.equal(
        await primary
          .getByRole("button", { name: "stays", exact: true })
          .count(),
        1,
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
      assert.equal(saved?.attempts, 3);
      assert.equal(saved?.passes, 1);
      assert.equal(saved?.replays, 4);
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
  "keeps the same Typing Practice exercise after mid-roll media returns",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const ad = silentWav();
      await context.route(host + "/midroll.wav", (route) =>
        mediaResponse(route, ad),
      );
      await context.serviceWorkers()[0].evaluate(async () => {
        const { settings } = await chrome.storage.local.get<{
          settings: Partial<Preferences>;
        }>("settings");
        await chrome.storage.local.set({
          settings: { ...settings, speed: 0.5 },
        });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      await move(page, 2.65);
      const overlay = page.locator("youtube-dictation");
      const line = overlay.locator(".practice-heading strong");
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      const media = page.locator("#movie_player video");
      const cueEnd = 3.8; // Second cue ends at 3.55s, plus the fixture's offset.
      const popup = await openToolbar(context);
      await popup.getByRole("button", { name: "Typing Practice" }).click();
      await input.fill("We tr");
      assert.equal(await line.textContent(), "Line 2 of 3");
      assert.equal(await overlay.getAttribute("data-phase"), "playing");

      // Swap the source on the existing video, like a player reusing its media element.
      const { resumeTime, adTime } = await media.evaluate(
        async (video: HTMLVideoElement) => {
          const resumeTime = video.currentTime;
          video.closest("#movie_player")!.classList.add("ad-showing");
          video.src = "/midroll.wav";
          await video.play();
          return { resumeTime, adTime: video.currentTime };
        },
      );
      assert(resumeTime >= 2.2 && resumeTime < cueEnd, String(resumeTime));
      assert(adTime < 0.5, `Ad media should start near zero, got ${adTime}s`);

      // The player can clear the ad class while its media is still playing.
      const adPlayback = await media.evaluate(
        async (video: HTMLVideoElement) => {
          const events: string[] = [];
          const listeners = new AbortController();
          const record = (event: Event) => events.push(event.type);
          const options = { signal: listeners.signal };
          video.addEventListener("seeking", record, options);
          video.addEventListener("pause", record, options);
          video.closest("#movie_player")!.classList.remove("ad-showing");
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
          listeners.abort();
          return {
            source: video.currentSrc,
            seeking: video.seeking,
            paused: video.paused,
            events,
          };
        },
      );
      assert.deepEqual(
        adPlayback,
        {
          source: host + "/midroll.wav",
          seeking: false,
          paused: false,
          events: [],
        },
        "Clearing the ad class must leave the ad playing until its source changes",
      );

      await media.evaluate(async (video: HTMLVideoElement, time) => {
        const metadata = new Promise<void>((resolve) =>
          video.addEventListener("loadedmetadata", () => resolve(), {
            once: true,
          }),
        );
        video.src = "/fixture.wav";
        await metadata;
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
        const restored = new Promise<void>((resolve) =>
          video.addEventListener("seeked", () => resolve(), { once: true }),
        );
        video.currentTime = time;
        await restored;
        await video.play();
      }, resumeTime);
      await page.waitForFunction((end) => {
        const video = document.querySelector("video")!;
        return video.paused || video.currentTime >= end + 0.25;
      }, cueEnd);

      assert.equal(
        await input.isVisible(),
        true,
        "Typing Practice should remain open when the main media returns",
      );
      assert.equal(await line.textContent(), "Line 2 of 3");
      assert.equal(await input.inputValue(), "We tr");
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      const boundary = await media.evaluate((video: HTMLVideoElement) => ({
        paused: video.paused,
        time: video.currentTime,
      }));
      assert.equal(boundary.paused, true);
      assert(
        boundary.time >= cueEnd && boundary.time < cueEnd + 0.15,
        String(boundary.time),
      );

      // A second ad can replace the video element while the exercise is paused.
      await media.evaluate(async (video: HTMLVideoElement) => {
        const player = video.closest("#movie_player")!;
        const ad = video.cloneNode() as HTMLVideoElement;
        ad.src = "/midroll.wav";
        player.classList.add("ad-interrupting");
        video.replaceWith(ad);
        document.dispatchEvent(new Event("yt-page-data-updated"));
        await ad.play();
        ad.pause();
        const content = video.cloneNode() as HTMLVideoElement;
        content.currentTime = video.currentTime;
        ad.replaceWith(content);
        document.dispatchEvent(new Event("yt-page-data-updated"));
        await content.play();
        player.classList.remove("ad-interrupting");
        document.dispatchEvent(new Event("yt-page-data-updated"));
      });
      await input.waitFor();
      assert.equal(await line.textContent(), "Line 2 of 3");
      assert.equal(await input.inputValue(), "We tr");
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      assert(await media.evaluate((video: HTMLVideoElement) => video.paused));

      await move(page, 0.65);
      await overlay.locator(".practice").waitFor({ state: "hidden" });
      assert.equal(await overlay.getAttribute("data-phase"), "off");
    });
  },
);

test(
  "restores fullscreen Typing Practice after the ad plays to the end",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const ad = silentWav();
      await context.route(host + "/midroll.wav", (route) =>
        mediaResponse(route, ad),
      );
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      await move(page, 0.65);
      await page.getByRole("button", { name: "Enter test fullscreen" }).click();
      await page.waitForFunction(
        () => !!document.fullscreenElement?.querySelector("youtube-dictation"),
      );
      const overlay = page.locator(
        "#movie_player:fullscreen youtube-dictation",
      );
      const popup = await openToolbar(context);
      await popup.getByRole("button", { name: "Typing Practice" }).click();
      await page.locator('youtube-dictation[data-phase="input"]').waitFor();
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      await input.fill("Hel");

      await page
        .locator("#movie_player video")
        .evaluate(async (content: HTMLVideoElement) => {
          const player = content.parentElement!;
          const ad = content.cloneNode() as HTMLVideoElement;
          ad.src = "/midroll.wav";
          ad.style.position = "absolute";
          ad.addEventListener(
            "ended",
            () => {
              content.hidden = false;
              player.classList.remove("ad-showing");
            },
            { once: true },
          );
          player.classList.add("ad-showing");
          content.hidden = true;
          content.before(ad);
          await ad.play();
        });
      await overlay.locator(".practice").waitFor({ state: "hidden" });

      await input.waitFor({ timeout: 10000 });
      const adVideo = page.locator("#movie_player video").first();
      assert(await adVideo.evaluate((ad: HTMLVideoElement) => ad.ended));
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      assert.equal(
        await overlay.locator(".practice-heading strong").textContent(),
        "Line 1 of 3",
      );
      assert.equal(await input.inputValue(), "Hel");

      // A later player sync must keep the content clock even though the old
      // ad still has the main-video class and a rendered box.
      await page.evaluate(() =>
        document.dispatchEvent(new Event("yt-page-data-updated")),
      );
      assert.equal(await input.inputValue(), "Hel");
      await adVideo.evaluate((ad: HTMLVideoElement) => {
        ad.hidden = true;
      });

      await overlay
        .locator(".typing-display")
        .getByRole("button", { name: "Hello", exact: true })
        .click();
      const card = overlay.getByRole("dialog");
      await card.getByText(/喂/).first().waitFor();
      await card.getByRole("button", { name: "Close dictionary" }).click();
      await card.waitFor({ state: "hidden" });

      await page.keyboard.type("lo");
      assert.equal(await input.inputValue(), "Hello");
    });
  },
);

test(
  "restores fullscreen Typing Practice after clicking Skip ad on a rebuilt player",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const ad = silentWav();
      await context.route(host + "/midroll.wav", (route) =>
        mediaResponse(route, ad),
      );
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      await move(page, 2.65);
      const fullscreen = page.getByRole("button", {
        name: "Enter test fullscreen",
      });
      await fullscreen.evaluate((button) => {
        (button as HTMLButtonElement).onclick = () =>
          document.querySelector("#player")!.requestFullscreen();
      });
      await fullscreen.click();
      const overlay = page.locator("#player:fullscreen youtube-dictation");
      await overlay.waitFor();
      const popup = await openToolbar(context);
      await popup.getByRole("button", { name: "Typing Practice" }).click();
      await page.locator('youtube-dictation[data-phase="input"]').waitFor();
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      await input.fill("We tr");

      await page.locator("#movie_player").evaluate(async (player) => {
        const parent = player.parentElement!;
        const content = player.querySelector("video")!;
        const ad = content.cloneNode() as HTMLVideoElement;
        ad.src = "/midroll.wav";
        const skip = document.createElement("button");
        skip.type = "button";
        skip.textContent = "Skip ad";
        skip.style.cssText = "position:absolute;inset:8px 8px auto auto";
        skip.onclick = () => {
          if (ad.ended) return;
          player.classList.remove("ad-interrupting");
          skip.remove();
          player.addEventListener(
            "fixture-content-ready",
            () => {
              ad.pause();
              ad.replaceWith(content);
              document.dispatchEvent(new Event("yt-page-data-updated"));
            },
            { once: true },
          );
        };

        player.remove();
        document.dispatchEvent(new Event("yt-page-data-updated"));
        player.classList.add("ad-interrupting");
        content.replaceWith(ad);
        player.append(skip);
        parent.append(player);
        document.dispatchEvent(new Event("yt-page-data-updated"));
        await ad.play();
      });
      await overlay.locator(".practice").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Skip ad", exact: true }).click();

      // The marker clears before the delayed media handoff. The extension
      // should keep the ad playing and the exercise suspended in that gap.
      const adPlaying = await page
        .locator("#movie_player video")
        .evaluate(async (ad: HTMLVideoElement) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
          return !ad.paused && !ad.ended;
        });
      assert(adPlaying);
      assert(await overlay.locator(".practice").isHidden());
      await page.locator("#movie_player").evaluate((player) => {
        player.dispatchEvent(new Event("fixture-content-ready"));
      });

      await input.waitFor();
      assert.equal(await input.inputValue(), "We tr");
      assert.equal(await overlay.getAttribute("data-phase"), "input");
      assert.equal(
        await overlay.locator(".practice-heading strong").textContent(),
        "Line 2 of 3",
      );
      await input.fill("We trie");
      assert.equal(await input.inputValue(), "We trie");
      await move(page, 0.65);
      await overlay.locator(".practice").waitFor({ state: "hidden" });
      assert.equal(await overlay.getAttribute("data-phase"), "off");
    });
  },
);

test(
  "looks up typed and pending words in Typing Practice without losing the draft",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      await routeInteractiveCaptions(context);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.setViewportSize({ width: 1000, height: 740 });
      await page.goto(host + "/watch?v=" + first);
      await move(page, 0.65);
      const overlay = page.locator("youtube-dictation");
      const popup = await openToolbar(context);
      await popup.getByRole("button", { name: "Typing Practice" }).click();
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      await input.pressSequentially("hellx");
      const typing = overlay.locator(".typing-display");
      const hello = typing.getByRole("button", { name: "Hello", exact: true });
      const world = typing.getByRole("button", { name: "world", exact: true });
      await hello.click();
      const card = overlay.getByRole("dialog");
      await card.getByRole("heading", { name: "Hello" }).waitFor();
      await card.locator(".dictionary-senses li").first().waitFor();
      assert.equal(
        await card.locator(".dictionary-context").textContent(),
        "Hello world!",
      );
      assert.equal(await input.inputValue(), "hellx");
      assert.equal(
        await input.evaluate((field) => field.matches(":focus")),
        true,
      );
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
      assert.equal(
        await input.evaluate((field) => field.matches(":focus")),
        true,
      );
      await page.keyboard.press("Backspace");
      await page.keyboard.type("o");

      await world.focus();
      await page.keyboard.press("Space");
      await card.getByText(/世界/).first().waitFor();
      const close = card.getByRole("button", { name: "Close dictionary" });
      assert.equal(
        await close.evaluate((button) => button.matches(":focus")),
        true,
      );
      await page.keyboard.press("Escape");
      assert.equal(
        await world.evaluate((button) => button.matches(":focus")),
        true,
      );
      await world.click();
      await card.getByRole("heading", { name: "world" }).waitFor();
      assert.equal(await input.inputValue(), "hello");
      await overlay.getByRole("button", { name: "Next", exact: true }).click();
      await card.waitFor({ state: "hidden" });
      const tried = typing.getByRole("button", { name: "tried", exact: true });
      await page.getByRole("button", { name: "Enter test fullscreen" }).click();
      await page.waitForFunction(
        () => !!document.fullscreenElement?.querySelector("youtube-dictation"),
      );
      await tried.click();
      await card.getByText(/尝试/).first().waitFor();
      await card.getByRole("button", { name: "Close dictionary" }).click();
      await card.waitFor({ state: "hidden" });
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
      await page.addStyleTag({
        content:
          "html { background: #0f0f0f; --yt-spec-text-primary: #f1f1f1; }",
      });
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
      assert.equal(
        await caption.locator(".typed:visible").textContent(),
        "hel",
      );
      assert.equal(await caption.locator(".typing-next").textContent(), "x");
      assert.equal(await caption.textContent(), "helxo world!");
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await overlay.and(page.locator(`[data-theme="${scheme}"]`)).waitFor();
        for (const text of [
          caption.getByRole("button", { name: "world", exact: true }),
          caption.locator(".typed:visible"),
          caption.locator(".typing-next.wrong"),
          overlay.getByText("¡Hola!", { exact: true }),
        ]) {
          const contrast = await text.evaluate((element) => {
            const luminance = (color: string) =>
              color
                .match(/\d+/g)!
                .slice(0, 3)
                .map((value) => Number(value) / 255)
                .map((value) =>
                  value <= 0.04045
                    ? value / 12.92
                    : ((value + 0.055) / 1.055) ** 2.4,
                )
                .reduce(
                  (sum, value, index) =>
                    sum + value * [0.2126, 0.7152, 0.0722][index],
                  0,
                );
            const foreground = luminance(getComputedStyle(element).color);
            for (let parent: Element | null = element; parent; ) {
              const background = getComputedStyle(parent).backgroundColor;
              if (background !== "rgba(0, 0, 0, 0)") {
                const behind = luminance(background);
                return (
                  (Math.max(foreground, behind) + 0.05) /
                  (Math.min(foreground, behind) + 0.05)
                );
              }
              const root = parent.getRootNode();
              parent =
                parent.parentElement ??
                (root instanceof ShadowRoot ? root.host : null);
            }
            throw new Error("Expected an opaque practice or page background");
          });
          assert(
            contrast >= 4.5,
            `${scheme} practice text "${await text.textContent()}" has ${contrast.toFixed(2)}:1 contrast`,
          );
        }
      }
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
      assert.equal(await caption.locator(".typed:visible").count(), 0);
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
  "looks up words locally when YouTube provides a transcript without language metadata",
  { timeout: 20000 },
  async () => {
    await extension(async (context) => {
      const html = transcriptFixture.replace(
        "</body>",
        `<script>
          player.getPlayerResponse = () => ({ videoDetails: { videoId: videoId() } });
        </script></body>`,
      );
      const data = silentWav();
      await context.route(host + "/**", async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === "/watch")
          return route.fulfill({ contentType: "text/html", body: html });
        if (pathname === "/fixture.wav") return mediaResponse(route, data);
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(host + "/watch?v=" + first);
      const overlay = page.locator("youtube-dictation");
      const popup = await openToolbar(context);
      await popup.getByText("YouTube transcript", { exact: true }).waitFor();
      await move(page, 0.65);

      const primary = overlay.locator(".primary");
      assert.equal(await primary.getAttribute("lang"), "und");
      const card = overlay.getByRole("dialog");
      const hello = { name: "Hello", exact: true };
      await primary.getByRole("button", hello).click();
      await card.locator(".dictionary-senses li").first().waitFor();
      await card.getByRole("button", { name: "Close dictionary" }).click();

      await popup.getByRole("button", { name: "Typing Practice" }).click();
      const input = overlay.getByRole("textbox", { name: "Copy the caption" });
      await input.fill("hellx");
      const practiceWords = overlay.locator(".typing-display");
      await practiceWords.getByRole("button", hello).click();
      await card.locator(".dictionary-senses li").first().waitFor();
      assert.equal(await input.inputValue(), "hellx");
      await card.getByRole("button", { name: "Close dictionary" }).click();
      await practiceWords.getByRole("button", { name: "there" }).click();
      await card.getByRole("heading", { name: "there" }).waitFor();
    });
  },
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
          const word = overlay.locator(".typing-display .caption-word").first();
          const name = await word.getAttribute("aria-label");
          assert(name);
          await word.click();
          const dictionary = overlay.getByRole("dialog");
          await dictionary
            .getByRole("heading", { name, exact: true })
            .waitFor();
          assert.equal(
            await dictionary.locator(".dictionary-context").textContent(),
            await caption.textContent(),
          );
          await dictionary
            .getByRole("button", { name: "Close dictionary" })
            .click();
          await dictionary.waitFor({ state: "hidden" });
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
