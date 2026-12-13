import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PlayerAnimator,
  computeFacingYaw,
  estimateJumpReleasePos,
  type LocomotionSync,
} from './playerAnimator';

const idleLoco = (x = 0, z = -0.7, hasBall = true): LocomotionSync => ({
  moveTier: 'idle',
  speed: 0,
  isHardCut: false,
  hasBall,
  worldPos: { x, y: 0, z },
  facingYaw: 0,
});

test('PlayerAnimator transitions cleanly through dribble, hold aim, jump shot, single release, and reaction', () => {
  const anim = new PlayerAnimator({ x: 0, y: 0, z: -0.7 }, { x: 0, y: 3.05, z: -5.25 });
  assert.equal(anim.getSnapshot().state, 'IDLE_DRIBBLE');
  assert.ok(Math.abs(anim.getSnapshot().facingYaw) < 1e-4);

  let bounces = 0;
  for (let i = 0; i < 45; i++) {
    const ev = anim.step(1 / 60, idleLoco());
    if (ev.dribbleBounce) bounces += 1;
  }
  assert.ok(bounces >= 1, `Expected at least 1 idle dribble bounce, got ${bounces}`);

  anim.beginHoldAim(0.65);
  assert.equal(anim.getSnapshot().state, 'HOLD_AIM');
  anim.step(0.05, idleLoco());
  assert.equal(anim.getPose().ballControl, 'two_hands');

  const started = anim.triggerShot(false);
  assert.equal(started, true);
  assert.equal(anim.getSnapshot().state, 'JUMP_SHOT');

  let releaseCount = 0;
  let takeoffCount = 0;
  let landingCount = 0;
  let peakHipsY = 0;

  for (let i = 0; i < 60; i++) {
    const ev = anim.step(1 / 60, idleLoco(0, -0.7, i <= 14));
    if (ev.release) {
      releaseCount += 1;
      assert.equal(ev.releaseKind, 'jump');
    }
    if (ev.jumpTakeoff) takeoffCount += 1;
    if (ev.landDust) landingCount += 1;
    const hy = anim.getPose().hipsPos.y;
    if (hy > peakHipsY) peakHipsY = hy;
  }

  assert.equal(takeoffCount, 1, 'Takeoff must fire once');
  assert.equal(releaseCount, 1, 'Release must fire exactly once per jump shot');
  assert.equal(landingCount, 1, 'Landing dust must fire once');
  assert.ok(peakHipsY > 1.18, `Player should visibly jump (peakHipsY=${peakHipsY.toFixed(3)})`);
  assert.equal(anim.getSnapshot().state, 'OFF_BALL_RUN');

  anim.triggerReaction('swish');
  assert.equal(anim.getSnapshot().state, 'REACT_SWISH');
  anim.beginHoldAim(0.5);
  assert.equal(anim.getSnapshot().state, 'HOLD_AIM');
});

