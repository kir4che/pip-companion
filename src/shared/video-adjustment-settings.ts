"use strict";

globalThis.PipCompanion = globalThis.PipCompanion || ({} as PipCompanionGlobal);
globalThis.PipCompanion.videoAdjustmentSettings = (() => {
  const STORAGE_KEY = "videoAdjustment";
  const ENABLED_STORAGE_KEY = "videoAdjustmentEnabled";
  const ENABLED_DEFAULT = false;
  const DEFAULTS: VideoAdjustmentSettings = {
    rotate: 0,
    vertical: 0,
    horizontal: 0,
    scale: 100,
  };
  const LIMITS = {
    rotate: { min: 0, max: 360 },
    vertical: { min: -100, max: 100 },
    horizontal: { min: -100, max: 100 },
    scale: { min: 100, max: 300 },
  } as const;

  function normalizeNumber(
    value: unknown,
    fallback: number,
    min: number,
    max: number,
  ): number {
    const number = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  function normalize(raw: unknown): VideoAdjustmentSettings {
    const source =
      raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    return {
      rotate: normalizeNumber(
        source.rotate,
        DEFAULTS.rotate,
        LIMITS.rotate.min,
        LIMITS.rotate.max,
      ),
      vertical: normalizeNumber(
        source.vertical,
        DEFAULTS.vertical,
        LIMITS.vertical.min,
        LIMITS.vertical.max,
      ),
      horizontal: normalizeNumber(
        source.horizontal,
        DEFAULTS.horizontal,
        LIMITS.horizontal.min,
        LIMITS.horizontal.max,
      ),
      scale: normalizeNumber(
        source.scale,
        DEFAULTS.scale,
        LIMITS.scale.min,
        LIMITS.scale.max,
      ),
    };
  }

  function toTransform(raw: unknown): string {
    const adjustment = normalize(raw);
    const rotate = adjustment.rotate % 360;
    const parts: string[] = [];
    if (adjustment.horizontal !== 0 || adjustment.vertical !== 0)
      parts.push(
        `translate(${adjustment.horizontal}%, ${adjustment.vertical}%)`,
      );
    if (rotate !== 0) parts.push(`rotate(${rotate}deg)`);
    if (adjustment.scale !== DEFAULTS.scale)
      parts.push(`scale(${adjustment.scale / 100})`);
    return parts.length ? parts.join(" ") : "none";
  }

  return {
    STORAGE_KEY,
    ENABLED_STORAGE_KEY,
    ENABLED_DEFAULT,
    DEFAULTS,
    LIMITS,
    normalize,
    toTransform,
  };
})();
