"use strict";

globalThis.PipCompanion = globalThis.PipCompanion || ({} as PipCompanionGlobal);
globalThis.PipCompanion.danmakuSettings = (() => {
  const STORAGE_KEY = "danmakuStyle";
  const FONT_FAMILIES: Record<DanmakuFontFamily, string> = {
    default: "system-ui, sans-serif",
    sansSerif: "sans-serif",
    serif: "serif",
    monospace: 'ui-monospace, "SFMono-Regular", Consolas, monospace',
    arial: "Arial, sans-serif",
    notoSansTC: '"Noto Sans TC", "Noto Sans CJK TC", sans-serif',
    microsoftJhengHei:
      '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif',
    song: '"Songti TC", "Songti SC", PMingLiU, MingLiU, SimSun, "Noto Serif CJK TC", serif',
    fangSong:
      'FangSong, "FangSong_GB2312", STFangsong, "Noto Serif CJK TC", serif',
    kai: '"DFKai-SB", BiauKai, KaiTi, "Noto Serif CJK TC", serif',
  };

  function getSpeedOptions() {
    return [
      {
        value: 50,
        label: globalThis.PipCompanion.util.getMessage("speedVerySlow"),
      },
      {
        value: 75,
        label: globalThis.PipCompanion.util.getMessage("speedSlow"),
      },
      {
        value: 100,
        label: globalThis.PipCompanion.util.getMessage("speedNormal"),
      },
      {
        value: 150,
        label: globalThis.PipCompanion.util.getMessage("speedFast"),
      },
      {
        value: 200,
        label: globalThis.PipCompanion.util.getMessage("speedVeryFast"),
      },
    ] as const;
  }

  const DEFAULTS: DanmakuStyleSettings = {
    fontFamily: "default",
    fontSizeScale: 120,
    maxFontSize: 40,
    opacity: 85,
    speedScale: 100,
    fontWeight: 500,
    displayArea: 50,
  };

  function isDanmakuFontFamily(value: unknown): value is DanmakuFontFamily {
    return typeof value === "string" && Object.hasOwn(FONT_FAMILIES, value);
  }

  const clamp = (
    input: unknown,
    min: number,
    max: number,
    step: number,
    fallback: number,
  ) => {
    if (typeof input !== "number" || !Number.isFinite(input)) return fallback;
    const bounded = Math.max(min, Math.min(max, input));
    return min + Math.round((bounded - min) / step) * step;
  };

  function normalizeFontFamily(
    value: unknown,
    fallback: DanmakuFontFamily,
  ): DanmakuFontFamily {
    const migrated =
      value === "system" ? "default" : value === "newSong" ? "song" : value;
    return isDanmakuFontFamily(migrated) ? migrated : fallback;
  }

  function normalize(value: unknown): DanmakuStyleSettings {
    const settings = globalThis.PipCompanion.util.isRecord(value) ? value : {};
    const requestedSpeedScale = settings.speedScale;
    const speedOptions = getSpeedOptions();
    const speedScale =
      typeof requestedSpeedScale === "number" &&
      Number.isFinite(requestedSpeedScale)
        ? speedOptions.reduce<number>(
            (nearest, { value: level }) =>
              Math.abs(level - requestedSpeedScale) <
              Math.abs(nearest - requestedSpeedScale)
                ? level
                : nearest,
            speedOptions[0].value,
          )
        : DEFAULTS.speedScale;
    return {
      fontFamily: normalizeFontFamily(settings.fontFamily, DEFAULTS.fontFamily),
      fontSizeScale: clamp(
        settings.fontSizeScale,
        50,
        400,
        5,
        DEFAULTS.fontSizeScale,
      ),
      maxFontSize: clamp(settings.maxFontSize, 16, 96, 1, DEFAULTS.maxFontSize),
      opacity: clamp(settings.opacity, 10, 100, 5, DEFAULTS.opacity),
      speedScale,
      fontWeight: clamp(
        settings.fontWeight,
        400,
        900,
        100,
        DEFAULTS.fontWeight,
      ),
      displayArea: clamp(
        settings.displayArea,
        10,
        100,
        1,
        DEFAULTS.displayArea,
      ),
    };
  }

  return {
    STORAGE_KEY,
    FONT_FAMILIES,
    clamp,
    normalizeFontFamily,
    get SPEED_OPTIONS() {
      return getSpeedOptions();
    },
    DEFAULTS,
    normalize,
  };
})();
