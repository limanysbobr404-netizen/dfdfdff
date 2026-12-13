import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHALLENGES,
  createInitialChallengeState,
  isBallUnlocked,
  isCourtUnlocked,
  isHairUnlocked,
  isKitUnlocked,
  isSneakerUnlocked,
  loadChallengeState,
  recordChallengeEvent,
  saveChallengeState,
} from './challenges';
import {
  DEFAULT_CUSTOMIZATION,
  clampJerseyNumber,
  loadCustomization,
  loadSelectedCourt,
  saveCustomization,
  saveSelectedCourt,
} from './customization';
import type { StorageLike } from './scoring';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test('all 10 challenges exist and initial unlocks expose defaults only', () => {
  assert.equal(CHALLENGES.length, 10);
  const state = createInitialChallengeState();
  assert.equal(isCourtUnlocked(state, 'rooftop_sunset'), true);
  assert.equal(isCourtUnlocked(state, 'night_park'), false);
  assert.equal(isKitUnlocked(state, 'sunset'), true);
  assert.equal(isKitUnlocked(state, 'tokyo'), false);
  assert.equal(isBallUnlocked(state, 'classic'), true);
  assert.equal(isBallUnlocked(state, 'black_gold'), false);
  assert.equal(isHairUnlocked(state, 'curls'), true);
  assert.equal(isHairUnlocked(state, 'fade_braids'), false);
  assert.equal(isSneakerUnlocked(state, 'match_kit'), true);
  assert.equal(isSneakerUnlocked(state, 'crimson_volt'), false);
});

test('swish streak resets on miss or non-swish, and unlocks night_park at 3 swishes without duplicates', () => {
  const state = createInitialChallengeState();

  recordChallengeEvent(state, {
    type: 'shot_resolved',
    mode: 'arcade',
    result: 'swish',
    zonePoints: 2,
    streak: 1,
    withAnkleBreakerBuff: false,
    isBuzzerBeater: false,
    isGameWinner: false,
  });
  recordChallengeEvent(state, {
    type: 'shot_resolved',
    mode: 'arcade',
    result: 'swish',
    zonePoints: 2,
    streak: 2,
    withAnkleBreakerBuff: false,
    isBuzzerBeater: false,
    isGameWinner: false,
  });
  // Rim breaks consecutive swish streak
  recordChallengeEvent(state, {
    type: 'shot_resolved',
    mode: 'arcade',
    result: 'rim',
    zonePoints: 2,
    streak: 3,
    withAnkleBreakerBuff: false,
    isBuzzerBeater: false,
    isGameWinner: false,
  });
  assert.equal(state.currentSwishStreak, 0);
  assert.equal(state.completed.clean_hand, false);

  for (let i = 1; i <= 3; i++) {
    const res = recordChallengeEvent(state, {
      type: 'shot_resolved',
      mode: 'arcade',
      result: 'swish',
      zonePoints: 2,
      streak: i,
      withAnkleBreakerBuff: false,
      isBuzzerBeater: false,
      isGameWinner: false,
    });
    if (i === 3) {
      assert.equal(res.newlyUnlocked.some((c) => c.id === 'clean_hand'), true);
    }
  }
  assert.equal(isCourtUnlocked(state, 'night_park'), true);

  // Repeating 3 swishes does NOT re-emit clean_hand unlock
  const again = recordChallengeEvent(state, {
    type: 'shot_resolved',
    mode: 'arcade',
    result: 'swish',
    zonePoints: 3,
    streak: 4,
    withAnkleBreakerBuff: false,
    isBuzzerBeater: false,
    isGameWinner: false,
  });
  assert.equal(again.newlyUnlocked.some((c) => c.id === 'clean_hand'), false);
});

