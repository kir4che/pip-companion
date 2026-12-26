"use strict";

function isBilibiliLivePage() {
  return contentSiteUtils.isBilibiliLiveHost(location.hostname);
}

function isPointerHoveringVideo(video: HTMLVideoElement): boolean {
  for (
    let element: Element | null = video;
    element &&
    element !== video.ownerDocument.body &&
    element !== video.ownerDocument.documentElement;
    element = element.parentElement
  )
    if (element.matches(":hover")) return true;
  return false;
}

function findReplacementVideo(
  container: Node | null,
  current: HTMLVideoElement | null,
): HTMLVideoElement | null {
  if (!container || !("querySelectorAll" in container)) return null;
  return (
    Array.from(
      (container as ParentNode).querySelectorAll<HTMLVideoElement>("video"),
    )
      .filter(
        (candidate) =>
          candidate !== current &&
          candidate.videoWidth > 0 &&
          !candidate.ended &&
          !globalThis.PipCompanion.ContentVideo.isPreviewVideo(candidate) &&
          !isPointerHoveringVideo(candidate),
      )
      .sort((left, right) => Number(left.paused) - Number(right.paused))[0] ??
    null
  );
}

let pipHandoffRetryAfter = 0;
let danmakuMediaKey = "";
const PIP_HANDOFF_RETRY_DELAY_MS = 1500;
let pipSourceRecoveryStartedAt = 0;
const PIP_SOURCE_RECOVERY_WAIT_MS = 5000;
let replacedPipVideos = new WeakSet<HTMLVideoElement>();

let subtitleStyleRevision = 0;
let secondarySubtitleStyleRevision = 0;
let subtitleLayoutRevision = 0;
let subtitleTranslationRevision = 0;

