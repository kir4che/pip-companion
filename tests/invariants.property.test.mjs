import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  loadClosure,
  loadInternals,
  loadScripts,
} from "./helpers/load-source.mjs";
import {
  arbitraryValue,
  assertSame,
  check,
  plain,
} from "./helpers/property.mjs";

const LOCALES = ["en", "zh_TW", "zh_CN", "ja", "ko", "es", "pt_BR", "vi", "id"];
const messages = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    JSON.parse(
      readFileSync(
        new URL(`../_locales/${locale}/messages.json`, import.meta.url),
        "utf8",
      ),
    ),
  ]),
);

function loadShared(platform = "MacIntel") {
  return loadScripts(
    [
      "src/shared/extra-danmaku-url.ts",
      "src/shared/utils.ts",
      "src/shared/site-utils.ts",
      "src/shared/danmaku-jump.ts",
      "src/shared/danmaku-search.ts",
      "src/shared/danmaku-blocklist.ts",
      "src/shared/danmaku-settings.ts",
      "src/shared/subtitle-settings.ts",
      "src/shared/subtitle-translation-settings.ts",
      "src/shared/subtitle-translation-config.ts",
      "src/shared/subtitle-language-tags.ts",
      "src/shared/subtitle-line-fit.ts",
      "src/shared/player-controls-settings.ts",
      "src/shared/video-adjustment-settings.ts",
      "src/content/pip/progress-math.ts",
      "src/content/subtitles/cue-data.ts",
      "src/content/subtitles/native-subtitle-modes.ts",
    ],
    {
      navigator: { platform },
      chrome: { i18n: { getUILanguage: () => "en", getMessage: () => "" } },
      PipCompanion: { locales: messages },
    },
  );
}

const app = loadShared();

// ---- 時間 ----

test("formatTime and parseTime are inverse for every second up to 100 hours", () => {
  // 有限定義域直接窮舉，等同證明。
  for (let seconds = 0; seconds <= 360_000; seconds++)
    if (app.util.parseTime(app.util.formatTime(seconds)) !== seconds)
      assert.fail(`round trip broke at ${seconds}`);
});

test("parseTime only returns null or a non-negative integer", () => {
  check(
    (random) => random.string("0123456789:. -", 0, 12),
    (text) => {
      const seconds = app.util.parseTime(text);
      assert.ok(
        seconds === null || (Number.isSafeInteger(seconds) && seconds >= 0),
      );
    },
    { runs: 3000 },
  );
});

test("danmaku jump reads back any timestamp it can be given", () => {
  check(
    (random) => ({
      seconds: random.int(0, 99 * 3600 + 3599),
      keyword: random.pick(["空降", "跳傘", "跳伞"]),
      gap: random.string(" 到至：:兵", 0, 4),
      colon: random.pick([":", "："]),
    }),
    ({ seconds, keyword, gap, colon }) => {
      const time = app.util.formatTime(seconds).replaceAll(":", colon);
      assert.equal(
        app.danmakuJump.parseJumpSeconds(`高能 ${keyword}${gap}${time} 謝謝`),
        seconds,
      );
      assert.equal(app.danmakuJump.parseJumpSeconds(time), null);
    },
  );
});

// ---- 快捷鍵 ----

test("default shortcuts never collide and Windows avoids Alt+Shift", () => {
  const pageKeys = new Set([
    "launchShortcut",
    "commentsShortcut",
    "screenshotShortcut",
  ]);
  for (const platform of ["MacIntel", "Win32", "Linux x86_64"]) {
    const { SHORTCUT_DEFAULTS, SHORTCUT_KEYS } = loadShared(platform).util;
    for (const scope of [true, false]) {
      const combos = SHORTCUT_KEYS.filter(
        (key) => pageKeys.has(key) === scope,
      ).map((key) => JSON.stringify(SHORTCUT_DEFAULTS[key]));
      assert.equal(new Set(combos).size, combos.length, platform);
    }
    if (platform !== "MacIntel")
      for (const key of SHORTCUT_KEYS)
        assert.ok(
          !(SHORTCUT_DEFAULTS[key].alt && SHORTCUT_DEFAULTS[key].shift),
          `${platform} ${key}`,
        );
  }
});

test("a shortcut matches exactly one modifier combination", () => {
  const flags = [false, true];
  for (const code of ["KeyP", "Comma", ""])
    for (let want = 0; want < 16; want++)
      for (let got = 0; got < 16; got++) {
        const bit = (value, i) => flags[(value >> i) & 1];
        const event = {
          code,
          ctrlKey: bit(got, 0),
          altKey: bit(got, 1),
          shiftKey: bit(got, 2),
          metaKey: bit(got, 3),
          getModifierState: () => false,
        };
        const shortcut = {
          code,
          ctrl: bit(want, 0),
          alt: bit(want, 1),
          shift: bit(want, 2),
          meta: bit(want, 3),
        };
        assert.equal(
          app.util.matchesShortcut(event, shortcut),
          code !== "" && want === got,
        );
      }
});

