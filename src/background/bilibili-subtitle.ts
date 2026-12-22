import { isRecord } from "../shared/type-guards.js";
import { readResponseBytes } from "./danmaku-utils.js";
import { runtimeMessageDispatcher } from "./message-dispatcher.js";

const MAX_SUBTITLE_BYTES = 1_000_000;
const MAX_SUBTITLE_CUES = 5_000;

function isBilibiliSubtitleRequest(
  value: unknown,
): value is Extract<ExtensionMessage, { type: "GET_BILIBILI_SUBTITLE_CUES" }> {
  return (
    isRecord(value) &&
    value.type === "GET_BILIBILI_SUBTITLE_CUES" &&
    typeof value.url === "string" &&
    value.url.length <= 8192
  );
}

function sanitizeSubtitleCues(value: unknown) {
  if (!Array.isArray(value)) return null;
  return value.slice(0, MAX_SUBTITLE_CUES).flatMap((cue) => {
    if (
      !isRecord(cue) ||
      typeof cue.from !== "number" ||
      !Number.isFinite(cue.from) ||
      cue.from < 0 ||
      typeof cue.to !== "number" ||
      !Number.isFinite(cue.to) ||
      cue.to <= cue.from ||
      typeof cue.content !== "string" ||
      cue.content.length > 2000
    )
      return [];
    return [{ from: cue.from, to: cue.to, content: cue.content }];
  });
}

export function registerBilibiliSubtitleListener() {
  runtimeMessageDispatcher.addListener(
    "GET_BILIBILI_SUBTITLE_CUES",
    (msg: unknown, sender, sendResponse) => {
      if (!isBilibiliSubtitleRequest(msg)) return false;

      const pageUrl = sender.tab?.url || sender.url || "";
      let page: URL;
      let subtitle: URL;
      try {
        page = new URL(pageUrl);
        subtitle = new URL(msg.url);
      } catch {
        sendResponse({ ok: false });
        return false;
      }
      if (
        page.protocol !== "https:" ||
        !(
          page.hostname === "bilibili.com" ||
          page.hostname.endsWith(".bilibili.com")
        ) ||
        subtitle.protocol !== "https:" ||
        subtitle.hostname !== "aisubtitle.hdslb.com"
      ) {
        sendResponse({ ok: false });
        return false;
      }

      void fetch(subtitle, { credentials: "omit" })
        .then(async (res) => {
          const contentLength = Number(res.headers.get("content-length"));
          if (
            !res.ok ||
            (Number.isFinite(contentLength) &&
              contentLength > MAX_SUBTITLE_BYTES)
          )
            throw new Error("Subtitle request failed");

          const bytes = await readResponseBytes(
            res,
            MAX_SUBTITLE_BYTES,
            "Subtitle",
          );
          const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
          if (!isRecord(data)) throw new Error("Invalid subtitle data");
          const cues = sanitizeSubtitleCues(data.body);
          if (!cues) throw new Error("Invalid subtitle cues");
          sendResponse({ ok: true, cues });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    },
  );
}