void loadSettings();
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.uiLanguage) {
    globalThis.PipCompanion.util.setLanguagePreference(
      changes.uiLanguage.newValue,
    );
    state.pipUi?.refreshLocale();
    nudgeScan();
  }
  let shortcutChanged = false;
  for (const key of SHORTCUT_KEYS) {
    if (!changes[key]) continue;
    state.shortcuts[key] = normalizeShortcut(
      changes[key].newValue,
      SHORTCUT_DEFAULTS[key],
    );
    shortcutChanged = true;
  }

  if (changes.commentsEnabled)
    state.commentsEnabled = changes.commentsEnabled.newValue !== false;
  if (changes.screenshotEnabled)
    state.screenshotEnabled = changes.screenshotEnabled.newValue !== false;
  if (changes.thumbnailPreviewEnabled) {
    state.thumbnailPreviewEnabled =
      changes.thumbnailPreviewEnabled.newValue !== false;
    state.pipUi?.setThumbnailPreviewEnabled(state.thumbnailPreviewEnabled);
    if (state.thumbnailPreviewEnabled)
      globalThis.PipCompanion.ContentStoryboard.preload(state.sourceVideo);
  }
  if (changes.videoEnhancementEnabled) {
    state.videoEnhancementEnabled =
      changes.videoEnhancementEnabled.newValue === true;
    state.pipUi?.setVideoEnhancementEnabled(state.videoEnhancementEnabled);
  }
  const videoAdjustmentChange = changes[videoAdjustmentSettings.STORAGE_KEY];
  const videoAdjustmentEnabledChange =
    changes[videoAdjustmentSettings.ENABLED_STORAGE_KEY];
  if (videoAdjustmentChange || videoAdjustmentEnabledChange) {
    if (videoAdjustmentChange)
      state.videoAdjustment = videoAdjustmentSettings.normalize(
        videoAdjustmentChange.newValue,
      );
    if (videoAdjustmentEnabledChange)
      state.videoAdjustmentEnabled =
        videoAdjustmentEnabledChange.newValue === true;
    state.pipUi?.setVideoAdjustment(
      state.videoAdjustmentEnabled
        ? state.videoAdjustment
        : videoAdjustmentSettings.DEFAULTS,
    );
  }
  if (shortcutChanged) state.pipUi?.refreshShortcuts();

  if (changes.danmakuEnabled) {
    state.danmakuEnabled = changes.danmakuEnabled.newValue !== false;
    state.pipUi?.setDanmakuEnabled(state.danmakuEnabled);
  }
  if (changes.danmakuJumpEnabled)
    state.danmakuJumpEnabled = changes.danmakuJumpEnabled.newValue === true;
  if (changes.followPlaybackPip) {
    state.followPlaybackPip = changes.followPlaybackPip.newValue !== false;
    if (state.followPlaybackPip) void requestPipHandoff();
  }
  if (changes.pauseOnPipClose)
    state.pauseOnPipClose = changes.pauseOnPipClose.newValue !== false;
  if (changes.playerControls) {
    const config = globalThis.PipCompanion?.playerControlsSettings?.normalize(
      changes.playerControls.newValue,
    );
    state.pipUi?.applyControlsLayout?.(config);
  }
  if (changes.playerThemeColor) {
    const color =
      globalThis.PipCompanion?.playerControlsSettings?.normalizeThemeColor(
        changes.playerThemeColor.newValue,
      );
    state.pipUi?.applyThemeColor?.(color);
  }
  if (changes.seekSeconds)
    state.seekSeconds = normalizeSeekSeconds(changes.seekSeconds.newValue);
  const subtitleStyleChange = changes[subtitleSettings.STORAGE_KEY];
  if (subtitleStyleChange) {
    subtitleStyleRevision++;
    state.subtitleStyle = subtitleSettings.normalize(
      subtitleStyleChange.newValue,
    );
    globalThis.PipCompanion.ContentSubtitles.renderSubtitle();
  }
  const secondarySubtitleStyleChange =
    changes[subtitleSettings.SECONDARY_STORAGE_KEY];
  if (secondarySubtitleStyleChange) {
    secondarySubtitleStyleRevision++;
    state.secondarySubtitleStyle = subtitleSettings.normalize(
      secondarySubtitleStyleChange.newValue,
      subtitleSettings.SECONDARY_DEFAULTS,
    );
    globalThis.PipCompanion.ContentSubtitles.renderSubtitle();
  }
  const subtitleLayoutChange = changes[subtitleSettings.LAYOUT_STORAGE_KEY];
  if (subtitleLayoutChange) {
    subtitleLayoutRevision++;
    state.subtitleLayout = subtitleSettings.normalizeLayout(
      subtitleLayoutChange.newValue,
    );
    globalThis.PipCompanion.ContentSubtitles.renderSubtitle();
  }
  if (changes[subtitleTranslationSettings.CONFIG_KEY]) {
    const change = changes[subtitleTranslationSettings.CONFIG_KEY]!;
    globalThis.PipCompanion.ContentSubtitles.onTranslationConfigChanged(
      change.oldValue,
      change.newValue,
    );
    state.pipUi?.refreshSubtitleTranslationServices();
    state.pipUi?.refreshSubtitleTranslationLanguages();
    globalThis.PipCompanion.ContentSubtitles.renderSubtitle();
  }
  const translationPreferencesChange =
    changes[subtitleTranslationSettings.PREFERENCES_KEY];
  if (translationPreferencesChange) {
    subtitleTranslationRevision++;
    const previous = state.subtitleTranslationPreferences;
    state.subtitleTranslationPreferences =
      subtitleTranslationSettings.normalizePreferences(
        translationPreferencesChange.newValue,
      );
    globalThis.PipCompanion.ContentSubtitles.onTranslationPreferencesChanged(
      previous,
      state.subtitleTranslationPreferences,
    );
    state.pipUi?.refreshSubtitleTranslationPreferences();
    globalThis.PipCompanion.ContentSubtitles.renderSubtitle();
  }
  if (shortcutChanged || changes.commentsEnabled || changes.screenshotEnabled)
    nudgeScan();
});

