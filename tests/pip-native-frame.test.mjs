import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

for (const pauseOnPipClose of [true, false]) {
  test(`embedded videos respect pause on PiP close (${pauseOnPipClose}) without moving the player`, async () => {
    const messages = [];
    const handlers = new Map();
    const parent = {};
    const iframeDocument = {
      pictureInPictureElement: null,
      async exitPictureInPicture() {
        this.pictureInPictureElement = null;
        for (const handler of handlers.get("leavepictureinpicture") ?? [])
          handler();
      },
    };
    const video = {
      ownerDocument: iframeDocument,
      parentNode: parent,
      paused: false,
      pause() {
        this.paused = true;
      },
      addEventListener(type, handler) {
        const listeners = handlers.get(type) ?? [];
        listeners.push(handler);
        handlers.set(type, listeners);
      },
      removeEventListener(type, handler) {
        handlers.set(
          type,
          (handlers.get(type) ?? []).filter((listener) => listener !== handler),
        );
      },
      async requestPictureInPicture() {
        iframeDocument.pictureInPictureElement = this;
      },
    };
    const state = {
      pauseOnPipClose,
      pipSession: { phase: "closed" },
      sourceVideo: video,
      videoStash: null,
      subtitlessOn: false,
      get pipWindow() {
        return null;
      },
      get pipUi() {
        return null;
      },
    };
    const context = {
      state,
      document: {},
      location: { hostname: "example.test" },
      DOMException,
      window: { clearTimeout() {}, clearInterval() {} },
      chrome: {
        runtime: {
          id: "test-extension",
          sendMessage(msg) {
            messages.push(msg);
            return Promise.resolve({ ok: false });
          },
        },
      },
      PipCompanion: {
        util: { getMessage: (key) => key },
        site: {
          isBilibiliHost: () => false,
          isBilibiliLiveHost: () => false,
        },
        ContentPlayback: { cancelNextVideoRequest() {} },
        ContentVideo: {
          getDocumentPip() {
            assert.fail("embedded videos must not open a document PiP window");
          },
        },
      },
    };
    const source = readFileSync(
      new URL("../src/content/pip/lifecycle.ts", import.meta.url),
      "utf8",
    );
    vm.runInNewContext(
      ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
      }).outputText,
      context,
    );

    const lifecycle = context.PipCompanion.ContentPipLifecycle;
    assert.equal((await lifecycle.openPiP()).ok, true);
    assert.equal(iframeDocument.pictureInPictureElement, video);
    assert.equal(video.parentNode, parent);
    assert.equal(lifecycle.isPipOpen(), true);
    assert.equal(
      messages.some((msg) => msg.type === "PIP_STATE_CHANGED" && msg.pipOpen),
      true,
    );

    await lifecycle.closePiP(true);
    assert.equal(iframeDocument.pictureInPictureElement, null);
    assert.equal(video.parentNode, parent);
    assert.equal(lifecycle.isPipOpen(), false);
    assert.equal(video.paused, pauseOnPipClose);
    assert.equal(
      messages.some((msg) => msg.type === "PIP_STATE_CHANGED" && !msg.pipOpen),
      true,
    );

    video.paused = false;
    assert.equal((await lifecycle.openPiP()).ok, true);
    await iframeDocument.exitPictureInPicture();
    assert.equal(video.paused, pauseOnPipClose);
    assert.equal(lifecycle.isPipOpen(), false);

    video.paused = false;
    assert.equal((await lifecycle.openPiP()).ok, true);
    const replacement = {
      ownerDocument: iframeDocument,
      parentNode: parent,
      paused: false,
      pause() {
        this.paused = true;
      },
      addEventListener(type, handler) {
        const listeners = handlers.get(type) ?? [];
        listeners.push(handler);
        handlers.set(type, listeners);
      },
      removeEventListener(type, handler) {
        handlers.set(
          type,
          (handlers.get(type) ?? []).filter((listener) => listener !== handler),
        );
      },
      async requestPictureInPicture() {
        iframeDocument.pictureInPictureElement = this;
      },
    };
    await lifecycle.handoffNativePipVideo(replacement);
    assert.equal(iframeDocument.pictureInPictureElement, replacement);
    assert.equal(lifecycle.getActivePipSource().video, replacement);
    assert.equal(video.paused, false);
    await lifecycle.closePiP(true);
    assert.equal(replacement.paused, pauseOnPipClose);

    let resolvePiPRequest;
    video.requestPictureInPicture = () =>
      new Promise((resolve) => {
        resolvePiPRequest = () => {
          iframeDocument.pictureInPictureElement = video;
          resolve();
        };
      });

    const opening = lifecycle.openPiP();
    const closing = lifecycle.closePiP(true);
    resolvePiPRequest();
    await Promise.all([opening, closing]);

    assert.equal(iframeDocument.pictureInPictureElement, null);
    assert.equal(lifecycle.isPipOpen(), false);
  });
}

