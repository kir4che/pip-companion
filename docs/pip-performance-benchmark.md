# PiP 效能基準量測與開關矩陣指南

本文件定義 `pip-companion` 自訂 Document Picture-in-Picture（PiP）與 Chrome 原生 PiP 的人工基準量測流程、指標採集腳本與功能開關成本矩陣，供每次涉及渲染路徑、掃描排程或覆蓋層改動前後對照驗證。

---

## 1. 測試環境與目標站點

- **瀏覽器**：Google Chrome 穩定版（無其他干擾影片播放的擴充功能，硬體加速開啟）
- **畫質統一**：`1080p60`（60fps 能明顯放大掉幀、每幀濾鏡與主執行緒卡頓差異）
- **PiP 視窗尺寸**：預設 `640×360`（並額外抽測放大至 `960×540` 時的 GPU 濾鏡成本）
- **每組取樣時間**：穩定播放 **30 秒**（避開前 3 秒緩衝與畫質切換期）
- **必測站點與路徑差異**：
  1. **YouTube**（1080p60 一般影片 + 含聊天室重播 VOD）：直接搬移來源 `<video>` 至 Document PiP 視窗
  2. **Bilibili**（1080p60 高彈幕影片 + 含 AI/CC 字幕影片）：保留原頁播放器 `<video>`，以 `captureStream()` 輸出至 PiP `<video>`
  3. **Hahow**（1080p 課程影片 + 字幕開啟）：保留原頁 `<video>`（`opacity: 0`），以 `captureStream()` 輸出至 PiP `<video>`

---

## 2. 對照組與三種運作狀態

每個站點皆須比較 **Chrome 原生 PiP** 與 **自訂 Document PiP** 在以下三種狀態的表現：

1. **播放中（原分頁可見）**：雙視窗同時在畫面上（例如並排或雙螢幕）
2. **暫停中（PiP 開啟）**：確認計時器、字幕時鐘、彈幕動畫與 UI 更新在暫停時無空轉消耗
3. **PiP 開啟且主分頁隱藏（`document.hidden === true`）**：最常見的實際使用情境，使用者切到其他分頁或應用程式工作，僅保留浮動 PiP 視窗

> **如何觸發 Chrome 原生 PiP 作為基準**：暫時停用擴充功能（或在 DevTools Console 執行 `document.querySelector("video").requestPictureInPicture()`），在相同影片區段與相同視窗大小下量測 30 秒。

---

## 3. 量測指標與採集方式

### 3.1 Console 自動採集腳本（掉幀、Long Tasks、內部計數器）

在目標影片分頁的 DevTools Console（若要同時讀取擴充功能 `perfCounters`，請在 Console 上方執行環境下拉選單切換至 **`Subtitle & Danmaku PiP`** isolated world；若只量測原生 PiP 則留在 `top`）貼上以下腳本：

