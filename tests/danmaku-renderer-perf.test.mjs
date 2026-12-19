import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function createRendererHarness() {
  let now = 100;
  let measureCalls = 0;
  let clientSizeReads = 0;
  let resizeCallback = null;

  class FakeResizeObserver {
    constructor(cb) {
      resizeCallback = cb;
    }
    observe() {}
    disconnect() {}
  }

  const makeNode = (tag, doc) => {
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      ownerDocument: doc,
      isConnected: true,
      hidden: false,
      dataset: {},
      style: {
        cssText: "",
        setProperty(k, v) {
          this[k] = v;
        },
      },
      children: [],
      get childElementCount() {
        return this.children.length;
      },
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
      },
      set className(value) {
        classes.clear();
        String(value)
          .split(/\s+/)
          .filter(Boolean)
          .forEach((n) => classes.add(n));
      },
      get className() {
        return [...classes].join(" ");
      },
      get clientWidth() {
        clientSizeReads++;
        return 640;
      },
      get clientHeight() {
        clientSizeReads++;
        return 360;
      },
      setAttribute() {},
      addEventListener() {},
      appendChild(child) {
        child.parentElement = this;
        child.isConnected = true;
        this.children.push(child);
        return child;
      },
      replaceChildren(...next) {
        this.children = [];
        next.forEach((c) => this.appendChild(c));
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter(
            (c) => c !== this,
          );
        }
        this.isConnected = false;
      },
      querySelector(sel) {
        if (sel === ".yt-danmaku-overlay")
          return (
            this.children.find((c) =>
              c.classList.contains("yt-danmaku-overlay"),
            ) ?? null
          );
        return null;
      },
      querySelectorAll(sel) {
        if (sel === ".yt-danmaku-item")
          return this.children.filter((c) =>
            c.classList.contains("yt-danmaku-item"),
          );
        return [];
      },
      getBoundingClientRect() {
        measureCalls++;
        return { width: 120, height: 24 };
      },
      getAnimations() {
        return [
          {
            playbackRate: 1,
            currentTime: 0,
            pause() {},
            play() {},
            addEventListener() {},
          },
        ];
      },
      animate() {
        return {
          playbackRate: 1,
          currentTime: 0,
          effect: null,
          pause() {},
          play() {},
          addEventListener() {},
        };
      },
    };
    return node;
  };

  let styleElement = null;
  const doc = {
    defaultView: {
      ResizeObserver: FakeResizeObserver,
      setTimeout: () => 1,
      clearTimeout() {},
    },
    head: null,
    body: null,
    documentElement: null,
    getElementById(id) {
      return id === "yt-danmaku-styles" ? styleElement : null;
    },
    createElement(tag) {
      const el = makeNode(tag, doc);
      if (tag === "style") styleElement = el;
      return el;
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: text };
    },
  };
  doc.head = makeNode("head", doc);
  doc.body = makeNode("body", doc);
  doc.documentElement = makeNode("html", doc);
  const screen = makeNode("div", doc);

  const perfCounters = {
    scans: 0,
    stallChecks: 0,
    subtitleRefreshes: 0,
    subtitleClockTicks: 0,
    danmakuRenders: 0,
    danmakuWidthCacheHits: 0,
    danmakuWidthDomMeasures: 0,
    playbackUiUpdates: 0,
    playbackUiDomWrites: 0,
  };

  const danmakuStyle = {
    fontFamily: "default",
    fontSizeScale: 100,
    maxFontSize: 40,
    opacity: 85,
    speedScale: 100,
    fontWeight: 600,
    displayArea: 50,
  };

  const context = {
    KeyframeEffect: class {},
    performance: { now: () => now },
    document: doc,
    window: doc.defaultView,
    PipCompanion: {
      perfCounters,
      danmakuSettings: {
        FONT_FAMILIES: { default: "sans-serif" },
      },
      danmakuJump: {
        parseJumpSeconds: () => null,
      },
      ContentDanmakuJump: {
        handle() {},
        seek() {},
      },
    },
  };
  context.globalThis = context;

  const source = readFileSync(
    new URL("../src/content/danmaku/renderer.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  );

  const renderer = context.PipCompanion.ContentDanmakuRenderer.create(
    screen,
    {
      getStyle: () => danmakuStyle,
      isVisible: () => true,
      isBlocked: () => false,
    },
    { isPip: true },
  );

  return {
    renderer,
    doc,
    perfCounters,
    danmakuStyle,
    getStyleCss: () => styleElement?.textContent ?? "",
    triggerResize: (width, height) =>
      resizeCallback?.([{ contentRect: { width, height } }]),
    advanceTime: (deltaMs) => {
      now += deltaMs;
    },
    getStats: () => ({ measureCalls, clientSizeReads }),
    resetStats: () => {
      measureCalls = 0;
      clientSizeReads = 0;
    },
  };
}

test("danmaku renderer caches plain-text width measurements, isolates measure container layout, and avoids repeated clientWidth/clientHeight reads", () => {
  const harness = createRendererHarness();
  harness.triggerResize(640, 360);
  harness.resetStats();

  // 第一次發射「前方高能」：量測一次 DOM 寬度並寫入快取，無需重讀 clientWidth/clientHeight
  harness.renderer.emit({ text: "前方高能", type: "right" });
  assert.equal(harness.perfCounters.danmakuRenders, 1);
  assert.equal(harness.perfCounters.danmakuWidthDomMeasures, 1);
  assert.equal(harness.perfCounters.danmakuWidthCacheHits, 0);
  assert.equal(harness.getStats().measureCalls, 1);
  assert.equal(
    harness.getStats().clientSizeReads,
    0,
    "ResizeObserver dimensions should avoid per-item clientWidth/clientHeight reads",
  );

  const measureNode = harness.doc.body.children.find((el) =>
    el.classList.contains("yt-danmaku-measure"),
  );
  assert.ok(measureNode);
  assert.match(measureNode.style.cssText, /contain:\s*layout style paint/);
  assert.match(
    harness.getStyleCss(),
    /\.yt-danmaku-item\.is-fixed\s*\{[^}]*will-change:\s*auto;/,
  );

  // 重複發射相同文字：命中快取，不再觸發 getBoundingClientRect 強制排版
  harness.advanceTime(50);
  harness.renderer.emit({ text: "前方高能", type: "right" });
  harness.advanceTime(50);
  harness.renderer.emit({ text: "前方高能", type: "right" });
  assert.equal(harness.perfCounters.danmakuRenders, 3);
  assert.equal(harness.perfCounters.danmakuWidthDomMeasures, 1);
  assert.equal(harness.perfCounters.danmakuWidthCacheHits, 2);
  assert.equal(harness.getStats().measureCalls, 1);

  // 字級改變（例如 PiP 視窗縮放）後自動分桶重新量測，不誤用舊尺寸快取
  harness.triggerResize(960, 540);
  harness.advanceTime(50);
  harness.renderer.emit({ text: "前方高能", type: "right" });
  assert.equal(harness.perfCounters.danmakuWidthDomMeasures, 2);
  assert.equal(harness.getStats().measureCalls, 2);
});
