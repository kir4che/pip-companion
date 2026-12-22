import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { contentScriptFiles } from "./content-script-files.mjs";

const staticFiles = [
  ["manifest.json", "manifest.json"],
  ["src/popup/index.html", "popup.html"],
  ["src/popup/index.css", "popup.css"],
  ["src/options/index.html", "ui/options/index.html"],
  ["src/options/index.css", "ui/options/index.css"],
  [
    "src/content/floating-comments/index.css",
    "content/floating-comments/index.css",
  ],
];

const out = process.env.BUILD_OUT_DIR || "dist";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const [from, to] of staticFiles) {
  const destination = `${out}/${to}`;
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(from, destination);
}
cpSync("assets", `${out}/assets`, { recursive: true });
cpSync("_locales", `${out}/_locales`, { recursive: true });
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
manifest.content_scripts[0].js = contentScriptFiles;
writeFileSync(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
// 每個頁面都會載入這個檔案但只用到一種語系，所以存成字串、用到才 JSON.parse
const localeGetters = [
  "en",
  "zh_TW",
  "zh_CN",
  "ja",
  "ko",
  "es",
  "pt_BR",
  "vi",
  "id",
].map((locale) => {
  const messages = JSON.parse(
    readFileSync(`_locales/${locale}/messages.json`, "utf8"),
  );
  const source = JSON.stringify(JSON.stringify(messages));
  return `get ${locale}() { return define(this, "${locale}", ${source}); }`;
});
mkdirSync(`${out}/shared`, { recursive: true });
writeFileSync(
  `${out}/shared/locales.js`,
  `globalThis.PipCompanion = globalThis.PipCompanion || {};
globalThis.PipCompanion.locales = (() => {
  const define = (locales, key, source) => {
    const value = JSON.parse(source);
    Object.defineProperty(locales, key, { value });
    return value;
  };
  return {
    ${localeGetters.join(",\n    ")}
  };
})();
`,
);

console.log(`copied static files to ${out}/`);