test("Bilibili video in the page moves into the PiP window instead of being mirrored", () => {
  let appendedVideo;
  const pageDocument = {
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  };
  const video = {
    ownerDocument: pageDocument,
    parentNode: { isConnected: true, insertBefore() {} },
    nextSibling: null,
    paused: true,
    controls: true,
    style: { cssText: "" },
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    captureStream: () => assert.fail("page video must not be captured"),
  };
  const ui = {
    video,
    setVideo(next) {
      this.video = next;
    },
    screen: { append: (next) => (appendedVideo = next) },
  };
  const context = {
    state: { sourceVideo: video, videoStash: null, pipUi: ui },
    document: pageDocument,
    location: { hostname: "www.bilibili.com" },
    getComputedStyle: () => ({ display: "block" }),
    window: {},
    chrome: {
      runtime: { id: "test", sendMessage: () => Promise.resolve({}) },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      site: {
        isBilibiliHost: () => true,
        isBilibiliLiveHost: () => false,
        isHahowHost: () => false,
      },
      ContentSubtitles: { prepareNativeSubtitles() {} },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  ).replace(
    "  return {\n    bindSourceVideo,",
    "  globalThis.remountSourceVideoForTest = remountSourceVideo;\n  return {\n    bindSourceVideo,",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  );

  assert.equal(context.remountSourceVideoForTest(), true);
  assert.equal(appendedVideo, video);
  assert.equal(ui.video, video);
});

test("Bilibili iframe video stays in place and is mirrored from its stream", async () => {
  let pipVideo;
  let appendedVideo;
  let streamStopped = false;
  let sourcePlayCalls = 0;
  let sourcePauseCalls = 0;
  let pipPlayCalls = 0;
  let pipPauseCalls = 0;
  let now = 0;
  let pipAudioStartCalls = 0;
  let pipAudioStartArgs = null;
  const stream = {
    getTracks: () => [{ stop: () => (streamStopped = true) }],
  };
  const videoDocument = {
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  };
  const parent = {
    isConnected: true,
    insertBefore() {},
  };
  const video = {
    ownerDocument: videoDocument,
    parentNode: parent,
    nextSibling: null,
    isConnected: true,
    paused: false,
    ended: false,
    controls: true,
    playbackRate: 1,
    style: { cssText: "object-fit: contain" },
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    captureStream: () => stream,
    play: async () => {
      sourcePlayCalls++;
    },
    pause: () => {
      sourcePauseCalls++;
    },
  };
  const pipDocument = {
    createElement() {
      return {
        muted: false,
        defaultMuted: false,
        playsInline: false,
        autoplay: false,
        srcObject: null,
        paused: false,
        ended: false,
        readyState: 2,
        currentTime: 10,
        requestVideoFrameCallback: () => 1,
        cancelVideoFrameCallback() {},
        play: async () => {
          pipPlayCalls++;
        },
        pause() {
          pipPauseCalls++;
        },
      };
    },
    head: { replaceChildren() {} },
    body: { append() {} },
  };
  const pipWindow = {
    closed: true,
    document: pipDocument,
    addEventListener() {},
  };
  const pipUi = {
    get video() {
      return pipVideo;
    },
    setVideo(nextVideo) {
      pipVideo = nextVideo;
    },
    screen: {
      append(nextVideo) {
        appendedVideo = nextVideo;
      },
    },
    dispose() {},
  };
  const state = {
    pauseOnPipClose: false,
    pipSession: { phase: "active", window: pipWindow, ui: pipUi },
    sourceVideo: video,
    videoStash: null,
    subtitlessOn: false,
    feedbackTimer: 0,
    nextClickTimer: 0,
    nextClickPending: false,
    subtitleObserver: null,
    subtitleNode: null,
    subtitleExtract: null,
    subtitleLines: [],
    get pipWindow() {
      return this.pipSession.phase === "waiting" ||
        this.pipSession.phase === "active"
        ? this.pipSession.window
        : null;
    },
    get pipUi() {
      return this.pipSession.phase === "active" ? this.pipSession.ui : null;
    },
  };
  const context = {
    state,
    document: {},
    location: { hostname: "www.bilibili.com" },
    console,
    performance: { now: () => now },
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    window: { clearTimeout() {}, clearInterval() {} },
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage: () => Promise.resolve({ ok: true }),
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      site: {
        isBilibiliHost: (hostname) => hostname.endsWith("bilibili.com"),
        isBilibiliLiveHost: () => false,
        isHahowHost: () => false,
      },
      ContentPlayback: {
        cancelNextVideoRequest() {},
        updatePlaybackUi() {},
      },
      ContentVideo: { getDocumentPip: () => null },
      ContentSubtitles: {
        prepareNativeSubtitles() {},
        restoreNativeSubtitleModes() {},
      },
      ContentStoryboard: { reset() {} },
      PipAudio: {
        start(targetVideo, targetWindow) {
          pipAudioStartCalls++;
          pipAudioStartArgs = [targetVideo, targetWindow];
          return true;
        },
        stop() {},
      },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  ).replace(
    "  return {\n    bindSourceVideo,",
    "  globalThis.remountSourceVideoForTest = remountSourceVideo;\n  return {\n    bindSourceVideo,",
  );
  vm.runInNewContext(
    ts.transpileModule(
      `function initDanmakuInPip() {}\nfunction destroyDanmakuInPip() {}\nfunction toggleFloatingComments() {}\n${source}`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    context,
  );

  pipVideo = video;
  assert.equal(context.remountSourceVideoForTest(), true);
  assert.notEqual(pipVideo, video);
  assert.equal(pipVideo.srcObject, stream);
  assert.equal(appendedVideo, pipVideo);
  assert.equal(video.parentNode, parent);
  assert.equal(video.controls, false);
  assert.equal(video.style.clipPath, "inset(100%)");
  assert.equal(video.style.pointerEvents, "none");
  assert.equal(sourcePauseCalls, 0);
  assert.equal(sourcePlayCalls, 0);
  assert.equal(
    pipAudioStartCalls,
    0,
    "Web Audio must remain lazy until >100% volume is requested",
  );
  assert.equal(pipAudioStartArgs, null);
  pipPlayCalls = 0;
  now = 3000;
  assert.equal(
    context.PipCompanion.ContentPipLifecycle.isPipVideoStalled(),
    true,
  );
  assert.equal(
    context.PipCompanion.ContentPipLifecycle.recoverStalledPipVideo(),
    true,
  );
  assert.equal(pipPauseCalls, 1);
  assert.equal(pipPlayCalls, 1);
  assert.equal(sourcePauseCalls, 0);
  assert.equal(sourcePlayCalls, 0);
  // 網站可能在 PiP 期間把影片搬到其他容器，關閉時不可搬回原位。
  const movedParent = { isConnected: true };
  video.parentNode = movedParent;
  parent.insertBefore = () => assert.fail("kept video must not be moved");
  await context.PipCompanion.ContentPipLifecycle.closePiP(true, false, false);
  assert.equal(video.parentNode, movedParent);
  assert.equal(video.controls, true);
  assert.equal(video.style.cssText, "object-fit: contain");
  video.parentNode = parent;
  assert.equal(sourcePauseCalls, 0);
  assert.equal(sourcePlayCalls, 0);
  assert.equal(streamStopped, true);

  video.captureStream = () => null;
  pipVideo = video;
  state.pipSession = { phase: "active", window: pipWindow, ui: pipUi };
  appendedVideo = null;
  assert.equal(context.remountSourceVideoForTest(), false);
  assert.equal(pipVideo, video);
  assert.equal(appendedVideo, null);
  assert.equal(video.parentNode, parent);
  assert.equal(video.controls, true);
  assert.equal(video.style.cssText, "object-fit: contain");
  assert.equal(sourcePauseCalls, 0);
  assert.equal(sourcePlayCalls, 0);
});

test("Bilibili videos in another document still open the custom Document PiP", async () => {
  let documentPipRequests = 0;
  let nativePipRequests = 0;
  let pipVideo;
  let appendedVideo;
  const stream = { getTracks: () => [] };
  const sourceParent = {};
  const iframeDocument = { pictureInPictureElement: null };
  const sourceVideo = {
    ownerDocument: iframeDocument,
    parentNode: sourceParent,
    paused: false,
    ended: false,
    readyState: 2,
    currentTime: 10,
    playbackRate: 1,
    videoWidth: 640,
    controls: true,
    style: { cssText: "object-fit: contain" },
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    captureStream: () => stream,
    addEventListener() {},
    removeEventListener() {},
    play: async () => {},
    pause() {},
    requestPictureInPicture: async () => {
      nativePipRequests++;
      iframeDocument.pictureInPictureElement = sourceVideo;
    },
  };
  const pipDocument = {
    head: { replaceChildren() {} },
    body: { append() {} },
    createElement() {
      return {
        muted: false,
        defaultMuted: false,
        playsInline: false,
        autoplay: false,
        paused: true,
        ended: false,
        readyState: 2,
        currentTime: 0,
        srcObject: null,
        requestVideoFrameCallback: () => 1,
        cancelVideoFrameCallback() {},
        play: async function () {
          this.paused = false;
        },
        pause() {
          this.paused = true;
        },
      };
    },
  };
  const pipWindow = {
    closed: false,
    document: pipDocument,
    innerWidth: 640,
    outerWidth: 640,
    outerHeight: 360,
    screenX: 0,
    screenY: 0,
    screen: { availWidth: 1920, availHeight: 1080 },
    addEventListener() {},
    close() {
      this.closed = true;
    },
  };
  const pipUi = {
    get video() {
      return pipVideo;
    },
    setVideo(video) {
      pipVideo = video;
    },
    screen: {
      append(video) {
        appendedVideo = video;
      },
    },
    refreshSubtitleTracks() {},
    setThumbnailPreviewEnabled() {},
    setVideoEnhancementEnabled() {},
    setVideoAdjustment() {},
    setDanmakuEnabled() {},
    dispose() {},
  };
  const state = {
    pipSession: { phase: "closed" },
    sourceVideo,
    videoStash: null,
    subtitlessOn: false,
    thumbnailPreviewEnabled: false,
    danmakuEnabled: false,
    seekSeconds: 5,
    subtitleTranslationPreferences: {},
    feedbackTimer: 0,
    nextClickTimer: 0,
    nextClickPending: false,
    subtitleObserver: null,
    subtitleNode: null,
    subtitleExtract: null,
    subtitleLines: [],
    get pipWindow() {
      return this.pipSession.phase === "waiting" ||
        this.pipSession.phase === "active"
        ? this.pipSession.window
        : null;
    },
    get pipUi() {
      return this.pipSession.phase === "active" ? this.pipSession.ui : null;
    },
  };
  const noopApi = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "VOLUME_ICON_PATH" || key === "MUTED_VOLUME_ICON_PATH")
          return "";
        return () => {};
      },
    },
  );
  const pipWindowApi = {
    requestWindow: async () => {
      documentPipRequests++;
      return pipWindow;
    },
  };
  const context = {
    state,
    document: {},
    location: { hostname: "www.bilibili.com" },
    console,
    performance: { now: () => 0 },
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    DOMException,
    window: {
      clearTimeout() {},
      clearInterval() {},
      setTimeout() {
        return 1;
      },
      setInterval() {
        return 1;
      },
    },
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage: async () => ({ ok: true }),
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      site: {
        isBilibiliHost: (hostname) => hostname.endsWith("bilibili.com"),
        isBilibiliLiveHost: () => false,
        isHahowHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
        isDouyinLiveHost: () => false,
      },
      ContentPlayback: noopApi,
      ContentVideo: { getDocumentPip: () => pipWindowApi },
      ContentSubtitles: noopApi,
      ContentStoryboard: noopApi,
      ContentFeedback: noopApi,
      ContentDanmakuSender: noopApi,
      ContentScreenshot: noopApi,
      ContentDanmakuSearch: noopApi,
      ContentDanmakuJump: noopApi,
      PipAudio: {
        prepare() {},
        start: () => true,
        stop() {},
        maxVolume: () => 1,
      },
      PipUI: {
        create: (_win, _actions, video) => {
          pipVideo = video;
          return pipUi;
        },
      },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(
      `function initDanmakuInPip() {}\nfunction destroyDanmakuInPip() {}\nfunction toggleFloatingComments() {}\n${source}`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    context,
  );

  const result = await context.PipCompanion.ContentPipLifecycle.openPiP();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(documentPipRequests, 1);
  assert.equal(nativePipRequests, 0);
  assert.notEqual(pipVideo, sourceVideo);
  assert.equal(pipVideo.srcObject, stream);
  assert.equal(appendedVideo, pipVideo);
  assert.equal(sourceVideo.parentNode, sourceParent);
  assert.equal(sourceVideo.controls, false);
  assert.equal(sourceVideo.style.clipPath, "inset(100%)");
  await context.PipCompanion.ContentPipLifecycle.closePiP(true, false, false);
});

