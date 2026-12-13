import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPLAY_CAPACITY,
  REPLAY_PLAYBACK_SPEED,
  captureHighlightClip,
  clearReplayBuffer,
  createReplayBuffer,
  createReplayFrameSlot,
  recordReplayFrame,
  sampleReplayClip,
} from './replayBuffer';

test('ring buffer wraps around at capacity and preserves chronological frame order', () => {
  const buf = createReplayBuffer(10);
  const slot = createReplayFrameSlot();

  for (let i = 0; i < 15; i++) {
    slot.t = i * 0.1;
    slot.ballPos.x = i;
    slot.playerPos.z = -i;
    recordReplayFrame(buf, slot);
  }

  assert.equal(buf.count, 10);
  const clip = captureHighlightClip(buf, 'dunk');
  assert.ok(clip !== null);
  assert.equal(clip.kind, 'dunk');
  assert.equal(clip.frames.length, 10);
  // Oldest retained frame should be i = 5 (normalized t = 0)
  assert.equal(clip.frames[0].ballPos.x, 5);
  assert.equal(clip.frames[0].t, 0);
  assert.equal(clip.frames[9].ballPos.x, 14);
  assert.ok(Math.abs(clip.durationSec - 0.9) < 1e-6);

  clearReplayBuffer(buf);
  assert.equal(buf.count, 0);
  assert.equal(captureHighlightClip(buf, 'block'), null);
});

test('sampleReplayClip interpolates smoothly at 0.4x slow motion and ends cleanly', () => {
  const buf = createReplayBuffer(REPLAY_CAPACITY);
  const slot = createReplayFrameSlot();

  slot.t = 0;
  slot.ballPos = { x: 0, y: 1, z: 0 };
  slot.playerYaw = 0;
  slot.ballQuat = { x: 0, y: 0, z: 0, w: 1 };
  recordReplayFrame(buf, slot);

  slot.t = 1.0;
  slot.ballPos = { x: 10, y: 3, z: -4 };
  slot.playerYaw = Math.PI / 2;
  slot.ballQuat = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
  recordReplayFrame(buf, slot);

  const clip = captureHighlightClip(buf, 'three_swish');
  assert.ok(clip !== null);

  const out = createReplayFrameSlot();
  // At 1.25s real time with 0.4x speed => 0.50s clip time (exact midpoint)
  const mid = sampleReplayClip(clip, 1.25, out, REPLAY_PLAYBACK_SPEED);
  assert.equal(mid.finished, false);
  assert.ok(Math.abs(mid.progress - 0.5) < 1e-5);
  assert.ok(Math.abs(out.ballPos.x - 5) < 1e-5);
  assert.ok(Math.abs(out.ballPos.y - 2) < 1e-5);
  assert.ok(Math.abs(out.ballPos.z - -2) < 1e-5);
  assert.ok(Math.abs(out.playerYaw - Math.PI / 4) < 1e-5);

  const end = sampleReplayClip(clip, 3.0, out, REPLAY_PLAYBACK_SPEED);
  assert.equal(end.finished, true);
  assert.equal(end.progress, 1);
  assert.equal(out.ballPos.x, 10);
});
