import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  normalizeRotation,
  computeEffectiveSize,
  computeStageTransform,
  clientPointToNormalized,
} from '../public/shared/tv-math.js';

test('normalizeRotation wraps negative and non-multiple angles cleanly to 0/90/180/270', () => {
  assert.equal(normalizeRotation(0), 0);
  assert.equal(normalizeRotation(90), 90);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(450), 90);
});

test('computeEffectiveSize swaps width and height for 90 and 270 degrees', () => {
  const upright = computeEffectiveSize(720, 1280, 0);
  assert.equal(upright.effW, 720);
  assert.equal(upright.effH, 1280);

  const rotated = computeEffectiveSize(720, 1280, 90);
  assert.equal(rotated.effW, 1280);
  assert.equal(rotated.effH, 720);
  assert.ok(Math.abs(rotated.aspect - 16 / 9) < 0.001);
});

test('portrait phone rotated 90 deg fills 1920x1080 TV edge-to-edge without black bars', () => {
  const res = computeStageTransform({
    videoW: 720,
    videoH: 1280,
    stageW: 1920,
    stageH: 1080,
    rotation: 90,
    fitMode: 'cover',
    zoom: 1,
  });

  assert.equal(res.dispW, 1920);
  assert.equal(res.dispH, 1080);
  assert.equal(res.overflowX, 0);
  assert.equal(res.overflowY, 0);
});

test('portrait phone kept at 0 deg in cover mode covers full 1920 TV width with vertical pan range', () => {
  const res = computeStageTransform({
    videoW: 720,
    videoH: 1280,
    stageW: 1920,
    stageH: 1080,
    rotation: 0,
    fitMode: 'cover',
    zoom: 1,
    panY: 1,
  });

  assert.equal(res.dispW, 1920);
  assert.ok(res.dispH > 1080);
  assert.equal(res.overflowX, 0);
  assert.ok(res.overflowY > 1000);
  assert.equal(res.offsetY, res.overflowY);
});

test('contain mode fits 4:3 camera inside 16:9 TV without cropping', () => {
  const res = computeStageTransform({
    videoW: 1440,
    videoH: 1080,
    stageW: 1920,
    stageH: 1080,
    rotation: 0,
    fitMode: 'contain',
    zoom: 1,
  });

  assert.equal(res.dispW, 1440);
  assert.equal(res.dispH, 1080);
  assert.equal(res.overflowX, 0);
  assert.equal(res.overflowY, 0);
});

test('zoom scales display box and pan clamps strictly to [-1, 1]', () => {
  const res = computeStageTransform({
    videoW: 1920,
    videoH: 1080,
    stageW: 1920,
    stageH: 1080,
    rotation: 0,
    fitMode: 'cover',
    zoom: 2,
    panX: 5,
    panY: -5,
    mirror: true,
  });

  assert.equal(res.dispW, 3840);
  assert.equal(res.dispH, 2160);
  assert.equal(res.offsetX, 960);
  assert.equal(res.offsetY, -540);
  assert.equal(res.mirrorSign, -1);
  assert.match(res.cssTransform, /scaleX\(-1\) rotate\(0deg\)/);
});

test('clientPointToNormalized clamps pointer inside [0, 1] stage coordinates', () => {
  const rect = { left: 100, top: 50, width: 800, height: 450 };
  assert.deepEqual(clientPointToNormalized(500, 275, rect), { x: 0.5, y: 0.5 });
  assert.deepEqual(clientPointToNormalized(0, 0, rect), { x: 0, y: 0 });
  assert.deepEqual(clientPointToNormalized(2000, 1000, rect), { x: 1, y: 1 });
  assert.equal(clamp(NaN, 1, 4), 1);
});
