"use strict";

globalThis.PipCompanion = globalThis.PipCompanion || ({} as PipCompanionGlobal);
globalThis.PipCompanion.danmakuBlocklist = (() => {
  const STORAGE_KEY = "danmakuBlocklist";
  const MAX_BLOCKLIST_ITEMS = 50;
  const MAX_PATTERN_LENGTH = 100;
  const WHITESPACE_REGEX = /[\s\u3000\u200B-\u200D\uFEFF]+/g;

  function normalize(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const result: string[] = [];
    const seen = new Set<string>();

    for (const item of raw) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || trimmed.length > MAX_PATTERN_LENGTH) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
      if (result.length >= MAX_BLOCKLIST_ITEMS) break;
    }
    return result;
  }

  function createFilter(
    rules: readonly string[],
  ): (text?: string | null) => boolean {
    const patterns: RegExp[] = [];
    const rawKeywords: string[] = [];
    const strippedKeywords: string[] = [];

    for (const rule of rules) {
      const trimmed = rule.trim();
      if (!trimmed) continue;

      let keyword = trimmed;
      const regexMatch = /^\/(.+)\/([dgimsuy]*)$/i.exec(trimmed);
      if (regexMatch?.[1]) {
        try {
          // 去掉 g、y，test() 才不會帶著 lastIndex 狀態
          const flags = (regexMatch[2] || "")
            .toLowerCase()
            .replace(/[gy]/g, "");
          patterns.push(new RegExp(regexMatch[1], flags));
          continue;
        } catch {
          // 若正則語法不合法，以正則內容降級為普通關鍵字比對。
          keyword = regexMatch[1];
        }
      }

      const lowerKeyword = keyword.toLowerCase();
      const stripped = lowerKeyword.replace(WHITESPACE_REGEX, "");
      // 原文包含關鍵字時，兩邊去空白後必定仍包含，所以只需比對去空白的版本
      if (stripped) strippedKeywords.push(stripped);
      else rawKeywords.push(lowerKeyword);
    }

    if (!patterns.length && !rawKeywords.length && !strippedKeywords.length)
      return () => false;

    return (text?: string | null) => {
      if (typeof text !== "string" || !text) return false;
      const lowerText = text.toLowerCase();
      const strippedText = lowerText.replace(WHITESPACE_REGEX, "");
      return (
        strippedKeywords.some((keyword) => strippedText.includes(keyword)) ||
        rawKeywords.some((keyword) => lowerText.includes(keyword)) ||
        patterns.some((pattern) => pattern.test(text))
      );
    };
  }

  return {
    STORAGE_KEY,
    MAX_BLOCKLIST_ITEMS,
    normalize,
    createFilter,
  };
})();
