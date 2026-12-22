"use strict";

globalThis.PipCompanion = globalThis.PipCompanion || ({} as PipCompanionGlobal);
globalThis.PipCompanion.danmakuSearch = (() => {
  const DEFAULT_MAX_RESULTS = 200;
  const DEFAULT_BUCKET_SECONDS = 15;
  const DEFAULT_TOP_N = 3;
  const DEFAULT_MIN_DISTANCE_SECONDS = 45;

  function searchDanmaku(
    messages: DanmakuData[],
    query: string,
    options: { maxResults?: number } = {},
  ): DanmakuSearchResult[] {
    const q = (query || "").trim().toLowerCase();
    if (!q || !Array.isArray(messages) || messages.length === 0) return [];

    const maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS;
    const matches: DanmakuData[] = [];

    for (const msg of messages) {
      if (
        typeof msg.replayTime !== "number" ||
        !Number.isFinite(msg.replayTime) ||
        msg.replayTime < 0 ||
        typeof msg.text !== "string"
      )
        continue;

      if (msg.text.toLowerCase().includes(q)) {
        matches.push(msg);
      }
    }

    matches.sort((a, b) => (a.replayTime || 0) - (b.replayTime || 0));

    const results: DanmakuSearchResult[] = [];
    for (const msg of matches) {
      const text = msg.text!;
      const time = msg.replayTime!;
      const last = results[results.length - 1];

      if (last && last.text === text && Math.abs(time - last.time) <= 2) {
        last.count = (last.count || 1) + 1;
      } else {
        results.push({
          time,
          text,
          ...(msg.color ? { color: msg.color } : {}),
          count: 1,
        });
        if (results.length >= maxResults) break;
      }
    }

    return results;
  }

  function mostFrequentText(messages: DanmakuData[]): string {
    const counts = new Map<string, number>();
    for (const { text } of messages) {
      const trimmed = typeof text === "string" ? text.trim() : "";
      if (trimmed.length >= 2 && trimmed.length <= 40)
        counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
    }
    let result = "";
    let max = 0;
    for (const [text, count] of counts)
      if (count > max) {
        max = count;
        result = text;
      }
    return result;
  }

  function calculateDanmakuHeatPeaks(
    messages: DanmakuData[],
    duration?: number,
    options: {
      bucketSeconds?: number;
      topN?: number;
      minDistanceSeconds?: number;
    } = {},
  ): DanmakuHeatPeak[] {
    if (!Array.isArray(messages) || messages.length === 0) return [];

    const bucketSeconds = options.bucketSeconds ?? DEFAULT_BUCKET_SECONDS;
    const topN = options.topN ?? DEFAULT_TOP_N;
    const minDistanceSeconds =
      options.minDistanceSeconds ?? DEFAULT_MIN_DISTANCE_SECONDS;

    const hasDuration =
      typeof duration === "number" && Number.isFinite(duration) && duration > 0;
    let endTime = hasDuration ? duration : 0;

    // 只記有彈幕的區段，異常大的時間戳才不會配置出巨大陣列
    const buckets = new Map<number, DanmakuData[]>();
    for (const msg of messages) {
      const time = msg.replayTime;
      if (
        typeof time !== "number" ||
        !Number.isFinite(time) ||
        time < 0 ||
        // 超過片長的彈幕無法跳轉，不列入熱點
        (hasDuration && time > duration)
      )
        continue;

      if (time > endTime) endTime = time;
      const bIndex = Math.floor(time / bucketSeconds);
      const bucket = buckets.get(bIndex);
      if (bucket) bucket.push(msg);
      else buckets.set(bIndex, [msg]);
    }

    const candidates = [...buckets]
      .filter(([, bucket]) => bucket.length >= 2)
      .sort(([a, x], [b, y]) => y.length - x.length || a - b);

    const peaks: DanmakuHeatPeak[] = [];

    for (const [bIndex, bucket] of candidates) {
      const time = Math.min(
        endTime,
        bIndex * bucketSeconds + Math.floor(bucketSeconds / 2),
      );
      if (peaks.some((p) => Math.abs(p.time - time) < minDistanceSeconds))
        continue;

      peaks.push({
        time,
        count: bucket.length,
        representativeText: mostFrequentText(bucket),
      });

      if (peaks.length >= topN) break;
    }

    return peaks;
  }

  return {
    searchDanmaku,
    calculateDanmakuHeatPeaks,
  };
})();
