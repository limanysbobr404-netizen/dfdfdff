import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  resolveKitColorsFromConfig,
  selectClipForAnimState,
  solveTwoBoneArmAim,
} from './gltfCharacter';
import { JERSEY_KITS, RIVAL_KIT_CONFIG } from './textures';

test('selectClipForAnimState maps locomotion, jump, defense, and ankle-breaker states', () => {
  assert.equal(selectClipForAnimState('IDLE_DRIBBLE', 0).clip, 'idle');
  assert.equal(selectClipForAnimState('WALK_DRIBBLE', 1.65).clip, 'walk');
  assert.equal(selectClipForAnimState('JOG_DRIBBLE', 3.4).clip, 'jog');
  assert.equal(selectClipForAnimState('SPRINT_DRIBBLE', 5.8).clip, 'sprint');
  assert.equal(selectClipForAnimState('JUMP_SHOT', 0).clip, 'jumpLoop');
  assert.equal(selectClipForAnimState('DUNK', 2.0).clip, 'jumpLoop');
  assert.equal(selectClipForAnimState('DUNK_LAND', 0).clip, 'jumpLand');
  assert.equal(selectClipForAnimState('DEF_STANCE', 0).clip, 'crouchIdle');
  assert.equal(selectClipForAnimState('DEF_SLIDE', 2.5).clip, 'crouchWalk');
  assert.equal(selectClipForAnimState('ANKLE_BROKEN', 0).clip, 'hit');
  assert.equal(selectClipForAnimState('ON_FIRE_POSE', 0).clip, 'dance');
});

test('resolveKitColorsFromConfig distinguishes player and rival kits cleanly', () => {
  const playerColors = resolveKitColorsFromConfig(JERSEY_KITS.sunset, 7, 'match_kit');
  const rivalColors = resolveKitColorsFromConfig(RIVAL_KIT_CONFIG, 15, 'match_kit');
  assert.equal(playerColors.numberText, '7');
  assert.equal(rivalColors.numberText, '15');
  assert.notEqual(playerColors.jerseyBg, rivalColors.jerseyBg);
  assert.notEqual(playerColors.trimPrimary, rivalColors.trimPrimary);
});

test('local CC0 GLB file exists, parses via GLTFLoader, and clones independently with SkeletonUtils', async () => {
  const glbPath = path.resolve(process.cwd(), 'public/models/player_humanoid.glb');
  assert.ok(fs.existsSync(glbPath), 'public/models/player_humanoid.glb must exist');
  const buf = fs.readFileSync(glbPath);
  assert.ok(buf.byteLength > 100_000, 'GLB file must be non-empty');
  assert.equal(buf.toString('utf8', 0, 4), 'glTF', 'GLB header magic must be glTF');

  const gltf = await new Promise<import('three/examples/jsm/loaders/GLTFLoader.js').GLTF>(
    (resolve, reject) => {
      new GLTFLoader().parse(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        '',
        resolve,
        reject,
      );
    },
  );

  for (const requiredClip of ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Jump_Loop']) {
    assert.ok(
      THREE.AnimationClip.findByName(gltf.animations, requiredClip),
      `Missing required clip ${requiredClip}`,
    );
  }

  const cloneA = SkeletonUtils.clone(gltf.scene);
  const cloneB = SkeletonUtils.clone(gltf.scene);
  const mixerA = new THREE.AnimationMixer(cloneA);
  const mixerB = new THREE.AnimationMixer(cloneB);

  mixerA.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'Sprint_Loop')!).play();
  mixerB.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'Crouch_Idle_Loop')!).play();
  mixerA.update(0.25);
  mixerB.update(0.25);
  cloneA.updateMatrixWorld(true);
  cloneB.updateMatrixWorld(true);

  const handA = new THREE.Vector3();
  const handB = new THREE.Vector3();
  cloneA.getObjectByName('hand_r')!.getWorldPosition(handA);
  cloneB.getObjectByName('hand_r')!.getWorldPosition(handB);
  assert.ok(handA.distanceTo(handB) > 0.25, 'Independent clones should animate separately');

  // Verify solveTwoBoneArmAim brings hand_r closer to target
  const upperR = cloneA.getObjectByName('upperarm_r')!;
  const lowerR = cloneA.getObjectByName('lowerarm_r')!;
  const handR = cloneA.getObjectByName('hand_r')!;
  const target = new THREE.Vector3(-0.22, 1.05, 0.28);
  const beforeDist = handA.distanceTo(target);
  solveTwoBoneArmAim(upperR, lowerR, handR, target, new THREE.Vector3(-0.4, 0, -0.8), 1.0);
  cloneA.updateMatrixWorld(true);
  const afterHand = new THREE.Vector3();
  handR.getWorldPosition(afterHand);
  assert.ok(afterHand.distanceTo(target) < beforeDist * 0.35, 'Two-bone aim solver must aim hand toward target');
});
