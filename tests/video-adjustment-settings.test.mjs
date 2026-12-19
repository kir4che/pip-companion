import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(
  readFileSync(
    new URL("../src/shared/video-adjustment-settings.ts", import.meta.url),
    "utf8",
  ),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;

function createSettingsModule() {
  const context = {
    globalThis: {},
    PipCompanion: {},
  };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context.PipCompanion.videoAdjustmentSettings;
}

test("videoAdjustmentSettings exposes defaults and normalizes invalid values", () => {
  const settings = createSettingsModule();
  assert.equal(settings.STORAGE_KEY, "videoAdjustment");
  assert.equal(settings.ENABLED_STORAGE_KEY, "videoAdjustmentEnabled");
  assert.equal(settings.ENABLED_DEFAULT, false);
  assert.deepEqual(
    { ...settings.DEFAULTS },
    {
      rotate: 0,
      vertical: 0,
      horizontal: 0,
      scale: 100,
    },
  );

  assert.deepEqual(settings.normalize(undefined), settings.DEFAULTS);
  assert.deepEqual(settings.normalize("invalid"), settings.DEFAULTS);
  assert.deepEqual(
    {
      ...settings.normalize({
        rotate: 400,
        vertical: -999,
        horizontal: 25.6,
        scale: 900,
      }),
    },
    { rotate: 360, vertical: -100, horizontal: 26, scale: 300 },
  );
  assert.deepEqual(
    {
      ...settings.normalize({
        rotate: "90",
        vertical: "bad",
        horizontal: "",
        scale: null,
      }),
    },
    { rotate: 90, vertical: 0, horizontal: 0, scale: 100 },
  );
});

test("videoAdjustmentSettings builds CSS transform and keeps defaults as none", () => {
  const settings = createSettingsModule();
  assert.equal(settings.toTransform(settings.DEFAULTS), "none");
  assert.equal(
    settings.toTransform({
      rotate: 90,
      vertical: -10,
      horizontal: 20,
      scale: 150,
    }),
    "translate(20%, -10%) rotate(90deg) scale(1.5)",
  );
  assert.equal(
    settings.toTransform({
      rotate: 360,
      vertical: 0,
      horizontal: 0,
      scale: 100,
    }),
    "none",
  );
  assert.equal(
    settings.toTransform({
      rotate: 0,
      vertical: 0,
      horizontal: 20,
      scale: 100,
    }),
    "translate(20%, 0%)",
  );
  assert.equal(
    settings.toTransform({
      rotate: 90,
      vertical: 0,
      horizontal: 0,
      scale: 100,
    }),
    "rotate(90deg)",
  );
  assert.equal(
    settings.toTransform({
      rotate: 0,
      vertical: 0,
      horizontal: 0,
      scale: 150,
    }),
    "scale(1.5)",
  );
});