async function loadSettings() {
  const styleRevision = subtitleStyleRevision;
  const secondaryStyleRevision = secondarySubtitleStyleRevision;
  const layoutRevision = subtitleLayoutRevision;
  const translationRevision = subtitleTranslationRevision;
  try {
    const stored = await chrome.storage.local.get({
      ...SHORTCUT_DEFAULTS,
      commentsEnabled: true,
      screenshotEnabled: true,
      danmakuEnabled: true,
      danmakuJumpEnabled: false,
      thumbnailPreviewEnabled: true,
      videoEnhancementEnabled: false,
      [videoAdjustmentSettings.STORAGE_KEY]: videoAdjustmentSettings.DEFAULTS,
      [videoAdjustmentSettings.ENABLED_STORAGE_KEY]:
        videoAdjustmentSettings.ENABLED_DEFAULT,
      followPlaybackPip: true,
      pauseOnPipClose: true,
      seekSeconds: DEFAULT_SEEK_SECONDS,
      uiLanguage: "auto",
      [subtitleSettings.STORAGE_KEY]: subtitleSettings.DEFAULTS,
      [subtitleSettings.SECONDARY_STORAGE_KEY]:
        subtitleSettings.SECONDARY_DEFAULTS,
      [subtitleSettings.LAYOUT_STORAGE_KEY]: subtitleSettings.LAYOUT_DEFAULTS,
      [subtitleTranslationSettings.PREFERENCES_KEY]:
        subtitleTranslationSettings.DEFAULT_PREFERENCES,
    });
    globalThis.PipCompanion.util.setLanguagePreference(stored.uiLanguage);
    for (const key of SHORTCUT_KEYS) {
      state.shortcuts[key] = normalizeShortcut(
        stored[key],
        SHORTCUT_DEFAULTS[key],
      );
    }
    state.commentsEnabled = stored.commentsEnabled !== false;
    state.screenshotEnabled = stored.screenshotEnabled !== false;
    state.danmakuEnabled = stored.danmakuEnabled !== false;
    state.danmakuJumpEnabled = stored.danmakuJumpEnabled === true;
    state.thumbnailPreviewEnabled = stored.thumbnailPreviewEnabled !== false;
    state.videoEnhancementEnabled = stored.videoEnhancementEnabled === true;
    state.videoAdjustment = videoAdjustmentSettings.normalize(
      stored[videoAdjustmentSettings.STORAGE_KEY],
    );
    state.videoAdjustmentEnabled =
      stored[videoAdjustmentSettings.ENABLED_STORAGE_KEY] === true;
    state.followPlaybackPip = stored.followPlaybackPip !== false;
    state.pauseOnPipClose = stored.pauseOnPipClose !== false;
    state.seekSeconds = normalizeSeekSeconds(stored.seekSeconds);
    if (styleRevision === subtitleStyleRevision)
      state.subtitleStyle = subtitleSettings.normalize(
        stored[subtitleSettings.STORAGE_KEY],
      );
    if (secondaryStyleRevision === secondarySubtitleStyleRevision)
      state.secondarySubtitleStyle = subtitleSettings.normalize(
        stored[subtitleSettings.SECONDARY_STORAGE_KEY],
        subtitleSettings.SECONDARY_DEFAULTS,
      );
    if (layoutRevision === subtitleLayoutRevision)
      state.subtitleLayout = subtitleSettings.normalizeLayout(
        stored[subtitleSettings.LAYOUT_STORAGE_KEY] ??
          stored[subtitleSettings.STORAGE_KEY],
      );
    if (translationRevision === subtitleTranslationRevision) {
      const previous = state.subtitleTranslationPreferences;
      state.subtitleTranslationPreferences =
        subtitleTranslationSettings.normalizePreferences(
          stored[subtitleTranslationSettings.PREFERENCES_KEY],
        );
      globalThis.PipCompanion.ContentSubtitles.onTranslationPreferencesChanged(
        previous,
        state.subtitleTranslationPreferences,
      );
    }
  } catch {
    state.shortcuts = { ...SHORTCUT_DEFAULTS };
    state.commentsEnabled = true;
    state.screenshotEnabled = true;
    state.danmakuEnabled = true;
    state.danmakuJumpEnabled = false;
    state.thumbnailPreviewEnabled = true;
    state.videoEnhancementEnabled = false;
    state.videoAdjustment = { ...videoAdjustmentSettings.DEFAULTS };
    state.videoAdjustmentEnabled = videoAdjustmentSettings.ENABLED_DEFAULT;
    state.followPlaybackPip = true;
    state.pauseOnPipClose = true;
    state.seekSeconds = DEFAULT_SEEK_SECONDS;
    if (styleRevision === subtitleStyleRevision)
      state.subtitleStyle = { ...subtitleSettings.DEFAULTS };
    if (secondaryStyleRevision === secondarySubtitleStyleRevision)
      state.secondarySubtitleStyle = {
        ...subtitleSettings.SECONDARY_DEFAULTS,
      };
    if (layoutRevision === subtitleLayoutRevision)
      state.subtitleLayout = { ...subtitleSettings.LAYOUT_DEFAULTS };
    if (translationRevision === subtitleTranslationRevision) {
      const previous = state.subtitleTranslationPreferences;
      state.subtitleTranslationPreferences = {
        ...subtitleTranslationSettings.DEFAULT_PREFERENCES,
      };
      globalThis.PipCompanion.ContentSubtitles.onTranslationPreferencesChanged(
        previous,
        state.subtitleTranslationPreferences,
      );
    }
  }

  state.pipUi?.setThumbnailPreviewEnabled(state.thumbnailPreviewEnabled);
  state.pipUi?.setVideoEnhancementEnabled(state.videoEnhancementEnabled);
  state.pipUi?.setVideoAdjustment(
    state.videoAdjustmentEnabled
      ? state.videoAdjustment
      : videoAdjustmentSettings.DEFAULTS,
  );
  state.pipUi?.refreshSubtitleTranslationPreferences();
  if (state.thumbnailPreviewEnabled)
    globalThis.PipCompanion.ContentStoryboard.preload(state.sourceVideo);
  globalThis.PipCompanion.ContentSubtitles.renderSubtitle();
  nudgeScan();
  void requestPipHandoff();
}

