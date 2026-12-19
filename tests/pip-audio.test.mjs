import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function createPipAudioHarness({ throwOnSource = false } = {}) {
  const gains = [];
  let audioContextCount = 0;
  let mediaSourceCount = 0;
  class FakeAudioContext {
    state = "running";
    destination = {};
    constructor() {
      audioContextCount++;
    }
    resume() {
      return Promise.resolve();
    }
    createMediaElementSource() {
      if (throwOnSource) throw new Error("MediaElementAudioSource unsupported");
      mediaSourceCount++;
      return { connect() {} };
    }
    createGain() {
      const gain = { gain: { value: 1 }, connect() {} };
      gains.push(gain);
      return gain;
    }
  }

  const context = {
    URL,
    location: {
      href: "https://www.bilibili.com/video/BV1test",
      origin: "https://www.bilibili.com",
    },
    AudioContext: FakeAudioContext,
  };
  context.globalThis = context;

  const source = readFileSync(
    new URL("../src/content/pip/audio.ts", import.meta.url),
    "utf8",
  );
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  );

  return {
    pipAudio: context.PipCompanion.PipAudio,
    gains,
    getCounts: () => ({ audioContextCount, mediaSourceCount }),
  };
}

test("PipAudio allows volume above 100% for same-origin blob and CORS-enabled videos", () => {
  const { pipAudio, gains } = createPipAudioHarness();
  const pipWindow = { addEventListener() {} };

  const blobVideo = {
    currentSrc: "blob:https://www.bilibili.com/12345678",
    crossOrigin: null,
    volume: 0.5,
    muted: false,
  };
  assert.equal(pipAudio.start(blobVideo, pipWindow), true);
  assert.equal(pipAudio.maxVolume(blobVideo), 300);
  pipAudio.setVolumePercent(blobVideo, 220, true, null);
  assert.equal(blobVideo.volume, 1);
  assert.equal(gains.at(-1).gain.value, 2.2);
  assert.equal(Math.round(pipAudio.getVolumePercent(blobVideo)), 220);

  pipAudio.stop();

  const corsVideo = {
    currentSrc: "https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/test.mp4",
    crossOrigin: "anonymous",
    volume: 1,
    muted: false,
  };
  assert.equal(pipAudio.start(corsVideo, pipWindow), true);
  assert.equal(pipAudio.maxVolume(corsVideo), 300);
});

test("PipAudio rejects cross-origin videos without CORS", () => {
  const { pipAudio } = createPipAudioHarness();
  const pipWindow = { addEventListener() {} };
  const nonCorsVideo = {
    currentSrc: "https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/test.mp4",
    crossOrigin: null,
    volume: 1,
    muted: false,
  };
  assert.equal(pipAudio.start(nonCorsVideo, pipWindow), false);
  assert.equal(pipAudio.maxVolume(nonCorsVideo), 100);
});

test("PipAudio stays on native audio path at <=100% volume and lazily activates only when >100% is requested", () => {
  const { pipAudio, gains, getCounts } = createPipAudioHarness();
  const pipWindow = { addEventListener() {} };
  const video = {
    currentSrc: "blob:https://www.bilibili.com/episode-1",
    crossOrigin: null,
    volume: 1,
    muted: false,
  };

  // 未啟動 Web Audio 前即可判斷可增益上限為 300%，但 <=100% 調整與靜音不建立 AudioContext
  assert.equal(pipAudio.canBoost(video), true);
  assert.equal(pipAudio.maxVolume(video), 300);
  assert.equal(pipAudio.isActiveFor(video), false);
  pipAudio.setVolumePercent(video, 65, true, null);
  assert.equal(video.volume, 0.65);
  assert.equal(Math.round(pipAudio.getVolumePercent(video)), 65);
  pipAudio.toggleMute(video, null);
  assert.equal(video.muted, true);
  pipAudio.toggleMute(video, null);
  assert.equal(video.muted, false);
  assert.deepEqual(getCounts(), { audioContextCount: 0, mediaSourceCount: 0 });

  // 需要 >100% 時才啟動 Web Audio 並接管增益
  assert.equal(pipAudio.start(video, pipWindow), true);
  assert.deepEqual(getCounts(), { audioContextCount: 1, mediaSourceCount: 1 });
  pipAudio.setVolumePercent(video, 180, true, null);
  assert.equal(video.volume, 1);
  assert.equal(gains.at(-1).gain.value, 1.8);
  assert.equal(Math.round(pipAudio.getVolumePercent(video)), 180);

  // 原生播放器調整音量時自動重設回 1x 增益
  video.volume = 0.4;
  pipAudio.syncNativeVolume(video);
  assert.equal(gains.at(-1).gain.value, 1);
  assert.equal(Math.round(pipAudio.getVolumePercent(video)), 40);
});

test("PipAudio falls back to 100% maxVolume if MediaElementAudioSource creation fails", () => {
  const { pipAudio } = createPipAudioHarness({ throwOnSource: true });
  const pipWindow = { addEventListener() {} };
  const video = {
    currentSrc: "blob:https://www.bilibili.com/broken",
    crossOrigin: null,
    volume: 1,
    muted: false,
  };
  assert.equal(pipAudio.maxVolume(video), 300);
  assert.equal(pipAudio.start(video, pipWindow), false);
  assert.equal(pipAudio.canBoost(video), false);
  assert.equal(pipAudio.maxVolume(video), 100);
});
