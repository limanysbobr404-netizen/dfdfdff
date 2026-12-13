import test from 'node:test';
import assert from 'node:assert/strict';
import { COURT_CONFIGS, COURT_ORDER, isValidCourtId } from './courts';

test('COURT_ORDER exposes all 4 distinct arenas with valid configs', () => {
  assert.equal(COURT_ORDER.length, 4);
  assert.deepEqual(new Set(COURT_ORDER).size, 4);

  for (const id of COURT_ORDER) {
    assert.equal(isValidCourtId(id), true);
    const cfg = COURT_CONFIGS[id];
    assert.equal(cfg.id, id);
    assert.ok(cfg.name.length > 0);
    assert.ok(cfg.shortName.length > 0);
    assert.ok(cfg.surface.roughness >= 0 && cfg.surface.roughness <= 1);
    assert.ok(cfg.surface.clearcoat >= 0 && cfg.surface.clearcoat <= 1);
    assert.ok(cfg.lighting.bloomStrength >= 0 && cfg.lighting.bloomStrength <= 1);
  }
});

test('court-specific surface and lighting flags match design specs', () => {
  assert.equal(COURT_CONFIGS.rooftop_sunset.sky.showSun, true);
  assert.equal(COURT_CONFIGS.night_park.surface.isWetAsphalt, true);
  assert.equal(COURT_CONFIGS.night_park.sky.showMoon, true);
  assert.equal(COURT_CONFIGS.night_park.sky.showStars, true);
  assert.ok(COURT_CONFIGS.night_park.lighting.spotlightIntensity > 0);

  assert.equal(COURT_CONFIGS.beach_court.scenery, 'beach');
  assert.equal(COURT_CONFIGS.beach_court.sky.showSun, true);

  assert.equal(COURT_CONFIGS.indoor_hall.surface.isWoodParquet, true);
  assert.ok(COURT_CONFIGS.indoor_hall.surface.clearcoat >= 0.5);
  assert.equal(COURT_CONFIGS.indoor_hall.palette.fenceVisible, false);
});

test('isValidCourtId rejects unknown strings and non-strings', () => {
  assert.equal(isValidCourtId('moon_base'), false);
  assert.equal(isValidCourtId(''), false);
  assert.equal(isValidCourtId(null), false);
  assert.equal(isValidCourtId(42), false);
});
