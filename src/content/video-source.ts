"use strict";

globalThis.PipCompanion.ContentVideo = (() => {
  const PREVIEW_ANCESTORS =
    'ytd-thumbnail, ytd-rich-grid-media, ytd-compact-video-renderer, ytd-video-renderer, ytd-video-preview, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-compact-video-renderer, ytm-reel-item-renderer, #inline-preview-player, .ytp-inline-preview, .bili-video-card, .bili-video-card__wrap, .bpx-player-inline-area, .video-page-card, .video-card, .thumbnail-preview, [data-a-target="preview-card"], [data-a-target="video-preview"], .preview-card, .channel-card, .previewModal--container, [data-uia="previewModal"]';
  const PREFERRED_SELECTORS = [
    "video.html5-main-video", // YouTube
    '[data-a-target="video-player"] video', // Twitch main player
    ".video-player video", // Twitch
    ".video-player__container video", // Twitch
    ".video-player__default-player video", // Twitch
    ".bpx-player-video-wrap video", // Bilibili
    ".bilibili-player-video video", // Bilibili
    "#ani_video_html5_api", // Bahamut
    ".anime_video_area video", // Bahamut
    ".douyin-player video", // Douyin Live
    ".__livingPlayer__ video", // Douyin Live
  ];
  const DOUYIN_LIVE_PLAYER_CONTAINERS = ".douyin-player, .__livingPlayer__";

  function isDouyinLivePage(): boolean {
    return (
      globalThis.PipCompanion.site?.isDouyinLiveHost?.(
        globalThis.location?.hostname ?? "",
      ) ?? false
    );
  }

  function getDocumentPip() {
    return window.documentPictureInPicture ?? null;
  }

  function isPreviewVideo(el: Element) {
    let node: Node | null = el;
    while (node) {
      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.matches(PREVIEW_ANCESTORS)) return true;
        if (element.parentElement) {
          node = element.parentElement;
          continue;
        }
      }
      const root = node.getRootNode();
      node = root.nodeType === 11 ? (root as ShadowRoot).host : null;
    }
    return false;
  }

  function scoreVideo(video: HTMLVideoElement, allowUnloaded = false): number {
    if (!video || !video.isConnected || isPreviewVideo(video)) return -1;
    const width = video.videoWidth || 0;
    const height = video.videoHeight || 0;
    let area = width * height;
    if (area === 0) {
      if (allowUnloaded) area = 1;
      else {
        const hasSource = Boolean(
          video.currentSrc ||
          video.src ||
          video.srcObject ||
          video.querySelector("source[src]"),
        );
        const rect = video.getBoundingClientRect();
        if (!hasSource || rect.width <= 0 || rect.height <= 0) return -1;
        area = 1;
      }
    }

    let score = area;
    // 抖音直播主串流為 Infinity duration，優先於同容器內的有限長度禮物特效動畫。
    if (
      isDouyinLivePage() &&
      video.readyState >= 1 &&
      !Number.isFinite(video.duration)
    )
      score += 2e9;
    // 正在播放中（未暫停且未結束）優先權最高，避免抓到靜態或暫停的殘留節點。
    if (!video.paused && !video.ended) score += 1e9;
    // 已載入目前影格或具備足夠資料
    if (video.readyState >= 2) score += 1e6;
    // 時間戳大於 0（已開始播放）
    if (video.currentTime > 0) score += 1e4;
    // 扣除已結束的影片
    if (video.ended) score -= 5e8;

    return score;
  }

  function pickBestVideo(
    videos: Iterable<HTMLVideoElement>,
    allowUnloaded = false,
  ): HTMLVideoElement | null {
    let best: HTMLVideoElement | null = null;
    let bestScore = -1;
    for (const video of videos) {
      const score = scoreVideo(video, allowUnloaded);
      if (score > bestScore) {
        bestScore = score;
        best = video;
      }
    }
    return best;
  }

  function collectVideosDeep(
    root: Document | ShadowRoot,
    out: HTMLVideoElement[],
  ): void {
    for (const video of root.querySelectorAll("video")) out.push(video);

    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) collectVideosDeep(element.shadowRoot, out);
    }

    for (const frame of root.querySelectorAll("iframe")) {
      let doc: Document | null;
      try {
        doc = frame.contentDocument;
      } catch {
        continue;
      }
      if (doc) collectVideosDeep(doc, out);
    }
  }

  const DEEP_SCAN_MS = 5000;

  function findVideo(
    includeDeep = true,
    forceDeep = false,
  ): HTMLVideoElement | null {
    for (const selector of PREFERRED_SELECTORS) {
      const preferred = pickBestVideo(
        document.querySelectorAll<HTMLVideoElement>(selector),
        true,
      );
      if (preferred) return preferred;
    }

    // 抖音直播主影片移入 PiP 後，只要主播放器容器仍在頁面上，
    // 不退回全頁掃描，避免換綁到禮物特效或推薦預覽影片。
    if (
      isDouyinLivePage() &&
      document.querySelector(DOUYIN_LIVE_PLAYER_CONTAINERS)
    )
      return null;

    const light = pickBestVideo(document.querySelectorAll("video"));
    if (light) return light;

    if (
      !forceDeep &&
      state.deepVideoCache?.isConnected &&
      scoreVideo(state.deepVideoCache) > 0
    )
      return state.deepVideoCache;
    if (!includeDeep) return null;
    if (!forceDeep && Date.now() - state.lastDeepScan < DEEP_SCAN_MS)
      return state.deepVideoCache && scoreVideo(state.deepVideoCache) > 0
        ? state.deepVideoCache
        : null;
    state.lastDeepScan = Date.now();
    const collected: HTMLVideoElement[] = [];
    collectVideosDeep(document, collected);
    state.deepVideoCache = pickBestVideo(collected);
    return state.deepVideoCache;
  }

  return {
    getDocumentPip,
    findVideo,
    isPreviewVideo,
  };
})();
