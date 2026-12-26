# 幕伴 PiP · PiP Companion

<p align="right">
  <a href="https://chromewebstore.google.com/detail/%E5%B9%95%E4%BC%B4-pip-%C2%B7-pip-companion/gnfofimkbdmkbjejmkdmihdpemlgejlm?utm_source=item-share-cb"><img align="left" height="20" src="https://img.shields.io/chrome-web-store/v/gnfofimkbdmkbjejmkdmihdpemlgejlm?label=chrome" alt="Chrome 線上應用程式商店版本" /></a>
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | 繁體中文
</p>

讓網頁影片在子母畫面中播放，支援字幕、彈幕、截圖與浮動留言區。

<p align="center">
  <img src="docs/images/pip-companion-social-preview.zh-TW.png" alt="幕伴 PiP 宣傳主圖" width="960" />
</p>

> 遇到問題或有功能建議，請到 [Issues](https://github.com/kir4che/pip-companion/issues) 回報。

## 功能

- **子母畫面（PiP）控制**：播放／暫停、進度條拖曳、音量、倍速、逐格、播放下集等完整控制
  - **外觀自訂**：可自訂主配色，並在設定頁拖曳調整播放列各個功能的排序與顯示／隱藏。
  - **音量放大**：同源影片最高可提高至 300%；跨來源影片可能僅支援至 100%。
  - **倍速播放**：可將播放速度調整至 0.25 – 5×；在直播中會自動隱藏倍速按鈕以保持同步，且部分網站可能會限制。
  - **進度條與預覽**：控制列隱藏時底部仍常駐顯示迷你進度條，滑鼠懸停可預覽時間軸縮圖（支援 YouTube、Bilibili、巴哈動畫瘋、Netflix）。
  - **輸入時間跳轉**：可直接輸入影片時間並跳轉至該時間點
  - **雙語字幕**：PiP 中顯示字幕，可切換影片字幕軌，或用翻譯服務產生雙語。
    - 內建免費翻譯，亦可用 API Key 接其他翻譯服務
    - 樣式自定義
  - **播放清單**（僅支援 YouTube、Bilibili 與巴哈動畫瘋）
- **彈幕**：
  - 原生彈幕（Bilibili、巴哈動畫瘋）顯示
  - 聊天室（YouTube、Twitch、虎牙、抖音直播）轉彈幕並顯示
  - **彈幕搜尋**：以關鍵字搜尋當前影片的彈幕，並自動分析標註熱門彈幕 Top 3 時間標籤。
  - **自動空降**：辨識彈幕中的時間戳記（如 `空降 02:45`、`跳傘7:30`）並可點擊跳轉或自動跳轉至該時間
  - 彈幕輸入（巴哈動畫瘋、YouTube 直播、Bilibili）
  - **關鍵字過濾**：可設定純文字或正規表示式（Regex）過濾彈幕
  - **額外彈幕**：可將 Bilibili、巴哈動畫瘋、Twitch 或 YouTube 的彈幕／聊天室疊加到其他影片上
  - 樣式自定義
- **浮動留言區**：將 YouTube、Bilibili 留言區展開為浮動面板，觀看影片時也能瀏覽留言。
- **截圖**：將影片畫面存成 PNG
- **影片跟隨**：開啟後，當 PiP 來源暫停，而其他頁面（或同頁）有影片正在播放時，會將 PiP 交接過去；受瀏覽器限制，跨分頁交接需在該分頁點一下。
- **功能開關與快捷鍵**：可分別開關彈幕、截圖、浮動留言區與影片跟隨功能，並自訂「開關 PiP、留言區、截圖、彈幕與彈幕搜尋」快捷鍵。
- **多語系介面**：支援英文、繁體中文、簡體中文、日文、韓文、西班牙文、巴西葡萄牙文、越南文與印尼文，可在設定頁切換。
- **嵌入影片**：偵測符合條件的 iframe 影片；跨網域相容性仍受網站結構與瀏覽器權限影響，無法保證所有播放器都能使用。

> 各平台支援與限制請參閱[平台支援對照](docs/platform-support.zh-TW.md)

## 畫面預覽

| YouTube                                                   | Bilibili                                                    |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| ![YouTube 子母畫面示意](docs/images/youtube-pip-demo.png) | ![Bilibili 子母畫面示意](docs/images/bilibili-pip-demo.png) |

### 雙語字幕跨平台示範

| Coursera                                                                           | YouTube                                                                                                         |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| ![Coursera 子母畫面雙語字幕示範](docs/images/coursera-pip-bilingual-subtitles.png) | ![YouTube 子母畫面雙語字幕示範](docs/images/youtube-pip-bilingual-subtitles.png)                                |
| iQIYI                                                                              | Netflix                                                                                                         |
| ![iQIYI 子母畫面雙語字幕示範](docs/images/iqiyi-pip-bilingual-subtitles.png)       | ![Netflix 子母畫面雙語字幕示範（影片因 DRM 保護而呈現黑畫面）](docs/images/netflix-pip-bilingual-subtitles.png) |

### 額外彈幕示範

| YouTube + Twitch 額外彈幕                                                                      |
| ---------------------------------------------------------------------------------------------- |
| ![YouTube 子母畫面搭配 Twitch 額外彈幕](docs/images/youtube-pip-with-twitch-extra-danmaku.png) |

## 操作與快捷鍵

- 開啟子母畫面：在支援的平台可按 `Shift + Option + P`（macOS）或 `Ctrl + Shift + P`（Windows／Linux），或點選擴充功能選單中的「開啟子母畫面」按鈕。
- 自訂快捷鍵：開啟擴充功能的「所有設定」頁面，在「快捷鍵」區點選要修改的快捷鍵，再按下新的組合。

| 操作              | 預設快捷鍵                                                          |
| ----------------- | ------------------------------------------------------------------- |
| 開啟子母畫面      | `Shift + Option + P`（macOS）／`Ctrl + Shift + P`（Windows／Linux） |
| 播放／暫停        | `Space`                                                             |
| 跳轉（預設 5 秒） | `←` / `→`                                                           |
| 調整音量          | `↓` / `↑`                                                           |
| 靜音              | `M`                                                                 |
| 字幕              | `C`                                                                 |
| 彈幕              | `D`                                                                 |
| 彈幕輸入          | `Enter`                                                             |
| 彈幕搜尋          | `Ctrl/Cmd + F`                                                      |
| 浮動留言區        | `Alt/Opt + C`                                                       |
| 截圖              | `Alt/Opt + P`                                                       |
| 調整播放速度      | `Shift + ,` / `Shift + .`                                           |
| 逐格播放          | `,` / `.`                                                           |
| 自動調整比例      | `R`                                                                 |
| 調整 PiP 大小     | `Ctrl/Cmd + 滾輪`                                                   |

## 安裝

需要 Chrome 116 或更新版本，在專案目錄執行 `npm ci`、`npm run build`，接著前往 `chrome://extensions`，開啟「開發人員模式」，並載入 `dist/` 資料夾。

## 開發

需要 Node.js 22 LTS 或更新版本，先執行 `npm ci` 安裝依賴，再使用以下指令：

```bash
npm run lint
npm run typecheck
npm run build
```

## 支持

如果你喜歡這個專案，歡迎贊助我一杯奶茶 ヾ(_´∀`_)ﾉ

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/kir4che)