function onPageKeyDown(e: KeyboardEvent) {
  if (e.repeat || e.isComposing || e.keyCode === 229) return;
  if (isEditableTarget(e)) return;

  if (matchesShortcut(e, state.shortcuts.launchShortcut)) {
    if (
      state.pipSession.phase !== "closed" &&
      state.pipWindow &&
      !state.pipWindow.closed
    ) {
      e.preventDefault();
      e.stopPropagation();
      void globalThis.PipCompanion.ContentPipLifecycle.closePiP(true).finally(
        scheduleScan,
      );
    } else if (state.globalPipOpen) {
      e.preventDefault();
      e.stopPropagation();
      void chrome.runtime.sendMessage({
        type: "CLOSE_ALL_PIP",
      } satisfies ExtensionMessage);
    } else {
      const video =
        state.sourceVideo ??
        globalThis.PipCompanion.ContentVideo.findVideo(false);
      if (video && video !== state.sourceVideo)
        globalThis.PipCompanion.ContentPipLifecycle.bindSourceVideo(video);
      e.preventDefault();
      e.stopPropagation();
      void globalThis.PipCompanion.ContentPipLifecycle.openPiP().then(
        (result) => {
          scheduleScan();
          if (!result.ok)
            globalThis.PipCompanion.ContentFeedback.showPageToast(
              result.message,
            );
        },
      );
    }
    return;
  }

  if (!state.sourceVideo) return;
  if (matchesShortcut(e, state.shortcuts.commentsShortcut)) {
    if (!(IS_YOUTUBE || IS_BILIBILI) || !state.commentsEnabled) return;
    e.preventDefault();
    e.stopPropagation();
    toggleFloatingComments();
    return;
  }
  const canToggleDanmakuOnPage =
    IS_YOUTUBE ||
    IS_BILIBILI ||
    IS_TWITCH ||
    IS_BAHAMUT ||
    (IS_DOUYIN_LIVE && globalThis.PipCompanion.ContentPipLifecycle.isPipOpen());
  if (
    state.danmakuEnabled &&
    isDanmakuEnabled() &&
    canToggleDanmakuOnPage &&
    matchesShortcut(e, state.shortcuts.danmakuShortcut)
  ) {
    e.preventDefault();
    e.stopPropagation();
    globalThis.PipCompanion.ContentPlayback.toggleDanmakuFromShortcut();
    return;
  }
  if (matchesShortcut(e, state.shortcuts.screenshotShortcut)) {
    if (!state.screenshotEnabled) return;
    e.preventDefault();
    e.stopPropagation();
    globalThis.PipCompanion.ContentScreenshot.savePipScreenshot();
    return;
  }
}

