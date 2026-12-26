import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.transpileModule(
  readFileSync(
    new URL("../src/content/danmaku/sources.ts", import.meta.url),
    "utf8",
  ),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.textContent = text;
  }
}

class FakeElement {
  constructor({
    className = "",
    tag = "span",
    text = "",
    parent = null,
    attrs = {},
    children = null,
  } = {}) {
    this.nodeType = 1;
    this.tagName = tag;
    this.className = className;
    this.id = "";
    this.parentElement = parent;
    this.isConnected = true;
    this.attrs = attrs;
    this.currentSrc = attrs.src || "";
    this.childNodes = children ?? (text ? [new FakeText(text)] : []);
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) child.parentElement = this;
    }
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof FakeElement);
  }

  get previousElementSibling() {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children;
    const idx = siblings.indexOf(this);
    return idx > 0 ? siblings[idx - 1] : null;
  }

  get classList() {
    const tokens = new Set(this.className.split(/\s+/).filter(Boolean));
    return { contains: (name) => tokens.has(name) };
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join("");
  }

  matches(selector) {
    return String(selector)
      .split(",")
      .some((raw) => {
        let part = raw.trim();
        const notMatch = /:not\(([^)]+)\)/.exec(part);
        if (notMatch) {
          if (this.matches(notMatch[1])) return false;
          part = part.replace(notMatch[0], "").trim();
        }
        const cls = /^\[class\*="([^"]+)"\s*i?\]$/.exec(part);
        if (cls) return this.className.includes(cls[1]);
        const idMatch = /^\[id\*="([^"]+)"\s*i?\]$/.exec(part);
        if (idMatch) return this.id.includes(idMatch[1]);
        if (part.startsWith(".")) {
          const required = part.slice(1).split(".").filter(Boolean);
          return required.every((token) => this.classList.contains(token));
        }
        return this.className
          .split(/\s+/)
          .some((token) => token && part.includes(token));
      });
  }

  querySelectorAll(selector) {
    const results = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (child.matches(selector)) results.push(child);
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector) {
    for (let el = this; el; el = el.parentElement) {
      if (el.matches(selector)) return el;
    }
    return null;
  }

  contains(target) {
    for (let el = target; el; el = el.parentElement) {
      if (el === this) return true;
    }
    return false;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name)
      ? this.attrs[name]
      : null;
  }
}

function createBahamutSources() {
  let observerCallback = null;
  const broadcasts = [];
  const video = new FakeElement({ tag: "video" });
  const wrapper = new FakeElement({ tag: "div" });
  const root = new FakeElement({ className: "video-js", tag: "div" });
  wrapper.parentElement = root;
  video.parentElement = wrapper;

  const context = {
    PipCompanion: {
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => true,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => false,
      },
    },
    location: {
      hostname: "ani.gamer.com.tw",
      pathname: "/animeVideo.php",
      search: "?sn=9399",
      href: "https://ani.gamer.com.tw/animeVideo.php?sn=9399",
    },
    document: {
      querySelector: (selector) => (selector === "video" ? video : null),
      querySelectorAll: () => [],
      body: new FakeElement({ tag: "body" }),
    },
    window: {
      getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
    },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    Element: FakeElement,
    URL,
    MutationObserver: class {
      constructor(callback) {
        observerCallback = callback;
      }

      observe() {}

      disconnect() {}
    },
  };
  vm.runInNewContext(source, context);

  const controller = context.PipCompanion.ContentDanmakuSources.create({
    broadcast: (data) => broadcasts.push(data),
    clear: () => {},
    isSettingsLoaded: () => true,
    isVisible: () => true,
  });
  return {
    controller,
    broadcasts,
    mutate(addedNodes) {
      assert.ok(observerCallback, "checkAndBind 應建立 observer");
      observerCallback([{ type: "childList", addedNodes }]);
    },
  };
}