test("formatShortcut labels a code instead of leaking Object.prototype", () => {
  for (const code of [
    "constructor",
    "toString",
    "__proto__",
    "KeyA",
    "Digit1",
    "F13",
  ]) {
    const label = app.util.formatShortcut(
      { code, ctrl: false, alt: false, shift: false, meta: false },
      true,
    );
    assert.equal(label, code.replace(/^(?:Key|Digit)/, ""));
  }
});

// ---- 設定正規化 ----

test("every settings normalizer is total and idempotent", () => {
  const normalizers = {
    danmaku: [app.danmakuSettings.normalize, app.danmakuSettings.DEFAULTS],
    subtitle: [app.subtitleSettings.normalize, app.subtitleSettings.DEFAULTS],
    layout: [
      app.subtitleSettings.normalizeLayout,
      app.subtitleSettings.LAYOUT_DEFAULTS,
    ],
    adjustment: [
      app.videoAdjustmentSettings.normalize,
      app.videoAdjustmentSettings.DEFAULTS,
    ],
    translation: [
      app.subtitleTranslationSettings.normalizePreferences,
      app.subtitleTranslationSettings.DEFAULT_PREFERENCES,
    ],
    translationConfig: [
      app.subtitleTranslationConfig.normalize,
      app.subtitleTranslationConfig.normalize(null),
    ],
    shortcut: [
      (value) =>
        app.util.normalizeShortcut(
          value,
          app.util.SHORTCUT_DEFAULTS.launchShortcut,
        ),
      app.util.SHORTCUT_DEFAULTS.launchShortcut,
    ],
  };
  for (const [name, [normalize, defaults]] of Object.entries(normalizers)) {
    assertSame(normalize(plain(defaults)), defaults, `${name} defaults`);
    check(
      (random) =>
        random.next() < 0.1
          ? arbitraryValue(random)
          : Object.fromEntries(
              Object.keys(defaults).map((key) => [key, arbitraryValue(random)]),
            ),
      (raw) => {
        const once = normalize(raw);
        for (const key of Object.keys(defaults))
          assert.equal(
            typeof once[key],
            typeof defaults[key],
            `${name}.${key}`,
          );
        assertSame(normalize(once), once, name);
      },
    );
  }
});

