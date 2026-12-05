import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function createPipAudioHarness() {
  const gains = [];
  class FakeAudioContext {
    state = "running";
    destination = {};
    resume() {
      return Promise.resolve();
    }
    createMediaElementSource() {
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

  return { pipAudio: context.PipCompanion.PipAudio, gains };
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