test("bahamut sources 把站內彈幕廣播出去，但排除擴充自己的節點", () => {
  const { controller, broadcasts, mutate } = createBahamutSources();
  controller.checkAndBind();
  assert.equal(broadcasts.length, 0, "綁定時的 seed 不廣播");

  mutate([new FakeElement({ className: "danmu", text: "簽到啦" })]);
  assert.deepEqual(
    broadcasts.map((data) => data.text),
    ["簽到啦"],
  );

  const overlay = new FakeElement({
    className: "yt-danmaku-overlay",
    tag: "div",
  });
  mutate([
    new FakeElement({
      className: "yt-danmaku-item is-jump",
      text: "空降00:03",
      parent: overlay,
    }),
  ]);
  assert.deepEqual(
    broadcasts.map((data) => data.text),
    ["簽到啦"],
    "擴充自己的節點不得重播",
  );
});

test("twitch sources 收集彈幕並解析 VOD 時間戳", () => {
  let observerCallback = null;
  const broadcasts = [];
  const root = new FakeElement({
    className: "video-chat__message-list-wrapper",
    tag: "div",
  });
  const ul = new FakeElement({ tag: "ul", parent: root });

  const context = {
    PipCompanion: {
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: () => true,
        isBahamutHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => false,
      },
      util: {
        parseTime: (value) => {
          const parts = value.split(":").map(Number);
          return parts.reduce((acc, part) => acc * 60 + part, 0);
        },
      },
    },
    location: {
      hostname: "www.twitch.tv",
      pathname: "/videos/123456789",
      search: "",
      href: "https://www.twitch.tv/videos/123456789",
      origin: "https://www.twitch.tv",
    },
    document: {
      querySelector: (selector) => {
        if (selector.includes("video-chat__message-list-wrapper")) return root;
        return null;
      },
      querySelectorAll: () => [],
      body: new FakeElement({ tag: "body" }),
    },
    window: {
      getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
    },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    Element: FakeElement,
    URL,
    MutationObserver: class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
  };
  vm.runInNewContext(source, context);

  const controller = context.PipCompanion.ContentDanmakuSources.create({
    broadcast: (data) => broadcasts.push(data),
    clear: () => {},
    isSettingsLoaded: () => true,
    isVisible: () => true,
  });

  controller.checkAndBind();

  const msgNode = new FakeElement({
    className: "vod-message",
    parent: ul,
  });
  msgNode.querySelector = (selector) => {
    if (selector.includes("time")) {
      return new FakeElement({ text: "01:23" });
    }
    if (selector.includes("body") || selector.includes("text")) {
      return new FakeElement({ text: "Twitch 彈幕測試" });
    }
    return null;
  };
  const messageRow = new FakeElement({
    className: "message-row vod-message",
    parent: ul,
  });
  messageRow.querySelectorAll = (selector) =>
    selector.includes(".vod-message") ? [msgNode] : [];
  messageRow.querySelector = (selector) =>
    selector === ".vod-message" ? msgNode : msgNode.querySelector(selector);

  observerCallback([{ type: "childList", addedNodes: [messageRow] }]);

  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].text, "Twitch 彈幕測試");
  assert.equal(broadcasts[0].replayTime, 83);
  assert.equal(controller.getMessages().length, 1);
  assert.equal(controller.getMessages()[0].replayTime, 83);

  observerCallback([{ type: "childList", addedNodes: [msgNode] }]);
  assert.equal(broadcasts.length, 1, "同一訊息節點重複通知只廣播一次");
});