```js
globalThis.__measurePipPerf = async (durationSec = 30, label = "sample") => {
  const sourceVideo = document.querySelector("video");
  const pipWindow = window.documentPictureInPicture?.window ?? null;
  const pipVideo = pipWindow?.document.querySelector("video") ?? null;
  if (!sourceVideo) throw new Error("找不到來源 <video>");

  const readQuality = (video) => {
    if (!video || typeof video.getVideoPlaybackQuality !== "function")
      return null;
    const q = video.getVideoPlaybackQuality();
    return {
      total: q.totalVideoFrames,
      dropped: q.droppedVideoFrames,
    };
  };

  const readCounters = () => ({
    ...(globalThis.PipCompanion?.perfCounters ?? {}),
  });

  let longTaskCount = 0;
  let longTaskTotalMs = 0;
  let longTaskMaxMs = 0;
  const observer =
    typeof PerformanceObserver === "function"
      ? new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            longTaskCount++;
            longTaskTotalMs += entry.duration;
            if (entry.duration > longTaskMaxMs) longTaskMaxMs = entry.duration;
          }
        })
      : null;
  try {
    observer?.observe({ entryTypes: ["longtask"] });
  } catch {}

  const startAt = performance.now();
  const sourceStart = readQuality(sourceVideo);
  const pipStart =
    pipVideo && pipVideo !== sourceVideo ? readQuality(pipVideo) : null;
  const countersStart = readCounters();

  await new Promise((resolve) => setTimeout(resolve, durationSec * 1000));

  observer?.disconnect();
  const elapsedSec = (performance.now() - startAt) / 1000;
  const sourceEnd = readQuality(sourceVideo);
  const pipEnd =
    pipVideo && pipVideo !== sourceVideo ? readQuality(pipVideo) : null;
  const countersEnd = readCounters();

  const diffQuality = (a, b) => {
    if (!a || !b) return null;
    const total = b.total - a.total;
    const dropped = b.dropped - a.dropped;
    return {
      totalFrames: total,
      droppedFrames: dropped,
      fps: Number((total / elapsedSec).toFixed(1)),
      dropRatePercent:
        total > 0 ? Number(((dropped / total) * 100).toFixed(2)) : 0,
    };
  };

  const counterDelta = {};
  for (const key of Object.keys(countersEnd)) {
    counterDelta[key] = (countersEnd[key] ?? 0) - (countersStart[key] ?? 0);
  }

  const report = {
    label,
    elapsedSec: Number(elapsedSec.toFixed(2)),
    documentHidden: document.hidden,
    pipMode: pipWindow
      ? pipVideo === sourceVideo
        ? "document-pip-direct"
        : "document-pip-captureStream"
      : document.pictureInPictureElement
        ? "native-pip"
        : "inline",
    sourceVideoQuality: diffQuality(sourceStart, sourceEnd),
    pipStreamVideoQuality: diffQuality(pipStart, pipEnd),
    longTasks: {
      count: longTaskCount,
      totalMs: Number(longTaskTotalMs.toFixed(1)),
      maxMs: Number(longTaskMaxMs.toFixed(1)),
    },
    countersDelta: counterDelta,
  };
  console.table({
    source: report.sourceVideoQuality,
    pipCopy: report.pipStreamVideoQuality,
  });
  console.log("[PiP Perf Report]", report);
  return report;
};
```

使用範例：

```js
// 切到其他分頁前執行，30 秒後回來看結果：
void __measurePipPerf(30, "YouTube-1080p60-custom-pip-hidden");
```

### 3.2 Chrome Performance 與系統 CPU / GPU 記錄

1. **Chrome 工作管理員（`Shift + Esc`）**：
   - 記錄「目標影片分頁（Tab）」、「GPU 程序（GPU Process）」與「擴充功能背景程序（Service Worker）」三者的 **CPU %**。
   - macOS 可同步對照「活動監視器（Activity Monitor）」中 `Google Chrome Helper (Renderer)` 與 `Google Chrome Helper (GPU)` 的 `% CPU`、`% GPU` 與 `Energy Impact`。
2. **Chrome DevTools → Performance 面板**：
   - 錄製 10～15 秒播放區段，記錄 Summary 中的 **Scripting（Main-thread busy time ms/s）**、**Rendering（Style + Layout ms/s）**、**Painting / GPU**，以及 Frames 軌的紅色掉幀標記與 Long Tasks（>50ms）。
3. **開啟延遲與關閉還原檢查**：
   - 觸發快捷鍵或 Popup「開啟子母畫面」到 PiP 視窗顯示畫面的耗時（目標 `< 150ms`，快速開關壓力測試 `< 1000ms`）。
   - 關閉 PiP 後確認：原頁 `<video>` 回到原容器（`parentElement` 正確）、樣式（如 Hahow `opacity`）與原生控制列完整還原、依 `pauseOnPipClose` 設定正確暫停或續播、音訊無爆音或無聲。

---

## 4. 功能開關成本矩陣（Toggle Matrix）

為定位單一功能的邊際成本，固定同一支 1080p60 影片區段與「PiP 開啟 + 主分頁隱藏」狀態，依序測試下列矩陣：

