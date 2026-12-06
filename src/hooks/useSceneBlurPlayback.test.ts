import assert from "node:assert/strict";
import test from "node:test";
import type { SceneBlurConfig } from "../lib/sceneBlur";
import { estimateSceneBlurPlaybackTime, remainingSceneBlurSeconds } from "./useSceneBlurPlayback";

const config: SceneBlurConfig = { enabled: true, ranges: [{ start: 10, end: 20 }] };
const report = { time: 12.5, at: 0, playing: true, rate: 1 };

test("a delayed provider tick still counts down and expires the blur at the range end", () => {
  const during = estimateSceneBlurPlaybackTime(report, 7_000, true, 1);
  assert.equal(during, 19.5);
  assert.equal(remainingSceneBlurSeconds(config, during, 1), 1);

  const after = estimateSceneBlurPlaybackTime(report, 8_000, true, 1);
  assert.equal(after, 20.5);
  assert.equal(remainingSceneBlurSeconds(config, after, 1), null);
});

test("the estimated scene clock freezes when playback is paused", () => {
  const paused = estimateSceneBlurPlaybackTime(report, 30_000, false, 1);
  assert.equal(paused, report.time);
  assert.equal(remainingSceneBlurSeconds(config, paused, 1), 8);
});

test("the countdown uses the faster known playback rate until a fresh clock arrives", () => {
  assert.equal(estimateSceneBlurPlaybackTime(report, 2_000, true, 2), 16.5);
});
