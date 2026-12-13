import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefenderBrain,
  evaluateShotContest,
  notifyDefenderOfPumpFake,
  stepDefenderAI,
  tryTriggerAnkleBreaker,
} from './defenderAI';

test('evaluateShotContest accurately distinguishes open, contested, smothered, and ankle-broken defenders', () => {
  const shooter = { x: 0, y: 0, z: -0.7 };

  const openRes = evaluateShotContest(shooter, { x: 3.6, y: 0, z: -1.5 }, 'DEF_STANCE');
  assert.equal(openRes.level, 'open');

  const contestedRes = evaluateShotContest(shooter, { x: 0.4, y: 0, z: -2.55 }, 'DEF_SLIDE');
  assert.equal(contestedRes.level, 'contested');

  const smotheredRes = evaluateShotContest(shooter, { x: 0.08, y: 0, z: -1.8 }, 'DEF_BLOCK');
  assert.equal(smotheredRes.level, 'smothered');
  assert.ok(smotheredRes.blockChance > 0.25);

  const brokenRes = evaluateShotContest(shooter, { x: 0.1, y: 0, z: -1.6 }, 'ANKLE_BROKEN');
  assert.equal(brokenRes.level, 'open');
  assert.equal(brokenRes.contestFactor, 0);
  assert.equal(brokenRes.blockChance, 0);
});

test('notifyDefenderOfPumpFake bites on close fake and tryTriggerAnkleBreaker clears pending jump', () => {
  const brain = createDefenderBrain('rookie', { x: 0, y: 0, z: -2.1 });
  const bit = notifyDefenderOfPumpFake(brain, { x: 0, y: 0, z: -0.7 }, 'DEF_STANCE', () => 0.1);
  assert.equal(bit, true);
  assert.equal(brain.pendingJumpKind, 'contest');

  // Give defender lateral momentum moving right (+x), then player fints left (-x)
  brain.lateralMomentum = 2.6;
  brain.lastLateralDirX = 1;
  brain.lastLateralDirZ = 0;

  const broken = tryTriggerAnkleBreaker(
    brain,
    { x: 0, y: 0, z: -0.7 },
    'step_back',
    -1,
    0.2,
    'DEF_SLIDE',
    () => 0.05,
  );
  assert.equal(broken, true);
  assert.ok(brain.ankleBrokenTimer > 1.3);
  assert.equal(brain.pendingJumpKind, 'none');
  assert.equal(brain.reactionJumpDelayTimer, 0);

  // Step through ankle-broken stumble and verify countdown
  const prevTimer = brain.ankleBrokenTimer;
  stepDefenderAI(brain, {
    dt: 0.05,
    role: 'defense',
    opponentPos: { x: 0, y: 0, z: -0.7 },
    opponentHasBall: true,
    opponentAnimState: 'STEP_BACK',
    ballPos: { x: 0, y: 1, z: -0.7 },
    needsClear: false,
    shotClock: 12,
    animLocked: false,
    animState: 'ANKLE_BROKEN',
    rng: () => 0.5,
  });
  assert.ok(brain.ankleBrokenTimer < prevTimer);
});

test('CPU offense clears behind 3PT arc before attacking and chases rebounds when loose', () => {
  const brain = createDefenderBrain('street', { x: 0.2, y: 0, z: -3.2 });
  const clearStep = stepDefenderAI(brain, {
    dt: 0.04,
    role: 'offense',
    opponentPos: { x: 0, y: 0, z: -2.0 },
    opponentHasBall: false,
    opponentAnimState: 'DEF_STANCE',
    ballPos: { x: 0.2, y: 1, z: -3.2 },
    needsClear: true,
    shotClock: 13,
    animLocked: false,
    animState: 'JOG_DRIBBLE',
    rng: () => 0.5,
  });
  assert.equal(brain.cpuPhase, 'clear');
  assert.ok(clearStep.moveZ > 0, 'CPU should run back behind 3PT arc (+z) when clearing');

  const rebBrain = createDefenderBrain('street', { x: 0.2, y: 0, z: -3.2 });
  const rebStep = stepDefenderAI(rebBrain, {
    dt: 0.04,
    role: 'rebound',
    opponentPos: { x: -2, y: 0, z: -2 },
    opponentHasBall: false,
    opponentAnimState: 'OFF_BALL_RUN',
    ballPos: { x: 1.5, y: 0.6, z: -4.2 },
    needsClear: false,
    shotClock: 14,
    animLocked: false,
    animState: 'OFF_BALL_RUN',
    rng: () => 0.9,
  });
  assert.ok(rebStep.speed > 0.5 && rebStep.moveZ < 0, 'CPU should sprint toward loose ball');
});