globalThis.PipCompanion.runtimeMessages.addListener(
  [
    "PIP_GLOBAL_STATE",
    "PIP_SOURCE_PLAYBACK_CHANGED",
    "PING",
    "CLOSE_PIP",
    "CLOSE_PIP_PRESERVE_PLAYBACK",
    "CLOSE_PIP_IF_PAUSED",
    "OPEN_PIP",
  ],
  (msg: unknown, _sender, sendResponse) => {
    if (!globalThis.PipCompanion.util.isExtensionMessage(msg)) return;
    if (msg.type === "PIP_GLOBAL_STATE") {
      state.globalPipOpen = msg.pipOpen === true;
      state.globalPipSourcePlaying = msg.pipOpen
        ? msg.sourcePlaying !== false
        : true;
      if (msg.pipOpen && !state.globalPipSourcePlaying)
        void requestPipHandoff();
      return;
    }
    if (msg.type === "PIP_SOURCE_PLAYBACK_CHANGED") {
      state.globalPipSourcePlaying = msg.playing;
      pipHandoffRetryAfter = 0;
      if (!msg.playing) void requestPipHandoff();
      return;
    }
    if (msg?.type === "PING") {
      sendResponse({
        ok: true,
        pipOpen: globalThis.PipCompanion.ContentPipLifecycle.isPipOpen(),
        pipPlaying: globalThis.PipCompanion.ContentPipLifecycle.isPipPlaying(),
      });
      return;
    }
    if (msg?.type === "CLOSE_PIP") {
      void globalThis.PipCompanion.ContentPipLifecycle.closePiP(true).then(
        () => {
          scheduleScan();
          sendResponse({ ok: true });
        },
        () => sendResponse({ ok: false }),
      );
      return true;
    }
    if (msg?.type === "CLOSE_PIP_PRESERVE_PLAYBACK") {
      void globalThis.PipCompanion.ContentPipLifecycle.closePiP(
        true,
        false,
        false,
      ).then(
        () => {
          scheduleScan();
          sendResponse({ ok: true });
        },
        () => sendResponse({ ok: false }),
      );
      return true;
    }
    if (msg?.type === "CLOSE_PIP_IF_PAUSED") {
      const preservePlayback =
        "preservePlayback" in msg && msg.preservePlayback === true;
      void globalThis.PipCompanion.ContentPipLifecycle.closePiPIfPaused(
        preservePlayback,
      ).then(
        (closed) => {
          if (closed) scheduleScan();
          sendResponse({
            ok: closed,
            pipOpen: !closed,
            ...(closed ? {} : { pipPlaying: true }),
          });
        },
        () => sendResponse({ ok: false, pipOpen: true }),
      );
      return true;
    }
    if (msg?.type !== "OPEN_PIP") return;
    void globalThis.PipCompanion.ContentPipLifecycle.openPiP().then((res) => {
      scheduleScan();
      sendResponse(res);
    });
    return true;
  },
);

function resetDanmakuVisibilityOnMediaChange() {
  const url = new URL(location.href);
  let nextMediaKey = "";
  if (IS_YOUTUBE) {
    const videoId = globalThis.PipCompanion.site.parseYouTubeVideoId(
      location.href,
    );
    if (videoId) nextMediaKey = `youtube:${videoId}`;
  } else if (IS_BILIBILI) {
    const activePage =
      document
        .querySelector(
          "#multi_page .cur-list li.on, .multi-page .cur-list li.on, .video-pod__item.active, [aria-current='true']",
        )
        ?.textContent?.trim() || "";
    nextMediaKey = `bilibili:${url.pathname}|${url.searchParams.get("p") || "1"}|${activePage}`;
  } else {
    const source = state.sourceVideo?.currentSrc || state.sourceVideo?.src;
    if (source) nextMediaKey = `${url.pathname}|${source}`;
  }

  if (!nextMediaKey) return;
  if (danmakuMediaKey && danmakuMediaKey !== nextMediaKey) {
    toggleDanmaku(true);
    if (state.pipUi)
      globalThis.PipCompanion.ContentSubtitles.refreshSubtitle(true);
  }
  danmakuMediaKey = nextMediaKey;
}