test('Fints toggle dribbling hand, activate style bonus, step-back primes fadeaway, and pump fake recovers cleanly', () => {
  const anim = new PlayerAnimator({ x: 0, y: 0, z: -0.7 }, { x: 0, y: 3.05, z: -5.25 });
  assert.equal(anim.getSnapshot().activeHand, 'right');
  assert.equal(anim.isStyleBonusActive(), false);

  assert.equal(anim.triggerFint('crossover'), true);
  assert.equal(anim.getSnapshot().state, 'CROSSOVER');
  assert.equal(anim.getSnapshot().activeHand, 'left');
  assert.equal(anim.isStyleBonusActive(), true);

  let crossSqueaks = 0;
  let crossBounces = 0;
  for (let i = 0; i < 35; i++) {
    const ev = anim.step(1 / 60, idleLoco());
    if (ev.shoeSqueak) crossSqueaks += 1;
    if (ev.dribbleBounce) crossBounces += 1;
  }
  assert.equal(crossSqueaks, 1);
  assert.equal(crossBounces, 1);
  assert.equal(anim.getSnapshot().state, 'IDLE_DRIBBLE');
  assert.equal(anim.consumeStyleBonus(), true);
  assert.equal(anim.isStyleBonusActive(), false);

  // Step-back moves player backward away from hoop & primes fadeaway
  const zBeforeStepBack = anim.getSnapshot().playerPos.z;
  assert.equal(anim.triggerFint('step_back', 0, 1), true);
  assert.equal(anim.getSnapshot().state, 'STEP_BACK');
  for (let i = 0; i < 35; i++) {
    anim.step(1 / 60, idleLoco(anim.getSnapshot().playerPos.x, anim.getSnapshot().playerPos.z));
  }
  assert.ok(anim.getSnapshot().playerPos.z > zBeforeStepBack + 0.8);
  assert.equal(anim.getSnapshot().stepBackFadeReady, true);
  assert.equal(anim.triggerShot(false), true);
  assert.equal(anim.getSnapshot().state, 'FADEAWAY');

  // Between-the-legs diagonal fint
  anim.resetAtPosition({ x: 0, y: 0, z: -1.0 });
  assert.equal(anim.triggerFint('between_the_legs', 0.7, -0.7), true);
  assert.equal(anim.getSnapshot().state, 'BETWEEN_THE_LEGS');
  let btlBounce = 0;
  for (let i = 0; i < 32; i++) {
    const snap = anim.getSnapshot();
    const ev = anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z));
    if (ev.dribbleBounce) btlBounce += 1;
    assert.ok(Number.isFinite(anim.getPose().rShoulder.x));
    assert.ok(Number.isFinite(anim.getPose().lKnee.x));
  }
  assert.equal(btlBounce, 1);
  assert.equal(anim.getSnapshot().state, 'IDLE_DRIBBLE');

  // Pump fake
  anim.resetAtPosition({ x: 0, y: 0, z: -1.2 });
  assert.equal(anim.triggerPumpFake(), true);
  assert.equal(anim.getSnapshot().state, 'PUMP_FAKE');
  for (let i = 0; i < 25; i++) {
    anim.step(1 / 60, idleLoco(0, -1.2));
  }
  assert.equal(anim.getSnapshot().state, 'IDLE_DRIBBLE');
});

test('Dunk alternates between Tomahawk and Two-Hand Slam through DUNK -> RIM_HANG -> DUNK_LAND and Layup releases once', () => {
  const anim = new PlayerAnimator({ x: -0.4, y: 0, z: -3.2 }, { x: 0, y: 3.05, z: -5.25 });
  assert.equal(anim.triggerDunk(), true);
  assert.equal(anim.getSnapshot().state, 'DUNK');
  assert.equal(anim.getSnapshot().dunkStyle, 'tomahawk');

  const visited = new Set<string>();
  let dunkSlams = 0;
  let dunkLands = 0;

  for (let i = 0; i < 85; i++) {
    const snap = anim.getSnapshot();
    visited.add(snap.state);
    const ev = anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z, dunkSlams === 0));
    if (ev.dunkSlam) dunkSlams += 1;
    if (ev.dunkLand) dunkLands += 1;
  }

  assert.equal(dunkSlams, 1, 'Dunk slam must fire once');
  assert.equal(dunkLands, 1, 'Dunk landing must fire once');
  assert.ok(visited.has('DUNK'));
  assert.ok(visited.has('RIM_HANG'));
  assert.ok(visited.has('DUNK_LAND'));

  // Second dunk switches automatically to two_hand variation
  anim.resetAtPosition({ x: 0.3, y: 0, z: -3.2 });
  assert.equal(anim.triggerDunk(), true);
  assert.equal(anim.getSnapshot().dunkStyle, 'two_hand');
  let twoHandSlams = 0;
  for (let i = 0; i < 85; i++) {
    const snap = anim.getSnapshot();
    const ev = anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z, twoHandSlams === 0));
    if (ev.dunkSlam) {
      twoHandSlams += 1;
      assert.equal(ev.dunkStyle, 'two_hand');
    }
  }
  assert.equal(twoHandSlams, 1);

  // Layup test
  anim.resetAtPosition({ x: 1.5, y: 0, z: -3.5 });
  assert.equal(anim.triggerLayup(), true);
  let layupReleases = 0;
  for (let i = 0; i < 60; i++) {
    const snap = anim.getSnapshot();
    const ev = anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z, layupReleases === 0));
    if (ev.release && ev.releaseKind === 'layup') layupReleases += 1;
  }
  assert.equal(layupReleases, 1);

  const expectedYaw = computeFacingYaw({ x: -5.35, y: 0, z: -3.55 }, { x: 0, y: 3.05, z: -5.25 });
  const relPos = estimateJumpReleasePos({ x: -5.35, y: 0, z: -3.55 }, expectedYaw, false);
  assert.ok(relPos.y > 2.15 && relPos.y < 2.4);
});

import * as THREE from 'three';
import { createPlayerRig, type KitAppearance, type PlayerPbrMaps } from './playerModel';
import { applyPlayerPoseToRig } from './playerAnimator';

