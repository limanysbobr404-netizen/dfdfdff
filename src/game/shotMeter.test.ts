import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShotPlanFromMeter,
  computeGreenWindow,
  computeLayupLaunchVelocity,
  computeShotMeterValue,
  evaluateShotMeter,
} from './shotMeter';

test('computeGreenWindow widens with style bonus and narrows under distance/movement/fatigue', () => {
  const calm = computeGreenWindow({
    distMeters: 4.5,
    isMoving: false,
    styleBonus: false,
    stamina: 1,
  });
  const styled = computeGreenWindow({
    distMeters: 4.5,
    isMoving: false,
    styleBonus: true,
    stamina: 1,
  });
  const tiredDeepPullup = computeGreenWindow({
    distMeters: 7.2,
    isMoving: true,
    styleBonus: false,
    stamina: 0.1,
  });
  const contested = computeGreenWindow({
    distMeters: 4.5,
    isMoving: false,
    styleBonus: false,
    stamina: 1,
    contestLevel: 'contested',
  });
  const smothered = computeGreenWindow({
    distMeters: 4.5,
    isMoving: false,
    styleBonus: false,
    stamina: 1,
    contestLevel: 'smothered',
  });
  const ankleBuffed = computeGreenWindow({
    distMeters: 4.5,
    isMoving: false,
    styleBonus: false,
    stamina: 1,
    contestLevel: 'open',
    ankleBreakerBuff: true,
  });

  assert.ok(styled.halfWidth > calm.halfWidth);
  assert.ok(calm.halfWidth > tiredDeepPullup.halfWidth);
  assert.ok(calm.halfWidth > contested.halfWidth);
  assert.ok(contested.halfWidth > smothered.halfWidth);
  assert.ok(ankleBuffed.halfWidth > calm.halfWidth);
});

test('Shot Meter progression, grading, and ballistic target solver behave consistently', () => {
  const win = computeGreenWindow({
    distMeters: 4.5,
    isMoving: false,
    styleBonus: false,
    stamina: 1,
  });

  const earlyVal = computeShotMeterValue(0.2);
  const perfectVal = computeShotMeterValue(0.6);
  const lateVal = computeShotMeterValue(0.84);

  const evalEarly = evaluateShotMeter(earlyVal, win);
  const evalPerfect = evaluateShotMeter(perfectVal, win);
  const evalLate = evaluateShotMeter(lateVal, win);

  assert.equal(evalEarly.grade, 'early');
  assert.equal(evalPerfect.grade, 'perfect');
  assert.equal(evalLate.grade, 'late');

  const origin = { x: 0, y: 2.26, z: -1.1 };
  const perfectPlan = buildShotPlanFromMeter(origin, evalPerfect, false);
  const earlyPlan = buildShotPlanFromMeter(origin, evalEarly, false);
  const latePlan = buildShotPlanFromMeter(origin, evalLate, false);

  assert.ok(Math.abs(perfectPlan.target.z - -5.25) < 0.02);
  assert.ok(earlyPlan.target.z > perfectPlan.target.z, 'Early shot lands short of rim');
  assert.ok(latePlan.target.z < perfectPlan.target.z, 'Late shot overshoots toward backboard');

  const layupVel = computeLayupLaunchVelocity({ x: 1.1, y: 2.1, z: -4.1 });
  assert.ok(layupVel.y > 2.5 && layupVel.z < 0);
});