function scanPage() {
  if (globalThis.PipCompanion?.perfCounters)
    globalThis.PipCompanion.perfCounters.scans++;
  resetDanmakuVisibilityOnMediaChange();
  if (state.pipWindow?.closed)
    globalThis.PipCompanion.ContentPipLifecycle.closePiP(false);

  if (!document.hidden && (IS_YOUTUBE || IS_BILIBILI)) {
    if (state.commentsEnabled && IS_YOUTUBE)
      ensureFloatingCommentsButton(state.shortcuts.commentsShortcut);
    else
      document
        .querySelectorAll(
          ".yt-floating-comments-btn, .bili-floating-comments-btn",
        )
        .forEach((button) => button.remove());
    if (state.screenshotEnabled)
      globalThis.PipCompanion.ContentScreenshot.ensureScreenshotButton(
        state.shortcuts.screenshotShortcut,
      );
    else document.querySelector(".yt-pip-screenshot-btn")?.remove();
    if (document.body.classList.contains(FLOATING_COMMENTS_BODY_CLASS)) {
      const comments = getFloatingCommentsRoot();
      if (comments) ensureFloatingCommentsCloseButton(comments);
    }
  }

  const pipLifecycle = globalThis.PipCompanion.ContentPipLifecycle;
  const nativePipSource = pipLifecycle.getActivePipSource();
  const pipActive = pipLifecycle.isPipOpen();
  const sourceDocument = nativePipSource?.ownerDocument ?? document;
  if (!pipActive) replacedPipVideos = new WeakSet();
  const nativeSourceDisconnected = Boolean(
    nativePipSource && !nativePipSource.video.isConnected,
  );
  const current = state.sourceVideo;
  const nativeContainerReplacement = nativePipSource
    ? findReplacementVideo(nativePipSource.parent, current)
    : null;
  const detected = globalThis.PipCompanion.ContentVideo.findVideo(
    true,
    nativeSourceDisconnected,
  );
  const candidate = nativeContainerReplacement ?? detected;
  // 舊影片可能被放回原容器；只有再次播放時才允許重新接管 PiP。
  const found =
    candidate &&
    nativePipSource &&
    candidate.ownerDocument !== nativePipSource.ownerDocument
      ? null
      : candidate && replacedPipVideos.has(candidate) && candidate.paused
        ? null
        : candidate;
  let video = pipActive && current ? current : found;
  const pipVideoStalled =
    Boolean(
      state.pipWindow &&
      current &&
      (state.videoStash || (state.pipUi && state.pipUi.video !== current)),
    ) && globalThis.PipCompanion.ContentPipLifecycle.isPipVideoStalled();
  if (pipActive && current && !current.isConnected) {
    pipSourceRecoveryStartedAt ||= Date.now();
    const container = nativePipSource?.parent ?? state.videoStash?.parent;
    // 優先找原容器內的新影片；容器也被重建時才重新偵測主影片。
    const replacementInContainer =
      container?.isConnected && "querySelectorAll" in container
        ? Array.from(
            (container as ParentNode).querySelectorAll<HTMLVideoElement>(
              "video",
            ),
          ).find(
            (candidate) =>
              candidate.videoWidth > 0 &&
              !candidate.ended &&
              !globalThis.PipCompanion.ContentVideo.isPreviewVideo(candidate) &&
              (!replacedPipVideos.has(candidate) || !candidate.paused) &&
              !isPointerHoveringVideo(candidate),
          )
        : null;
    const replacement =
      replacementInContainer ??
      (container &&
      !container.isConnected &&
      found?.ownerDocument === sourceDocument &&
      found.videoWidth > 0 &&
      !found.ended &&
      !globalThis.PipCompanion.ContentVideo.isPreviewVideo(found)
        ? found
        : null);
    if (replacement) {
      video = replacement;
      pipSourceRecoveryStartedAt = 0;
    } else if (
      Date.now() - pipSourceRecoveryStartedAt <
      PIP_SOURCE_RECOVERY_WAIT_MS
    )
      return;
    else video = null;
  } else {
    pipSourceRecoveryStartedAt = 0;
    const sourceParent = nativePipSource?.parent ?? state.videoStash?.parent;
    const sameContainer = Boolean(
      sourceParent?.isConnected && found && sourceParent.contains(found),
    );
    // 舊影片移到 PiP 後仍是 connected，換片不能只靠元素是否離開 DOM 判斷。
    if (
      pipActive &&
      sourceParent &&
      current &&
      found &&
      found !== current &&
      found.ownerDocument === sourceDocument &&
      found.videoWidth > 0 &&
      !found.ended &&
      !globalThis.PipCompanion.ContentVideo.isPreviewVideo(found) &&
      !isPointerHoveringVideo(found) &&
      (!sourceParent.isConnected ||
        (sameContainer &&
          (current.paused ||
            current.ended ||
            current.readyState < 2 ||
            pipVideoStalled)))
    )
      video = found;
    else if (
      state.nextVideoRequested &&
      pipActive &&
      found &&
      found !== current &&
      !isPointerHoveringVideo(found) &&
      !globalThis.PipCompanion.ContentVideo.isPreviewVideo(found) &&
      found.videoWidth > 0 &&
      !found.ended
    )
      video = found; // 下一集換片才跟著切，避免誤綁廣告或預覽。
    else if (
      state.followPlaybackPip &&
      pipActive &&
      found &&
      found !== current &&
      !isPointerHoveringVideo(found) &&
      !globalThis.PipCompanion.ContentVideo.isPreviewVideo(found)
    ) {
      if (
        found.videoWidth > 0 &&
        !found.paused &&
        !found.ended &&
        (sameContainer || current?.paused === true)
      )
        video = found;
    }
    if (video === current && pipVideoStalled)
      globalThis.PipCompanion.ContentPipLifecycle.recoverStalledPipVideo();
  }
  if (IS_YOUTUBE) checkAndBindDanmakuChat();
  if (
    IS_TWITCH ||
    IS_BAHAMUT ||
    IS_HUYA ||
    IS_DOUYIN_LIVE ||
    isBilibiliLivePage()
  )
    checkAndBindSiteDanmaku();
  if (!video) {
    if (state.sourceVideo && !state.sourceVideo.isConnected) {
      globalThis.PipCompanion.ContentPipLifecycle.closePiP(true);
      state.sourceAbort?.abort();
      state.sourceAbort = null;
      state.sourceVideo = null;
      globalThis.PipCompanion.ContentSubtitles.setNativeSubtitleVideo(null);
    }
    checkAndBindExtraBilibiliDanmaku(null);
    return;
  }

  if (video !== state.sourceVideo) {
    if (pipActive && current) replacedPipVideos.add(current);
    globalThis.PipCompanion.ContentPipLifecycle.bindSourceVideo(video);
  } else if (
    state.nextVideoRequested &&
    state.nextPlaybackState &&
    (video.currentSrc || video.src || "") !== state.nextVideoSourceKey
  ) {
    globalThis.PipCompanion.ContentPlayback.applyPendingNextPlaybackState(
      video,
    );
    state.nextVideoRequested = false;
  }
  if (IS_BILIBILI && !isBilibiliLivePage())
    checkAndBindBilibiliDanmaku(state.sourceVideo);
  checkAndBindExtraBilibiliDanmaku(state.sourceVideo);
  globalThis.PipCompanion.ContentPlayback.updatePlaybackUi();
}