function createDummyRig() {
  const tex = new THREE.DataTexture(new Uint8Array([200, 120, 80, 255]), 1, 1);
  tex.needsUpdate = true;
  const canvasTex = tex as unknown as THREE.CanvasTexture;
  const kit: KitAppearance = {
    textures: { jersey: canvasTex, shorts: canvasTex, shoe: canvasTex },
    jerseyBaseColor: '#ff5500',
    shortsBaseColor: '#1e293b',
    headbandColor: '#ffffff',
    trimColor: '#f59e0b',
  };
  const pbr: PlayerPbrMaps = {
    fabricNormal: tex,
    fabricRoughness: tex,
    skinNormal: tex,
    skinRoughness: tex,
    shoeNormal: tex,
    shoeRoughness: tex,
  };
  return createPlayerRig(
    { sunset: kit, concrete: kit, night: kit },
    pbr,
    tex,
    'sunset',
  );
}

test('Rig enforces anatomical joint limits, exact sole grounding, ball floor contact, and rim-hang reach across all states', () => {
  const rig = createDummyRig();
  const anim = new PlayerAnimator({ x: 0, y: 0, z: -0.7 }, { x: 0, y: 3.05, z: -5.25 });
  const ballPos = new THREE.Vector3();
  const toeL = new THREE.Vector3();
  const heelL = new THREE.Vector3();
  const toeR = new THREE.Vector3();
  const heelR = new THREE.Vector3();

  const checkFrame = (label: string, hasBall = true) => {
    const pose = anim.getPose();
    const snap = anim.getSnapshot();
    assert.ok(pose.lKnee.x <= -0.02 && pose.lKnee.x >= -2.35, `${label}: lKnee.x=${pose.lKnee.x}`);
    assert.ok(pose.rKnee.x <= -0.02 && pose.rKnee.x >= -2.35, `${label}: rKnee.x=${pose.rKnee.x}`);
    assert.ok(pose.lElbow.x >= 0.04 && pose.lElbow.x <= 2.55, `${label}: lElbow.x=${pose.lElbow.x}`);
    assert.ok(pose.rElbow.x >= 0.04 && pose.rElbow.x <= 2.55, `${label}: rElbow.x=${pose.rElbow.x}`);

    applyPlayerPoseToRig(rig, pose, snap.playerPos, snap.facingYaw, ballPos);
    toeL.set(0, -0.08, -0.22).applyMatrix4(rig.leftFoot.matrixWorld);
    heelL.set(0, -0.08, 0.068).applyMatrix4(rig.leftFoot.matrixWorld);
    toeR.set(0, -0.08, -0.22).applyMatrix4(rig.rightFoot.matrixWorld);
    heelR.set(0, -0.08, 0.068).applyMatrix4(rig.rightFoot.matrixWorld);
    const minSoleY = Math.min(toeL.y, heelL.y, toeR.y, heelR.y);
    assert.ok(minSoleY >= -0.002, `${label}: sole penetrated floor (${minSoleY.toFixed(4)})`);
    if (pose.isGroundedPose) {
      assert.ok(minSoleY <= 0.005, `${label}: grounded sole floated (${minSoleY.toFixed(4)})`);
    }
    if (hasBall && pose.ballControl !== 'free') {
      assert.ok(ballPos.y >= 0.118, `${label}: ball penetrated floor (${ballPos.y.toFixed(4)})`);
    }
  };

  // 1. Idle + Sprint Dribble
  for (let i = 0; i < 45; i++) {
    anim.step(1 / 60, idleLoco(0, -0.7, true));
    checkFrame('IDLE_DRIBBLE');
  }
  for (let i = 0; i < 60; i++) {
    anim.step(1 / 60, {
      moveTier: 'sprint',
      speed: 6.4,
      isHardCut: false,
      hasBall: true,
      worldPos: { x: 0, y: 0, z: -0.7 - i * 0.06 },
      facingYaw: 0,
    });
    checkFrame('SPRINT_DRIBBLE');
  }

  // 2. Crossover & Between-the-legs
  anim.resetAtPosition({ x: 0, y: 0, z: -1.5 });
  assert.equal(anim.triggerFint('crossover'), true);
  for (let i = 0; i < 28; i++) {
    const snap = anim.getSnapshot();
    anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z, true));
    checkFrame('CROSSOVER');
  }

  anim.resetAtPosition({ x: 0, y: 0, z: -1.5 });
  assert.equal(anim.triggerFint('between_the_legs', 0.6, -0.8), true);
  for (let i = 0; i < 30; i++) {
    const snap = anim.getSnapshot();
    anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z, true));
    checkFrame('BETWEEN_THE_LEGS');
  }

  // 3. Jump Shot
  anim.resetAtPosition({ x: 0, y: 0, z: -2.0 });
  anim.beginHoldAim(0.8);
  anim.step(0.05, idleLoco(0, -2.0, true));
  checkFrame('HOLD_AIM');
  assert.equal(anim.triggerShot(false), true);
  let maxRightWristSnap = 99;
  for (let i = 0; i < 50; i++) {
    anim.step(1 / 60, idleLoco(0, -2.0, i < 13));
    checkFrame('JUMP_SHOT', i < 13);
    if (anim.getPose().rWrist.x < maxRightWristSnap) {
      maxRightWristSnap = anim.getPose().rWrist.x;
    }
  }
  assert.ok(maxRightWristSnap < -0.6, `Expected crisp goose-neck wrist snap, got ${maxRightWristSnap}`);

  // 4. Dunk -> Rim Hang: verify hands actually reach orange rim height (~3.00-3.05m) and z (~-5.03)
  anim.resetAtPosition({ x: 0, y: 0, z: -3.4 });
  assert.equal(anim.triggerDunk('two_hand'), true);
  let rimHangRightHand = new THREE.Vector3();
  let rimHangLeftHand = new THREE.Vector3();
  let sawRimHang = false;
  for (let i = 0; i < 60; i++) {
    const snap = anim.getSnapshot();
    anim.step(1 / 60, idleLoco(snap.playerPos.x, snap.playerPos.z, i < 26));
    checkFrame(snap.state, i < 26);
    if (snap.state === 'RIM_HANG') {
      sawRimHang = true;
      rimHangRightHand.set(0, -0.065, 0.015).applyMatrix4(rig.rightHand.matrixWorld);
      rimHangLeftHand.set(0, -0.065, 0.015).applyMatrix4(rig.leftHand.matrixWorld);
    }
  }
  assert.equal(sawRimHang, true);
  assert.ok(
    rimHangRightHand.y >= 2.96 && rimHangLeftHand.y >= 2.96,
    `Expected rim-hang grip near rim 3.05m, got R=${rimHangRightHand.y.toFixed(3)}, L=${rimHangLeftHand.y.toFixed(3)}`,
  );
  assert.ok(
    rimHangRightHand.z <= -4.85 && rimHangRightHand.z >= -5.28,
    `Expected rim-hang grip near front rim z=-5.03, got z=${rimHangRightHand.z.toFixed(3)}`,
  );

  // 5. Step 3 Defense & Ankle-Broken grounding / joint sanity
  anim.resetAtPosition({ x: 0, y: 0, z: -2.0 }, 'DEF_STANCE');
  for (let i = 0; i < 25; i++) {
    anim.step(1 / 60, {
      moveTier: 'jog',
      speed: 2.8,
      isHardCut: false,
      hasBall: false,
      isDefending: true,
      isDefensiveSlide: true,
      worldPos: { x: i * 0.03, y: 0, z: -2.0 },
      facingYaw: 0,
    });
    checkFrame('DEF_SLIDE', false);
  }
  assert.equal(anim.getSnapshot().state, 'DEF_SLIDE');

  assert.equal(anim.triggerDefReach(), true);
  for (let i = 0; i < 20; i++) {
    anim.step(1 / 60, { ...idleLoco(0, -2.0, false), isDefending: true });
    checkFrame('DEF_REACH', false);
  }

  assert.equal(anim.triggerDefContest(), true);
  for (let i = 0; i < 35; i++) {
    anim.step(1 / 60, { ...idleLoco(0, -2.0, false), isDefending: true });
    checkFrame('DEF_CONTEST', false);
  }

  assert.equal(anim.triggerDefBlock(), true);
  for (let i = 0; i < 48; i++) {
    anim.step(1 / 60, { ...idleLoco(0, -2.0, false), isDefending: true });
    checkFrame('DEF_BLOCK', false);
  }

  assert.equal(anim.triggerAnkleBroken(), true);
  assert.equal(anim.getSnapshot().state, 'ANKLE_BROKEN');
  for (let i = 0; i < 110; i++) {
    anim.step(1 / 60, { ...idleLoco(0, -2.0, false), isDefending: true });
    checkFrame('ANKLE_BROKEN', false);
  }
  assert.equal(anim.getSnapshot().state, 'DEF_STANCE');

  rig.dispose();
});