test("Twitch VOD 彈幕在無時間標籤時優先使用 getSourceVideo 回退時間", () => {
  let observerCallback = null;
  const broadcasts = [];
  const root = new FakeElement({
    className: "video-chat__message-list-wrapper",
  });
  const ul = new FakeElement({ tag: "ul", parent: root });

  const primaryVideo = { currentTime: 42.8 };
  const fallbackVideo = { currentTime: 999 };

  const context = {
    PipCompanion: {
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: (host) => host.includes("twitch.tv"),
        isBahamutHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => false,
      },
      util: { parseTime: () => null },
    },
    location: {
      hostname: "www.twitch.tv",
      pathname: "/videos/123456789",
      search: "",
      href: "https://www.twitch.tv/videos/123456789",
      origin: "https://www.twitch.tv",
    },
    document: {
      querySelector: (selector) => {
        if (selector.includes("video-chat__message-list-wrapper")) return root;
        if (selector === "video") return fallbackVideo;
        return null;
      },
      querySelectorAll: () => [],
      body: new FakeElement({ tag: "body" }),
    },
    window: {
      getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
    },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    Element: FakeElement,
    URL,
    MutationObserver: class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
  };
  vm.runInNewContext(source, context);

  const controller = context.PipCompanion.ContentDanmakuSources.create({
    broadcast: (data) => broadcasts.push(data),
    clear: () => {},
    isSettingsLoaded: () => true,
    isVisible: () => true,
    getSourceVideo: () => primaryVideo,
  });

  controller.checkAndBind();

  const msgNode = new FakeElement({
    className: "vod-message",
    parent: ul,
  });
  msgNode.querySelector = (selector) => {
    if (selector.includes("body") || selector.includes("text")) {
      return new FakeElement({ text: "無時間戳訊息" });
    }
    return null;
  };

  observerCallback([{ type: "childList", addedNodes: [msgNode] }]);

  assert.equal(broadcasts.length, 1);
  assert.equal(
    broadcasts[0].replayTime,
    42,
    "應優先取用 getSourceVideo 的 42 秒而非 fallbackVideo 的 999 秒",
  );
});

test("huya sources 從 #chat-room__list 收集聊天並解析作者", () => {
  let observerCallback = null;
  const broadcasts = [];
  const root = new FakeElement({ tag: "div" });
  root.id = "chat-room__list";
  root.className = "";

  const context = {
    PipCompanion: {
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => true,
        isDouyinLiveHost: () => false,
      },
    },
    location: {
      hostname: "www.huya.com",
      pathname: "/660006",
      search: "",
      href: "https://www.huya.com/660006",
      origin: "https://www.huya.com",
    },
    document: {
      querySelector: (selector) =>
        selector === "#chat-room__list" ? root : null,
      querySelectorAll: () => [],
      body: new FakeElement({ tag: "body" }),
    },
    window: {
      getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
    },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    Element: FakeElement,
    URL,
    MutationObserver: class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
  };
  vm.runInNewContext(source, context);

  const controller = context.PipCompanion.ContentDanmakuSources.create({
    broadcast: (data) => broadcasts.push(data),
    clear: () => {},
    isSettingsLoaded: () => true,
    isVisible: () => true,
  });

  controller.checkAndBind();
  assert.ok(observerCallback, "huya 應建立 observer");

  const message = new FakeElement({
    className: "msg-normal",
    parent: root,
  });
  message.querySelector = (selector) => {
    if (selector === ".name") return new FakeElement({ text: "青花素伞0514" });
    if (selector === ".msg") return new FakeElement({ text: "怎么一卡一卡的" });
    return null;
  };

  observerCallback([{ type: "childList", addedNodes: [message] }]);

  assert.equal(broadcasts.length, 1);
  assert.deepEqual(
    broadcasts.map((data) => [data.author, data.text]),
    [["青花素伞0514", "怎么一卡一卡的"]],
  );
  assert.equal(controller.getMessages().length, 1);
});

