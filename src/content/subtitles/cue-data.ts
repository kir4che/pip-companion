"use strict";

globalThis.PipCompanion = globalThis.PipCompanion || ({} as PipCompanionGlobal);

// 依開始時間排序的字幕，加上「到此為止最晚的結束時間」即可二分搜尋；未排序則為 null。
const cueEndTimes = new WeakMap<TimedSubtitleCue[], Float64Array | null>();

function getCueEndTimes(cues: TimedSubtitleCue[]): Float64Array | null {
  const cached = cueEndTimes.get(cues);
  if (cached !== undefined) return cached;
  let ends: Float64Array | null = new Float64Array(cues.length);
  let previousFrom = -Infinity;
  let latestEnd = -Infinity;
  for (const [i, cue] of cues.entries()) {
    // NaN 會讓比較為 false，一併退回逐筆掃描
    if (!(cue.from >= previousFrom && cue.to > cue.from)) {
      ends = null;
      break;
    }
    previousFrom = cue.from;
    latestEnd = Math.max(latestEnd, cue.to);
    ends[i] = latestEnd;
  }
  cueEndTimes.set(cues, ends);
  return ends;
}

function findActiveCues(
  cues: TimedSubtitleCue[],
  currentTime: number,
): TimedSubtitleCue[] {
  const isActive = (cue: TimedSubtitleCue) =>
    cue.from <= currentTime && currentTime < cue.to;
  const ends = getCueEndTimes(cues);
  if (!ends) return cues.filter(isActive);

  let low = 0;
  let high = cues.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (cues[mid]!.from <= currentTime) low = mid + 1;
    else high = mid;
  }
  let start = low;
  while (start > 0 && ends[start - 1]! > currentTime) start--;
  return cues.slice(start, low).filter(isActive);
}

globalThis.PipCompanion.subtitleCueData = {
  parseTimedCue(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value))
      return null;
    const cue = value as Record<string, unknown>;
    if (
      typeof cue.from !== "number" ||
      typeof cue.to !== "number" ||
      cue.to <= cue.from ||
      typeof cue.content !== "string"
    )
      return null;
    return { from: cue.from, to: cue.to, content: cue.content };
  },
  parseYouTubeCues(value) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, 5000).flatMap((value) => {
      const cue = this.parseTimedCue(value);
      return cue &&
        Number.isFinite(cue.from) &&
        Number.isFinite(cue.to) &&
        cue.content.length <= 10000
        ? [cue]
        : [];
    });
  },
  deduplicateLines(lines) {
    const seen = new Set<string>();
    return lines.filter((line, i) => {
      const text = line.segments
        .map((segment) => segment.text)
        .join("")
        .replace(/\s+/g, " ")
        .trim()
        .normalize("NFC")
        .toLowerCase();
      const timing =
        line.from !== undefined || line.to !== undefined
          ? `${line.from ?? ""}\u0000${line.to ?? ""}`
          : `untimed\u0000${i}`;
      const key = `${timing}\u0000${text}`;
      if (!text || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  },
  groupByPairIndex(lines) {
    const groups: SubtitleLineGroup[] = [];
    for (const line of lines) {
      let group = groups.find(
        (candidate) => candidate.pairIndex === line.pairIndex,
      );
      if (!group) {
        group = { pairIndex: line.pairIndex, lines: [] };
        groups.push(group);
      }
      group.lines.push(line);
    }
    return groups;
  },
  getRenderedSignature(
    lines,
    subtitleStyle,
    secondarySubtitleStyle,
    subtitleLayout,
  ) {
    return JSON.stringify({
      lines: lines.map((displayLine) => ({
        pairIndex: displayLine.pairIndex,
        role: displayLine.role,
        from: displayLine.line.from ?? null,
        to: displayLine.line.to ?? null,
        segments: displayLine.line.segments.map((segment) =>
          segment.text.replace(/\r?\n/g, " "),
        ),
      })),
      subtitleStyle,
      secondarySubtitleStyle,
      subtitleLayout,
    });
  },
  extractOverlayLines(text) {
    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .map((text) => ({ segments: [{ text }] }));
  },
  getActiveLines(cues, currentTime) {
    return findActiveCues(cues ?? [], currentTime).flatMap((cue) => {
      const text = cue.content.replace(/\r?\n/g, " ").trim();
      return text ? [{ segments: [{ text }], from: cue.from, to: cue.to }] : [];
    });
  },
};
