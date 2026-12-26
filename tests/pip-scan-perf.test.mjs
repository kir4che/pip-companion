import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function transpile(path) {
  return ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
}

function createIndexHarness() {
  const timers = new Map();
  let nextTimerId = 0;
  const docListeners = new Map();
  const winListeners = new Map();
  let pipOpen = true;
  let stalled = false;
  let subtitleRefreshCalls = 0;
  let recoverStallCalls = 0;
  let findVideoCalls = 0;
  let updatePlaybackCalls = 0;

  const doc = {
    hidden: false,
    body: { classList: { contains: () => false } },
    documentElement: {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, listener) {
      const list = docListeners.get(type) ?? [];
      list.push(listener);
      docListeners.set(type, list);
    },
  };
  const parent = {
    isConnected: true,
    contains: (node) => node === video,
    querySelectorAll: () => [video],
  };
  const video = {
    isConnected: true,
    ownerDocument: doc,
    parentElement: { matches: () => false, parentElement: doc.body },
    videoWidth: 1920,
    videoHeight: 1080,
    paused: false,
    ended: false,
    readyState: 4,
    currentSrc: "https://www.youtube.com/watch?v=first111111",
    src: "",
    matches: () => false,
  };
  const pipWindow = { closed: false };
  const pipUi = {
    video,
    setThumbnailPreviewEnabled() {},
    setVideoEnhancementEnabled() {},
    setVideoAdjustment() {},
    setDanmakuEnabled() {},
    refreshShortcuts() {},
    refreshLocale() {},
    refreshSubtitleTranslationPreferences() {},
    refreshSubtitleTranslationServices() {},
    refreshSubtitleTranslationLanguages() {},
  };
  const perfCounters = {
    scans: 0,
    stallChecks: 0,
    subtitleRefreshes: 0,
    subtitleClockTicks: 0,
    danmakuRenders: 0,
    danmakuWidthCacheHits: 0,
    danmakuWidthDomMeasures: 0,
    playbackUiUpdates: 0,
    playbackUiDomWrites: 0,
  };

  const state = {
    shortcuts: {},
    commentsEnabled: true,
    screenshotEnabled: true,
    danmakuEnabled: true,
    danmakuJumpEnabled: false,
    thumbnailPreviewEnabled: false,
    videoEnhancementEnabled: false,
    videoAdjustment: { rotate: 0, vertical: 0, horizontal: 0, scale: 100 },
    videoAdjustmentEnabled: false,
    followPlaybackPip: true,
    pauseOnPipClose: true,
    seekSeconds: 5,
    sourceVideo: video,
    sourceAbort: null,
    videoStash: { parent },
    pipSession: { phase: "active", window: pipWindow, ui: pipUi },
    get pipWindow() {
      return this.pipSession.phase === "active" ? this.pipSession.window : null;
    },
    get pipUi() {
      return this.pipSession.phase === "active" ? this.pipSession.ui : null;
    },
    globalPipOpen: true,
    globalPipSourcePlaying: true,
    pipHandoffPending: false,
    subtitleStyle: {},
    secondarySubtitleStyle: {},
    subtitleLayout: {},
    subtitleTranslationPreferences: {},
    nextVideoRequested: false,
    nextPlaybackState: null,
    nextVideoSourceKey: "",
    scanTimer: 0,
    stallTimer: 0,
  };

  const win = {
    setTimeout(cb, delay) {
      const id = ++nextTimerId;
      timers.set(id, { cb, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    addEventListener(type, listener) {
      const list = winListeners.get(type) ?? [];
      list.push(listener);
      winListeners.set(type, list);
    },
  };

  const location = {
    href: "https://www.youtube.com/watch?v=first111111",
    hostname: "www.youtube.com",
    origin: "https://www.youtube.com",
    pathname: "/watch",
  };

  const context = {
    URL,
    HTMLVideoElement: class {},
    Element: class {},
    location,
    document: doc,
    window: win,
    state,
    contentSiteUtils: {
      isBilibiliLiveHost: () => false,
    },
    IS_YOUTUBE: true,
    IS_BILIBILI: false,
    IS_TWITCH: false,
    IS_BAHAMUT: false,
    IS_HUYA: false,
    IS_DOUYIN_LIVE: false,
    SHORTCUT_KEYS: [],
    SHORTCUT_DEFAULTS: {},
    DEFAULT_SEEK_SECONDS: 5,
    FLOATING_COMMENTS_BODY_CLASS: "yt-floating-comments-open",
    normalizeShortcut: (v) => v,
    normalizeSeekSeconds: () => 5,
    matchesShortcut: () => false,
    isEditableTarget: () => false,
    isDanmakuEnabled: () => true,
    toggleDanmaku() {},
    ensureFloatingCommentsButton() {},
    ensureFloatingCommentsCloseButton() {},
    getFloatingCommentsRoot: () => null,
    toggleFloatingComments() {},
    updateFloatingCommentsDimensions() {},
    checkAndBindDanmakuChat() {},
    checkAndBindSiteDanmaku() {},
    checkAndBindBilibiliDanmaku() {},
    checkAndBindExtraBilibiliDanmaku() {},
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
      ENABLED_DEFAULT: false,
      DEFAULTS: { rotate: 0, vertical: 0, horizontal: 0, scale: 100 },
      normalize: (v) => v,
    },
    subtitleTranslationSettings: {
      CONFIG_KEY: "subtitleTranslationConfig",
      PREFERENCES_KEY: "subtitleTranslationPreferences",
      DEFAULT_PREFERENCES: {},
      normalizePreferences: (v) => v ?? {},
    },
    chrome: {
      storage: {
        onChanged: { addListener() {} },
        local: { get: async () => ({}) },
      },
      runtime: {
        sendMessage: async () => ({ pipOpen: true, sourcePlaying: true }),
      },
    },
    PipCompanion: {
      perfCounters,
      runtimeMessages: { addListener() {} },
      site: {
        parseYouTubeVideoId: (href) => new URL(href).searchParams.get("v"),
      },
      util: {
        setLanguagePreference() {},
        isExtensionMessage: () => false,
        getMessage: (k) => k,
      },
      ContentScreenshot: {
        ensureScreenshotButton() {},
        savePipScreenshot() {},
      },
      ContentStoryboard: { preload() {} },
      ContentFeedback: { showPageToast() {} },
      ContentVideo: {
        findVideo() {
          findVideoCalls++;
          return video;
        },
        isPreviewVideo: () => false,
      },
      ContentPipLifecycle: {
        getActivePipSource: () => null,
        isPipOpen: () => pipOpen,
        isPipPlaying: () => !video.paused,
        isPipVideoStalled: () => stalled,
        recoverStalledPipVideo() {
          recoverStallCalls++;
          return true;
        },
        bindSourceVideo(nextVideo) {
          state.sourceVideo = nextVideo;
        },
        closePiP: async () => {
          pipOpen = false;
        },
        openPiP: async () => ({ ok: true }),
      },
      ContentSubtitles: {
        refreshSubtitle() {
          subtitleRefreshCalls++;
          perfCounters.subtitleRefreshes++;
        },
        renderSubtitle() {},
        setNativeSubtitleVideo() {},
        onTranslationConfigChanged() {},
        onTranslationPreferencesChanged() {},
      },
      ContentPlayback: {
        updatePlaybackUi() {
          updatePlaybackCalls++;
        },
        applyPendingNextPlaybackState() {},
        toggleDanmakuFromShortcut() {},
      },
    },
  };
  context.globalThis = context;
  vm.runInNewContext(transpile("../src/content/index.ts"), context);

  return {
    timers,
    doc,
    location,
    state,
    video,
    perfCounters,
    docListeners,
    winListeners,
    setStalled: (value) => {
      stalled = value;
    },
    getCounts: () => ({
      scans: perfCounters.scans,
      stallChecks: perfCounters.stallChecks,
      subtitleRefreshCalls,
      recoverStallCalls,
      findVideoCalls,
      updatePlaybackCalls,
    }),
  };
}

test("scan loop does not trigger refreshSubtitle until media or navigation actually changes", () => {
  const harness = createIndexHarness();
  const initial = harness.getCounts();
  assert.equal(initial.scans, 1);
  assert.equal(initial.subtitleRefreshCalls, 0);

  // 模擬背景掃描連續執行三次：來源未變時不得呼叫 refreshSubtitle
  for (let i = 0; i < 3; i++) {
    const scanEntry = harness.timers.get(harness.state.scanTimer);
    assert.ok(scanEntry);
    assert.equal(scanEntry.delay, 750);
    scanEntry.cb();
  }
  assert.equal(harness.getCounts().scans, 4);
  assert.equal(
    harness.getCounts().subtitleRefreshCalls,
    0,
    "periodic scanPage() must not run full refreshSubtitle()",
  );

  // YouTube 換片事件觸發時才刷新字幕
  harness.location.href = "https://www.youtube.com/watch?v=second22222";
  for (const listener of harness.winListeners.get("yt-navigate-finish") ?? [])
    listener();
  assert.ok(harness.getCounts().subtitleRefreshCalls >= 1);
});

test("hidden tab lowers full scan frequency, scans immediately on visibility restore, and keeps stall recovery timely", () => {
  const harness = createIndexHarness();
  assert.equal(harness.timers.get(harness.state.scanTimer)?.delay, 750);
  assert.equal(harness.timers.get(harness.state.stallTimer)?.delay, 750);

  // 切到背景隱藏分頁：完整掃描降頻至 5000ms，但停格檢查維持 750ms
  harness.doc.hidden = true;
  for (const listener of harness.docListeners.get("visibilitychange") ?? [])
    listener();

  assert.equal(
    harness.timers.get(harness.state.scanTimer)?.delay,
    5000,
    "hidden tab with PiP open must throttle full DOM scan to 5000ms",
  );
  assert.equal(
    harness.timers.get(harness.state.stallTimer)?.delay,
    750,
    "stall recovery timer must stay timely at 750ms even while tab is hidden",
  );

  // 隱藏分頁期間發生停格：750ms 停格計時器直接觸發恢復，且不做全頁 findVideo 掃描
  const beforeStall = harness.getCounts();
  harness.setStalled(true);
  harness.timers.get(harness.state.stallTimer).cb();
  const afterStall = harness.getCounts();
  assert.equal(afterStall.recoverStallCalls, beforeStall.recoverStallCalls + 1);
  assert.equal(
    afterStall.scans,
    beforeStall.scans,
    "pure stall recovery must not run a full page scan",
  );

  // 隱藏分頁期間若來源影片被網站移除（如自動換集），停格計時器立即觸發 scanPage 找新來源
  harness.setStalled(false);
  harness.video.isConnected = false;
  harness.timers.get(harness.state.stallTimer).cb();
  assert.equal(harness.getCounts().scans, afterStall.scans + 1);
  harness.video.isConnected = true;

  // 回到前景分頁：立即掃描一次並恢復 750ms 掃描週期
  const beforeVisible = harness.getCounts().scans;
  harness.doc.hidden = false;
  for (const listener of harness.docListeners.get("visibilitychange") ?? [])
    listener();
  assert.equal(
    harness.getCounts().scans,
    beforeVisible + 1,
    "becoming visible must immediately run scanPage()",
  );
  assert.equal(harness.timers.get(harness.state.scanTimer)?.delay, 750);
});

test("updatePlaybackUi diffs DOM writes and caches playlist checks when playback state is unchanged", () => {
  const perfCounters = {
    scans: 0,
    stallChecks: 0,
    subtitleRefreshes: 0,
    subtitleClockTicks: 0,
    danmakuRenders: 0,
    danmakuWidthCacheHits: 0,
    danmakuWidthDomMeasures: 0,
    playbackUiUpdates: 0,
    playbackUiDomWrites: 0,
  };
  let playlistChecks = 0;
  let now = 1000;
  const makeControl = () => {
    const attrs = new Map();
    return {
      textContent: "",
      value: "",
      max: "",
      size: 0,
      hidden: false,
      disabled: false,
      style: { width: "" },
      ownerDocument: { activeElement: null },
      setAttribute(k, v) {
        attrs.set(k, v);
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
    };
  };
  const pipUi = {
    playButton: makeControl(),
    speedButton: makeControl(),
    speedSlider: makeControl(),
    speedControl: makeControl(),
    volumeButton: makeControl(),
    volumePath: makeControl(),
    volumeSlider: makeControl(),
    volumeValue: makeControl(),
    timeCurrent: makeControl(),
    timeDuration: makeControl(),
    miniProgressFill: makeControl(),
    miniProgress: makeControl(),
    progress: makeControl(),
    nextButton: makeControl(),
    playlistButton: makeControl(),
    playlistPanel: makeControl(),
  };
  const video = {
    paused: false,
    ended: false,
    readyState: 4,
    duration: 200,
    currentTime: 50,
    playbackRate: 1,
    volume: 0.8,
    muted: false,
  };
  const context = {
    Date: { now: () => now },
    location: {
      hostname: "www.hahow.in",
      href: "https://hahow.in/courses/1/lectures/1",
    },
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    window: {
      clearInterval() {},
      clearTimeout() {},
      setTimeout: () => 1,
    },
    state: {
      sourceVideo: video,
      pipUi,
      nextControlCacheAt: 0,
      nextControlCache: null,
    },
    PipCompanion: {
      perfCounters,
      util: {
        getMessage: (key, arg) => (arg ? `${key}:${arg}` : key),
        formatTime: (sec) => {
          const s = Math.floor(sec);
          return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
        },
      },
      icons: {
        VOLUME_PATH: "vol",
        VOLUME_MUTED_PATH: "mute",
      },
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isDouyinLiveHost: () => false,
      },
      PipAudio: {
        getVolumePercent: (v) => v.volume * 100,
        maxVolume: () => 300,
      },
      ContentPlaylist: {
        getNextItemState() {
          playlistChecks++;
          return "unavailable";
        },
        hasPlaylist() {
          playlistChecks++;
          return false;
        },
        getPlaylist: () => null,
        selectPlaylistItem() {},
      },
    },
  };
  context.globalThis = context;
  vm.runInNewContext(transpile("../src/content/pip/playback.ts"), context);

  const playback = context.PipCompanion.ContentPlayback;
  playback.updatePlaybackUi();
  const firstWrites = perfCounters.playbackUiDomWrites;
  assert.ok(firstWrites > 0);
  assert.equal(playlistChecks, 2);

  // 狀態未變時重複呼叫（例如暫停中或同秒內多次同步）：0 次 DOM 寫入、命中播放清單快取
  playback.updatePlaybackUi();
  playback.updatePlaybackUi();
  assert.equal(
    perfCounters.playbackUiDomWrites,
    firstWrites,
    "unchanged playback state must perform zero DOM writes",
  );
  assert.equal(
    playlistChecks,
    2,
    "playlist DOM queries must be cached within NEXT_CONTROL_CACHE_MS",
  );

  // 時間推進到下一秒：只更新時間與進度相關欄位，不重寫音量／速度／播放按鈕
  video.currentTime = 52;
  playback.updatePlaybackUi();
  const deltaWrites = perfCounters.playbackUiDomWrites - firstWrites;
  assert.ok(deltaWrites >= 3 && deltaWrites <= 5);
  assert.equal(pipUi.timeCurrent.value, "0:52");
});
