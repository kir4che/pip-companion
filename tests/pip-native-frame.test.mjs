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

test("Bilibili Document PiP keeps the player video in place and captures its stream", async () => {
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
    document: videoDocument,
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
  assert.equal(video.controls, true);
  assert.equal(video.style.cssText, "object-fit: contain");
  assert.equal(sourcePauseCalls, 0);
  assert.equal(sourcePlayCalls, 0);
  assert.equal(pipAudioStartCalls, 1);
  assert.deepEqual(pipAudioStartArgs, [video, pipWindow]);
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
  await context.PipCompanion.ContentPipLifecycle.closePiP(true, false, false);
  assert.equal(video.parentNode, parent);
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
        if (key === "getCapabilities") return () => ({ danmakuSend: false });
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
      },
      ContentPlayback: noopApi,
      ContentVideo: { getDocumentPip: () => pipWindowApi },
      ContentSubtitles: noopApi,
      ContentStoryboard: noopApi,
      ContentFeedback: noopApi,
      ContentDanmakuSender: noopApi,
      ContentPlatform: { getCapabilities: () => ({ danmakuSend: false }) },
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
  assert.equal(sourceVideo.controls, true);
  assert.equal(sourceVideo.style.cssText, "object-fit: contain");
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
      ContentDanmakuSender: { getCharacterLimit: () => 100, send() {} },
      ContentPlatform: { getCapabilities: () => ({ danmakuSend: false }) },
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