test("document PiP closes a window that resolves after a rapid cancel", async () => {
  const messages = [];
  let resolveWindow;
  const documentPip = {
    requestWindow() {
      return new Promise((resolve) => {
        resolveWindow = resolve;
      });
    },
  };
  const pipDocument = {
    head: { replaceChildren() {} },
    body: { append() {} },
    createElement() {
      return {
        setAttribute() {},
        style: {},
        textContent: "",
      };
    },
  };
  const pipWindow = {
    closed: false,
    document: pipDocument,
    innerWidth: 640,
    outerWidth: 640,
    outerHeight: 360,
    screenX: 0,
    screenY: 0,
    screen: { availWidth: 1920, availHeight: 1080 },
    addEventListener() {},
    close() {
      this.closed = true;
    },
  };
  const state = {
    pipSession: { phase: "closed" },
    sourceVideo: null,
    videoStash: null,
    subtitlessOn: false,
    get pipWindow() {
      return this.pipSession.phase === "waiting" ||
        this.pipSession.phase === "active"
        ? this.pipSession.window
        : null;
    },
    get pipUi() {
      return null;
    },
    feedbackTimer: 0,
    nextClickTimer: 0,
    nextClickPending: false,
    subtitleObserver: null,
    subtitleNode: null,
    subtitleExtract: null,
    subtitleLines: [],
  };
  const context = {
    state,
    document: {},
    window: {
      clearTimeout() {},
      clearInterval() {},
      setTimeout() {
        return 1;
      },
      setInterval() {
        return 1;
      },
    },
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage(msg) {
          messages.push(msg);
          return Promise.resolve({ ok: true });
        },
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      ContentPlayback: { cancelNextVideoRequest() {} },
      ContentVideo: { getDocumentPip: () => documentPip },
      PipAudio: { prepare() {} },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  );

  const lifecycle = context.PipCompanion.ContentPipLifecycle;
  const opening = lifecycle.openPiP();
  const closing = lifecycle.closePiP(true);
  resolveWindow(pipWindow);
  await Promise.all([opening, closing]);

  assert.equal(pipWindow.closed, true);
  assert.equal(lifecycle.isPipOpen(), false);
  assert.equal(
    messages.some((msg) => msg.type === "PIP_STATE_CHANGED" && msg.pipOpen),
    false,
  );
});

