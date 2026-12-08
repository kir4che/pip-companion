import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadUtils(platform) {
  const context = { navigator: { platform }, URL };
  vm.createContext(context);
  vm.runInContext(
    ts.transpileModule(
      readFileSync(new URL("../src/shared/utils.ts", import.meta.url), "utf8"),
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    context,
  );
  return context.PipCompanion.util;
}

test("launch shortcut default avoids Windows Alt+Shift input language switch", () => {
  const mac = loadUtils("MacIntel").SHORTCUT_DEFAULTS.launchShortcut;
  assert.deepEqual(
    { ...mac },
    { code: "KeyP", ctrl: false, alt: true, shift: true, meta: false },
  );

  const win = loadUtils("Win32").SHORTCUT_DEFAULTS.launchShortcut;
  assert.deepEqual(
    { ...win },
    { code: "KeyP", ctrl: true, alt: false, shift: true, meta: false },
  );
});
