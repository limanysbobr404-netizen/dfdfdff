import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHECK_BALL_SECONDS,
  SHOT_CLOCK_SECONDS,
  applyMatchTurnover,
  createMatch1v1State,
  recordMatchBasket,
  resetShotClockOnRimHit,
  stepMatchClock,
  updateClearStatus,
} from './matchState';

test('Shot clock counts down, fires single tick alerts in final 3s, expires to check-ball turnover, and resets on rim hit', () => {
  const state = createMatch1v1State(11, 'street');
  assert.equal(state.shotClock, SHOT_CLOCK_SECONDS);
  assert.equal(state.possession, 'player');

  // Tick down to 3.2s
  for (let i = 0; i < 108; i++) {
    const ev = stepMatchClock(state, 0.1, true);
    assert.equal(ev.clockTick, false);
    assert.equal(ev.shotClockExpired, false);
  }
  assert.ok(state.shotClock > 3.0 && state.shotClock < 3.4);

  // Enter <= 3s window
  let ticks = 0;
  let expired = false;
  for (let i = 0; i < 40; i++) {
    const ev = stepMatchClock(state, 0.1, true);
    if (ev.clockTick) ticks += 1;
    if (ev.shotClockExpired) {
      expired = true;
      break;
    }
  }
  assert.equal(ticks, 3, 'Expected exactly 3 integer-second ticks at 3, 2, 1');
  assert.equal(expired, true);
  assert.equal(state.possession, 'cpu');
  assert.equal(state.shotClock, SHOT_CLOCK_SECONDS);
  assert.equal(state.checkBallTimer, CHECK_BALL_SECONDS);

  // Check-ball timer pauses shot clock until check-ball finishes
  for (let i = 0; i < 9; i++) {
    const ev = stepMatchClock(state, 0.1, true);
    assert.equal(ev.checkBallEnded, false);
    assert.equal(state.shotClock, SHOT_CLOCK_SECONDS);
  }
  const endEv = stepMatchClock(state, 0.15, true);
  assert.equal(endEv.checkBallEnded, true);
  assert.equal(state.checkBallTimer, 0);

  // Rim hit resets shot clock to 14s
  stepMatchClock(state, 5.0, true);
  assert.ok(state.shotClock < 10);
  resetShotClockOnRimHit(state);
  assert.equal(state.shotClock, SHOT_CLOCK_SECONDS);
});

test('Turnover enforces CLEAR behind 3PT arc and rejects shots taken before clearing', () => {
  const state = createMatch1v1State(11, 'street');

  // CPU steals or grabs defensive rebound
  applyMatchTurnover(state, 'cpu', 'rebound');
  assert.equal(state.possession, 'cpu');
  assert.equal(state.needsClear, true);

  // Inside 2PT arc does NOT clear
  assert.equal(updateClearStatus(state, { x: 0, y: 0, z: -2.0 }), false);
  assert.equal(state.needsClear, true);

  // Shooting without clearing triggers turnover violation and awards 0 points
  const violation = recordMatchBasket(state, 'cpu', 2, 101);
  assert.equal(violation.counted, false);
  assert.equal(violation.violationNeedClear, true);
  assert.equal(state.cpuScore, 0);
  assert.equal(state.possession, 'player');
  assert.equal(state.checkBallTimer, CHECK_BALL_SECONDS);

  // Player gets steal inside paint -> must clear behind 3PT arc (z = 0.5)
  state.checkBallTimer = 0;
  applyMatchTurnover(state, 'player', 'steal');
  assert.equal(state.needsClear, true);
  assert.equal(updateClearStatus(state, { x: 0.4, y: 0, z: -2.2 }), false);
  assert.equal(updateClearStatus(state, { x: 0.4, y: 0, z: 0.5 }), true);
  assert.equal(state.needsClear, false);
});

test('recordMatchBasket enforces 2PT/3PT scoring, duplicate shot guard, and target win (11 or 21)', () => {
  const state = createMatch1v1State(11, 'pro');

  const first = recordMatchBasket(state, 'player', 3, 1);
  assert.equal(first.counted, true);
  assert.equal(first.pointsAwarded, 3);
  assert.equal(state.playerScore, 3);
  assert.equal(state.possession, 'cpu');

  // Duplicate shotId must be ignored
  const dup = recordMatchBasket(state, 'player', 3, 1);
  assert.equal(dup.counted, false);
  assert.equal(state.playerScore, 3);

  // Advance to 11 points to win
  recordMatchBasket(state, 'player', 3, 2);
  recordMatchBasket(state, 'player', 3, 3);
  const winBasket = recordMatchBasket(state, 'player', 2, 4);
  assert.equal(winBasket.counted, true);
  assert.equal(winBasket.winner, 'player');
  assert.equal(state.playerScore, 11);
  assert.equal(state.winner, 'player');

  // Further baskets after match end do not count
  const afterWin = recordMatchBasket(state, 'cpu', 3, 5);
  assert.equal(afterWin.counted, false);
  assert.equal(state.cpuScore, 0);
});