const SCAN_PIP_MS = 750;
const SCAN_PIP_HIDDEN_MS = 5000;
const SCAN_NEXT_VIDEO_MS = 150;
const SCAN_IDLE_MS = 2000;
const PIP_STALL_CHECK_MS = 750;

function checkPipVideoStall() {
  if (globalThis.PipCompanion?.perfCounters)
    globalThis.PipCompanion.perfCounters.stallChecks++;
  const pipLifecycle = globalThis.PipCompanion.ContentPipLifecycle;
  if (state.pipWindow?.closed) {
    void pipLifecycle.closePiP(false);
    return;
  }
  if (!pipLifecycle.isPipOpen()) return;
  const current = state.sourceVideo;
  if (!current) return;
  if (!current.isConnected) {
    scanPage();
    return;
  }
  const hasTrackedPipVideo = Boolean(
    state.pipWindow &&
    (state.videoStash || (state.pipUi && state.pipUi.video !== current)),
  );
  if (hasTrackedPipVideo && pipLifecycle.isPipVideoStalled()) {
    const nativePipSource = pipLifecycle.getActivePipSource();
    const sourceParent = nativePipSource?.parent ?? state.videoStash?.parent;
    if (
      !sourceParent?.isConnected ||
      findReplacementVideo(sourceParent, current)
    ) {
      scanPage();
      return;
    }
    pipLifecycle.recoverStalledPipVideo();
  }
}

function scheduleStallCheck() {
  window.clearTimeout(state.stallTimer);
  state.stallTimer = 0;
  if (!globalThis.PipCompanion.ContentPipLifecycle.isPipOpen()) return;
  state.stallTimer = window.setTimeout(() => {
    try {
      checkPipVideoStall();
    } finally {
      scheduleStallCheck();
    }
  }, PIP_STALL_CHECK_MS);
}

function getNextScanDelayMs(): number {
  const pipOpen = globalThis.PipCompanion.ContentPipLifecycle.isPipOpen();
  if (!pipOpen && state.pipSession.phase !== "active") return SCAN_IDLE_MS;
  if (state.nextVideoRequested) return SCAN_NEXT_VIDEO_MS;
  if (pipSourceRecoveryStartedAt > 0) return SCAN_PIP_MS;
  return document.hidden ? SCAN_PIP_HIDDEN_MS : SCAN_PIP_MS;
}

function scheduleScan() {
  window.clearTimeout(state.scanTimer);
  scheduleStallCheck();
  state.scanTimer = window.setTimeout(() => {
    try {
      if (
        !document.hidden ||
        globalThis.PipCompanion.ContentPipLifecycle.isPipOpen()
      )
        scanPage();
    } finally {
      scheduleScan();
    }
  }, getNextScanDelayMs());
}

