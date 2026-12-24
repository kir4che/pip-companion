import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

test("Bilibili page reads as visible only while Document PiP is open", () => {
  class Document {
    get hidden() {
      return true;
    }
    get visibilityState() {
      return "hidden";
    }
  }
  const document = new Document();
  const documentPictureInPicture = { window: null };
  const context = {
    Document,
    document,
    history: { pushState() {}, replaceState() {} },
    window: { documentPictureInPicture, addEventListener() {} },
  };
  const source = readFileSync(
    new URL("../src/content/bridges/bilibili.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  );
  const read = () => [document.hidden, document.visibilityState];

  assert.deepEqual(read(), [true, "hidden"]);
  documentPictureInPicture.window = {};
  assert.deepEqual(read(), [false, "visible"]);
  documentPictureInPicture.window = null;
  assert.deepEqual(read(), [true, "hidden"]);
});
