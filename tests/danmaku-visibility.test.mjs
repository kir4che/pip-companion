import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(
  readFileSync(
    new URL("../src/content/danmaku/index.ts", import.meta.url),
    "utf8",
  ),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;

function createDanmaku(enabled = true) {
  let requestedKeys = [];
  const storageWrites = [];
  const controller = { checkAndBind() {}, destroy() {}, setSourceVideo() {} };
  const context = {
    PipCompanion: {
      danmakuSettings: { STORAGE_KEY: "danmakuStyle", normalize: () => ({}) },
      site: {
        isYouTubeHost: () => true,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
      },
      ContentBilibiliDanmaku: { create: () => controller },
      ContentDanmakuSources: { create: () => controller },
      ContentExtraBilibiliDanmaku: { create: () => controller },
      ContentYouTubeDanmaku: { create: () => controller },
    },
    chrome: {
      storage: {
        onChanged: { addListener() {} },
        local: {
          get(keys, callback) {
            requestedKeys = keys;
            callback({ danmakuEnabled: enabled, danmakuVisible: false });
          },
          set(value) {
            storageWrites.push(value);
          },
        },
      },
    },
    location: { hostname: "www.youtube.com" },
    state: { sourceVideo: null },
    window: { addEventListener() {} },
  };
  vm.runInNewContext(source, context);
  return {
    toggleDanmaku: context.toggleDanmaku,
    requestedKeys,
    storageWrites,
  };
}

test("danmaku visibility defaults on and ignores the old persisted value", () => {
  const { toggleDanmaku, requestedKeys, storageWrites } = createDanmaku();

  assert.equal(toggleDanmaku(), false);
  assert.equal(requestedKeys.includes("danmakuVisible"), false);
  assert.deepEqual(storageWrites, []);
});

test("media reset can restore visibility even when danmaku is disabled", () => {
  const { toggleDanmaku } = createDanmaku(false);

  toggleDanmaku(false);
  assert.equal(toggleDanmaku(true), true);
});

test("PiP active stops emitting to main renderer, clears residual main danmaku, and restores on close", () => {
  const createdRenderers = [];
  const pipelineDeps = {};
  const capture = (name) => (deps) => {
    pipelineDeps[name] = deps;
    return { checkAndBind() {}, destroy() {}, setSourceVideo() {} };
  };
  const mainDoc = {};
  const mainPlayer = { ownerDocument: mainDoc };
  mainDoc.querySelector = (sel) =>
    sel === "#movie_player" ? mainPlayer : null;
  const pipScreen = { ownerDocument: null };
  const pipDoc = {
    defaultView: null,
    querySelector: (sel) => (sel === ".screen" ? pipScreen : null),
  };
  pipScreen.ownerDocument = pipDoc;
  const pipWin = { closed: false, document: pipDoc };
  pipDoc.defaultView = pipWin;
  const video = {
    playbackRate: 1,
    paused: false,
    addEventListener() {},
  };

  const context = {
    AbortController,
    document: mainDoc,
    PipCompanion: {
      danmakuSettings: { STORAGE_KEY: "danmakuStyle", normalize: () => ({}) },
      site: {
        isYouTubeHost: () => true,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
      },
      ContentBilibiliDanmaku: { create: capture("bilibili") },
      ContentDanmakuSources: { create: capture("sources") },
      ContentExtraBilibiliDanmaku: { create: capture("extra") },
      ContentYouTubeDanmaku: { create: capture("youtube") },
      ContentDanmakuRenderer: {
        create(container, deps, options) {
          const overlay = {
            isConnected: true,
            hidden: !deps.isVisible(),
            ownerDocument: container.ownerDocument,
          };
          const handle = {
            container,
            overlay,
            isPip: Boolean(options?.isPip),
            emitted: [],
            clearCount: 0,
            destroyed: false,
            duration: 6.5,
            updateStyle() {},
            updateVisibility() {
              overlay.hidden = !deps.isVisible();
            },
            setPaused() {},
            setPlaybackRate() {},
            clear() {
              this.clearCount++;
            },
            emit(data, emitOptions) {
              this.emitted.push({ data, options: emitOptions });
            },
            destroy() {
              this.destroyed = true;
              overlay.isConnected = false;
            },
          };
          createdRenderers.push(handle);
          return handle;
        },
      },
    },
    chrome: {
      storage: {
        onChanged: { addListener() {} },
        local: {
          get(_keys, callback) {
            callback({ danmakuEnabled: true });
          },
          set() {},
        },
      },
    },
    location: { hostname: "www.youtube.com" },
    state: { sourceVideo: video, pipWindow: null },
    window: { addEventListener() {} },
  };
  vm.runInNewContext(source, context);

  // 1. PiP 開啟前：發送到原頁 main renderer
  context.broadcastDanmaku({ text: "before-pip" });
  const mainRenderer = createdRenderers.find((r) => !r.isPip);
  assert.ok(mainRenderer, "main renderer should be created before PiP opens");
  assert.equal(mainRenderer.emitted.length, 1);
  assert.equal(mainRenderer.overlay.hidden, false);
  assert.equal(pipelineDeps.bilibili.getRenderer(), null);

  // 2. 開啟 PiP：清除原頁殘留彈幕並隱藏原頁 overlay，後續所有來源只送 PiP renderer
  context.state.pipWindow = pipWin;
  context.initDanmakuInPip(pipWin, video);
  const pipRenderer = createdRenderers.find((r) => r.isPip);
  assert.ok(pipRenderer, "PiP renderer should be created");
  assert.equal(
    mainRenderer.clearCount,
    1,
    "opening PiP must clear residual animations on main renderer",
  );
  assert.equal(
    mainRenderer.overlay.hidden,
    true,
    "opening PiP must hide main renderer overlay",
  );
  assert.equal(pipelineDeps.bilibili.getRenderer(), pipRenderer);
  assert.equal(
    pipelineDeps.youtube.ensureMainRenderer(),
    null,
    "YouTube replay seek must not reactivate main renderer while PiP is active",
  );

  pipelineDeps.youtube.broadcast({ text: "yt-replay" }, { elapsed: 0.2 });
  pipelineDeps.sources.broadcast({ text: "site-danmaku" });
  pipelineDeps.extra.broadcast({ text: "bahamut-extra" });

  assert.equal(
    mainRenderer.emitted.length,
    1,
    "main renderer must not receive emits while PiP is active",
  );
  assert.deepEqual(
    pipRenderer.emitted.map((entry) => entry.data.text),
    ["yt-replay", "site-danmaku", "bahamut-extra"],
  );

  // 3. 關閉 PiP：銷毀 PiP renderer 並自動恢復原頁渲染
  context.state.pipWindow = null;
  context.destroyDanmakuInPip();
  assert.equal(pipRenderer.destroyed, true);
  assert.equal(pipelineDeps.bilibili.getRenderer(), null);
  assert.equal(
    mainRenderer.overlay.hidden,
    false,
    "closing PiP must restore main renderer visibility",
  );

  context.broadcastDanmaku({ text: "after-pip-close" });
  assert.equal(mainRenderer.emitted.length, 2);
  assert.equal(mainRenderer.emitted[1].data.text, "after-pip-close");
  assert.equal(pipRenderer.emitted.length, 3);
});

test("Douyin live only renders danmaku inside PiP and disconnects observer when PiP closes", () => {
  const createdRenderers = [];
  const sourceVisibleHistory = [];
  let sourcesDeps = null;
  const noop = () => ({ checkAndBind() {}, destroy() {}, setSourceVideo() {} });
  const mainDoc = { querySelector: () => null };
  const pipScreen = { ownerDocument: null };
  const pipDoc = {
    defaultView: null,
    querySelector: (sel) => (sel === ".screen" ? pipScreen : null),
  };
  pipScreen.ownerDocument = pipDoc;
  const pipWin = { closed: false, document: pipDoc };
  pipDoc.defaultView = pipWin;
  const video = {
    playbackRate: 1,
    paused: false,
    ownerDocument: mainDoc,
    parentElement: { ownerDocument: mainDoc },
    closest: () => null,
    addEventListener() {},
  };

  const context = {
    AbortController,
    document: mainDoc,
    PipCompanion: {
      danmakuSettings: { STORAGE_KEY: "danmakuStyle", normalize: () => ({}) },
      site: {
        isYouTubeHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => true,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
      },
      ContentVideo: { findVideo: () => video },
      ContentBilibiliDanmaku: { create: noop },
      ContentDanmakuSources: {
        create(deps) {
          sourcesDeps = deps;
          return {
            checkAndBind() {
              sourceVisibleHistory.push(deps.isVisible());
            },
            destroy() {},
          };
        },
      },
      ContentExtraBilibiliDanmaku: { create: noop },
      ContentYouTubeDanmaku: { create: noop },
      ContentDanmakuRenderer: {
        create(container, deps, options) {
          const overlay = {
            isConnected: true,
            hidden: !deps.isVisible(),
            ownerDocument: container.ownerDocument,
          };
          const handle = {
            container,
            overlay,
            isPip: Boolean(options?.isPip),
            emitted: [],
            updateStyle() {},
            updateVisibility() {
              overlay.hidden = !deps.isVisible();
            },
            setPaused() {},
            setPlaybackRate() {},
            clear() {},
            emit(data, emitOptions) {
              this.emitted.push({ data, options: emitOptions });
            },
            destroy() {
              overlay.isConnected = false;
            },
          };
          createdRenderers.push(handle);
          return handle;
        },
      },
    },
    chrome: {
      storage: {
        onChanged: { addListener() {} },
        local: {
          get(_keys, callback) {
            callback({ danmakuEnabled: true });
          },
          set() {},
        },
      },
    },
    location: { hostname: "live.douyin.com" },
    state: { sourceVideo: video, pipWindow: null },
    window: { addEventListener() {} },
  };
  vm.runInNewContext(source, context);

  // 未開 PiP 時不建立 main renderer，且 sources 不應處於 visible 狀態
  context.broadcastDanmaku({ text: "before-pip" });
  assert.equal(createdRenderers.length, 0);
  assert.equal(sourcesDeps.isVisible(), false);
  assert.equal(sourceVisibleHistory.at(-1), false);

  // 開啟 PiP：sources 變為 visible 並綁定，彈幕送進 PiP renderer
  context.state.pipWindow = pipWin;
  context.initDanmakuInPip(pipWin, video);
  const pipRenderer = createdRenderers.find((r) => r.isPip);
  assert.ok(pipRenderer);
  assert.equal(sourcesDeps.isVisible(), true);
  assert.equal(sourceVisibleHistory.at(-1), true);

  sourcesDeps.broadcast({ text: "天霸加油" });
  assert.deepEqual(
    pipRenderer.emitted.map((e) => e.data.text),
    ["天霸加油"],
  );

  // 關閉 PiP：sources 重新檢查並回到不可見狀態，不再建立 main renderer
  context.state.pipWindow = null;
  context.destroyDanmakuInPip();
  assert.equal(sourcesDeps.isVisible(), false);
  assert.equal(sourceVisibleHistory.at(-1), false);
  context.broadcastDanmaku({ text: "after-pip" });
  assert.equal(
    createdRenderers.filter((r) => !r.isPip).length,
    0,
    "Douyin live must not render duplicate danmaku onto native player",
  );
});