test("document PiP reports an invalidated extension context", async () => {
  const documentPip = {
    requestWindow() {
      return Promise.reject(new Error("Extension context invalidated"));
    },
  };
  const state = {
    pipSession: { phase: "closed" },
    sourceVideo: null,
    videoStash: null,
    subtitlessOn: false,
    get pipWindow() {
      return null;
    },
    get pipUi() {
      return null;
    },
  };
  const context = {
    state,
    document: {},
    DOMException,
    window: {
      clearTimeout() {},
      clearInterval() {},
      setTimeout() {
        return 1;
      },
      setInterval() {
        return 1;
      },
    },
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage() {
          return Promise.resolve({ ok: true });
        },
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      ContentPlayback: { cancelNextVideoRequest() {} },
      ContentVideo: { getDocumentPip: () => documentPip },
      PipAudio: { prepare() {} },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  );

  const lifecycle = context.PipCompanion.ContentPipLifecycle;
  const result = await lifecycle.openPiP();
  assert.equal(result.ok, false);
  assert.equal(result.message, "pipExtensionContextInvalidated");
});

test("stalled PiP recovery does not overwrite a later seek", async () => {
  let now = 0;
  let resolvePlay;
  let pendingPlay = false;
  const videoListeners = new Map();
  const parent = {
    isConnected: true,
    insertBefore() {},
  };
  const document = {
    createElement() {
      return {
        style: {},
        setAttribute() {},
        remove() {},
      };
    },
  };
  const video = {
    ownerDocument: document,
    parentNode: parent,
    nextSibling: null,
    isConnected: true,
    paused: false,
    ended: false,
    readyState: 2,
    videoWidth: 640,
    currentTime: 10,
    playbackRate: 1,
    controls: true,
    style: { cssText: "" },
    getBoundingClientRect() {
      return { width: 640, height: 360 };
    },
    addEventListener(type, listener) {
      const listeners = videoListeners.get(type) ?? [];
      listeners.push(listener);
      videoListeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
      videoListeners.set(
        type,
        (videoListeners.get(type) ?? []).filter(
          (candidate) => candidate !== listener,
        ),
      );
    },
    requestVideoFrameCallback() {
      return 1;
    },
    cancelVideoFrameCallback() {},
    pause() {
      this.paused = true;
    },
    play() {
      this.paused = false;
      if (pendingPlay)
        return new Promise((resolve) => {
          resolvePlay = resolve;
        });
      return Promise.resolve();
    },
  };
  const pipDocument = {
    head: { replaceChildren() {} },
    body: { append() {} },
    querySelector() {
      return this.body;
    },
    createElement() {
      return { style: {}, setAttribute() {}, remove() {} };
    },
  };
  const pipWindow = {
    closed: false,
    document: pipDocument,
    innerWidth: 640,
    outerWidth: 640,
    outerHeight: 360,
    screenX: 0,
    screenY: 0,
    screen: { availWidth: 1920, availHeight: 1080 },
    addEventListener() {},
    close() {
      this.closed = true;
    },
  };
  const state = {
    pipSession: { phase: "closed" },
    sourceVideo: video,
    sourceAbort: null,
    videoStash: null,
    subtitlessOn: false,
    seekSeconds: 5,
    commentsEnabled: true,
    danmakuEnabled: true,
    screenshotEnabled: true,
    thumbnailPreviewEnabled: false,
    subtitleTranslationPreferences: {},
    feedbackTimer: 0,
    nextClickTimer: 0,
    nextClickPending: false,
    subtitleObserver: null,
    subtitleNode: null,
    subtitleExtract: null,
    subtitleLines: [],
    get pipWindow() {
      return this.pipSession.phase === "waiting" ||
        this.pipSession.phase === "active"
        ? this.pipSession.window
        : null;
    },
    get pipUi() {
      return this.pipSession.phase === "active" ? this.pipSession.ui : null;
    },
  };
  const documentPip = { requestWindow: async () => pipWindow };
  const context = {
    state,
    document,
    console,
    location: { hostname: "example.test" },
    DOMException,
    getComputedStyle: () => ({ display: "block" }),
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    performance: { now: () => now },
    window: {
      clearTimeout() {},
      clearInterval() {},
      setTimeout() {
        return 1;
      },
      setInterval() {
        return 1;
      },
    },
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage(msg) {
          if (msg.type === "GET_PIP_BOUNDS")
            return Promise.resolve({ ok: false });
          return Promise.resolve({ ok: true });
        },
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      site: {
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHahowHost: () => false,
      },
      ContentPlayback: {
        VOLUME_ICON_PATH: "",
        cancelNextVideoRequest() {},
        updatePlaybackUi() {},
      },
      ContentVideo: { getDocumentPip: () => documentPip },
      ContentSubtitles: {
        initializeSubtitlesOn() {},
        refreshSubtitle() {},
        prepareNativeSubtitles() {},
        restoreNativeSubtitleModes() {},
      },
      ContentStoryboard: { reset() {} },
      ContentFeedback: {
        showFeedback() {},
        showVolumeFeedback() {},
        showFrameStepIcon() {},
      },
      ContentScreenshot: { savePipScreenshot() {} },
      ContentDanmakuSender: {
        isSupportedPage: () => false,
        getCharacterLimit: () => 100,
        send() {},
      },
      PipAudio: {
        prepare() {},
        start() {
          return true;
        },
        stop() {},
        maxVolume: () => 1,
      },
      PipUI: {
        create: (_window, _actions, pipVideo) => ({
          video: pipVideo,
          setVideo(nextVideo) {
            this.video = nextVideo;
          },
          screen: { append() {} },
          setThumbnailPreviewEnabled() {},
          setVideoEnhancementEnabled() {},
          setVideoAdjustment() {},
          setDanmakuEnabled() {},
          refreshSubtitleTracks() {},
          dispose() {},
        }),
      },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(
      `function initDanmakuInPip() {}\nfunction destroyDanmakuInPip() {}\nfunction toggleFloatingComments() {}\n${source}`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    context,
  );

  const lifecycle = context.PipCompanion.ContentPipLifecycle;
  const openResult = await lifecycle.openPiP();
  assert.equal(openResult.ok, true, JSON.stringify(openResult));
  now = 3000;
  assert.equal(
    lifecycle.isPipVideoStalled(),
    true,
    JSON.stringify({ paused: video.paused, readyState: video.readyState }),
  );

  pendingPlay = true;
  assert.equal(lifecycle.recoverStalledPipVideo(), true);
  video.currentTime = 30;
  resolvePlay();
  await Promise.resolve();
  assert.equal(video.currentTime, 30);
  await lifecycle.closePiP(true);
});

test("Hahow captureStream creates one stream per episode, preserves original inlineStyle across remounts, and stops old tracks on switch and close", async () => {
  let now = 0;
  let captureCount1 = 0;
  let captureCount2 = 0;
  let stopped1 = 0;
  let stopped2 = 0;
  const stream1 = {
    getTracks: () => [
      {
        stop: () => {
          stopped1++;
        },
      },
    ],
  };
  const stream2 = {
    getTracks: () => [
      {
        stop: () => {
          stopped2++;
        },
      },
    ],
  };
  const parent = {
    isConnected: true,
    insertBefore() {},
  };
  const doc = {
    activeElement: null,
    addEventListener() {},
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  };
  const makeHahowVideo = (onCapture, initialCss) => {
    const style = {
      _cssText: initialCss,
      get cssText() {
        return this._cssText;
      },
      set cssText(val) {
        this._cssText = val;
        delete this.opacity;
        delete this.pointerEvents;
      },
      set opacity(val) {
        this._opacity = val;
        this._cssText = `opacity: ${val}; pointer-events: ${this._pointerEvents ?? "auto"};`;
      },
      get opacity() {
        return this._opacity;
      },
      set pointerEvents(val) {
        this._pointerEvents = val;
        this._cssText = `opacity: ${this._opacity ?? "1"}; pointer-events: ${val};`;
      },
      get pointerEvents() {
        return this._pointerEvents;
      },
    };
    return {
      ownerDocument: doc,
      parentNode: parent,
      nextSibling: null,
      isConnected: true,
      paused: false,
      ended: false,
      readyState: 4,
      videoWidth: 1920,
      videoHeight: 1080,
      currentTime: 5,
      playbackRate: 1,
      controls: true,
      textTracks: Object.assign([], { addEventListener() {} }),
      style,
      getBoundingClientRect: () => ({ width: 640, height: 360 }),
      captureStream: onCapture,
      listeners: {},
      addEventListener(type, listener) {
        (this.listeners[type] ??= []).push(listener);
      },
      removeEventListener() {},
      play: async () => {},
      pause() {
        this.paused = true;
      },
    };
  };
  const video1 = makeHahowVideo(() => {
    captureCount1++;
    return stream1;
  }, "width: 100%; height: 100%;");
  const video2 = makeHahowVideo(() => {
    captureCount2++;
    return stream2;
  }, "object-fit: cover;");

  const pipDocument = {
    head: { replaceChildren() {} },
    body: { append() {} },
    createElement() {
      return {
        muted: false,
        defaultMuted: false,
        playsInline: false,
        autoplay: false,
        paused: false,
        ended: false,
        readyState: 4,
        currentTime: 0,
        srcObject: null,
        requestVideoFrameCallback: () => 1,
        cancelVideoFrameCallback() {},
        play: async () => {},
        pause() {},
        remove() {},
      };
    },
  };
  const pipWindow = {
    closed: false,
    document: pipDocument,
    innerWidth: 640,
    outerWidth: 640,
    outerHeight: 360,
    screenX: 0,
    screenY: 0,
    screen: { availWidth: 1920, availHeight: 1080 },
    addEventListener() {},
    close() {
      this.closed = true;
    },
  };
  let activePipVideo = null;
  const state = {
    pauseOnPipClose: false,
    pipSession: { phase: "closed" },
    sourceVideo: video1,
    sourceAbort: null,
    videoStash: null,
    subtitlessOn: false,
    thumbnailPreviewEnabled: false,
    danmakuEnabled: false,
    seekSeconds: 5,
    subtitleTranslationPreferences: {},
    feedbackTimer: 0,
    nextClickTimer: 0,
    nextClickPending: false,
    subtitleObserver: null,
    subtitleNode: null,
    subtitleExtract: null,
    subtitleLines: [],
    get pipWindow() {
      return this.pipSession.phase === "waiting" ||
        this.pipSession.phase === "active"
        ? this.pipSession.window
        : null;
    },
    get pipUi() {
      return this.pipSession.phase === "active" ? this.pipSession.ui : null;
    },
  };
  const noop = new Proxy(
    {},
    {
      get: (_t, key) => (key === "VOLUME_ICON_PATH" ? "" : () => {}),
    },
  );
  const context = {
    AbortController,
    Element: class {},
    state,
    document: doc,
    location: { hostname: "hahow.in" },
    console,
    performance: { now: () => now },
    getComputedStyle: () => ({ display: "block" }),
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3 },
    DOMException,
    window: {
      clearTimeout() {},
      clearInterval() {},
      setTimeout: () => 1,
      setInterval: () => 1,
    },
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage: async () => ({ ok: true }),
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      site: {
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHahowHost: (h) => h === "hahow.in",
        isTwitchHost: () => false,
        isBahamutHost: () => false,
        isDouyinLiveHost: () => false,
      },
      ContentPlayback: noop,
      ContentVideo: {
        getDocumentPip: () => ({ requestWindow: async () => pipWindow }),
      },
      ContentSubtitles: noop,
      ContentStoryboard: noop,
      ContentFeedback: noop,
      ContentDanmakuSender: noop,
      ContentScreenshot: noop,
      ContentDanmakuSearch: noop,
      ContentDanmakuJump: noop,
      PipAudio: {
        prepare() {},
        start: () => true,
        stop() {},
        maxVolume: () => 300,
        isActiveFor: () => false,
        syncNativeVolume() {},
      },
      PipUI: {
        create: (_win, _actions, v) => {
          activePipVideo = v;
          return {
            get video() {
              return activePipVideo;
            },
            setVideo(next) {
              activePipVideo = next;
            },
            screen: { append() {} },
            refreshSubtitleTracks() {},
            setThumbnailPreviewEnabled() {},
            setVideoEnhancementEnabled() {},
            setVideoAdjustment() {},
            setDanmakuEnabled() {},
            dispose() {},
          };
        },
      },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  ).replace(
    "  return {\n    bindSourceVideo,",
    "  globalThis.remountSourceVideoForTest = remountSourceVideo;\n  return {\n    bindSourceVideo,",
  );
  vm.runInNewContext(
    ts.transpileModule(
      `function initDanmakuInPip() {}\nfunction destroyDanmakuInPip() {}\nfunction setDanmakuPlaybackRate() {}\nfunction setDanmakuPaused() {}\nfunction toggleFloatingComments() {}\n${source}`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    context,
  );

  const lifecycle = context.PipCompanion.ContentPipLifecycle;
  assert.equal((await lifecycle.openPiP()).ok, true);
  assert.equal(captureCount1, 1, "stream must be created only once on open");
  assert.equal(activePipVideo.srcObject, stream1);
  assert.equal(video1.style.clipPath, "inset(100%)");

  // 重複 remount 不得再次 captureStream，也不得覆蓋原始 inlineStyle
  assert.equal(context.remountSourceVideoForTest(), true);
  assert.equal(captureCount1, 1);

  // 換集綁定第二支影片：舊 stream1 必須停止、video1 樣式還原、新 stream2 建立一次
  lifecycle.bindSourceVideo(video2);
  assert.equal(stopped1, 1, "switching episode must stop previous stream");
  assert.equal(
    video1.style.cssText,
    "width: 100%; height: 100%;",
    "previous Hahow video must restore its original inlineStyle",
  );
  assert.equal(video1.controls, true);
  assert.equal(captureCount2, 1);
  assert.equal(activePipVideo.srcObject, stream2);
  assert.equal(video2.style.clipPath, "inset(100%)");

  // 同一支影片重新載入來源後，舊 track 不再送影格，必須重新擷取
  for (const listener of video2.listeners.loadeddata) listener();
  assert.equal(captureCount2, 2, "source reload must recapture the stream");
  assert.equal(stopped2, 1);

  // 鏡像停格但來源仍在播放：重新擷取，且冷卻期內不重複
  now = 3000;
  assert.equal(lifecycle.recoverStalledPipVideo(), true);
  assert.equal(captureCount2, 3, "a stalled mirror must be recaptured");
  now = 6000;
  assert.equal(lifecycle.recoverStalledPipVideo(), false);
  assert.equal(captureCount2, 3);
  assert.equal(video2.style.clipPath, "inset(100%)");
  stopped2 = 0;

  // 關閉 PiP：停止 stream2 並完整還原 video2
  await lifecycle.closePiP(true, false, false);
  assert.equal(stopped2, 1, "closing PiP must stop active stream tracks");
  assert.equal(video2.style.cssText, "object-fit: cover;");
  assert.equal(video2.controls, true);
});

test("frame stall tracking throttles requestVideoFrameCallback probes and still detects audio-advancing video freeze", async () => {
  let now = 0;
  let rvfcRegistrations = 0;
  let activeFrameCb = null;
  const timers = new Map();
  let nextTimerId = 0;

  const pipView = {
    setTimeout(cb, delay) {
      const id = ++nextTimerId;
      timers.set(id, { cb, delay, dueAt: now + delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval: () => 1,
    clearInterval() {},
  };
  const pipDoc = {
    defaultView: pipView,
    head: { replaceChildren() {} },
    body: { append() {} },
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  };
  const video = {
    ownerDocument: pipDoc,
    parentNode: { isConnected: true, insertBefore() {} },
    nextSibling: null,
    isConnected: true,
    paused: false,
    ended: false,
    readyState: 4,
    videoWidth: 1920,
    currentTime: 0,
    playbackRate: 1,
    controls: false,
    style: { cssText: "" },
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    requestVideoFrameCallback(cb) {
      rvfcRegistrations++;
      activeFrameCb = cb;
      return rvfcRegistrations;
    },
    cancelVideoFrameCallback() {
      activeFrameCb = null;
    },
    pause() {
      this.paused = true;
    },
    play: async function () {
      this.paused = false;
    },
  };
  const pipWindow = {
    closed: false,
    document: pipDoc,
    innerWidth: 640,
    outerWidth: 640,
    outerHeight: 360,
    screenX: 0,
    screenY: 0,
    screen: { availWidth: 1920, availHeight: 1080 },
    addEventListener() {},
    close() {
      this.closed = true;
    },
  };
  const state = {
    pauseOnPipClose: false,
    pipSession: { phase: "closed" },
    sourceVideo: video,
    videoStash: null,
    subtitlessOn: false,
    thumbnailPreviewEnabled: false,
    danmakuEnabled: false,
    seekSeconds: 5,
    subtitleTranslationPreferences: {},
    feedbackTimer: 0,
    nextClickTimer: 0,
    nextClickPending: false,
    subtitleObserver: null,
    subtitleNode: null,
    subtitleExtract: null,
    subtitleLines: [],
    get pipWindow() {
      return this.pipSession.phase === "waiting" ||
        this.pipSession.phase === "active"
        ? this.pipSession.window
        : null;
    },
    get pipUi() {
      return this.pipSession.phase === "active" ? this.pipSession.ui : null;
    },
  };
  const noop = new Proxy(
    {},
    {
      get: (_t, key) => (key === "VOLUME_ICON_PATH" ? "" : () => {}),
    },
  );
  const context = {
    state,
    document: pipDoc,
    location: { hostname: "www.youtube.com" },
    console,
    performance: { now: () => now },
    getComputedStyle: () => ({ display: "block" }),
    HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
    DOMException,
    window: pipView,
    chrome: {
      runtime: {
        id: "test-extension",
        sendMessage: async () => ({ ok: false }),
      },
    },
    PipCompanion: {
      util: { getMessage: (key) => key },
      site: {
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHahowHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
        isDouyinLiveHost: () => false,
      },
      ContentPlayback: noop,
      ContentVideo: {
        getDocumentPip: () => ({ requestWindow: async () => pipWindow }),
      },
      ContentSubtitles: noop,
      ContentStoryboard: noop,
      ContentFeedback: noop,
      ContentDanmakuSender: noop,
      ContentScreenshot: noop,
      ContentDanmakuSearch: noop,
      ContentDanmakuJump: noop,
      PipAudio: {
        prepare() {},
        start: () => true,
        stop() {},
        maxVolume: () => 300,
      },
      PipUI: {
        create: (_win, _actions, v) => ({
          video: v,
          setVideo(next) {
            this.video = next;
          },
          screen: { append() {} },
          refreshSubtitleTracks() {},
          setThumbnailPreviewEnabled() {},
          setVideoEnhancementEnabled() {},
          setVideoAdjustment() {},
          setDanmakuEnabled() {},
          dispose() {},
        }),
      },
    },
  };
  const source = readFileSync(
    new URL("../src/content/pip/lifecycle.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(
      `function initDanmakuInPip() {}\nfunction destroyDanmakuInPip() {}\nfunction toggleFloatingComments() {}\n${source}`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    context,
  );

  const lifecycle = context.PipCompanion.ContentPipLifecycle;
  assert.equal((await lifecycle.openPiP()).ok, true);

  // 模擬 3 秒 60fps（共 180 幀）：rVFC 應節流至約每秒 1 次，而非每幀註冊 180 次
  for (let frame = 1; frame <= 180; frame++) {
    now = Math.round((frame * 1000) / 60);
    video.currentTime = now / 1000;
    for (const [id, entry] of [...timers.entries()]) {
      if (entry.dueAt <= now) {
        timers.delete(id);
        entry.cb();
      }
    }
    if (activeFrameCb) {
      const cb = activeFrameCb;
      activeFrameCb = null;
      cb();
    }
    assert.equal(lifecycle.isPipVideoStalled(), false);
  }
  assert.ok(
    rvfcRegistrations <= 5,
    `expected <=5 throttled rVFC registrations over 3s@60fps, got ${rvfcRegistrations}`,
  );

  // 模擬「音訊 currentTime 持續前進，但畫面停止呈現新幀」超過 2500ms
  for (let step = 1; step <= 30; step++) {
    now += 100;
    video.currentTime = now / 1000;
    for (const [id, entry] of [...timers.entries()]) {
      if (entry.dueAt <= now) {
        timers.delete(id);
        entry.cb();
      }
    }
  }
  assert.equal(
    lifecycle.isPipVideoStalled(),
    true,
    "must detect video frame freeze even while audio currentTime keeps advancing",
  );
  assert.equal(lifecycle.recoverStalledPipVideo(), true);
  await lifecycle.closePiP(true, false, false);
});
