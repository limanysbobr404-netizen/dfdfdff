import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCADE_INITIAL_SECONDS,
  BEST_SCORE_STORAGE_KEY,
  SWISH_BONUS_SECONDS,
  applyShotResult,
  createScoreState,
  getAccuracyPercent,
  loadBestRecords,
  saveBestRecords,
  type StorageLike,
} from './scoring';

test('combo builds to В ОГНЕ at 3 consecutive makes and resets on miss', () => {
  const state = createScoreState('arcade', 0);
  assert.equal(state.timeLeft, ARCADE_INITIAL_SECONDS);

  // 1st make: 2pt + 1 swish = 3pts, +2s bonus
  const r1 = applyShotResult(state, 'swish', 2);
  assert.equal(r1.pointsAwarded, 3);
  assert.equal(r1.bonusSeconds, SWISH_BONUS_SECONDS);
  assert.equal(r1.isOnFire, false);
  assert.equal(state.streak, 1);

  // 2nd make: bank 3pt + 1 = 4pts
  const r2 = applyShotResult(state, 'bank', 3);
  assert.equal(r2.pointsAwarded, 4);
  assert.equal(r2.isOnFire, false);
  assert.equal(state.streak, 2);

  // 3rd make: triggers В ОГНЕ (x2 multiplier!) -> (3 + 0) * 2 = 6pts
  const r3 = applyShotResult(state, 'rim', 3);
  assert.equal(r3.becameOnFire, true);
  assert.equal(r3.isOnFire, true);
  assert.equal(r3.multiplier, 2);
  assert.equal(r3.pointsAwarded, 6);
  assert.equal(state.score, 13);
  assert.equal(state.bestStreak, 3);

  // Miss resets streak and В ОГНЕ
  const rMiss = applyShotResult(state, 'miss', 2);
  assert.equal(rMiss.pointsAwarded, 0);
  assert.equal(rMiss.isOnFire, false);
  assert.equal(state.streak, 0);
  assert.equal(state.isOnFire, false);
  assert.equal(state.attempts, 4);
  assert.equal(state.makes, 3);
  assert.equal(getAccuracyPercent(state.attempts, state.makes), 75);
});

test('practice mode does not add arcade timer bonus', () => {
  const state = createScoreState('practice', 10);
  const res = applyShotResult(state, 'swish', 3);
  assert.equal(res.bonusSeconds, 0);
  assert.equal(state.timeLeft, 0);
  assert.equal(state.score, 4);

  // Crossover style bonus adds +1 before x2 multiplier
  const resStyle = applyShotResult(state, 'rim', 2, 1);
  assert.equal(resStyle.pointsAwarded, 3);
});

test('localStorage records survive corrupted JSON and missing/invalid values', () => {
  const brokenStorage: StorageLike = {
    getItem: () => '{not valid json!!!',
    setItem: () => {},
  };
  const zeroRecords = {
    arcadeBest: 0,
    practiceBest: 0,
    arcadeDefenderBest: 0,
    oneVOneWins: 0,
    oneVOneWinStreak: 0,
    oneVOneBestStreak: 0,
  };
  assert.deepEqual(loadBestRecords(brokenStorage), zeroRecords);

  const weirdFieldsStorage: StorageLike = {
    getItem: () => JSON.stringify({ arcadeBest: -50, practiceBest: 'NaN' }),
    setItem: () => {},
  };
  assert.deepEqual(loadBestRecords(weirdFieldsStorage), zeroRecords);

  const mem = new Map<string, string>();
  const mockStorage: StorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => {
      mem.set(k, v);
    },
  };
  saveBestRecords(
    {
      arcadeBest: 42.9,
      practiceBest: 19,
      arcadeDefenderBest: 0,
      oneVOneWins: 0,
      oneVOneWinStreak: 0,
      oneVOneBestStreak: 0,
    },
    mockStorage,
  );
  assert.ok(mem.has(BEST_SCORE_STORAGE_KEY));
  assert.deepEqual(loadBestRecords(mockStorage), {
    arcadeBest: 42,
    practiceBest: 19,
    arcadeDefenderBest: 0,
    oneVOneWins: 0,
    oneVOneWinStreak: 0,
    oneVOneBestStreak: 0,
  });
});

test('dunk increments dunks counter and 6-streak unlocks ЛЕГЕНДА x3 multiplier', () => {
  const state = createScoreState('arcade', 0);
  for (let i = 0; i < 5; i++) {
    applyShotResult(state, 'rim', 2);
  }
  assert.equal(state.isOnFire, true);
  assert.equal(state.isLegendary, false);

  // 6th consecutive make via dunk -> (2 + 1) * 3 = 9pts, ЛЕГЕНДА!
  const dunkOutcome = applyShotResult(state, 'dunk', 2);
  assert.equal(dunkOutcome.becameLegendary, true);
  assert.equal(dunkOutcome.isLegendary, true);
  assert.equal(dunkOutcome.multiplier, 3);
  assert.equal(dunkOutcome.pointsAwarded, 9);
  assert.equal(state.dunks, 1);
});
