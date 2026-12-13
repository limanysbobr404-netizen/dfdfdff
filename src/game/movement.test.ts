import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COURT_MOVE_BOUNDS,
  createMovementState,
  getContextualActionKind,
  getShotZonePoints,
  resolveCourtCollisions,
  selectContextualFint,
  stepMovement,
  stickToWorldDirection,
} from './movement';

test('getShotZonePoints classifies 2-point key/midrange vs 3-point arc & corners accurately', () => {
  // Rim is at (0, -5.25), 3pt radius = 5.15m, corner X = 4.95m
  assert.equal(getShotZonePoints(0, -0.7), 2); // Free throw line
  assert.equal(getShotZonePoints(0, 0.2), 3); // Top of key behind 3PT arc (dist = 5.45m)
  assert.equal(getShotZonePoints(-5.2, -4.4), 3); // Left corner 3PT
  assert.equal(getShotZonePoints(4.4, -4.4), 2); // Inside right corner baseline
  assert.equal(getShotZonePoints(3.9, -1.3), 3); // Right wing 3PT (dist = Math.hypot(3.9, 3.95) = 5.55m)
});

test('resolveCourtCollisions clamps half-court bounds and smoothly slides around stanchion pole', () => {
  const clamped = resolveCourtCollisions({ x: -20, y: 0, z: 20 });
  assert.equal(clamped.x, COURT_MOVE_BOUNDS.MIN_X);
  assert.equal(clamped.z, COURT_MOVE_BOUNDS.MAX_Z);

  const pushed = resolveCourtCollisions({ x: 0.1, y: 0, z: -6.32 });
  const distFromPole = Math.hypot(
    pushed.x - COURT_MOVE_BOUNDS.STANCHION_X,
    pushed.z - COURT_MOVE_BOUNDS.STANCHION_Z,
  );
  assert.ok(distFromPole >= COURT_MOVE_BOUNDS.STANCHION_RADIUS - 1e-4);
});

test('stepMovement transitions walk/jog/sprint tiers, drains/recovers stamina, and triggers HARD_CUT', () => {
  const m = createMovementState({ x: 0, y: 0, z: 0 });
  const fwd = stickToWorldDirection(0, 1, 0, -1);
  assert.ok(fwd.z < -0.99);

  // Walk
  stepMovement(m, {
    dt: 0.25,
    stickX: 0,
    stickY: 0.25,
    sprintHeld: false,
    camForwardX: 0,
    camForwardZ: -1,
    hasBall: true,
    lockedInAction: false,
  });
  assert.equal(m.moveTier, 'walk');

  // Sprint toward hoop drains stamina
  const stamBefore = m.stamina;
  for (let i = 0; i < 20; i++) {
    stepMovement(m, {
      dt: 0.03,
      stickX: 0,
      stickY: 1,
      sprintHeld: true,
      camForwardX: 0,
      camForwardZ: -1,
      hasBall: true,
      lockedInAction: false,
    });
  }
  assert.equal(m.moveTier, 'sprint');
  assert.ok(m.speed > 5.0);
  assert.ok(m.stamina < stamBefore);

  // Sudden >120 degree reversal triggers HARD_CUT
  const cut = stepMovement(m, {
    dt: 0.016,
    stickX: 0,
    stickY: -1,
    sprintHeld: false,
    camForwardX: 0,
    camForwardZ: -1,
    hasBall: true,
    lockedInAction: false,
  });
  assert.equal(cut.startedHardCut, true);
  assert.equal(m.isHardCut, true);
});

test('getContextualActionKind and selectContextualFint respond to drive geometry', () => {
  // Sprinting toward rim from 2.4m out -> dunk
  assert.equal(getContextualActionKind({ x: 0, y: 0, z: -2.85 }, 0, -6.2, true, 0.8, true), 'dunk');
  // Jogging toward rim from 2.2m out -> layup
  assert.equal(getContextualActionKind({ x: 1.0, y: 0, z: -3.4 }, -1.6, -2.6, false, 0.8, true), 'layup');
  // Stationary or outside arc -> shoot
  assert.equal(getContextualActionKind({ x: 0, y: 0, z: 0.4 }, 0, -6.0, true, 0.8, true), 'shoot');
  assert.equal(getContextualActionKind({ x: 0, y: 0, z: -2.85 }, 0, -6.2, true, 0.8, false), 'shoot');

  // Fints
  assert.equal(selectContextualFint({ x: 0, y: 0, z: -1 }, 0, 1, false), 'step_back');
  assert.equal(selectContextualFint({ x: 0, y: 0, z: -1 }, 0, -1, true), 'spin_move');
  assert.equal(selectContextualFint({ x: 0, y: 0, z: -1 }, 1, 0, false), 'behind_the_back');
  assert.equal(selectContextualFint({ x: 0, y: 0, z: -1 }, 0.7, -0.7, false), 'between_the_legs');
  assert.equal(selectContextualFint({ x: 0, y: 0, z: -1 }, 0, 0, false), 'crossover');
});
