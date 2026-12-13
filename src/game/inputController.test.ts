import test from 'node:test';
import assert from 'node:assert/strict';
import { InputController, PUMP_FAKE_TAP_THRESHOLD_MS } from './inputController';

test('InputController isolates simultaneous multi-touch joystick, sprint, and shoot pointerIds', () => {
  const input = new InputController();

  // Left thumb grabs joystick (pointer 1), right thumb holds sprint (pointer 2) & shoot (pointer 3)
  assert.equal(input.handleJoystickPointerDown(1, 100, 300, { x: 100, y: 300 }), true);
  assert.equal(input.handleJoystickPointerMove(1, 100, 240), true); // drag up -> stickY > 0
  assert.equal(input.handleTouchButtonDown('sprint', 2, 1000, 'shoot'), true);
  assert.equal(input.handleTouchButtonDown('shoot', 3, 1050, 'shoot'), true);

  // Release joystick (pointer 1) must NOT cancel sprint or shoot pointers!
  const midSnap = input.consumeFrame(1300);
  assert.ok(midSnap.stickY > 0.9);
  assert.equal(midSnap.sprintHeld, true);
  assert.equal(midSnap.isChargingShot, true);

  assert.equal(input.handleJoystickPointerUp(1), true);
  const afterJoyUp = input.consumeFrame(1350);
  assert.equal(afterJoyUp.stickY, 0);
  assert.equal(afterJoyUp.sprintHeld, true);
  assert.equal(afterJoyUp.isChargingShot, true);

  // Release shoot after >= 150ms emits shootReleaseEdge
  assert.equal(input.handleTouchButtonUp('shoot', 3, 1500), true);
  const relSnap = input.consumeFrame(1505);
  assert.equal(relSnap.shootReleaseEdge, true);
  assert.equal(relSnap.pumpFakeEdge, false);
  assert.equal(relSnap.shootReleaseHoldMs, 450);

  // Subsequent frame consumes the edge cleanly
  assert.equal(input.consumeFrame(1520).shootReleaseEdge, false);
});

test('InputController distinguishes tap pump-fake (<150ms) from hold shot and instant drive dunk/layup', () => {
  const input = new InputController();

  // Quick tap (< 150ms) -> pumpFakeEdge
  input.handleTouchButtonDown('shoot', 10, 1000, 'shoot');
  input.handleTouchButtonUp('shoot', 10, 1000 + PUMP_FAKE_TAP_THRESHOLD_MS - 30);
  const tapSnap = input.consumeFrame(1150);
  assert.equal(tapSnap.pumpFakeEdge, true);
  assert.equal(tapSnap.shootReleaseEdge, false);

  // Drive zone dunk/layup fires immediately on press without triggering pumpFake on release
  input.handleTouchButtonDown('shoot', 11, 2000, 'dunk');
  const driveDown = input.consumeFrame(2010);
  assert.equal(driveDown.driveTriggerEdge, true);
  assert.equal(driveDown.isChargingShot, false);

  input.handleTouchButtonUp('shoot', 11, 2060);
  const driveUp = input.consumeFrame(2070);
  assert.equal(driveUp.pumpFakeEdge, false);
  assert.equal(driveUp.shootReleaseEdge, false);

  // Parallel keyboard WASD + Space + Shift + E + F + C
  input.handleKeyDown('KeyW', false, 3000, 'shoot');
  input.handleKeyDown('ShiftLeft', false, 3000, 'shoot');
  input.handleKeyDown('KeyE', false, 3000, 'shoot');
  input.handleKeyDown('KeyF', false, 3000, 'shoot');
  input.handleKeyDown('KeyC', false, 3000, 'shoot');
  const kbSnap = input.consumeFrame(3016);
  assert.ok(kbSnap.stickY > 0.99);
  assert.equal(kbSnap.sprintHeld, true);
  assert.equal(kbSnap.fintEdge, true);
  assert.equal(kbSnap.ballCallEdge, true);
  assert.equal(kbSnap.cameraCycleEdge, true);

  input.clearAll();
  const cleared = input.consumeFrame(3050);
  assert.equal(cleared.stickY, 0);
  assert.equal(cleared.sprintHeld, false);
});