test("douyin live sources 從 .webcast-chatroom___list 收集聊天、表情與 @ 回覆，並過濾系統與底部進房通知", () => {
  let observerCallback = null;
  const broadcasts = [];
  const root = new FakeElement({
    tag: "div",
    className: "S3vewJ9R webcast-chatroom___list",
  });

  const context = {
    PipCompanion: {
      site: {
        isYouTubeHost: () => false,
        isTwitchHost: () => false,
        isBahamutHost: () => false,
        isBilibiliHost: () => false,
        isBilibiliLiveHost: () => false,
        isHuyaHost: () => false,
        isDouyinLiveHost: () => true,
      },
    },
    location: {
      hostname: "live.douyin.com",
      pathname: "/157420393322",
      search: "",
      href: "https://live.douyin.com/157420393322",
      origin: "https://live.douyin.com",
    },
    document: {
      querySelector: (selector) =>
        selector === ".webcast-chatroom___list" ? root : null,
      querySelectorAll: () => [],
      body: new FakeElement({ tag: "body" }),
    },
    window: {
      getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
    },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    Element: FakeElement,
    URL,
    MutationObserver: class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
  };
  vm.runInNewContext(source, context);

  const controller = context.PipCompanion.ContentDanmakuSources.create({
    broadcast: (data) => broadcasts.push(data),
    clear: () => {},
    isSettingsLoaded: () => true,
    isVisible: () => true,
  });

  controller.checkAndBind();
  assert.ok(observerCallback, "douyin live 應建立 observer");

  const makeChatItem = (authorText, contentChildren) =>
    new FakeElement({
      tag: "div",
      attrs: { "data-index": "10" },
      parent: root,
      children: [
        new FakeElement({
          tag: "div",
          className: "webcast-chatroom___item webcast-chatroom___item_new",
          children: [
            new FakeElement({
              tag: "div",
              className: "Cl4EfhXg webcast-chatroom___item-wrapper",
              children: [
                new FakeElement({
                  tag: "div",
                  className: "NkS2Invn",
                  children: [
                    new FakeElement({
                      tag: "span",
                      children: [
                        new FakeElement({
                          tag: "img",
                          attrs: {
                            src: "https://p3-webcast.douyinpic.com/badge.png",
                            alt: "",
                          },
                        }),
                      ],
                    }),
                    new FakeElement({
                      tag: "span",
                      className: "v8LY0gZF",
                      text: authorText,
                    }),
                    new FakeElement({
                      tag: "span",
                      className: "cL385mHb",
                      children: contentChildren,
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    });

  // 1. 普通文字 + 表情
  const emojiUrl = "https://p3-pc-sign.douyinpic.com/obj/emoji-call.png";
  const textAndEmoji = makeChatItem("豆芽豆芽：", [
    new FakeElement({
      tag: "span",
      className: "webcast-chatroom___content-with-emoji-text",
      text: "天霸加油",
    }),
    new FakeElement({
      tag: "div",
      className: "webcast-chatroom___content-with-emoji-emoji",
      children: [
        new FakeElement({
          tag: "img",
          attrs: { src: emojiUrl, alt: "[打call]" },
        }),
      ],
    }),
  ]);

  // 2. 純表情
  const pureEmoji = makeChatItem("∞：", [
    new FakeElement({
      tag: "div",
      className: "webcast-chatroom___content-with-emoji-emoji",
      children: [
        new FakeElement({
          tag: "img",
          attrs: { src: emojiUrl, alt: "[懵]" },
        }),
      ],
    }),
  ]);

  // 3. @某人 回覆
  const atReply = makeChatItem("闪闪MONEY：", [
    new FakeElement({
      tag: "span",
      className: "_whhxXln",
      children: [
        new FakeElement({
          tag: "span",
          className: "hts-live-text-user",
          text: "@Saintiker",
        }),
        new FakeElement({
          tag: "span",
          className: "webcast-chatroom___content-with-emoji-text",
          text: " 好像是明年3月份吧",
        }),
      ],
    }),
  ]);

  // 4. 無 alt 的純表情貼圖 + 作者與內容間夾雜空文字圖示節點
  const altlessEmojiUrl =
    "https://p3-pc-sign.douyinpic.com/obj/emoji-no-alt.png";
  const altlessEmoji = new FakeElement({
    tag: "div",
    attrs: { "data-index": "11" },
    parent: root,
    children: [
      new FakeElement({
        tag: "div",
        className: "webcast-chatroom___item webcast-chatroom___item_new",
        children: [
          new FakeElement({
            tag: "div",
            className: "Cl4EfhXg webcast-chatroom___item-wrapper",
            children: [
              new FakeElement({
                tag: "div",
                className: "NkS2Invn",
                children: [
                  new FakeElement({
                    tag: "span",
                    className: "v8LY0gZF",
                    text: "貼圖玩家：",
                  }),
                  new FakeElement({
                    tag: "span",
                    children: [
                      new FakeElement({
                        tag: "img",
                        attrs: {
                          src: "https://p3-webcast.douyinpic.com/icon.png",
                          alt: "",
                        },
                      }),
                    ],
                  }),
                  new FakeElement({
                    tag: "span",
                    className: "cL385mHb",
                    children: [
                      new FakeElement({
                        tag: "div",
                        className:
                          "webcast-chatroom___content-with-emoji-emoji",
                        children: [
                          new FakeElement({
                            tag: "img",
                            attrs: { src: altlessEmojiUrl, alt: "" },
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  // 5. 底部進房/點讚通知（即使內含 content-with-emoji-text 也須由 bottom_message 規則過濾）
  const bottomJoin = new FakeElement({
    tag: "div",
    className:
      "webcast-chatroom___item webcast-chatroom___item_new webcast-chatroom___bottom_message fade",
    parent: root,
    children: [
      new FakeElement({
        tag: "div",
        className: "NkS2Invn",
        children: [
          new FakeElement({
            tag: "span",
            className: "v8LY0gZF",
            text: "糖梨星星 ",
          }),
          new FakeElement({
            tag: "span",
            className: "cL385mHb",
            children: [
              new FakeElement({
                tag: "span",
                className: "webcast-chatroom___content-with-emoji-text",
                text: "来了",
              }),
            ],
          }),
        ],
      }),
    ],
  });

  // 6. 系統房間公告 / 聚合提示（即使內含 content-with-emoji-text 也須由 room-message 規則過濾）
  const roomAnnouncement = new FakeElement({
    tag: "div",
    className: "webcast-chatroom___item webcast-chatroom___item_new",
    parent: root,
    children: [
      new FakeElement({
        tag: "div",
        className: "webcast-chatroom___item-wrapper",
        children: [
          new FakeElement({
            tag: "div",
            className: "webcast-chatroom__room-message",
            children: [
              new FakeElement({
                tag: "span",
                className: "webcast-chatroom___content-with-emoji-text",
                text: "欢迎来到直播间！",
              }),
            ],
          }),
        ],
      }),
    ],
  });

  observerCallback([
    {
      type: "childList",
      addedNodes: [
        textAndEmoji,
        pureEmoji,
        atReply,
        altlessEmoji,
        bottomJoin,
        roomAnnouncement,
      ],
    },
  ]);

  // 7. 虛擬列表往既有 .webcast-chatroom___item 內補插子節點時仍應被擷取
  const dynamicContentHost = new FakeElement({
    tag: "span",
    className: "cL385mHb",
  });
  new FakeElement({
    tag: "div",
    className: "webcast-chatroom___item webcast-chatroom___item_new",
    parent: root,
    children: [
      new FakeElement({
        tag: "div",
        className: "NkS2Invn",
        children: [
          new FakeElement({
            tag: "span",
            className: "v8LY0gZF",
            text: "動態補掛：",
          }),
          dynamicContentHost,
        ],
      }),
    ],
  });
  const lateSpan = new FakeElement({
    tag: "span",
    className: "webcast-chatroom___content-with-emoji-text",
    text: "延遲插入的彈幕",
    parent: dynamicContentHost,
  });
  dynamicContentHost.childNodes.push(lateSpan);
  observerCallback([{ type: "childList", addedNodes: [lateSpan] }]);

  assert.deepEqual(
    broadcasts.map((data) => ({
      author: data.author,
      text: data.text,
      parts: Array.from(data.parts, (part) => ({ ...part })),
    })),
    [
      {
        author: "豆芽豆芽",
        text: "天霸加油[打call]",
        parts: [
          { type: "text", text: "天霸加油" },
          { type: "image", src: emojiUrl, alt: "[打call]" },
        ],
      },
      {
        author: "∞",
        text: "[懵]",
        parts: [{ type: "image", src: emojiUrl, alt: "[懵]" }],
      },
      {
        author: "闪闪MONEY",
        text: "@Saintiker 好像是明年3月份吧",
        parts: [{ type: "text", text: "@Saintiker 好像是明年3月份吧" }],
      },
      {
        author: "貼圖玩家",
        text: "",
        parts: [{ type: "image", src: altlessEmojiUrl, alt: "" }],
      },
      {
        author: "動態補掛",
        text: "延遲插入的彈幕",
        parts: [{ type: "text", text: "延遲插入的彈幕" }],
      },
    ],
  );
  assert.equal(controller.getMessages().length, 5);
});
