import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function transpile(relPath) {
  return ts.transpileModule(
    readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
}

const siteUtilsSource = transpile("src/shared/site-utils.ts");
const videoSourceCode = transpile("src/content/video-source.ts");
const playbackCode = transpile("src/content/pip/playback.ts");
const contentIndexCode = transpile("src/content/index.ts");

function makeVideo({
  width = 1920,
  height = 1080,
  paused = false,
  ended = false,
  readyState = 4,
  currentTime = 5,
  duration = Infinity,
} = {}) {
  return {
    nodeType: 1,
    isConnected: true,
    videoWidth: width,
    videoHeight: height,
    paused,
    ended,
    readyState,
    currentTime,
    duration,
    currentSrc: "blob:https://live.douyin.com/stream",
    src: "",
    srcObject: null,
    parentElement: null,
    matches: () => false,
    querySelector: () => null,
    getBoundingClientRect: () => ({ width, height }),
    getRootNode: () => ({ nodeType: 9 }),
  };
}

test("isDouyinLiveHost 僅匹配 live.douyin.com", () => {
  const ctx = { PipCompanion: {} };
  vm.runInNewContext(siteUtilsSource, ctx);
  const { isDouyinLiveHost } = ctx.PipCompanion.site;

  assert.equal(isDouyinLiveHost("live.douyin.com"), true);
  assert.equal(isDouyinLiveHost("www.douyin.com"), false);
  assert.equal(isDouyinLiveHost("douyin.com"), false);
  assert.equal(isDouyinLiveHost("evil-live.douyin.com"), false);
});

test("ContentVideo.findVideo 在抖音直播優先鎖定主播放器、優先直播串流，且移入 PiP 後不誤抓外部禮物特效", () => {
  const liveVideo = makeVideo({
    width: 1280,
    height: 720,
    duration: Infinity,
  });
  const inPlayerEffectVideo = makeVideo({
    width: 1920,
    height: 1080,
    duration: 4.5,
  });
  const externalGiftVideo = makeVideo({
    width: 1080,
    height: 1920,
    duration: 5,
  });

  let playerVideos = [inPlayerEffectVideo, liveVideo];
  let hasPlayerContainer = true;

  const ctx = {
    PipCompanion: {
      site: { isDouyinLiveHost: (host) => host === "live.douyin.com" },
    },
    location: { hostname: "live.douyin.com" },
    state: { deepVideoCache: null, lastDeepScan: 0 },
    window: {},
    document: {
      querySelector: (selector) =>
        hasPlayerContainer && selector.includes(".douyin-player") ? {} : null,
      querySelectorAll: (selector) => {
        if (selector === ".douyin-player video") return playerVideos;
        if (selector === "video") return [externalGiftVideo, ...playerVideos];
        return [];
      },
    },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(videoSourceCode, ctx);

  // 1. 同容器有較大面積的有限長度禮物特效時，仍優先選取 Infinity duration 的直播主串流
  assert.equal(ctx.PipCompanion.ContentVideo.findVideo(false), liveVideo);

  // 2. 主影片已搬移至 PiP（播放器容器仍在頁面上但內無 <video>），不得退回撿外部禮物特效影片
  playerVideos = [];
  assert.equal(ctx.PipCompanion.ContentVideo.findVideo(false), null);

  // 3. 若主播放器容器不存在（例如改版），仍可正常退回掃描全頁影片
  hasPlayerContainer = false;
  assert.equal(
    ctx.PipCompanion.ContentVideo.findVideo(false),
    externalGiftVideo,
  );
});

test("ContentPlayback.isLiveStream 對 live.douyin.com 永遠回傳 true", () => {
  const ctx = {
    location: { hostname: "live.douyin.com", pathname: "/157420393322" },
    document: {
      documentElement: { dataset: {} },
      querySelector: () => null,
    },
    window: {},
    state: {},
    PipCompanion: {
      util: { getMessage: (k) => k },
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isDouyinLiveHost: (h) => h === "live.douyin.com",
      },
      PipAudio: { getVolumePercent: () => 100, maxVolume: () => 300 },
      ContentPlaylist: { getNextItemState: () => "unknown" },
    },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(playbackCode, ctx);

  const unloadedVideo = makeVideo({ readyState: 0, duration: NaN });
  assert.equal(
    ctx.PipCompanion.ContentPlayback.isLiveStream(unloadedVideo),
    true,
  );
});

test("onPageKeyDown 在抖音原頁未開 PiP 時不攔截彈幕快捷鍵，開 PiP 時才攔截切換", () => {
  let pipOpen = false;
  let toggled = 0;
  let keydownHandler = null;

  const ctx = {
    location: {
      hostname: "live.douyin.com",
      pathname: "/157420393322",
      href: "https://live.douyin.com/157420393322",
    },
    document: {
      hidden: false,
      body: { classList: { contains: () => false } },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener(type, fn) {
        if (type === "keydown") keydownHandler = fn;
      },
    },
    window: {
      addEventListener(type, fn) {
        if (type === "keydown") keydownHandler = fn;
      },
      setTimeout: () => 1,
      clearTimeout() {},
    },
    chrome: {
      storage: {
        onChanged: { addListener() {} },
        local: { get: async () => ({}) },
      },
      runtime: { sendMessage: async () => ({}) },
    },
    state: {
      shortcuts: {
        launchShortcut: { code: "KeyP", alt: true },
        commentsShortcut: { code: "KeyC" },
        danmakuShortcut: { code: "KeyD" },
        screenshotShortcut: { code: "KeyS", alt: true },
      },
      danmakuEnabled: true,
      commentsEnabled: true,
      screenshotEnabled: true,
      sourceVideo: makeVideo(),
      pipSession: { phase: "closed" },
      pipWindow: null,
      pipUi: null,
    },
    contentSiteUtils: {
      isBilibiliLiveHost: () => false,
    },
    IS_YOUTUBE: false,
    IS_BILIBILI: false,
    IS_TWITCH: false,
    IS_BAHAMUT: false,
    IS_HUYA: false,
    IS_DOUYIN_LIVE: true,
    SHORTCUT_KEYS: [],
    SHORTCUT_DEFAULTS: {},
    DEFAULT_SEEK_SECONDS: 5,
    FLOATING_COMMENTS_BODY_CLASS: "yt-floating-comments-open",
    subtitleSettings: {
      STORAGE_KEY: "subtitleStyle",
      SECONDARY_STORAGE_KEY: "secondarySubtitleStyle",
      LAYOUT_STORAGE_KEY: "subtitleLayout",
      DEFAULTS: {},
      SECONDARY_DEFAULTS: {},
      LAYOUT_DEFAULTS: {},
      normalize: (v) => v ?? {},
      normalizeLayout: (v) => v ?? {},
    },
    videoAdjustmentSettings: {
      STORAGE_KEY: "videoAdjustment",
      ENABLED_STORAGE_KEY: "videoAdjustmentEnabled",
      DEFAULTS: {},
      ENABLED_DEFAULT: false,
      normalize: (v) => v ?? {},
    },
    subtitleTranslationSettings: {
      CONFIG_KEY: "subtitleTranslationConfig",
      PREFERENCES_KEY: "subtitleTranslationPreferences",
      DEFAULT_PREFERENCES: {},
      normalizePreferences: (v) => v ?? {},
    },
    normalizeShortcut: (v) => v,
    normalizeSeekSeconds: () => 5,
    matchesShortcut: (e, shortcut) => e.code === shortcut.code && !shortcut.alt,
    isEditableTarget: () => false,
    isDanmakuEnabled: () => true,
    toggleDanmaku: () => true,
    checkAndBindSiteDanmaku: () => {},
    checkAndBindExtraBilibiliDanmaku: () => {},
    URL,
    WeakSet,
    PipCompanion: {
      runtimeMessages: { addListener() {} },
      util: { setLanguagePreference() {}, isExtensionMessage: () => false },
      site: { isDouyinLiveHost: () => true },
      ContentPipLifecycle: {
        isPipOpen: () => pipOpen,
        getActivePipSource: () => null,
        bindSourceVideo() {},
        closePiP: async () => {},
      },
      ContentPlayback: {
        toggleDanmakuFromShortcut() {
          toggled++;
        },
        updatePlaybackUi() {},
      },
      ContentVideo: { findVideo: () => null, isPreviewVideo: () => false },
      ContentSubtitles: {
        renderSubtitle() {},
        onTranslationPreferencesChanged() {},
        setNativeSubtitleVideo() {},
      },
      ContentStoryboard: { preload() {} },
      ContentScreenshot: { savePipScreenshot() {} },
    },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(contentIndexCode, ctx);

  assert.ok(keydownHandler, "應註冊 keydown 監聽器");

  const makeKeyEvent = () => {
    const ev = {
      code: "KeyD",
      repeat: false,
      isComposing: false,
      keyCode: 68,
      prevented: false,
      stopped: false,
      preventDefault() {
        this.prevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
    };
    return ev;
  };

  // 未開 PiP：不攔截、不切換
  const beforeEvent = makeKeyEvent();
  keydownHandler(beforeEvent);
  assert.equal(beforeEvent.prevented, false);
  assert.equal(beforeEvent.stopped, false);
  assert.equal(toggled, 0);

  // 已開 PiP：攔截並切換
  pipOpen = true;
  const duringEvent = makeKeyEvent();
  keydownHandler(duringEvent);
  assert.equal(duringEvent.prevented, true);
  assert.equal(duringEvent.stopped, true);
  assert.equal(toggled, 1);
});