test("player controls normalize to a permutation of every known control", () => {
  const { CONTROL_IDS, normalize, normalizeThemeColor } =
    app.playerControlsSettings;
  check(
    (random) =>
      random.array(0, 20, () =>
        random.bool()
          ? {
              id: random.pick([...CONTROL_IDS, "bogus"]),
              visible: random.bool(),
            }
          : arbitraryValue(random),
      ),
    (raw) => {
      const result = normalize(raw);
      assertSame(result.map(({ id }) => id).sort(), [...CONTROL_IDS].sort());
      assertSame(normalize(result), result);
    },
  );
  check(arbitraryValue, (raw) => {
    const color = normalizeThemeColor(raw);
    assert.match(color, /^#[0-9a-f]{6}$/);
    assert.equal(normalizeThemeColor(color), color);
  });
});

// ---- 彈幕 ----

test("blocklist filter agrees with testing each rule on its own", () => {
  const alphabet = [..."aAbB劇透 \u3000\u200b", "/", "\\d", "1", "["];
  // 單條規則的語意規格：原文包含，或去掉空白後包含；/…/ 為正規表示式。
  const matches = (rule, text) => {
    const strip = (value) =>
      value.replace(/[\s\u3000\u200B-\u200D\uFEFF]+/g, "");
    const keyword = (value) =>
      text.toLowerCase().includes(value) ||
      (strip(value) !== "" && strip(text.toLowerCase()).includes(strip(value)));
    const regex = /^\/(.+)\/([dgimsuy]*)$/i.exec(rule.trim());
    if (!regex) return keyword(rule.trim().toLowerCase());
    try {
      return new RegExp(
        regex[1],
        regex[2].toLowerCase().replace(/[gy]/g, ""),
      ).test(text);
    } catch {
      return keyword(regex[1].toLowerCase());
    }
  };
  check(
    (random) => ({
      rules: random.array(0, 6, () =>
        random.next() < 0.3
          ? `/${random.string(alphabet, 1, 4)}/${random.pick(["", "i", "g", "ii"])}`
          : random.string(alphabet, 0, 4),
      ),
      texts: random.array(1, 10, () => random.string(alphabet, 0, 10)),
    }),
    ({ rules, texts }) => {
      const normalized = app.danmakuBlocklist.normalize(rules);
      assertSame(app.danmakuBlocklist.normalize(normalized), normalized);
      const isBlocked = app.danmakuBlocklist.createFilter(normalized);
      for (const text of texts)
        assert.equal(
          isBlocked(text),
          text !== "" && normalized.some((rule) => matches(rule, text)),
          JSON.stringify(text),
        );
    },
    { runs: 3000 },
  );
});

const danmakuList = (random, maxTime) =>
  random.array(0, 60, () => ({
    replayTime: random.next() < 0.05 ? -1 : random.next() * maxTime,
    text: random.pick(["高能", "高能預警", "GG", "gg", "哈", " 高能 "]),
  }));

test("danmaku search returns sorted matches and loses no comment", () => {
  check(
    (random) => ({
      list: danmakuList(random, 200),
      query: random.pick(["高能", "gG", "哈", "沒有"]),
    }),
    ({ list, query }) => {
      const results = app.danmakuSearch.searchDanmaku(list, query);
      const expected = list.filter(
        ({ replayTime, text }) =>
          replayTime >= 0 && text.toLowerCase().includes(query.toLowerCase()),
      );
      assert.equal(
        results.reduce((total, { count }) => total + count, 0),
        expected.length,
      );
      for (let i = 1; i < results.length; i++)
        assert.ok(results[i - 1].time <= results[i].time);
    },
  );
});

test("heat peaks stay inside the video, apart from each other, and name a real comment", () => {
  check(
    (random) => {
      const duration = random.pick([undefined, random.int(10, 900)]);
      return {
        duration,
        // 有些彈幕會超過影片長度（合併來源、廣告片長）
        list: danmakuList(random, (duration ?? 600) * 1.3),
      };
    },
    ({ duration, list }) => {
      const peaks = app.danmakuSearch.calculateDanmakuHeatPeaks(list, duration);
      const end = duration ?? Math.max(...list.map((m) => m.replayTime));
      assert.ok(peaks.length <= 3);
      for (const [i, peak] of peaks.entries()) {
        assert.ok(peak.time >= 0 && peak.time <= end, `peak at ${peak.time}`);
        assert.ok(peak.count >= 2);
        if (i > 0) assert.ok(peaks[i - 1].count >= peak.count);
        for (const other of peaks.slice(0, i))
          assert.ok(Math.abs(other.time - peak.time) >= 45);
      }
    },
    { runs: 1500 },
  );
  // 同一段的彈幕都是同一句時，代表文字不能是空的
  check(
    (random) => ({
      duration: random.int(10, 900),
      time: random.next() * 1200,
      count: random.int(2, 5),
    }),
    ({ duration, time, count }) => {
      const list = Array.from({ length: count }, () => ({
        replayTime: time,
        text: "高能",
      }));
      for (const peak of app.danmakuSearch.calculateDanmakuHeatPeaks(
        list,
        duration,
      ))
        assert.equal(peak.representativeText, "高能");
    },
  );
});

test("heat peaks survive an absurd timestamp", () => {
  const list = [1e300, 5, 5].map((replayTime) => ({
    replayTime,
    text: "高能",
  }));
  assert.equal(
    app.danmakuSearch.calculateDanmakuHeatPeaks(list)[0].representativeText,
    "高能",
  );
});

test("a blocklist change during startup is not overwritten by the older snapshot", () => {
  const blocked = [];
  let finishLoad;
  let onChanged;
  const inert = { create: () => ({ checkAndBind() {} }) };
  loadScripts(["src/content/danmaku/index.ts"], {
    location: { hostname: "www.youtube.com" },
    state: { sourceVideo: null },
    window: { addEventListener() {} },
    chrome: {
      storage: {
        onChanged: { addListener: (listener) => (onChanged = listener) },
        local: { get: (_keys, callback) => (finishLoad = callback) },
      },
    },
    PipCompanion: {
      site: app.site,
      danmakuSettings: app.danmakuSettings,
      danmakuBlocklist: {
        STORAGE_KEY: "danmakuBlocklist",
        normalize: app.danmakuBlocklist.normalize,
        createFilter: (rules) => {
          blocked.push([...rules]);
          return () => false;
        },
      },
      ContentBilibiliDanmaku: inert,
      ContentDanmakuSources: inert,
      ContentExtraBilibiliDanmaku: inert,
      ContentYouTubeDanmaku: inert,
    },
  });
  onChanged({ danmakuBlocklist: { newValue: ["新規則"] } }, "local");
  finishLoad({ danmakuBlocklist: ["舊規則"] });
  assert.deepEqual(blocked.at(-1), ["新規則"]);
});

// ---- Bilibili protobuf ----

const { parseBilibiliSegment, md5 } = loadInternals(
  "src/background/bilibili-danmaku.ts",
  ["parseBilibiliSegment", "md5"],
  {
    PipCompanion: { bilibiliDanmakuConfig: { segmentSeconds: 360 } },
    parseBilibiliAdvancedDanmaku: () => null,
  },
);

function varint(value) {
  let rest = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  do {
    const byte = Number(rest & 127n);
    rest >>= 7n;
    bytes.push(rest ? byte | 128 : byte);
  } while (rest);
  return bytes;
}
const field = (tag, value) => [...varint(tag * 8), ...varint(value)];
const bytesField = (tag, bytes) => [
  ...varint(tag * 8 + 2),
  ...varint(bytes.length),
  ...bytes,
];
const encodeComment = ({ id, progress, mode, color, text, unknown }) =>
  bytesField(1, [
    ...field(1, id),
    ...field(2, progress),
    ...field(3, mode),
    ...unknown,
    ...field(5, color),
    ...bytesField(7, [...new TextEncoder().encode(text)]),
  ]);

const arbitraryComment = (random) => ({
  // 涵蓋每個 varint 長度，包括超過 2^53 的 64-bit 彈幕 ID
  id:
    ((BigInt(random.int(0, 2 ** 32 - 1)) << 32n) >> BigInt(random.int(0, 63))) |
    BigInt(random.int(0, 1)),
  progress: random.pick([random.int(0, 2 ** 31 - 1), -1, 0]),
  mode: random.int(0, 8),
  color: random.pick([random.int(0, 0xffffff), 0x1000000]),
  text: random.string(["高", "能", "a", " ", "😀"], 0, 6),
  unknown: random.pick([
    [],
    field(99, 2n ** 63n),
    [...varint(20 * 8 + 1), ...Array(8).fill(255)],
    [...varint(20 * 8 + 5), ...Array(4).fill(255)],
    bytesField(12, [1, 2, 3]),
  ]),
});

test("danmaku protobuf decodes exactly what was encoded", () => {
  check(
    (random) => random.array(0, 8, () => arbitraryComment(random)),
    (comments) => {
      const expected = comments
        .filter(
          ({ progress, mode, color, text }) =>
            progress >= 0 &&
            mode >= 1 &&
            mode <= 5 &&
            color <= 0xffffff &&
            text.trim(),
        )
        .map(({ id, progress, mode, color, text }) => ({
          id: id.toString(),
          replayTime: progress / 1000,
          type: mode === 4 ? "bottom" : mode === 5 ? "top" : "right",
          color: `#${color.toString(16).padStart(6, "0")}`,
          text: text.trim(),
        }));
      assertSame(
        parseBilibiliSegment(Uint8Array.from(comments.flatMap(encodeComment))),
        expected,
      );
    },
    { runs: 2000 },
  );
});

test("danmaku protobuf rejects or terminates on corrupted input", () => {
  check(
    (random) => {
      const bytes = random
        .array(1, 4, () => arbitraryComment(random))
        .flatMap(encodeComment);
      for (let i = random.int(1, 4); i > 0; i--)
        bytes[random.int(0, bytes.length - 1)] = random.int(0, 255);
      return bytes.slice(0, random.int(0, bytes.length));
    },
    (bytes) => {
      let comments;
      try {
        comments = parseBilibiliSegment(Uint8Array.from(bytes));
      } catch (error) {
        assert.match(error.message, /protobuf|danmaku/i);
        return;
      }
      for (const comment of comments) {
        assert.match(comment.id, /^\d*$/);
        assert.ok(comment.replayTime >= 0 && comment.text);
      }
    },
    { runs: 3000 },
  );
});

test("WBI signing md5 matches the platform implementation", async () => {
  const { createHash } = await import("node:crypto");
  check(
    (random) => random.string("aB1=&%彈幕", 0, 200),
    (text) =>
      assert.equal(md5(text), createHash("md5").update(text).digest("hex")),
  );
});

// ---- 訊息邊界 ----

test("message validation is total and accepts only one Bilibili target", () => {
  check(
    (random) => ({
      type: random.pick([
        "GET_BILIBILI_DANMAKU",
        "SAVE_PIP_BOUNDS",
        "RESIZE_PIP_WINDOW",
        "EXTRA_YOUTUBE_CHAT_MESSAGE",
        "SET_EXTRA_DANMAKU_SOURCE",
        "TRANSLATE_SUBTITLE_CUES",
        "constructor",
      ]),
      ...Object.fromEntries(
        ["innerWidth", "left", "top", "width", "height", "source", "data"].map(
          (key) => [key, arbitraryValue(random)],
        ),
      ),
      ...(random.bool() ? { bvid: "BV1xx411c7mD" } : {}),
      ...(random.bool() ? { avid: "123" } : {}),
      ...(random.bool() ? { epId: "456" } : {}),
      page: 1,
    }),
    (message) => {
      const accepted = app.util.isExtensionMessage(message);
      assert.equal(typeof accepted, "boolean");
      if (message.type === "GET_BILIBILI_DANMAKU")
        assert.equal(
          accepted,
          ["bvid", "avid", "epId"].filter((key) => key in message).length === 1,
        );
      if (accepted && message.type === "SAVE_PIP_BOUNDS")
        for (const key of ["innerWidth", "left", "top", "width", "height"])
          assert.ok(Number.isFinite(message[key]));
    },
    { runs: 3000 },
  );
});

test("every accepted YouTube source URL resolves to the video in its path or query", () => {
  const id = (random) => random.string("abcXYZ019_-", 11, 11);
  check(
    (random) => {
      const videoId = id(random);
      const extra = random.pick(["", "t=10", "v=short", `v=${id(random)}`]);
      return random.bool()
        ? { videoId, url: `https://www.youtube.com/watch?v=${videoId}&t=1` }
        : { videoId, url: `https://www.youtube.com/live/${videoId}?${extra}` };
    },
    ({ videoId, url }) => {
      assert.equal(app.isValidExtraDanmakuSourceUrl(url), true);
      assert.equal(app.site.parseYouTubeVideoId(url), videoId);
    },
  );
});

// ---- 字幕 ----

const arbitraryCues = (random) => {
  const cues = random.array(0, 30, () => {
    const from = random.int(0, 60) / 2;
    return {
      from,
      to: from + random.int(1, 20) / 2,
      content: random.pick(["a", "b", " ", "多\n行"]),
    };
  });
  return random.bool() ? cues.sort((a, b) => a.from - b.from) : cues;
};

test("active subtitle lines equal a plain scan for sorted, unsorted and overlapping cues", () => {
  check(
    arbitraryCues,
    (cues) => {
      for (let time = -1; time <= 45; time += 0.5)
        assertSame(
          app.subtitleCueData.getActiveLines(cues, time),
          cues
            .filter(({ from, to }) => from <= time && time < to)
            .map(({ from, to, content }) => ({
              segments: [{ text: content.replace(/\n/g, " ").trim() }],
              from,
              to,
            }))
            .filter(({ segments }) => segments[0].text),
        );
    },
    { runs: 400 },
  );
  assertSame(app.subtitleCueData.getActiveLines(null, 1), []);
});

test("subtitle deduplication is idempotent, order-preserving and drops only repeats", () => {
  check(
    (random) =>
      random.array(0, 12, () => ({
        segments: random.array(1, 3, () => ({
          text: random.pick(["A", "a", " ", "é", "e\u0301"]),
        })),
        ...(random.bool() ? { from: random.int(0, 2), to: 3 } : {}),
      })),
    (lines) => {
      const once = app.subtitleCueData.deduplicateLines(lines);
      assert.deepEqual(
        [...app.subtitleCueData.deduplicateLines(once)],
        [...once],
      );
      let cursor = -1;
      for (const line of once) {
        const index = lines.indexOf(line);
        assert.ok(index > cursor);
        cursor = index;
      }
      const timed = once
        .filter((line) => line.from !== undefined)
        .map((line) =>
          JSON.stringify([
            line.from,
            line.segments
              .map(({ text }) => text)
              .join("")
              .replace(/\s+/g, " ")
              .trim()
              .normalize("NFC")
              .toLowerCase(),
          ]),
        );
      assert.equal(new Set(timed).size, timed.length);
    },
  );
});

test("native subtitle modes are restored after any suppress/disable sequence", () => {
  check(
    (random) => ({
      tracks: random.array(0, 5, () => ({
        kind: random.pick(["subtitles", "captions", "metadata", "chapters"]),
        mode: random.pick(["showing", "hidden", "disabled"]),
      })),
      steps: random.array(0, 6, () => random.int(-1, 5)),
      enabled: random.pick([null, true, false]),
      pressed: random.bool(),
    }),
    ({ tracks, steps, enabled, pressed }) => {
      const original = plain(tracks);
      let changed = null;
      const button = {
        getAttribute: () => String(pressed),
        click: () => (pressed = !pressed),
      };
      const modes = app.nativeSubtitleModes.create({
        getTracks: () => tracks,
        getChangedTracks: () => changed,
        setChangedTracks: (value) => (changed = value),
        resetSelection() {},
        getYouTubeSubtitleButton: () => button,
        getInitiallyEnabled: () => enabled,
        clearInitiallyEnabled() {},
      });
      for (const step of steps)
        if (step < 0) modes.suppress();
        else modes.disableAllExcept(tracks[step] ?? null);
      modes.restore();
      assert.deepEqual(tracks, original);
      assert.equal(changed, null);
      if (enabled !== null) assert.equal(pressed, enabled);
    },
  );
});

test("fitted subtitles never overflow without wrapping", () => {
  check(
    (random) => ({
      natural: random.next() * 4000,
      available: 1 + random.next() * 2000,
      minimum: 0.1 + random.next() * 0.9,
    }),
    ({ natural, available, minimum }) => {
      const { scale, needsWrapping } = app.subtitleLineFit.calculate(
        natural,
        available,
        minimum,
      );
      assert.ok(scale >= minimum && scale <= 1);
      assert.ok(needsWrapping || natural * scale <= available + 1);
    },
  );
});

// ---- 進度條、音量、分鏡圖 ----

test("progress seeking stays inside the video and is monotonic", () => {
  check(
    (random) => ({
      left: random.int(-500, 500),
      width: random.int(1, 2000),
      duration: random.next() * 1e5,
      xs: [random.int(-5000, 5000), random.int(-5000, 5000)].sort(
        (a, b) => a - b,
      ),
    }),
    ({ left, width, duration, xs }) => {
      const times = xs.map((x) =>
        app.pipProgressMath.timeAt(
          app.pipProgressMath.ratioAt(x, left, width),
          duration,
        ),
      );
      assert.ok(times[0] <= times[1]);
      for (const time of times) assert.ok(time >= 0 && time <= duration);
    },
  );
  assert.equal(app.pipProgressMath.ratioAt(1, 0, 0), null);
});

test("PiP volume reads back what was set, up to 300% when boosted", () => {
  const { PipAudio } = loadScripts(["src/content/pip/audio.ts"], {
    location: { href: "https://a.test/", origin: "https://a.test" },
    AudioContext: class {
      state = "running";
      resume = async () => {};
      createMediaElementSource = () => ({ connect() {} });
      createGain = () => ({ gain: { value: 1 }, connect() {} });
    },
  });
  check(
    (random) => ({
      boosted: random.bool(),
      steps: random.array(1, 8, () =>
        random.next() < 0.3 ? "mute" : random.int(-50, 400),
      ),
    }),
    ({ boosted, steps }) => {
      const video = {
        volume: 1,
        muted: false,
        crossOrigin: null,
        currentSrc: boosted ? "blob:https://a.test/1" : "https://b.test/v",
      };
      assert.equal(PipAudio.start(video, null), boosted);
      const limit = PipAudio.maxVolume(video);
      assert.equal(limit, boosted ? 300 : 100);
      // 上次可聽音量會跨影片保留，先歸零到已知狀態
      PipAudio.setVolumePercent(video, 100, true, null);
      let audible = 100;
      for (const step of steps) {
        if (step === "mute") {
          const before = PipAudio.getVolumePercent(video);
          PipAudio.toggleMute(video, null);
          const after = PipAudio.getVolumePercent(video);
          assert.ok(
            before > 0 ? after === 0 : Math.abs(after - audible) < 1e-6,
            `${before} -> ${after}, last audible ${audible}`,
          );
          continue;
        }
        const target = Math.max(0, Math.min(limit, step));
        PipAudio.setVolumePercent(video, step, true, null);
        if (target > 0) audible = target;
        assert.ok(
          Math.abs(PipAudio.getVolumePercent(video, true) - target) < 1e-6,
        );
      }
      PipAudio.stop();
    },
  );
});

// ---- 語系 ----

test("every locale has the same keys and the same $n placeholders", () => {
  const placeholders = (text) => [...new Set(text.match(/\$\d+/g))].sort();
  for (const locale of LOCALES) {
    assert.deepEqual(
      Object.keys(messages[locale]).sort(),
      Object.keys(messages.en).sort(),
      locale,
    );
    for (const [key, { message }] of Object.entries(messages[locale]))
      assert.deepEqual(
        placeholders(message),
        placeholders(messages.en[key].message),
        `${locale}.${key}`,
      );
  }
});

// ---- 縮圖、截圖、影片選擇 ----

test("storyboard frames always lie inside an existing sheet", () => {
  const { getYouTubeFrame, getBilibiliFrame, getBahaFrame } = loadClosure(
    "src/content/pip/storyboard.ts",
    ["getYouTubeFrame", "getBilibiliFrame", "getBahaFrame"],
    {
      PipCompanion: app,
      window: { addEventListener() {} },
      document: { addEventListener() {} },
    },
  );
  check(
    (random) => {
      const duration = random.next() * 20_000 + 0.1;
      const count = random.int(1, 500);
      return {
        cols: random.int(1, 12),
        rows: random.int(1, 12),
        width: random.int(1, 320),
        height: random.int(1, 180),
        count,
        interval: random.pick([0, random.int(1, 20_000)]),
        images: random.array(1, 8, (i) => `//cdn.example/${i}.jpg`),
        index: random
          .array(0, 60, () => random.int(0, 20_000))
          .sort((a, b) => a - b),
        duration,
        // 拖曳可能稍微超出頭尾
        seconds: random.next() * duration * 1.2 - duration * 0.1,
      };
    },
    (c) => {
      const inSheet = (frame) => {
        assert.ok(frame);
        assert.ok(frame.x >= 0 && frame.x + frame.width <= frame.sheetWidth);
        assert.ok(frame.y >= 0 && frame.y + frame.height <= frame.sheetHeight);
        assert.ok(frame.x % frame.width === 0 && frame.y % frame.height === 0);
      };
      const youtube = getYouTubeFrame(
        {
          baseUrl: "https://i.ytimg.com/L$L/$N.jpg",
          bestLevel: { ...c, levelIndex: 2, imgName: "M$M", signature: "" },
        },
        c.seconds,
        c.duration,
      );
      inSheet(youtube);
      const sheet = Number(/M(\d+)\.jpg$/.exec(youtube.url)[1]);
      assert.ok(sheet * c.cols * c.rows < c.count);

      const bilibili = getBilibiliFrame(
        {
          image: c.images,
          index: c.index,
          img_x_len: c.cols,
          img_y_len: c.rows,
          img_x_size: c.width,
          img_y_size: c.height,
        },
        c.seconds,
        c.duration,
      );
      inSheet(bilibili);
      assert.ok(c.images.includes(bilibili.url.replace("https:", "")));

      const baha = getBahaFrame(c, c.seconds, c.duration);
      if (c.interval > 0) inSheet(baha);
      assert.ok(c.images.includes(baha.url));
    },
    { runs: 2000 },
  );
});

test("screenshot filenames are valid on every platform", () => {
  const document = { title: "" };
  const { screenshotFilename } = loadClosure(
    "src/content/screenshot.ts",
    ["screenshotFilename"],
    { PipCompanion: {}, document },
  );
  check(
    (random) =>
      random
        .array(0, 100, () =>
          random.pick([...'ab 字.-–/\\:*?"<>|\r\n\t', "😀", "YouTube"]),
        )
        .join(""),
    (title) => {
      document.title = title;
      const name = screenshotFilename();
      assert.match(name, /_\d{8}_\d{6}_\d{3}\.png$/);
      assert.doesNotMatch(name, /[\\/:*?"<>|\r\n\t]/);
      assert.doesNotMatch(name, /^[.\s]/);
      assert.ok(name.isWellFormed(), "title was cut inside an emoji");
    },
    { runs: 3000 },
  );
});

test("findVideo never returns a preview, detached or beaten video", () => {
  const state = { deepVideoCache: null, lastDeepScan: 0 };
  let videos = [];
  const document = {
    querySelectorAll: (selector) => (selector === "video" ? videos : []),
  };
  const { ContentVideo } = loadScripts(["src/content/video-source.ts"], {
    PipCompanion: {},
    document,
    state,
  });
  check(
    (random) =>
      random.array(0, 6, () => ({
        isConnected: random.next() < 0.8,
        preview: random.next() < 0.3,
        videoWidth: random.pick([0, 320, 1280, 3840]),
        videoHeight: random.pick([0, 180, 720, 2160]),
        paused: random.bool(),
        ended: random.next() < 0.2,
        readyState: random.int(0, 4),
        currentTime: random.pick([0, 5]),
        currentSrc: random.pick(["", "blob:x"]),
      })),
    (specs) => {
      state.deepVideoCache = null;
      videos = specs.map((spec) => ({
        ...spec,
        nodeType: 1,
        parentElement: null,
        matches: () => spec.preview,
        getRootNode: () => ({ nodeType: 9 }),
        querySelector: () => null,
        getBoundingClientRect: () => ({ width: 100, height: 100 }),
      }));
      const found = ContentVideo.findVideo(false);
      const usable = videos.filter(
        (video) =>
          video.isConnected &&
          !video.preview &&
          (video.videoWidth * video.videoHeight > 0 || video.currentSrc),
      );
      if (!found) {
        // 目前行為：已結束的影片一律不選
        assert.ok(usable.every((video) => video.ended));
        return;
      }
      assert.ok(usable.includes(found));
      if (usable.some((video) => !video.paused && !video.ended))
        assert.ok(!found.paused && !found.ended);
    },
    { runs: 3000 },
  );
});

// ---- 訊息與字幕請求 ----

test("the message dispatcher answers at most once whatever handlers do", () => {
  check(
    (random) => ({
      authorized: random.next() < 0.8,
      handlers: random.array(0, 5, () => ({
        replies: random.int(0, 3),
        end: random.pick(["throw", "true", "false", "void"]),
      })),
    }),
    ({ authorized, handlers }) => {
      let listener;
      const dispatcher = app.createRuntimeMessageDispatcher(
        (registered) => (listener = registered),
        () => authorized,
      );
      let ran = 0;
      for (const { replies, end } of handlers)
        dispatcher.addListener("PING", (_msg, _sender, respond) => {
          ran++;
          for (let i = 0; i < replies; i++) respond({ i });
          if (end === "throw") throw new Error("handler failed");
          return end === "void" ? undefined : end === "true";
        });
      const responses = [];
      const { error } = console;
      console.error = () => {};
      let keepOpen;
      try {
        keepOpen = listener({ type: "PING" }, {}, (res) => responses.push(res));
      } finally {
        console.error = error;
      }
      if (!authorized) {
        assert.equal(ran, 0);
        assert.equal(responses.length, 1);
        assert.equal(responses[0].ok, false);
        return;
      }
      // 一個 handler 出錯不能擋住其他 handler
      assert.equal(ran, handlers.length);
      const answers = handlers.some((h) => h.replies > 0 || h.end === "throw");
      assert.equal(responses.length, answers ? 1 : 0);
      assert.equal(
        keepOpen,
        handlers.some((h) => h.end === "true"),
      );
    },
    { runs: 1000 },
  );
});

test("subtitle cue requests never accept stale replies or get stuck", () => {
  check(
    (random) =>
      random.array(1, 40, () => ({
        op: random.pick(["select", "request", "reply", "stale", "wait"]),
        key: random.pick(["a", "b", "c"]),
        ms: random.pick([100, 3000, 5000]),
      })),
    (steps) => {
      let now = 10_000;
      let nextTimer = 0;
      const timers = new Map();
      const posted = [];
      const { subtitleRemoteRequests } = loadScripts(
        ["src/content/subtitles/remote-requests.ts"],
        {
          Date: { now: () => now },
          location: { origin: "https://www.youtube.com" },
          window: {
            postMessage: (msg) => posted.push(msg),
            setTimeout: (callback, delay) => {
              timers.set(++nextTimer, { callback, due: now + delay });
              return nextTimer;
            },
            clearTimeout: (id) => timers.delete(id),
          },
        },
      );
      const cues = subtitleRemoteRequests.create({
        isYouTube: true,
        isNetflix: false,
      }).youtubeSecondary;
      const wait = (ms) => {
        now += ms;
        for (const [id, timer] of timers)
          if (timer.due <= now) {
            timers.delete(id);
            timer.callback();
          }
      };
      for (const { op, key, ms } of steps) {
        const last = posted.at(-1);
        if (op === "select" && key !== cues.trackKey) cues.reset(key);
        else if (op === "request") cues.request();
        else if (op === "wait") wait(ms);
        else if (
          op === "reply" &&
          last &&
          cues.matches(last.requestId, last.key)
        )
          cues.complete([{ from: 0, to: 1, content: last.key }]);
        else if (op === "stale")
          for (const old of posted.slice(0, -1))
            assert.equal(cues.matches(old.requestId, old.key), false);

        // 顯示的字幕一定屬於目前選的字幕軌
        if (cues.cues?.length)
          assert.equal(cues.cues[0].content, cues.trackKey);
        assert.ok(["", cues.trackKey].includes(cues.pendingTrack));
        // 等待中必有逾時計時器，否則會永遠卡住
        assert.equal(timers.size, cues.pendingTrack ? 1 : 0);
      }
      if (cues.trackKey && !cues.loadedTrack) {
        wait(5000);
        const before = posted.length;
        cues.request();
        assert.equal(posted.length, before + 1);
      }
    },
    { runs: 300 },
  );
});