test('all session, defense, arcade, and 1v1 difficulty challenges unlock expected rewards', () => {
  const state = createInitialChallengeState();

  // 1v1 session with 2 dunks + ankle breaker shot + buzzer/winner + Pro win
  recordChallengeEvent(state, { type: 'session_start', mode: '1v1' });
  recordChallengeEvent(state, {
    type: 'shot_resolved',
    mode: '1v1',
    result: 'dunk',
    zonePoints: 2,
    streak: 1,
    withAnkleBreakerBuff: true,
    isBuzzerBeater: false,
    isGameWinner: false,
  });
  assert.equal(isKitUnlocked(state, 'tokyo'), true);
  assert.equal(isCourtUnlocked(state, 'beach_court'), false);

  recordChallengeEvent(state, {
    type: 'shot_resolved',
    mode: '1v1',
    result: 'dunk',
    zonePoints: 2,
    streak: 2,
    withAnkleBreakerBuff: false,
    isBuzzerBeater: false,
    isGameWinner: false,
  });
  assert.equal(isCourtUnlocked(state, 'beach_court'), true);

  // 3 blocks & 3 steals
  for (let i = 0; i < 3; i++) {
    recordChallengeEvent(state, { type: 'block' });
    recordChallengeEvent(state, { type: 'steal' });
  }
  assert.equal(isBallUnlocked(state, 'black_gold'), true);
  assert.equal(isSneakerUnlocked(state, 'crimson_volt'), true);
  assert.equal(isHairUnlocked(state, 'fade_braids'), true);

  // Winning 1v1 on Pro unlocks both street_king (indoor_hall), court_legend (volcano), and at_the_buzzer (ice_street)
  const winRes = recordChallengeEvent(state, {
    type: 'match_won',
    difficulty: 'pro',
    withGameWinnerShot: true,
  });
  assert.equal(winRes.newlyUnlocked.length, 3);
  assert.equal(isCourtUnlocked(state, 'indoor_hall'), true);
  assert.equal(isBallUnlocked(state, 'volcano'), true);
  assert.equal(isBallUnlocked(state, 'ice_street'), true);

  // Arcade round with 5 3PT makes & 5+ streak
  recordChallengeEvent(state, { type: 'session_start', mode: 'arcade' });
  for (let i = 1; i <= 5; i++) {
    recordChallengeEvent(state, {
      type: 'shot_resolved',
      mode: 'arcade',
      result: 'rim',
      zonePoints: 3,
      streak: i,
      withAnkleBreakerBuff: false,
      isBuzzerBeater: false,
      isGameWinner: false,
    });
  }
  assert.equal(isKitUnlocked(state, 'ice'), true);
  assert.equal(isSneakerUnlocked(state, 'obsidian_gold'), true);
});

test('challenge progress and player customization persist safely across storage roundtrips', () => {
  const storage = createMemoryStorage();
  const state = createInitialChallengeState();
  recordChallengeEvent(state, { type: 'block' });
  recordChallengeEvent(state, { type: 'match_won', difficulty: 'street', withGameWinnerShot: false });
  saveChallengeState(state, storage);

  const loadedState = loadChallengeState(storage);
  assert.equal(loadedState.progress.the_wall, 1);
  assert.equal(loadedState.completed.street_king, true);
  assert.equal(isCourtUnlocked(loadedState, 'indoor_hall'), true);

  assert.equal(clampJerseyNumber(-5), 0);
  assert.equal(clampJerseyNumber(150), 99);
  assert.equal(clampJerseyNumber('abc', 7), 7);

  saveCustomization(
    {
      ...DEFAULT_CUSTOMIZATION,
      kitId: 'tokyo',
      jerseyNumber: 24,
      ballSkinId: 'black_gold',
      hairStyle: 'fade_braids',
      headbandEnabled: false,
      sneakerStyle: 'obsidian_gold',
    },
    storage,
  );
  const cust = loadCustomization(storage);
  assert.equal(cust.kitId, 'tokyo');
  assert.equal(cust.jerseyNumber, 24);
  assert.equal(cust.headbandEnabled, false);

  saveSelectedCourt('indoor_hall', storage);
  assert.equal(loadSelectedCourt(storage), 'indoor_hall');
});
