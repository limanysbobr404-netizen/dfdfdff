import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COURT_CONSTANTS,
  COURT_SPOTS,
  computeSwipeLaunchVelocity,
  createBallState,
  launchBall,
  solveLaunchVelocityForTarget,
  stepBallPhysics,
} from './physics';

function runSim(
  origin: { x: number; y: number; z: number },
  vel: { x: number; y: number; z: number },
  maxSeconds = 3.2,
) {
  const ball = createBallState(origin);
  launchBall(ball, origin, vel);
  const dt = 1 / 60;
  const steps = Math.ceil(maxSeconds / dt);
  const events = [];
  for (let i = 0; i < steps; i++) {
    events.push(...stepBallPhysics(ball, dt));
    if (ball.settled) break;
  }
  return { ball, events };
}

test('clean arc shot top-down through hoop is detected as swish', () => {
  const origin = COURT_SPOTS[0].ballOrigin;
  const target = {
    x: COURT_CONSTANTS.RIM_X,
    y: COURT_CONSTANTS.RIM_Y,
    z: COURT_CONSTANTS.RIM_Z,
  };
  const vel = solveLaunchVelocityForTarget(origin, target, 1.15);
  const { ball, events } = runSim(origin, vel);

  assert.equal(ball.scored, true);
  assert.equal(ball.result, 'swish');
  assert.equal(ball.touchedRim, false);
  assert.equal(ball.touchedBackboard, false);
  assert.ok(events.some((e) => e.type === 'score' && e.shotResult === 'swish'));
});

test('ball flying bottom-up through the rim is NOT counted as a score', () => {
  const origin = {
    x: COURT_CONSTANTS.RIM_X,
    y: COURT_CONSTANTS.RIM_Y - 0.65,
    z: COURT_CONSTANTS.RIM_Z,
  };
  // Shoot upward straight through the hoop cylinder, then let it fall back down
  const { ball } = runSim(origin, { x: 0, y: 4.5, z: 0 }, 2.2);

  assert.equal(ball.scored, false);
  assert.notEqual(ball.result, 'swish');
});

test('rim hit followed by dropping through hoop is classified as rim, NOT swish', () => {
  const origin = COURT_SPOTS[0].ballOrigin;
  // Aim just inside the back rim edge so it clips the back rim and drops through
  const target = {
    x: COURT_CONSTANTS.RIM_X,
    y: COURT_CONSTANTS.RIM_Y,
    z: COURT_CONSTANTS.RIM_Z - 0.135,
  };
  const vel = solveLaunchVelocityForTarget(origin, target, 1.12);
  const { ball } = runSim(origin, vel, 2.8);

  assert.equal(ball.touchedRim, true);
  assert.equal(ball.scored, true);
  assert.equal(ball.result, 'rim');
  assert.notEqual(ball.result, 'swish');
});

test('bank shot off backboard shooter square is classified as bank', () => {
  const origin = COURT_SPOTS[0].ballOrigin;
  // Aim toward center of red shooter square on the backboard with enough speed to rebound into rim
  const target = {
    x: COURT_CONSTANTS.RIM_X,
    y: COURT_CONSTANTS.RIM_Y + 0.34,
    z: COURT_CONSTANTS.BACKBOARD_Z + COURT_CONSTANTS.BALL_RADIUS + 0.02,
  };
  const vel = solveLaunchVelocityForTarget(origin, target, 0.96);
  const { ball } = runSim(origin, vel, 3.0);

  assert.equal(ball.touchedBackboard, true);
  assert.equal(ball.touchedBankSquare, true);
  assert.equal(ball.scored, true);
  assert.equal(ball.result, 'bank');
});

test('centered thumb swipe scores cleanly from free throw and wing spots', () => {
  for (const spot of [COURT_SPOTS[0], COURT_SPOTS[2], COURT_SPOTS[3]]) {
    const vel = computeSwipeLaunchVelocity(spot.ballOrigin, {
      dxNorm: 0,
      upNorm: 0.275,
      durationSec: 0.22,
    });
    const { ball } = runSim(spot.ballOrigin, vel, 3.0);
    assert.equal(ball.scored, true, `Expected spot ${spot.id} centered swipe to score`);
  }
});
