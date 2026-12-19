import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
const source = fs.readFileSync(path.join(root, "src/shared/utils.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

function loadUtils(uiLanguage = "en-US") {
  const sandbox = {
    chrome: { i18n: { getUILanguage: () => uiLanguage } },
    navigator: { platform: "MacIntel" },
    URL,
    console,
    setTimeout,
    clearTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(compiled, sandbox);
  return sandbox.PipCompanion.util;
}

const locales = ["en", "zh_TW", "zh_CN", "ja", "ko", "es", "pt_BR", "vi", "id"];

test("locale detection maps new browser locales and falls back to English", () => {
  const cases = [
    ["ja-JP", "ja"],
    ["ko-KR", "ko"],
    ["es-419", "es"],
    ["pt-PT", "pt_BR"],
    ["vi-VN", "vi"],
    ["id-ID", "id"],
    ["zh-HK", "zh_TW"],
    ["zh-CN", "zh_CN"],
    ["fr-FR", "en"],
  ];
  for (const [uiLanguage, expected] of cases) {
    const utils = loadUtils(uiLanguage);
    assert.equal(utils.getLocale(), expected, uiLanguage);
  }
});

test("language preference supports new locales and html language tags", () => {
  const utils = loadUtils("en-US");
  const expected = {
    en: "en",
    zh_TW: "zh-Hant",
    zh_CN: "zh-Hans",
    ja: "ja",
    ko: "ko",
    es: "es",
    pt_BR: "pt-BR",
    vi: "vi",
    id: "id",
  };
  for (const locale of locales) {
    assert.equal(utils.setLanguagePreference(locale), locale);
    assert.equal(utils.getLanguagePreference(), locale);
    assert.equal(utils.getLocale(), locale);
    assert.equal(utils.getHtmlLanguage(), expected[locale]);
  }
  assert.equal(utils.setLanguagePreference("invalid"), "auto");
  assert.equal(utils.getLocale(), "en");
});

test("all locale files cover English keys and placeholders", () => {
  const readMessages = (locale) =>
    JSON.parse(
      fs.readFileSync(
        path.join(root, "_locales", locale, "messages.json"),
        "utf8",
      ),
    );
  const english = readMessages("en");
  const placeholders = (message) =>
    [...(message.match(/\$\d/g) ?? [])].sort().join(",");
  for (const locale of locales) {
    const messages = readMessages(locale);
    for (const key of Object.keys(english)) {
      assert.ok(messages[key], `${locale}:${key}`);
      assert.ok(messages[key].message.trim().length > 0, `${locale}:${key}`);
      assert.equal(
        placeholders(messages[key].message),
        placeholders(english[key].message),
        `${locale}:${key}`,
      );
    }
  }
});

test("options page lists every locale", () => {
  const html = fs.readFileSync(
    path.join(root, "src/options/index.html"),
    "utf8",
  );
  const select = html.match(
    /<select id="language-select"[\s\S]*?<\/select>/,
  )?.[0];
  assert.ok(select);
  for (const locale of locales) {
    assert.match(select, new RegExp(`<option value="${locale}">`));
  }
});