| 組別   | 模式                  | 彈幕 | 字幕 | 畫質增強 (Beta) |      畫面調整       | 預期渲染路徑與觀察重點                                                                  |
| :----- | :-------------------- | :--: | :--: | :-------------: | :-----------------: | :-------------------------------------------------------------------------------------- |
| **B0** | Chrome 原生 PiP       |  -   |  -   |        -        |          -          | 硬體影片覆蓋層基線（最低 CPU/GPU）                                                      |
| **M1** | 自訂 PiP（純播放）    |  關  |  關  |       關        |         關          | `transform: none`、`filter: none`、無 Web Audio 接管、低頻停格探針                      |
| **M2** | 自訂 PiP（僅字幕）    |  關  |  開  |       關        |         關          | 100ms 字幕時鐘僅在字幕變動時寫入 DOM；掃描不重刷軌道                                    |
| **M3** | 自訂 PiP（僅彈幕）    |  開  |  關  |       關        |         關          | 僅渲染 PiP overlay（原頁彈幕停止並清空），命中寬度量測快取                              |
| **M4** | 自訂 PiP（彈幕+字幕） |  開  |  開  |       關        |         關          | 最常見日常組合，檢查文字合成層與掉幀率是否接近 M1                                       |
| **M5** | 自訂 PiP（畫質增強）  |  關  |  關  |     **開**      |         關          | `<video>` 套用單通 `feConvolveMatrix` + `contrast`，脫離硬體 overlay 走 GPU shader      |
| **M6** | 自訂 PiP（畫面調整）  |  關  |  關  |       關        | **開（旋轉/縮放）** | `--pip-video-transform` 非 `none` 時的 GPU transform 合成成本；重設/關閉後應回退 `none` |
| **M7** | 自訂 PiP（全開壓力）  |  開  |  開  |     **開**      |       **開**        | 最高負載上限測試（觀察 1080p60 是否出現掉幀與 GPU 飆升）                                |

---

## 5. 記錄表格範本

| 日期 / Commit | 站點 (1080p60) | 組別 / 狀態 | Dropped / Total Frames (%) | Main Busy (ms/s) | Long Tasks | Tab CPU % | GPU Proc CPU/GPU % | `scans` / 30s | `subtitleRefreshes` / 30s | `danmakuRenders` / 30s | 開啟延遲 / 關閉還原 |
| :------------ | :------------- | :---------- | :------------------------- | :--------------- | :--------- | :-------- | :----------------- | :------------ | :------------------------ | :--------------------- | :------------------ |
| YYYY-MM-DD    | YouTube        | B0 (Hidden) | 0 / 1800 (0%)              | -                | 0          | -         | -                  | -             | -                         | -                      | 正常                |
| YYYY-MM-DD    | YouTube        | M4 (Hidden) |                            |                  |            |           |                    |               |                           |                        |                     |
| YYYY-MM-DD    | Bilibili       | B0 (Hidden) |                            |                  |            |           |                    |               |                           |                        |                     |
| YYYY-MM-DD    | Bilibili       | M4 (Hidden) |                            |                  |            |           |                    |               |                           |                        |                     |
| YYYY-MM-DD    | Hahow          | B0 (Hidden) |                            |                  |            |           |                    |               |                           |                        |                     |
| YYYY-MM-DD    | Hahow          | M2 (Hidden) |                            |                  |            |           |                    |               |                           |                        |                     |

---

## 6. 程式碼審計基線發現與優化對照

透過靜態路徑追蹤與計數器量化，優化前的主要常駐開銷來源與對應改善如下：

1. **雙重彈幕渲染（P0 / 1.1）**：優化前 `broadcastDanmaku()` 同時向原頁 `mainDanmakuRenderer` 與 `pipDanmakuRenderer` 發射彈幕，導致背景分頁持續建立 DOM、強制量測寬度並執行 WAAPI/CSS 動畫；優化後 PiP 開啟時清空並暫停原頁彈幕渲染，關閉後自動恢復。
2. **高頻完整字幕刷新（P0 / 1.2）**：優化前 `scanPage()`（每 750ms）與 `<video>` `timeupdate`（約每 250ms）皆呼叫完整 `refreshSubtitle()`，且無原生軌時每 100ms 觸發全頁 `getComputedStyle` overlay 掃描並重建翻譯語言 `<option>`；優化後拆離掃描與完整字幕刷新，字幕時鐘調整為 100ms 且僅在開啟時運作，並對 `<option>` 與字幕 DOM 加入簽章比對。
3. **隱藏分頁掃描與播放列重複寫入（P0 / 1.3）**：優化前 `document.hidden` 時仍每 750ms 執行完整 DOM 掃描，且 `updatePlaybackUi()` 每次無條件寫入十多個 DOM 屬性並重複查詢播放清單；優化後拆開即時停格偵測與低頻背景掃描（隱藏分頁降頻至 5000ms、回到前景立即掃描），並對 `updatePlaybackUi()` 加入快取差異比對。
4. **影片渲染與音訊鏈路成本（P1 / 2.1–2.4）**：
   - **畫質增強濾鏡**：由 3 階段多緩衝 SVG 濾鏡（`feGaussianBlur` + `feComposite` + `feComponentTransfer` 及預設 120% 溢掃區域）精簡為 `100%×100%` 單階段 `feConvolveMatrix` 銳化搭配原生 `contrast(1.04)`，維持預設關閉並在設定介面提示 GPU 耗電成本。
   - **Bilibili / Hahow `captureStream()`**：保留 `captureStream()` 以避免搬移 `<video>` 破壞站內播放器（`11ae326`、`1e926e3`），修正 Hahow 換集未釋放舊 stream 與重複 `stashSourceVideo(true)` 覆蓋原始樣式的問題，確保每個來源影片僅建立一次 stream 並在換片／關閉時完整 `stop()` 所有 tracks。
   - **`PipAudio` Web Audio 延後建立**：進入 PiP 且音量 `<= 100%` 時完全維持原生音訊輸出路徑，不預先建立 `AudioContext` 與 `MediaElementAudioSourceNode`；僅在使用者將音量拉高至 `> 100%` 時才按需接管。
   - **停格偵測降頻**：由每幀 60Hz `requestVideoFrameCallback` 改為 ~1Hz 節流探針（呈現一幀後休眠 1000ms 再掛載下一次單發 callback），減少 98% 主執行緒每幀喚醒，同時完整保留「音訊前進但畫面停格」偵測、恢復冷卻與跳轉保護。