function nudgeScan() {
  if (
    document.hidden &&
    !globalThis.PipCompanion.ContentPipLifecycle.isPipOpen()
  )
    return;
  try {
    scanPage();
  } finally {
    scheduleScan();
  }
}

async function requestPipHandoff(playedVideo?: HTMLVideoElement) {
  if (
    Date.now() < pipHandoffRetryAfter ||
    !state.followPlaybackPip ||
    !state.globalPipOpen ||
    state.globalPipSourcePlaying ||
    state.pipWindow ||
    state.pipHandoffPending
  )
    return;

  let video = playedVideo ?? state.sourceVideo;
  if (
    !playedVideo &&
    (!video || !video.isConnected || video.paused || video.ended)
  ) {
    video = globalThis.PipCompanion.ContentVideo.findVideo();
  }
  if (!video || video.paused || video.ended) return;
  if (globalThis.PipCompanion.ContentVideo.isPreviewVideo(video)) return;
  if (!playedVideo && isPointerHoveringVideo(video)) return;
  if (video !== state.sourceVideo)
    globalThis.PipCompanion.ContentPipLifecycle.bindSourceVideo(video);

  state.pipHandoffPending = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: "REQUEST_PIP_HANDOFF",
    } satisfies ExtensionMessage);
    if (response?.ok === true) pipHandoffRetryAfter = 0;
    else {
      pipHandoffRetryAfter = Date.now() + PIP_HANDOFF_RETRY_DELAY_MS;
      if (state.sourceVideo && !state.sourceVideo.paused)
        globalThis.PipCompanion.ContentFeedback.showPageToast(
          globalThis.PipCompanion.util.getMessage("contentHandoffFailed"),
        );
    }
  } catch {
    pipHandoffRetryAfter = Date.now() + PIP_HANDOFF_RETRY_DELAY_MS;
  } finally {
    state.pipHandoffPending = false;
  }
}

window.addEventListener("keydown", onPageKeyDown, true);
void chrome.runtime
  .sendMessage({ type: "GET_PIP_STATE" } satisfies ExtensionMessage)
  .then((res) => {
    state.globalPipOpen = res?.pipOpen === true;
    state.globalPipSourcePlaying = res?.sourcePlaying !== false;
  })
  .catch(() => {});

function nudgeScanAndSubtitles() {
  nudgeScan();
  if (state.pipUi) globalThis.PipCompanion.ContentSubtitles.refreshSubtitle();
}

window.addEventListener("yt-navigate-finish", () => {
  resetDanmakuVisibilityOnMediaChange();
  toggleFloatingComments(false);
  nudgeScanAndSubtitles();
});
window.addEventListener("yt-player-updated", nudgeScanAndSubtitles);
window.addEventListener(
  "message",
  (e) => {
    if (
      e.source === window &&
      e.origin === location.origin &&
      e.data?.type === "PIP_BILI_NAVIGATE"
    ) {
      resetDanmakuVisibilityOnMediaChange();
      toggleFloatingComments(false);
      nudgeScanAndSubtitles();
    }
  },
  { passive: true },
);
window.addEventListener("popstate", nudgeScanAndSubtitles, { passive: true });
window.addEventListener("hashchange", nudgeScanAndSubtitles, { passive: true });
document.addEventListener(
  "play",
  (e) => {
    pipHandoffRetryAfter = 0;
    nudgeScan();
    if (
      e.target instanceof HTMLVideoElement &&
      !globalThis.PipCompanion.ContentVideo.isPreviewVideo(e.target)
    )
      void requestPipHandoff(e.target);
  },
  true,
);

document.addEventListener("loadedmetadata", nudgeScan, true);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) nudgeScan();
  else scheduleScan();
});
window.addEventListener("resize", () => {
  if (document.body.classList.contains(FLOATING_COMMENTS_BODY_CLASS))
    updateFloatingCommentsDimensions();
});
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!document.body.classList.contains(FLOATING_COMMENTS_BODY_CLASS)) return;
    const comments = getFloatingCommentsRoot();
    const toggleBtn = document.querySelector(
      ".yt-floating-comments-btn, .bili-floating-comments-btn",
    );
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (
      comments &&
      !comments.contains(target) &&
      (!toggleBtn || !toggleBtn.contains(target))
    )
      toggleFloatingComments(false);
  },
  true,
);
scanPage();
scheduleScan();
