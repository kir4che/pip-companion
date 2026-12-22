import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const root = new URL("../../", import.meta.url);
const readWorkingTree = (path) => readFileSync(new URL(path, root), "utf8");

function transpile(path, read) {
  return ts.transpileModule(read(path), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

/** 依序在同一個 context 執行全域 script，回傳 PipCompanion。 */
export function loadScripts(
  paths,
  sandbox = {},
  { read = readWorkingTree } = {},
) {
  const context = vm.createContext({ URL, console, ...sandbox });
  for (const path of paths) vm.runInContext(transpile(path, read), context);
  return context.PipCompanion;
}

/** 載入 ES module 並取出未 export 的函式；import 由 sandbox 提供。 */
export function loadInternals(
  path,
  names,
  sandbox = {},
  { read = readWorkingTree } = {},
) {
  const code = transpile(path, read)
    .replace(/^import [^;]*;$/gm, "")
    .replace(/^export (?=(?:async )?(?:function|const|class))/gm, "");
  const context = vm.createContext({
    URL,
    TextDecoder,
    TextEncoder,
    console,
    ...sandbox,
  });
  return vm.runInContext(`${code}\n;({ ${names.join(", ")} })`, context);
}

/** 取出 IIFE 內未公開的函式：在最後一個 `return {` 前掛到 context。 */
export function loadClosure(
  path,
  names,
  sandbox = {},
  { read = readWorkingTree } = {},
) {
  const code = transpile(path, read);
  const end = code.lastIndexOf("return {");
  if (end === -1) throw new Error(`${path} has no closing return`);
  const context = vm.createContext({ URL, console, ...sandbox });
  vm.runInContext(
    `${code.slice(0, end)}globalThis.internals = { ${names.join(", ")} };\n${code.slice(end)}`,
    context,
  );
  return context.internals;
}