---

## 7. 進階優化（P2）評估結論

1. **彈幕 Renderer DOM 量測與合成層成本（3.1）**：
   - 新增最多 512 筆的 LRU 文字寬度量測快取（依字級、字型、字重、SC 金額與空降標記分桶），重複詞彙（如「草」、「666」、「前方高能」）命中快取時完全跳過 DOM 掛載與 `getBoundingClientRect()` 強制排版。
   - 為離屏 `.yt-danmaku-measure` 容器加上 `contain: layout style paint` 獨立排版邊界，避免快取未命中時波及整頁 Layout Tree；並由 `ResizeObserver` 快取 overlay 寬高以省去逐則讀取 `clientWidth` / `clientHeight`。
   - 靜止型頂部／底部彈幕（`.yt-danmaku-item.is-fixed`）設為 `will-change: auto`，僅捲動彈幕維持 `will-change: transform` 合成層，外觀與動畫行為完全不變。
2. **控制列與面板 `backdrop-filter`／常駐樣式審計（3.2、3.3）**：
   - 主控制列 `.controls` 使用輕量 `linear-gradient` 背景，無 `backdrop-filter`；`backdrop-filter: blur(12px)` 僅存在於 `.danmaku-search-panel`，關閉時具 `[hidden]`（`display: none !important`），一般播放期間零 GPU 模糊成本。
   - 檢查全數 PiP 樣式無任何常駐 `@keyframes` 動畫（`feedback-pop` 僅在觸發圖示提示的 0.18s 內執行，結束即 `hidden`）；底部 `.mini-progress` 已補上 `contain: layout paint`，隔離進度條寬度更新的版面重算範圍。
3. **畫面調整 `transform: none` 合成層確認（3.4）**：
   - `videoAdjustmentSettings.toTransform()` 在預設值（含 `rotate: 0/360`、`scale: 100`、位移 `0`）或功能關閉時皆回傳 `"none"`，`PipUI.setVideoAdjustment()` 亦快取 `appliedVideoTransform` 避免重複寫入，且 `.screen > video` 未設置常駐 `will-change: transform`，確保未啟用畫面調整時不破壞瀏覽器硬體影片覆蓋層（Hardware Overlay）提升。
4. **原生 PiP 模式評估（3.5）**：
   - 目前跨文件嵌入影片（`video.ownerDocument !== document && !isBilibiliPage()`）已自動走原生 `requestPictureInPicture()`，一般站點預設使用自訂 Document PiP 以支援彈幕、雙語字幕、翻譯、播放清單與畫面調整。
   - 當自訂 PiP 關閉彈幕、字幕、畫質增強與畫面調整時（組別 M1），經過 P0–P2 優化後已無 Web Audio 接管、無每幀 JS callback、無背景高頻掃描與無多餘合成層，渲染路徑已貼近原生 Document 視窗內的純 `<video>` 合成。為遵守「不動原生 PiP 路徑與現有自訂 PiP 預設行為」限制，目前維持現有架構；未來若有純無覆蓋層需求（例如行動省電或無字幕純音樂串流），可在 Popup/Options 新增選用的「僅使用瀏覽器原生子母畫面（停用字幕／彈幕覆蓋層）」切換開關，直接委派現有 `openNativePip(video)` 路徑。
