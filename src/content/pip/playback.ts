"use strict";

globalThis.PipCompanion.ContentPlayback = (() => {
  const t = globalThis.PipCompanion.util.getMessage;
  const icons = globalThis.PipCompanion?.icons;
  const VOLUME_ICON_PATH =
    icons?.VOLUME_PATH ||
    "M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-3-4.24v8.47a4.5 4.5 0 0 0 3-4.23z";
  const MUTED_VOLUME_ICON_PATH =
    icons?.VOLUME_MUTED_PATH ||
    "M3 9v6h4l5 5V4L7 9H3z M15.5 9.4 16.9 8l2.6 2.6L22.1 8l1.4 1.4-2.6 2.6 2.6 2.6-1.4 1.4-2.6-2.6-2.6 2.6-1.4-1.4 2.6-2.6z";
  const PLAYBACK_RATES = [
    0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75,
    4, 4.25, 4.5, 4.75, 5,
  ];
  const PLAYER_CONTAINERS = [
    "#movie_player",
    ".bpx-player",
    "#bilibili-player",
    ".bilibili-player",
    ".watch-video",
    "[data-uia='player']",
    "#ani_video",
    ".anime_video_area",
    ".anime-video-area",
    ".video-js",
  ];
  const NEXT_LABEL = /next|下一|下一个|下一個|다음/i;
  const NEXT_CONTENT_LABEL =
    /\b(?:video|lesson|episode)\b|(?:视频|視頻|影片|課程|课程|集)|(?:영상|강의|에피소드)|(?:動画|レッスン|エピソード)/i;
  const BILIBILI_NEXT_SELECTORS = [
    ".bpx-player-ctrl-next",
    ".bpx-player-ctrl-btn-next",
    ".bpx-player-ctrl-btn[aria-label*='下一']",
    ".bpx-player-ctrl-btn[title*='下一']",
    "[class*='next-episode']",
    "[class*='episode-next']",
  ];
  const NEXT_CONTROL_CACHE_MS = 800;
  const NEXT_RETRY_MS = 250;
  const NEXT_RETRY_LIMIT = 12;

  function getYouTubePlayer(): YouTubePlayer | null {
    return document.querySelector<YouTubePlayer>("#movie_player");
  }

  function getSourceVolumePercent() {
    return globalThis.PipCompanion.PipAudio.getVolumePercent(state.sourceVideo);
  }

  function setSourceVolumePercent(percent: number, unmute: boolean) {
    if (!applyingNextPlaybackState) cancelNextPlaybackRestore();
    const video = state.sourceVideo;
    if (!video) return;
    if (
      percent > 100 &&
      state.pipWindow &&
      !globalThis.PipCompanion.PipAudio.isActiveFor(video) &&
      !globalThis.PipCompanion.PipAudio.start(video, state.pipWindow)
    )
      percent = 100;

    globalThis.PipCompanion.PipAudio.setVolumePercent(
      video,
      percent,
      unmute,
      getYouTubePlayer(),
    );
    updatePlaybackUi();
  }

  function isLiveStream(video: HTMLVideoElement | null): boolean {
    if (!video) return false;

    if (video.readyState >= 1) {
      if (!Number.isFinite(video.duration) || video.duration === Infinity)
        return true;
    }

    const site = globalThis.PipCompanion.site;
    if (site.isYouTubeHost(location.hostname)) {
      if (document.documentElement.dataset.pipYtIsLive === "true") return true;
      const ytPlayer = getYouTubePlayer();
      if (ytPlayer?.getVideoData?.()?.isLive) return true;
      if (
        document.querySelector(
          "#movie_player.ytp-live, #movie_player.ytp-live .ytp-live-badge, ytd-watch-flexy[is-live], ytd-watch-flexy[is-live-stream]",
        )
      )
        return true;
      if (location.pathname.startsWith("/live/")) return true;
    }

    if (site.isTwitchHost(location.hostname)) {
      const isVod =
        /^\/(videos|\w+\/clip)\//.test(location.pathname) ||
        location.hostname.startsWith("clips.");
      if (
        !isVod &&
        (document.querySelector(
          '[data-a-target="live-indicator"], .live-channel-stream-information',
        ) ||
          !video.duration)
      )
        return true;
    }

    if (
      site.isBilibiliLiveHost(location.hostname) ||
      site.isDouyinLiveHost(location.hostname) ||
      document.querySelector("#live-player, .live-room-app")
    )
      return true;

    return false;
  }

  function isBilibiliPage(): boolean {
    const site = globalThis.PipCompanion.site;
    return (
      site.isBilibiliHost(location.hostname) ||
      site.isBilibiliLiveHost(location.hostname)
    );
  }

  function isUsableNextControl(el: NextControl): boolean {
    return (
      !el.disabled &&
      el.getAttribute("aria-disabled") !== "true" &&
      el.getClientRects().length > 0
    );
  }

  function getNextControlLabel(el: Element): string {
    return `${el.getAttribute("aria-label") ?? ""} ${
      el.getAttribute("title") ?? ""
    } ${el.textContent ?? ""}`;
  }

  function findByNextLabel(root: Document | Element): NextControl | null {
    const elements = root.querySelectorAll<NextControl>(
      "button, a, [role='button']",
    );
    for (const element of elements) {
      if (
        NEXT_LABEL.test(getNextControlLabel(element)) &&
        isUsableNextControl(element)
      )
        return element;
    }
    return null;
  }

  function findByNextContentLabel(root: Element): NextControl | null {
    const elements = root.querySelectorAll<NextControl>(
      "a[href], button, [role='button']",
    );
    for (const element of elements) {
      const label = getNextControlLabel(element);
      const hasNextRelation = element.matches("a[rel~='next']");
      const hasNextContentLabel =
        NEXT_LABEL.test(label) && NEXT_CONTENT_LABEL.test(label);
      if (
        (hasNextRelation || hasNextContentLabel) &&
        isUsableNextControl(element)
      )
        return element;
    }
    return null;
  }

  function findNextControl(): NextControl | null {
    if (
      globalThis.PipCompanion.site.isYouTubeHost(location.hostname) &&
      globalThis.PipCompanion.ContentPlaylist.getNextItemState() ===
        "unavailable"
    )
      return null;

    if (isBilibiliPage()) {
      for (const selector of BILIBILI_NEXT_SELECTORS) {
        const candidate = document.querySelector<NextControl>(selector);
        if (candidate && isUsableNextControl(candidate)) return candidate;
      }
      if (!globalThis.PipCompanion.ContentPlaylist.getPlaylist()) return null;
      return null;
    }

    const known =
      document.querySelector<NextControl>("#movie_player .ytp-next-button") ??
      document.querySelector<NextControl>('[data-uia="control-next"]') ??
      document.querySelector<NextControl>(
        '[data-uia="next-episode-seamless-button"]',
      );
    if (known && isUsableNextControl(known)) return known;
    for (const containerSelector of PLAYER_CONTAINERS) {
      const container = document.querySelector(containerSelector);
      const candidate = container && findByNextLabel(container);
      if (candidate) return candidate;
    }
    for (const region of document.querySelectorAll("main, article")) {
      const candidate = findByNextContentLabel(region);
      if (candidate) return candidate;
    }
    return null;
  }

  function findNextControlCached() {
    if (Date.now() - state.nextControlCacheAt < NEXT_CONTROL_CACHE_MS) {
      if (!state.nextControlCache || state.nextControlCache.isConnected)
        return state.nextControlCache;
    }

    state.nextControlCacheAt = Date.now();
    state.nextControlCache = findNextControl();
    return state.nextControlCache;
  }

  function getVideoSourceKey(video: HTMLVideoElement): string {
    return video.currentSrc || video.src || "";
  }

  let nextRequestTimer = 0;
  let nextRestoreTimer = 0;
  let applyingNextPlaybackState = false;
  let playlistStateCacheAt = 0;
  let playlistStateCacheHref = "";
  let cachedNextItemState: PlaylistNextItemState = "unknown";
  let cachedHasPlaylist = false;

  interface PlaybackUiSnapshot {
    playText?: string;
    playLabel?: string;
    speedText?: string;
    speedLabel?: string;
    speedValue?: string;
    volumeLabel?: string;
    volumePathD?: string;
    volumeSliderValue?: string;
    volumeSliderMax?: string;
    volumeInputValue?: string;
    timeCurrentValue?: string;
    timeCurrentSize?: number;
    timeDurationText?: string;
    timeDurationHidden?: boolean;
    miniProgressWidth?: string;
    miniProgressNow?: string;
    progressDisabled?: boolean;
    progressValueText?: string;
    progressValue?: string;
    nextDisabled?: boolean;
    nextHidden?: boolean;
    playlistHidden?: boolean;
    speedControlHidden?: boolean;
  }

  const playbackUiCache = new WeakMap<PipUiHandle, PlaybackUiSnapshot>();

  function getPlaybackUiSnapshot(pipUi: PipUiHandle): PlaybackUiSnapshot {
    let snapshot = playbackUiCache.get(pipUi);
    if (!snapshot) {
      snapshot = {};
      playbackUiCache.set(pipUi, snapshot);
    }
    return snapshot;
  }

  function invalidatePlaylistStateCache() {
    playlistStateCacheAt = 0;
    playlistStateCacheHref = "";
  }

  function getPlaylistUiStateCached(): {
    nextItemState: PlaylistNextItemState;
    hasPlaylist: boolean;
  } {
    const now = Date.now();
    const href = location.href ?? "";
    if (
      playlistStateCacheAt > 0 &&
      href === playlistStateCacheHref &&
      now - playlistStateCacheAt < NEXT_CONTROL_CACHE_MS
    ) {
      return {
        nextItemState: cachedNextItemState,
        hasPlaylist: cachedHasPlaylist,
      };
    }
    playlistStateCacheAt = now;
    playlistStateCacheHref = href;
    cachedNextItemState =
      globalThis.PipCompanion.ContentPlaylist.getNextItemState();
    cachedHasPlaylist = globalThis.PipCompanion.ContentPlaylist.hasPlaylist();
    return {
      nextItemState: cachedNextItemState,
      hasPlaylist: cachedHasPlaylist,
    };
  }

  function recordPlaybackDomWrite() {
    if (globalThis.PipCompanion?.perfCounters)
      globalThis.PipCompanion.perfCounters.playbackUiDomWrites++;
  }

  function cancelNextPlaybackRestore() {
    window.clearInterval(nextRestoreTimer);
    nextRestoreTimer = 0;
  }

  function cancelNextVideoRequest() {
    window.clearTimeout(nextRequestTimer);
    nextRequestTimer = 0;
    window.clearTimeout(state.nextClickTimer);
    state.nextClickTimer = 0;
    state.nextClickPending = false;
    state.nextVideoRequested = false;
    state.nextPlaybackState = null;
    state.nextVideoSourceKey = "";
    invalidatePlaylistStateCache();
    cancelNextPlaybackRestore();
  }

  function prepareNextVideoRequest() {
    cancelNextVideoRequest();
    const video = state.sourceVideo;
    if (!video) return;
    state.nextVideoSourceKey = getVideoSourceKey(video);
    state.nextPlaybackState = {
      volumePercent: Math.round(
        globalThis.PipCompanion.PipAudio.getVolumePercent(video, true),
      ),
      muted: video.muted || video.volume === 0,
      playbackRate: video.playbackRate,
    };
    state.nextVideoRequested = true;
    nextRequestTimer = window.setTimeout(cancelNextVideoRequest, 5000);
  }

  function applyPendingNextPlaybackState(video: HTMLVideoElement) {
    const pending = state.nextPlaybackState;
    if (!pending) return;
    cancelNextVideoRequest();

    const apply = () => {
      if (!state.pipWindow || state.sourceVideo !== video || video.ended) {
        cancelNextPlaybackRestore();
        return;
      }
      if (!isLiveStream(video) && Number.isFinite(pending.playbackRate)) {
        try {
          video.playbackRate = pending.playbackRate;
          getYouTubePlayer()?.setPlaybackRate?.(pending.playbackRate);
        } catch {
          // 平台可能限制直播或特定影片
        }
      }
      applyingNextPlaybackState = true;
      try {
        setSourceVolumePercent(pending.volumePercent, !pending.muted);
        if (pending.muted) {
          try {
            getYouTubePlayer()?.mute?.();
          } catch {
            // API 不可用時仍保留影片靜音。
          }
          video.muted = true;
        }
        updatePlaybackUi();
      } finally {
        applyingNextPlaybackState = false;
      }
    };

    // 各平台可能在換片後重設設定，短時間內重套用。
    apply();
    let attempts = 0;
    nextRestoreTimer = window.setInterval(() => {
      apply();
      attempts++;
      if (attempts >= 16) cancelNextPlaybackRestore();
    }, 150);
  }

  function playNextVideo() {
    const nextItemState =
      globalThis.PipCompanion.ContentPlaylist.getNextItemState();
    if (nextItemState === "unavailable") return;
    if (
      nextItemState === "available" &&
      !globalThis.PipCompanion.site.isYouTubeHost(location.hostname)
    ) {
      const playlist = globalThis.PipCompanion.ContentPlaylist.getPlaylist();
      if (playlist) {
        globalThis.PipCompanion.ContentPlaylist.selectPlaylistItem(
          playlist.currentIndex + 1,
          prepareNextVideoRequest,
        );
        return;
      }
    }
    prepareNextVideoRequest();
    const player = getYouTubePlayer();
    if (player?.nextVideo && nextItemState === "available") {
      try {
        player.nextVideo();
        return;
      } catch {
        // 失敗則改用看得見的下一集按鈕
      }
    }

    if (state.nextClickPending) return;
    state.nextClickPending = true;
    tryNextOnce(0);
  }

  function tryNextOnce(attempt: number) {
    const control = findNextControl();
    if (
      control &&
      !control.disabled &&
      control.getAttribute("aria-disabled") !== "true"
    ) {
      state.nextClickPending = false;
      control.click();
      return;
    }
    if (attempt >= NEXT_RETRY_LIMIT) {
      cancelNextVideoRequest();
      return;
    }
    window.clearTimeout(state.nextClickTimer);
    state.nextClickTimer = window.setTimeout(
      () => tryNextOnce(attempt + 1),
      NEXT_RETRY_MS,
    );
  }

  function updatePlaybackControlsUi(
    video: HTMLVideoElement,
    pipUi: PipUiHandle,
    snapshot: PlaybackUiSnapshot,
  ) {
    const playText = video.paused ? "▶" : "Ⅱ";
    if (snapshot.playText !== playText) {
      snapshot.playText = playText;
      pipUi.playButton.textContent = playText;
      recordPlaybackDomWrite();
    }
    const playLabel = video.paused ? t("pipPlayVideo") : t("pipPauseVideo");
    if (snapshot.playLabel !== playLabel) {
      snapshot.playLabel = playLabel;
      pipUi.playButton.setAttribute("aria-label", playLabel);
      recordPlaybackDomWrite();
    }
    const playbackRate = Math.round(video.playbackRate * 100) / 100;
    const speedLabel = `${playbackRate}×`;
    if (snapshot.speedText !== speedLabel) {
      snapshot.speedText = speedLabel;
      pipUi.speedButton.textContent = speedLabel;
      recordPlaybackDomWrite();
    }
    const speedAriaLabel = t("pipPlaybackSpeed", speedLabel);
    if (snapshot.speedLabel !== speedAriaLabel) {
      snapshot.speedLabel = speedAriaLabel;
      pipUi.speedButton.setAttribute("aria-label", speedAriaLabel);
      recordPlaybackDomWrite();
    }
    const speedValue = String(playbackRate);
    if (
      snapshot.speedValue !== speedValue ||
      pipUi.speedSlider.value !== speedValue
    ) {
      snapshot.speedValue = speedValue;
      pipUi.speedSlider.value = speedValue;
      recordPlaybackDomWrite();
    }
  }

  function updateVolumeUi(
    video: HTMLVideoElement,
    pipUi: PipUiHandle,
    muted: boolean,
    snapshot: PlaybackUiSnapshot,
  ) {
    const volumeLabel = muted ? t("pipUnmute") : t("pipMute");
    if (snapshot.volumeLabel !== volumeLabel) {
      snapshot.volumeLabel = volumeLabel;
      pipUi.volumeButton.setAttribute("aria-label", volumeLabel);
      recordPlaybackDomWrite();
    }
    const volumePathD = muted ? MUTED_VOLUME_ICON_PATH : VOLUME_ICON_PATH;
    if (snapshot.volumePathD !== volumePathD) {
      snapshot.volumePathD = volumePathD;
      pipUi.volumePath.setAttribute("d", volumePathD);
      recordPlaybackDomWrite();
    }
    const volumePercent = Math.round(getSourceVolumePercent());
    const volumeStr = String(volumePercent);
    const maxStr = String(globalThis.PipCompanion.PipAudio.maxVolume(video));
    if (
      snapshot.volumeSliderMax !== maxStr ||
      pipUi.volumeSlider.max !== maxStr
    ) {
      snapshot.volumeSliderMax = maxStr;
      pipUi.volumeSlider.max = maxStr;
      recordPlaybackDomWrite();
    }
    if (
      snapshot.volumeSliderValue !== volumeStr ||
      pipUi.volumeSlider.value !== volumeStr
    ) {
      snapshot.volumeSliderValue = volumeStr;
      pipUi.volumeSlider.value = volumeStr;
      recordPlaybackDomWrite();
    }
    if (
      pipUi.volumeValue.ownerDocument.activeElement !== pipUi.volumeValue &&
      (snapshot.volumeInputValue !== volumeStr ||
        pipUi.volumeValue.value !== volumeStr)
    ) {
      snapshot.volumeInputValue = volumeStr;
      pipUi.volumeValue.value = volumeStr;
      recordPlaybackDomWrite();
    }
  }

  function updateTimelineUi(
    video: HTMLVideoElement,
    pipUi: PipUiHandle,
    isLive: boolean,
    snapshot: PlaybackUiSnapshot,
  ) {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const durationText = globalThis.PipCompanion.util.formatTime(duration);
    const currentTimeText = globalThis.PipCompanion.util.formatTime(
      video.currentTime,
    );
    if (pipUi.timeCurrent.ownerDocument.activeElement !== pipUi.timeCurrent) {
      if (
        snapshot.timeCurrentValue !== currentTimeText ||
        pipUi.timeCurrent.value !== currentTimeText
      ) {
        snapshot.timeCurrentValue = currentTimeText;
        pipUi.timeCurrent.value = currentTimeText;
        recordPlaybackDomWrite();
      }
      const nextSize = Math.max(4, currentTimeText.length);
      if (snapshot.timeCurrentSize !== nextSize) {
        snapshot.timeCurrentSize = nextSize;
        pipUi.timeCurrent.size = nextSize;
        recordPlaybackDomWrite();
      }
    }

    const formattedDuration = `/ ${durationText}`;
    if (snapshot.timeDurationText !== formattedDuration) {
      snapshot.timeDurationText = formattedDuration;
      pipUi.timeDuration.textContent = formattedDuration;
      recordPlaybackDomWrite();
    }
    if (snapshot.timeDurationHidden !== isLive) {
      snapshot.timeDurationHidden = isLive;
      pipUi.timeDuration.hidden = isLive;
      recordPlaybackDomWrite();
    }
    const progressPercent =
      duration > 0 && Number.isFinite(video.currentTime)
        ? Math.max(0, Math.min(100, (video.currentTime / duration) * 100))
        : 0;
    const roundedPercent = Math.round(progressPercent * 100) / 100;
    const miniWidth = `${roundedPercent}%`;
    if (snapshot.miniProgressWidth !== miniWidth) {
      snapshot.miniProgressWidth = miniWidth;
      pipUi.miniProgressFill.style.width = miniWidth;
      recordPlaybackDomWrite();
    }
    const miniNow = String(Math.round(progressPercent));
    if (snapshot.miniProgressNow !== miniNow) {
      snapshot.miniProgressNow = miniNow;
      pipUi.miniProgress.setAttribute("aria-valuenow", miniNow);
      recordPlaybackDomWrite();
    }

    const progressDisabled = duration <= 0;
    if (snapshot.progressDisabled !== progressDisabled) {
      snapshot.progressDisabled = progressDisabled;
      pipUi.progress.disabled = progressDisabled;
      recordPlaybackDomWrite();
    }
    const progressValueText = isLive
      ? currentTimeText
      : `${currentTimeText} / ${durationText}`;
    if (snapshot.progressValueText !== progressValueText) {
      snapshot.progressValueText = progressValueText;
      pipUi.progress.setAttribute("aria-valuetext", progressValueText);
      recordPlaybackDomWrite();
    }
    if (pipUi.progress.ownerDocument.activeElement !== pipUi.progress) {
      const progressValue =
        duration > 0
          ? String(Math.round((video.currentTime / duration) * 1000))
          : "0";
      if (
        snapshot.progressValue !== progressValue ||
        pipUi.progress.value !== progressValue
      ) {
        snapshot.progressValue = progressValue;
        pipUi.progress.value = progressValue;
        recordPlaybackDomWrite();
      }
    }
  }

  function updateNextAndPlaylistUi(
    pipUi: PipUiHandle,
    player: YouTubePlayer | null,
    snapshot: PlaybackUiSnapshot,
  ) {
    const nextControl = findNextControlCached();
    const nextControlUsable = Boolean(
      nextControl &&
      !nextControl.disabled &&
      nextControl.getAttribute("aria-disabled") !== "true",
    );
    const { nextItemState, hasPlaylist } = getPlaylistUiStateCached();
    const isYouTube = globalThis.PipCompanion.site.isYouTubeHost(
      location.hostname,
    );
    const canPlayNext =
      nextItemState === "available"
        ? !isYouTube || Boolean(player?.nextVideo) || nextControlUsable
        : nextItemState === "unknown" && nextControlUsable;
    const nextDisabled = !canPlayNext;
    if (snapshot.nextDisabled !== nextDisabled) {
      snapshot.nextDisabled = nextDisabled;
      pipUi.nextButton.disabled = nextDisabled;
      recordPlaybackDomWrite();
    }
    if (snapshot.nextHidden !== nextDisabled) {
      snapshot.nextHidden = nextDisabled;
      pipUi.nextButton.hidden = nextDisabled;
      recordPlaybackDomWrite();
    }
    const playlistHidden = !hasPlaylist;
    if (snapshot.playlistHidden !== playlistHidden) {
      snapshot.playlistHidden = playlistHidden;
      pipUi.playlistButton.hidden = playlistHidden;
      recordPlaybackDomWrite();
      if (playlistHidden) {
        if (!pipUi.playlistPanel.hidden) {
          pipUi.playlistPanel.hidden = true;
          recordPlaybackDomWrite();
        }
        pipUi.playlistButton.setAttribute("aria-expanded", "false");
        recordPlaybackDomWrite();
      }
    } else if (playlistHidden && !pipUi.playlistPanel.hidden) {
      pipUi.playlistPanel.hidden = true;
      recordPlaybackDomWrite();
      pipUi.playlistButton.setAttribute("aria-expanded", "false");
      recordPlaybackDomWrite();
    }
  }

  function updatePlaybackUi() {
    if (globalThis.PipCompanion?.perfCounters)
      globalThis.PipCompanion.perfCounters.playbackUiUpdates++;
    const video = state.sourceVideo;
    const pipUi = state.pipUi;
    if (!video || !pipUi) return;

    const snapshot = getPlaybackUiSnapshot(pipUi);
    const isLive = isLiveStream(video);
    const player = getYouTubePlayer();
    let muted = video.muted || video.volume === 0;
    try {
      muted = muted || Boolean(player?.isMuted?.());
    } catch {
      // YouTube 播放器 API 不可用時，改用 media 元素的靜音狀態。
    }

    updatePlaybackControlsUi(video, pipUi, snapshot);
    updateVolumeUi(video, pipUi, muted, snapshot);
    updateTimelineUi(video, pipUi, isLive, snapshot);
    updateNextAndPlaylistUi(pipUi, player, snapshot);
    if (snapshot.speedControlHidden !== isLive) {
      snapshot.speedControlHidden = isLive;
      pipUi.speedControl.hidden = isLive;
      recordPlaybackDomWrite();
    }
  }

  function togglePlayback() {
    if (!state.sourceVideo) return;
    const willPlay = state.sourceVideo.paused;
    if (willPlay) void state.sourceVideo.play().catch(() => {});
    else state.sourceVideo.pause();
    globalThis.PipCompanion.ContentFeedback.showPlaybackFeedback(!willPlay);
  }

  function adjustPlaybackRate(direction: number) {
    cancelNextPlaybackRestore();
    const video = state.sourceVideo;
    if (!video || isLiveStream(video)) return;
    let nextRate;
    if (direction > 0)
      nextRate = PLAYBACK_RATES.find(
        (rate) => rate > video.playbackRate + 0.001,
      );
    else {
      for (let index = PLAYBACK_RATES.length - 1; index >= 0; index--) {
        const rate = PLAYBACK_RATES[index];
        if (rate !== undefined && rate < video.playbackRate - 0.001) {
          nextRate = rate;
          break;
        }
      }
    }

    if (nextRate === undefined)
      nextRate =
        direction > 0 ? (PLAYBACK_RATES.at(-1) ?? 1) : (PLAYBACK_RATES[0] ?? 1);
    video.playbackRate = nextRate;
    updatePlaybackUi();
  }

  function togglePlaybackRate() {
    cancelNextPlaybackRestore();
    const video = state.sourceVideo;
    if (!video || isLiveStream(video)) return;
    if (Math.abs(video.playbackRate - 1) > 0.001) {
      state.lastNonOneRate = video.playbackRate;
      video.playbackRate = 1;
    } else video.playbackRate = state.lastNonOneRate;
    updatePlaybackUi();
  }

  function toggleMute() {
    cancelNextPlaybackRestore();
    if (!state.sourceVideo) return;
    globalThis.PipCompanion.PipAudio.toggleMute(
      state.sourceVideo,
      getYouTubePlayer(),
    );
    updatePlaybackUi();
    globalThis.PipCompanion.ContentFeedback.showVolumeFeedback();
  }

  function toggleSubtitles() {
    const enabled = !state.subtitlessOn;
    globalThis.PipCompanion.ContentSubtitles.setSubtitlesEnabledFromPipShortcut(
      enabled,
    );
    globalThis.PipCompanion.ContentFeedback.showFeedback(
      enabled ? t("pipSubtitlesOn") : t("pipSubtitlesOff"),
    );
  }

  function toggleDanmakuFromShortcut() {
    if (!isDanmakuEnabled()) return;
    const visible = toggleDanmaku();
    globalThis.PipCompanion.ContentFeedback.showFeedback(
      t(visible ? "pipDanmakuOn" : "pipDanmakuOff"),
    );
  }

  function resizePipWindow(
    innerWidth: number,
    width: number,
    height: number,
  ): Promise<ResizePipResult> {
    return chrome.runtime.sendMessage({
      type: "RESIZE_PIP_WINDOW",
      innerWidth,
      width,
      height,
    } satisfies ExtensionMessage);
  }

  return {
    VOLUME_ICON_PATH,
    getSourceVolumePercent,
    setSourceVolumePercent,
    playNextVideo,
    getPlaylist: globalThis.PipCompanion.ContentPlaylist.getPlaylist,
    selectPlaylistItem: (i: number) =>
      globalThis.PipCompanion.ContentPlaylist.selectPlaylistItem(
        i,
        prepareNextVideoRequest,
      ),
    applyPendingNextPlaybackState,
    cancelNextVideoRequest,
    cancelNextPlaybackRestore,
    updatePlaybackUi,
    togglePlayback,
    adjustPlaybackRate,
    togglePlaybackRate,
    toggleMute,
    toggleSubtitles,
    toggleDanmakuFromShortcut,
    isLiveStream,
    resizePipWindow,
  };
})();
