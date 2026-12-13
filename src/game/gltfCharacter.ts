import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PlayerPose } from './playerAnimator';
import type { KitAppearance, PlayerAppearanceOptions, PlayerPbrMaps } from './playerModel';
import { JERSEY_KITS, SNEAKER_STYLES, type JerseyKitConfig } from './textures';
import type {
  HairStyleId,
  JerseyKitId,
  PlayerAnimState,
  SneakerStyleId,
  Vec3,
} from './types';

export type GltfClipKey =
  | 'idle'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'jumpStart'
  | 'jumpLoop'
  | 'jumpLand'
  | 'crouchIdle'
  | 'crouchWalk'
  | 'hit'
  | 'dance';

const CLIP_NAME_MAP: Record<GltfClipKey, string> = {
  idle: 'Idle_Loop',
  walk: 'Walk_Loop',
  jog: 'Jog_Fwd_Loop',
  sprint: 'Sprint_Loop',
  jumpStart: 'Jump_Start',
  jumpLoop: 'Jump_Loop',
  jumpLand: 'Jump_Land',
  crouchIdle: 'Crouch_Idle_Loop',
  crouchWalk: 'Crouch_Fwd_Loop',
  hit: 'Hit_Chest',
  dance: 'Dance_Loop',
};

export interface ClipSelection {
  clip: GltfClipKey;
  timeScale: number;
  loopOnce: boolean;
}

export function selectClipForAnimState(
  animState: PlayerAnimState,
  speed: number,
): ClipSelection {
  switch (animState) {
    case 'WALK_DRIBBLE':
      return {
        clip: 'walk',
        timeScale: Math.max(0.75, Math.min(1.35, speed / 1.65)),
        loopOnce: false,
      };
    case 'JOG_DRIBBLE':
    case 'CROSSOVER':
    case 'BEHIND_THE_BACK':
    case 'BETWEEN_THE_LEGS':
    case 'STEP_BACK':
    case 'SPIN_MOVE':
      return {
        clip: 'jog',
        timeScale: Math.max(0.88, Math.min(1.45, Math.max(speed, 2.8) / 3.2)),
        loopOnce: false,
      };
    case 'SPRINT_DRIBBLE':
    case 'HARD_CUT':
      return {
        clip: 'sprint',
        timeScale: Math.max(0.95, Math.min(1.48, Math.max(speed, 4.6) / 5.2)),
        loopOnce: false,
      };
    case 'OFF_BALL_RUN':
      if (speed > 4.2) {
        return { clip: 'sprint', timeScale: Math.min(1.42, speed / 5.2), loopOnce: false };
      }
      if (speed > 2.1) {
        return { clip: 'jog', timeScale: Math.min(1.35, speed / 3.2), loopOnce: false };
      }
      if (speed > 0.25) {
        return { clip: 'walk', timeScale: Math.max(0.75, speed / 1.65), loopOnce: false };
      }
      return { clip: 'idle', timeScale: 1, loopOnce: false };
    case 'HOLD_AIM':
    case 'PUMP_FAKE':
    case 'DEF_STANCE':
    case 'DEF_REACH':
      return { clip: 'crouchIdle', timeScale: 1, loopOnce: false };
    case 'DEF_SLIDE':
      return {
        clip: 'crouchWalk',
        timeScale: Math.max(0.85, Math.min(1.5, Math.max(speed, 1.8) / 2.2)),
        loopOnce: false,
      };
    case 'JUMP_SHOT':
    case 'FADEAWAY':
    case 'LAYUP':
    case 'DUNK':
    case 'RIM_HANG':
    case 'DEF_CONTEST':
    case 'DEF_BLOCK':
      return { clip: 'jumpLoop', timeScale: 1.15, loopOnce: false };
    case 'DUNK_LAND':
      return { clip: 'jumpLand', timeScale: 1.25, loopOnce: true };
    case 'ANKLE_BROKEN':
      return { clip: 'hit', timeScale: 0.78, loopOnce: true };
    case 'ON_FIRE_POSE':
    case 'REACT_SWISH':
      return { clip: 'dance', timeScale: 1.15, loopOnce: false };
    case 'IDLE_DRIBBLE':
    case 'CATCH_REBOUND':
    case 'REACT_MAKE':
    case 'REACT_MISS':
    default:
      return { clip: 'idle', timeScale: 1, loopOnce: false };
  }
}

export const HUMANOID_GLB_URL = '/models/player_humanoid.glb';

let cachedTemplatePromise: Promise<GLTF> | null = null;

export function loadHumanoidGltfTemplate(): Promise<GLTF> {
  if (!cachedTemplatePromise) {
    const loader = new GLTFLoader();
    cachedTemplatePromise = new Promise<GLTF>((resolve, reject) => {
      loader.load(
        HUMANOID_GLB_URL,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          cachedTemplatePromise = null;
          reject(err);
        },
      );
    });
  }
  return cachedTemplatePromise;
}

export interface GltfKitColors {
  jerseyBg: string;
  jerseyShade: string;
  trimPrimary: string;
  trimSecondary: string;
  shortsBg: string;
  shoeUpper: string;
  shoeAccent: string;
  shoeMidsole: string;
  headbandColor: string;
  numberText: string;
  numberFill: string;
  numberStroke: string;
  wordmark: string;
}

export function resolveKitColorsFromConfig(
  cfg: JerseyKitConfig,
  jerseyNumber?: number,
  sneakerStyle?: SneakerStyleId,
): GltfKitColors {
  const snk = sneakerStyle ? SNEAKER_STYLES[sneakerStyle] : null;
  const useCustomShoe = snk && sneakerStyle !== 'match_kit';
  return {
    jerseyBg: cfg.jerseyBg,
    jerseyShade: cfg.jerseyBgShade,
    trimPrimary: cfg.trimPrimary,
    trimSecondary: cfg.trimSecondary,
    shortsBg: cfg.shortsBg,
    shoeUpper: useCustomShoe ? snk.upper : cfg.shoeUpper,
    shoeAccent: useCustomShoe ? snk.accent : cfg.shoeAccent,
    shoeMidsole: useCustomShoe ? snk.midsole : '#f8fafc',
    headbandColor: cfg.headband,
    numberText: String(jerseyNumber ?? cfg.defaultNumber),
    numberFill: cfg.numberFill,
    numberStroke: cfg.numberStroke,
    wordmark: cfg.wordmark ?? 'STREET',
  };
}

export function resolveKitColorsFromAppearance(
  appearance: KitAppearance,
  kitId: JerseyKitId = 'sunset',
  jerseyNumber = 7,
  sneakerStyle: SneakerStyleId = 'match_kit',
): GltfKitColors {
  const cfg = JERSEY_KITS[kitId] ?? JERSEY_KITS.sunset;
  const snk = SNEAKER_STYLES[sneakerStyle] ?? SNEAKER_STYLES.match_kit;
  const useCustomShoe = sneakerStyle !== 'match_kit';
  return {
    jerseyBg: appearance.jerseyBaseColor || cfg.jerseyBg,
    jerseyShade: cfg.jerseyBgShade,
    trimPrimary: appearance.trimColor || cfg.trimPrimary,
    trimSecondary: cfg.trimSecondary,
    shortsBg: appearance.shortsBaseColor || cfg.shortsBg,
    shoeUpper: useCustomShoe ? snk.upper : cfg.shoeUpper,
    shoeAccent: useCustomShoe ? snk.accent : cfg.shoeAccent,
    shoeMidsole: useCustomShoe ? snk.midsole : '#f8fafc',
    headbandColor: appearance.headbandColor || cfg.headband,
    numberText: String(jerseyNumber),
    numberFill: cfg.numberFill,
    numberStroke: cfg.numberStroke,
    wordmark: cfg.wordmark ?? 'STREET',
  };
}

function createJerseyNumberBadgeTexture(colors: GltfKitColors, isBack: boolean): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (isBack) {
    ctx.font = '800 32px system-ui, -apple-system, sans-serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = colors.numberStroke;
    ctx.strokeText(colors.wordmark, S * 0.5, S * 0.24);
    ctx.fillStyle = colors.numberFill;
    ctx.fillText(colors.wordmark, S * 0.5, S * 0.24);
  } else {
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = colors.numberStroke;
    ctx.strokeText(colors.wordmark, S * 0.5, S * 0.22);
    ctx.fillStyle = colors.trimPrimary;
    ctx.fillText(colors.wordmark, S * 0.5, S * 0.22);
  }

  ctx.font = isBack
    ? '900 132px system-ui, -apple-system, sans-serif'
    : '900 112px system-ui, -apple-system, sans-serif';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  ctx.strokeStyle = colors.numberStroke;
  ctx.strokeText(colors.numberText, S * 0.5, S * 0.59);

  ctx.fillStyle = colors.numberFill;
  ctx.fillText(colors.numberText, S * 0.5, S * 0.59);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Reusable scratch math (zero runtime GC)
const _vShoulder = new THREE.Vector3();
const _vElbow = new THREE.Vector3();
const _vHand = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vDesiredElbow = new THREE.Vector3();
const _vCurUpperDir = new THREE.Vector3();
const _vDesiredUpperDir = new THREE.Vector3();
const _vCurLowerDir = new THREE.Vector3();
const _vDesiredLowerDir = new THREE.Vector3();
const _qParentWorld = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qWorldDelta = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _eTemp = new THREE.Euler();
const _qGoal = new THREE.Quaternion();
const _vFootL = new THREE.Vector3();
const _vFootR = new THREE.Vector3();
const _vBallL = new THREE.Vector3();
const _vBallR = new THREE.Vector3();
const _vPalmR = new THREE.Vector3();
const _vPalmL = new THREE.Vector3();
const _vFloorBall = new THREE.Vector3();
const _vArmTargetR = new THREE.Vector3();
const _vArmTargetL = new THREE.Vector3();
const _vPoleR = new THREE.Vector3();
const _vPoleL = new THREE.Vector3();
const _cTemp = new THREE.Color();

export function solveTwoBoneArmAim(
  upperBone: THREE.Object3D,
  lowerBone: THREE.Object3D,
  handBone: THREE.Object3D,
  targetWorldPos: THREE.Vector3,
  poleWorldDir: THREE.Vector3,
  blendWeight: number,
): void {
  if (blendWeight <= 0.001) return;
  const w = Math.min(1, Math.max(0, blendWeight));

  upperBone.getWorldPosition(_vShoulder);
  lowerBone.getWorldPosition(_vElbow);
  handBone.getWorldPosition(_vHand);

  const L1 = Math.max(0.08, _vShoulder.distanceTo(_vElbow));
  const L2 = Math.max(0.08, _vElbow.distanceTo(_vHand));

  _vDir.subVectors(targetWorldPos, _vShoulder);
  const rawDist = _vDir.length();
  if (rawDist < 1e-4) return;
  _vDir.divideScalar(rawDist);

  const minD = Math.abs(L1 - L2) + 0.035;
  const maxD = L1 + L2 - 0.012;
  const d = Math.max(minD, Math.min(maxD, rawDist));

  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Orthonormalize pole hint against shoulder->target axis
  _vPole.copy(poleWorldDir);
  const dot = _vPole.dot(_vDir);
  _vPole.addScaledVector(_vDir, -dot);
  if (_vPole.lengthSq() < 1e-5) {
    _vPole.set(0, 0, 1).cross(_vDir);
    if (_vPole.lengthSq() < 1e-5) _vPole.set(1, 0, 0);
  }
  _vPole.normalize();

  _vDesiredElbow
    .copy(_vShoulder)
    .addScaledVector(_vDir, cosA * L1)
    .addScaledVector(_vPole, sinA * L1);

  _vCurUpperDir.subVectors(_vElbow, _vShoulder).normalize();
  _vDesiredUpperDir.subVectors(_vDesiredElbow, _vShoulder).normalize();

  if (upperBone.parent) {
    upperBone.parent.getWorldQuaternion(_qParentWorld);
  } else {
    _qParentWorld.identity();
  }
  _qParentInv.copy(_qParentWorld).invert();
  _qWorldDelta.setFromUnitVectors(_vCurUpperDir, _vDesiredUpperDir);
  _qLocalDelta.copy(_qParentInv).multiply(_qWorldDelta).multiply(_qParentWorld);
  _qGoal.copy(_qLocalDelta).multiply(upperBone.quaternion).normalize();
  upperBone.quaternion.slerp(_qGoal, w);
  upperBone.updateMatrixWorld(true);

  lowerBone.getWorldPosition(_vElbow);
  handBone.getWorldPosition(_vHand);
  _vCurLowerDir.subVectors(_vHand, _vElbow).normalize();
  _vDesiredLowerDir.subVectors(targetWorldPos, _vElbow).normalize();

  upperBone.getWorldQuaternion(_qParentWorld);
  _qParentInv.copy(_qParentWorld).invert();
  _qWorldDelta.setFromUnitVectors(_vCurLowerDir, _vDesiredLowerDir);
  _qLocalDelta.copy(_qParentInv).multiply(_qWorldDelta).multiply(_qParentWorld);
  _qGoal.copy(_qLocalDelta).multiply(lowerBone.quaternion).normalize();
  lowerBone.quaternion.slerp(_qGoal, w);
  lowerBone.updateMatrixWorld(true);
}

export interface GltfCharacterRig {
  root: THREE.Group;
  rightPalmAnchor: THREE.Object3D;
  leftPalmAnchor: THREE.Object3D;
  leftFootShadow: THREE.Mesh;
  rightFootShadow: THREE.Mesh;
  applyKitColors: (colors: GltfKitColors) => void;
  applyCustomLook: (look: { hairStyle?: HairStyleId; headbandEnabled?: boolean }) => void;
  update: (
    dt: number,
    animState: PlayerAnimState,
    pose: PlayerPose,
    locoSpeed: number,
    playerPos: Vec3,
    facingYaw: number,
    outBallWorldPos: THREE.Vector3,
  ) => void;
  resetAnimation: (animState: PlayerAnimState) => void;
  dispose: () => void;
}

function paintVertexColorsForMesh(
  mesh: THREE.SkinnedMesh,
  isJointsMesh: boolean,
  skinColorHex: number,
  colors: GltfKitColors,
  sleeveSide: 'left' | 'right',
  legCompressionSide: 'none' | 'left' | 'right',
): void {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const ji = geo.attributes.skinIndex;
  const jw = geo.attributes.skinWeight;
  const bones = mesh.skeleton.bones;

  let colorAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!colorAttr) {
    colorAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
    geo.setAttribute('color', colorAttr);
  }

  const cSkin = new THREE.Color(skinColorHex);
  const cSkinJoint = cSkin.clone().multiplyScalar(0.92);
  const cJersey = new THREE.Color(colors.jerseyBg);
  const cJerseyShade = new THREE.Color(colors.jerseyShade);
  const cTrim = new THREE.Color(colors.trimPrimary);
  const cTrim2 = new THREE.Color(colors.trimSecondary);
  const cShorts = new THREE.Color(colors.shortsBg);
  const cSock = new THREE.Color(0xf1f5f9);
  const cShoeUpper = new THREE.Color(colors.shoeUpper);
  const cShoeAccent = new THREE.Color(colors.shoeAccent);
  const cShoeSole = new THREE.Color(colors.shoeMidsole);

  const jointShade = isJointsMesh ? 0.94 : 1.0;

  for (let v = 0; v < pos.count; v++) {
    let bestJ = ji.getX(v);
    let bestW = jw.getX(v);
    if (jw.getY(v) > bestW) {
      bestW = jw.getY(v);
      bestJ = ji.getY(v);
    }
    if (jw.getZ(v) > bestW) {
      bestW = jw.getZ(v);
      bestJ = ji.getZ(v);
    }
    if (jw.getW(v) > bestW) {
      bestJ = ji.getW(v);
    }

    const boneName = bones[bestJ]?.name ?? '';
    const vx = pos.getX(v);
    const vy = pos.getY(v);
    const vz = pos.getZ(v);

    const isArmBone =
      boneName.startsWith('upperarm_') ||
      boneName.startsWith('lowerarm_') ||
      boneName.startsWith('hand_') ||
      boneName.startsWith('index_') ||
      boneName.startsWith('middle_') ||
      boneName.startsWith('ring_') ||
      boneName.startsWith('pinky_') ||
      boneName.startsWith('thumb_');

    if (boneName === 'Head' || boneName === 'neck_01') {
      _cTemp.copy(isJointsMesh ? cSkinJoint : cSkin);
    } else if (isArmBone) {
      const isLeftArm = boneName.endsWith('_l');
      const isSleeveSide =
        (sleeveSide === 'left' && isLeftArm) || (sleeveSide === 'right' && !isLeftArm);
      const distFromCenter = Math.abs(vx);
      if (isSleeveSide && distFromCenter > 0.22 && distFromCenter < 0.64) {
        _cTemp.copy(distFromCenter < 0.255 ? cTrim : cJerseyShade);
      } else {
        _cTemp.copy(isJointsMesh ? cSkinJoint : cSkin);
      }
    } else if (vy >= 1.00) {
      const absX = Math.abs(vx);
      const isArmOpeningSkin =
        (boneName === 'clavicle_l' || boneName === 'clavicle_r') && absX > 0.162;
      const isShoulderStrap = absX > 0.148 && vy > 1.34;
      const isVNeck = vy > 1.425 && absX < 0.082 && vz > 0.015;
      const isCollarTrim = vy > 1.44 && absX < 0.115 && !isVNeck;
      const isSideStripe = absX > 0.138 && vy < 1.34;

      if (isArmOpeningSkin || isVNeck || isShoulderStrap) {
        _cTemp.copy(isJointsMesh ? cSkinJoint : cSkin);
      } else if (isCollarTrim || isSideStripe) {
        _cTemp.copy(cTrim);
      } else {
        _cTemp.copy(cJersey);
      }
    } else if (vy >= 0.635) {
      if (vy >= 0.968) {
        _cTemp.copy(cTrim);
      } else if (vy <= 0.66) {
        _cTemp.copy(cTrim2);
      } else {
        _cTemp.copy(cShorts);
      }
    } else if (vy >= 0.255) {
      const isLeftLeg = boneName.endsWith('_l');
      const hasComp =
        (legCompressionSide === 'left' && isLeftLeg) ||
        (legCompressionSide === 'right' && !isLeftLeg);
      _cTemp.copy(hasComp && vy >= 0.34 && vy <= 0.62 ? cJerseyShade : isJointsMesh ? cSkinJoint : cSkin);
    } else if (vy >= 0.225) {
      _cTemp.copy(cTrim);
    } else if (vy >= 0.112) {
      _cTemp.copy(cSock);
    } else if (vy < 0.032) {
      _cTemp.copy(cShoeSole);
    } else if (isJointsMesh || vz > 0.06 || vy > 0.075) {
      _cTemp.copy(cShoeAccent);
    } else {
      _cTemp.copy(cShoeUpper);
    }

    _cTemp.multiplyScalar(jointShade);
    colorAttr.setXYZ(v, _cTemp.r, _cTemp.g, _cTemp.b);
  }
  colorAttr.needsUpdate = true;
}

export function createGltfCharacterRig(
  template: GLTF,
  pbr: Pick<PlayerPbrMaps, 'fabricNormal' | 'fabricRoughness'>,
  glowTex: THREE.Texture,
  initialColors: GltfKitColors,
  appearance: PlayerAppearanceOptions = {},
): GltfCharacterRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(obj: T): T => {
    disposables.push(obj);
    return obj;
  };

  const skinColor = appearance.skinColor ?? 0xb1714b;
  const hairColor = appearance.hairColor ?? 0x151319;
  const sleeveSide = appearance.sleeveSide ?? 'left';
  const hasHeadbandTails = appearance.hasHeadbandTails ?? true;
  const legCompressionSide = appearance.legCompressionSide ?? 'none';

  const root = new THREE.Group();
  root.name = 'gltf_player_root';

  const modelPivot = new THREE.Group();
  modelPivot.rotation.y = Math.PI; // Flip model +Z forward -> engine -Z forward
  modelPivot.scale.setScalar(1.04); // ~1.90m athletic human height
  root.add(modelPivot);

  const clonedScene = SkeletonUtils.clone(template.scene);
  modelPivot.add(clonedScene);

  const skinnedMeshes: Array<{ mesh: THREE.SkinnedMesh; isJoints: boolean }> = [];
  clonedScene.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const sm = obj as THREE.SkinnedMesh;
      sm.geometry = track(sm.geometry.clone());
      const srcMat = Array.isArray(sm.material) ? sm.material[0] : sm.material;
      const clonedMat = track((srcMat as THREE.MeshStandardMaterial).clone());
      clonedMat.color.setHex(0xffffff);
      clonedMat.vertexColors = true;
      clonedMat.roughness = 0.78;
      clonedMat.metalness = 0.04;
      clonedMat.envMapIntensity = 0.52;
      clonedMat.needsUpdate = true;
      sm.material = clonedMat;
      sm.castShadow = true;
      sm.receiveShadow = true;
      sm.frustumCulled = false;

      const isJoints =
        sm.name.includes('_2') ||
        (srcMat?.name ?? '').toLowerCase().includes('joint');
      skinnedMeshes.push({ mesh: sm, isJoints });
    }
  });

  // Bone references
  const spine02 = clonedScene.getObjectByName('spine_02') ?? clonedScene;
  const spine03 = clonedScene.getObjectByName('spine_03') ?? clonedScene;
  const headBone = clonedScene.getObjectByName('Head') ?? clonedScene;
  const upperArmR = clonedScene.getObjectByName('upperarm_r')!;
  const lowerArmR = clonedScene.getObjectByName('lowerarm_r')!;
  const handR = clonedScene.getObjectByName('hand_r')!;
  const upperArmL = clonedScene.getObjectByName('upperarm_l')!;
  const lowerArmL = clonedScene.getObjectByName('lowerarm_l')!;
  const handL = clonedScene.getObjectByName('hand_l')!;
  const footL = clonedScene.getObjectByName('foot_l')!;
  const footR = clonedScene.getObjectByName('foot_r')!;
  const ballL = clonedScene.getObjectByName('ball_l') ?? footL;
  const ballR = clonedScene.getObjectByName('ball_r') ?? footR;

  // Palm anchors on hand bones (in T-Pose, hand_r +Y = fingers, -X = palm face!)
  const rightPalmAnchor = new THREE.Object3D();
  rightPalmAnchor.position.set(-0.115, 0.085, 0.01);
  handR.add(rightPalmAnchor);

  const leftPalmAnchor = new THREE.Object3D();
  leftPalmAnchor.position.set(0.115, 0.085, 0.01);
  handL.add(leftPalmAnchor);

  // Jersey front & back number decals attached cleanly to spine_03
  let activeFrontBadgeTex = createJerseyNumberBadgeTexture(initialColors, false);
  let activeBackBadgeTex = createJerseyNumberBadgeTexture(initialColors, true);
  const badgeFrontMat = track(
    new THREE.MeshBasicMaterial({
      map: activeFrontBadgeTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const badgeBackMat = track(
    new THREE.MeshBasicMaterial({
      map: activeBackBadgeTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const badgeGeo = track(new THREE.PlaneGeometry(0.185, 0.185));
  const frontBadge = new THREE.Mesh(badgeGeo, badgeFrontMat);
  frontBadge.position.set(0, 0.01, 0.142);
  spine03.add(frontBadge);

  const backBadge = new THREE.Mesh(badgeGeo, badgeBackMat);
  backBadge.position.set(0, 0.015, -0.162);
  backBadge.rotation.y = Math.PI;
  spine03.add(backBadge);

  disposables.push({
    dispose: () => {
      activeFrontBadgeTex.dispose();
      activeBackBadgeTex.dispose();
    },
  });

  // Bone-attached Hair & Headband on Head
  const hairMat = track(
    new THREE.MeshStandardMaterial({
      color: hairColor,
      roughness: 0.92,
      metalness: 0.01,
    }),
  );
  const headbandMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(initialColors.headbandColor),
      normalMap: pbr.fabricNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: pbr.fabricRoughness,
      roughness: 0.94,
      metalness: 0.02,
    }),
  );

  const curlsGroup = new THREE.Group();
  const curlBaseCap = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.096, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52)),
    hairMat,
  );
  curlBaseCap.position.set(0, 0.168, -0.002);
  curlBaseCap.scale.set(0.96, 1.0, 1.2);
  curlsGroup.add(curlBaseCap);
  const curlPuffGeo = track(new THREE.SphereGeometry(0.032, 10, 8));
  const curlCoords: Array<[number, number, number, number]> = [
    [0, 0.268, 0.015, 1.15],
    [-0.044, 0.258, 0.025, 1.0],
    [0.044, 0.258, 0.025, 1.0],
    [-0.068, 0.238, -0.015, 0.96],
    [0.068, 0.238, -0.015, 0.96],
    [-0.042, 0.248, -0.062, 1.04],
    [0.042, 0.248, -0.062, 1.04],
    [0, 0.256, -0.072, 1.08],
    [0, 0.258, 0.064, 0.98],
    [-0.038, 0.246, 0.062, 0.92],
    [0.038, 0.246, 0.062, 0.92],
  ];
  for (const [cx, cy, cz, cs] of curlCoords) {
    const puff = new THREE.Mesh(curlPuffGeo, hairMat);
    puff.position.set(cx, cy, cz);
    puff.scale.setScalar(cs);
    puff.castShadow = true;
    curlsGroup.add(puff);
  }
  headBone.add(curlsGroup);

  const braidsGroup = new THREE.Group();
  const braidGeo = track(new THREE.CapsuleGeometry(0.015, 0.13, 4, 8));
  for (let i = -2; i <= 2; i++) {
    const braid = new THREE.Mesh(braidGeo, hairMat);
    braid.position.set(i * 0.029, 0.212, -0.078 - Math.abs(i) * 0.008);
    braid.rotation.x = 0.62;
    braid.castShadow = true;
    braidsGroup.add(braid);
  }
  headBone.add(braidsGroup);

  const shortCropGroup = new THREE.Group();
  const cropCap = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.095, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.54)),
    hairMat,
  );
  cropCap.position.set(0, 0.168, -0.002);
  cropCap.scale.set(0.95, 0.98, 1.2);
  shortCropGroup.add(cropCap);
  headBone.add(shortCropGroup);

  const syncHair = (style: HairStyleId) => {
    curlsGroup.visible = style === 'curls';
    braidsGroup.visible = style === 'fade_braids';
    shortCropGroup.visible = style === 'short_crop';
  };
  syncHair(appearance.hairStyle ?? 'curls');

  const headbandGroup = new THREE.Group();
  const bandMesh = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.097, 0.098, 0.032, 22, 1, true)),
    headbandMat,
  );
  bandMesh.position.set(0, 0.168, -0.002);
  bandMesh.scale.set(0.92, 1.0, 1.19);
  headbandGroup.add(bandMesh);

  const headbandTailL = new THREE.Group();
  headbandTailL.position.set(-0.02, 0.164, -0.118);
  headbandGroup.add(headbandTailL);
  const headbandTailR = new THREE.Group();
  headbandTailR.position.set(0.02, 0.164, -0.118);
  headbandGroup.add(headbandTailR);
  if (hasHeadbandTails) {
    const tailGeo = track(new THREE.BoxGeometry(0.02, 0.095, 0.007));
    const tailL = new THREE.Mesh(tailGeo, headbandMat);
    tailL.position.set(0, -0.044, -0.01);
    tailL.rotation.set(0.32, 0, -0.15);
    headbandTailL.add(tailL);
    const tailR = new THREE.Mesh(tailGeo, headbandMat);
    tailR.position.set(0, -0.044, -0.01);
    tailR.rotation.set(0.36, 0, 0.16);
    headbandTailR.add(tailR);
  }
  headbandGroup.visible = appearance.headbandEnabled ?? true;
  headBone.add(headbandGroup);

  // Dual contact foot shadows grounded at y = 0.014
  const footShadowGeo = track(new THREE.CircleGeometry(0.21, 20));
  const createShadowMat = () =>
    track(
      new THREE.MeshBasicMaterial({
        color: 0x06080f,
        map: glowTex,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
      }),
    );
  const leftFootShadow = new THREE.Mesh(footShadowGeo, createShadowMat());
  leftFootShadow.rotation.x = -Math.PI / 2;
  leftFootShadow.position.set(-0.14, 0.014, 0);
  root.add(leftFootShadow);

  const rightFootShadow = new THREE.Mesh(footShadowGeo, createShadowMat());
  rightFootShadow.rotation.x = -Math.PI / 2;
  rightFootShadow.position.set(0.14, 0.014, 0);
  root.add(rightFootShadow);

  // Apply initial vertex colors
  let lastBadgeKey = `${initialColors.numberText}|${initialColors.numberFill}|${initialColors.numberStroke}|${initialColors.trimPrimary}|${initialColors.wordmark}`;
  const applyKitColors = (colors: GltfKitColors) => {
    for (const item of skinnedMeshes) {
      paintVertexColorsForMesh(
        item.mesh,
        item.isJoints,
        skinColor,
        colors,
        sleeveSide,
        legCompressionSide,
      );
    }
    headbandMat.color.set(colors.headbandColor);
    const nextBadgeKey = `${colors.numberText}|${colors.numberFill}|${colors.numberStroke}|${colors.trimPrimary}|${colors.wordmark}`;
    if (nextBadgeKey !== lastBadgeKey) {
      lastBadgeKey = nextBadgeKey;
      const oldF = activeFrontBadgeTex;
      const oldB = activeBackBadgeTex;
      activeFrontBadgeTex = createJerseyNumberBadgeTexture(colors, false);
      activeBackBadgeTex = createJerseyNumberBadgeTexture(colors, true);
      badgeFrontMat.map = activeFrontBadgeTex;
      badgeBackMat.map = activeBackBadgeTex;
      badgeFrontMat.needsUpdate = true;
      badgeBackMat.needsUpdate = true;
      oldF.dispose();
      oldB.dispose();
    }
  };
  applyKitColors(initialColors);

  const applyCustomLook = (look: { hairStyle?: HairStyleId; headbandEnabled?: boolean }) => {
    if (look.hairStyle) {
      syncHair(look.hairStyle);
    }
    if (typeof look.headbandEnabled === 'boolean') {
      headbandGroup.visible = look.headbandEnabled;
    }
  };

  // AnimationMixer setup
  const mixer = new THREE.AnimationMixer(clonedScene);
  const actions: Partial<Record<GltfClipKey, THREE.AnimationAction>> = {};
  (Object.keys(CLIP_NAME_MAP) as GltfClipKey[]).forEach((key) => {
    const clip = THREE.AnimationClip.findByName(template.animations, CLIP_NAME_MAP[key]);
    if (clip) {
      actions[key] = mixer.clipAction(clip);
    }
  });

  let activeClipKey: GltfClipKey = 'idle';
  const startAct = actions.idle ?? Object.values(actions)[0];
  if (startAct) {
    startAct.play();
  }

  const switchClip = (nextKey: GltfClipKey, timeScale: number, loopOnce: boolean) => {
    const nextAct = actions[nextKey] ?? actions.idle;
    if (!nextAct) return;
    if (nextKey !== activeClipKey) {
      const prevAct = actions[activeClipKey];
      nextAct.reset();
      nextAct.setLoop(loopOnce ? THREE.LoopOnce : THREE.LoopRepeat, loopOnce ? 1 : Infinity);
      nextAct.clampWhenFinished = loopOnce;
      nextAct.setEffectiveTimeScale(timeScale);
      nextAct.setEffectiveWeight(1);
      nextAct.play();
      if (prevAct && prevAct !== nextAct) {
        prevAct.crossFadeTo(nextAct, 0.14, true);
      }
      activeClipKey = nextKey;
    } else {
      nextAct.setEffectiveTimeScale(timeScale);
    }
  };

  const resetAnimation = (animState: PlayerAnimState) => {
    const sel = selectClipForAnimState(animState, 0);
    const act = actions[sel.clip] ?? actions.idle;
    if (!act) return;
    mixer.stopAllAction();
    act.reset();
    act.setLoop(sel.loopOnce ? THREE.LoopOnce : THREE.LoopRepeat, sel.loopOnce ? 1 : Infinity);
    act.clampWhenFinished = sel.loopOnce;
    act.setEffectiveTimeScale(sel.timeScale);
    act.setEffectiveWeight(1);
    act.play();
    activeClipKey = sel.clip;
    mixer.update(0.016);
  };

  const update = (
    dt: number,
    animState: PlayerAnimState,
    pose: PlayerPose,
    locoSpeed: number,
    playerPos: Vec3,
    facingYaw: number,
    outBallWorldPos: THREE.Vector3,
  ) => {
    root.position.set(playerPos.x, 0, playerPos.z);
    root.rotation.set(0, facingYaw, 0);

    const sel = selectClipForAnimState(animState, locoSpeed);
    switchClip(sel.clip, sel.timeScale, sel.loopOnce);
    mixer.update(Math.max(0, dt));

    // Secondary headband tail flutter & vertical jump offset from authoritative PlayerPose
    headbandTailL.rotation.set(pose.headbandTailPitch, 0, -pose.headbandTailRoll);
    headbandTailR.rotation.set(pose.headbandTailPitch * 1.08, 0, pose.headbandTailRoll * 0.85);

    const jumpLiftY = pose.isGroundedPose ? 0 : Math.max(0, pose.hipsPos.y - 0.90);
    modelPivot.position.set(0, jumpLiftY, 0);

    // Subtle torso lean for fadeaway / dunk / crouch
    if (animState === 'FADEAWAY') {
      _eTemp.set(-0.24, 0, 0);
      _qTarget.setFromEuler(_eTemp);
      spine02.quaternion.slerp(_qTarget, 0.55);
    } else if (animState === 'HOLD_AIM') {
      _eTemp.set(0.12, 0, 0);
      _qTarget.setFromEuler(_eTemp);
      spine02.quaternion.slerp(_qTarget, 0.35);
    }

    root.updateMatrixWorld(true);

    // Ground clamping: snap soles flush to y = 0 when grounded and prevent subterranean toe clipping in jumps
    footL.getWorldPosition(_vFootL);
    footR.getWorldPosition(_vFootR);
    ballL.getWorldPosition(_vBallL);
    ballR.getWorldPosition(_vBallR);

    const minSoleBoneY = Math.min(
      _vFootL.y - 0.104,
      _vFootR.y - 0.104,
      _vBallL.y - 0.0155,
      _vBallR.y - 0.0155,
    );
    if (pose.isGroundedPose) {
      if (minSoleBoneY < 0 || (minSoleBoneY > 0.002 && minSoleBoneY < 0.14)) {
        modelPivot.position.y -= minSoleBoneY;
        root.updateMatrixWorld(true);
      }
    } else if (minSoleBoneY < 0) {
      modelPivot.position.y -= minSoleBoneY;
      root.updateMatrixWorld(true);
    }

    // Post-mixer analytical 2-bone arm aim layer for authentic basketball hand/ball choreography
    // Local character axes: +X = right, +Y = up, -Z = forward
    let rightWeight = 0;
    let leftWeight = 0;

    if (pose.ballControl === 'dribble') {
      const ballX = pose.ballLocalPos.x;
      const ballY = Math.max(0.76, pose.ballLocalPos.y + 0.11);
      const ballZ = pose.ballLocalPos.z;
      if (pose.dribbleHand === 'right') {
        _vArmTargetR.set(ballX, ballY, ballZ);
        root.localToWorld(_vArmTargetR);
        _vPoleR.set(0.55, 0.12, 0.82).applyQuaternion(root.quaternion).normalize();
        rightWeight = 0.88;
      } else {
        _vArmTargetL.set(ballX, ballY, ballZ);
        root.localToWorld(_vArmTargetL);
        _vPoleL.set(-0.55, 0.12, 0.82).applyQuaternion(root.quaternion).normalize();
        leftWeight = 0.88;
      }
    } else if (pose.ballControl === 'two_hands') {
      if (animState === 'DUNK' || animState === 'RIM_HANG') {
        _vArmTargetR.set(0.14, 2.02 + jumpLiftY, -0.34);
        _vArmTargetL.set(-0.14, 2.02 + jumpLiftY, -0.34);
      } else if (animState === 'HOLD_AIM') {
        _vArmTargetR.set(0.13, 1.78, -0.27);
        _vArmTargetL.set(-0.11, 1.76, -0.25);
      } else {
        // Crossover / Behind-the-back / Catch rebound
        _vArmTargetR.set(pose.ballLocalPos.x + 0.09, pose.ballLocalPos.y + 0.04, pose.ballLocalPos.z);
        _vArmTargetL.set(pose.ballLocalPos.x - 0.09, pose.ballLocalPos.y + 0.04, pose.ballLocalPos.z);
      }
      root.localToWorld(_vArmTargetR);
      root.localToWorld(_vArmTargetL);
      _vPoleR.set(0.6, -0.1, 0.8).applyQuaternion(root.quaternion).normalize();
      _vPoleL.set(-0.6, -0.1, 0.8).applyQuaternion(root.quaternion).normalize();
      rightWeight = 0.92;
      leftWeight = 0.92;
    } else if (pose.ballControl === 'right_hand') {
      if (animState === 'DUNK' || animState === 'RIM_HANG') {
        _vArmTargetR.set(0.14, 2.15 + jumpLiftY, -0.32);
        _vArmTargetL.set(-0.34, 1.48 + jumpLiftY, 0.08);
        leftWeight = 0.65;
      } else if (animState === 'LAYUP') {
        _vArmTargetR.set(0.16, 2.08 + jumpLiftY, -0.36);
        _vArmTargetL.set(-0.28, 1.56 + jumpLiftY, -0.14);
        leftWeight = 0.65;
      } else {
        // JUMP_SHOT / FADEAWAY high follow-through
        _vArmTargetR.set(0.13, 2.06 + jumpLiftY, -0.32);
        _vArmTargetL.set(-0.18, 1.72 + jumpLiftY, -0.24);
        leftWeight = 0.72;
      }
      root.localToWorld(_vArmTargetR);
      root.localToWorld(_vArmTargetL);
      _vPoleR.set(0.45, -0.15, 0.85).applyQuaternion(root.quaternion).normalize();
      _vPoleL.set(-0.65, -0.15, 0.72).applyQuaternion(root.quaternion).normalize();
      rightWeight = 0.95;
    } else if (animState === 'DEF_STANCE' || animState === 'DEF_SLIDE') {
      _vArmTargetR.set(0.56, 1.02, -0.34);
      _vArmTargetL.set(-0.56, 1.02, -0.34);
      root.localToWorld(_vArmTargetR);
      root.localToWorld(_vArmTargetL);
      _vPoleR.set(0.3, -0.2, 0.92).applyQuaternion(root.quaternion).normalize();
      _vPoleL.set(-0.3, -0.2, 0.92).applyQuaternion(root.quaternion).normalize();
      rightWeight = 0.82;
      leftWeight = 0.82;
    } else if (animState === 'DEF_REACH') {
      _vArmTargetR.set(0.24, 1.04, -0.68);
      _vArmTargetL.set(-0.46, 1.08, 0.04);
      root.localToWorld(_vArmTargetR);
      root.localToWorld(_vArmTargetL);
      _vPoleR.set(0.55, -0.1, 0.82).applyQuaternion(root.quaternion).normalize();
      _vPoleL.set(-0.55, -0.1, 0.82).applyQuaternion(root.quaternion).normalize();
      rightWeight = 0.92;
      leftWeight = 0.65;
    } else if (animState === 'DEF_CONTEST' || animState === 'DEF_BLOCK') {
      _vArmTargetR.set(0.14, 2.18 + jumpLiftY, -0.28);
      _vArmTargetL.set(-0.32, 1.75 + jumpLiftY, -0.18);
      root.localToWorld(_vArmTargetR);
      root.localToWorld(_vArmTargetL);
      _vPoleR.set(0.45, 0.0, 0.88).applyQuaternion(root.quaternion).normalize();
      _vPoleL.set(-0.55, 0.0, 0.82).applyQuaternion(root.quaternion).normalize();
      rightWeight = 0.95;
      leftWeight = 0.72;
    }

    if (rightWeight > 0) {
      solveTwoBoneArmAim(upperArmR, lowerArmR, handR, _vArmTargetR, _vPoleR, rightWeight);
    }
    if (leftWeight > 0) {
      solveTwoBoneArmAim(upperArmL, lowerArmL, handL, _vArmTargetL, _vPoleL, leftWeight);
    }

    root.updateMatrixWorld(true);

    // Update dual contact foot shadows from real GLB foot bones
    footL.getWorldPosition(_vFootL);
    footR.getWorldPosition(_vFootR);
    root.worldToLocal(_vFootL);
    root.worldToLocal(_vFootR);

    const lLift = Math.max(0, _vFootL.y - 0.11);
    const rLift = Math.max(0, _vFootR.y - 0.11);
    leftFootShadow.position.set(_vFootL.x, 0.014, _vFootL.z - 0.04);
    leftFootShadow.scale.setScalar(1 + lLift * 0.85);
    (leftFootShadow.material as THREE.MeshBasicMaterial).opacity =
      0.44 * Math.max(0.1, 1 - lLift * 1.15);

    rightFootShadow.position.set(_vFootR.x, 0.014, _vFootR.z - 0.04);
    rightFootShadow.scale.setScalar(1 + rLift * 0.85);
    (rightFootShadow.material as THREE.MeshBasicMaterial).opacity =
      0.44 * Math.max(0.1, 1 - rLift * 1.15);

    // Output world ball anchor from real GLB hand palm bone(s)
    if (pose.ballControl === 'dribble') {
      _vFloorBall.set(pose.ballLocalPos.x, pose.ballLocalPos.y, pose.ballLocalPos.z);
      root.localToWorld(_vFloorBall);
      const activePalm = pose.dribbleHand === 'right' ? rightPalmAnchor : leftPalmAnchor;
      activePalm.getWorldPosition(_vPalmR);
      outBallWorldPos.lerpVectors(
        _vFloorBall,
        _vPalmR,
        Math.max(0, Math.min(1, pose.dribbleContactWeight)),
      );
      if (outBallWorldPos.y < 0.12) {
        outBallWorldPos.y = 0.12;
      }
    } else if (pose.ballControl === 'two_hands') {
      rightPalmAnchor.getWorldPosition(_vPalmR);
      leftPalmAnchor.getWorldPosition(_vPalmL);
      outBallWorldPos.addVectors(_vPalmR, _vPalmL).multiplyScalar(0.5);
    } else if (pose.ballControl === 'right_hand') {
      rightPalmAnchor.getWorldPosition(outBallWorldPos);
    }
  };

  const dispose = () => {
    mixer.stopAllAction();
    mixer.uncacheRoot(clonedScene);
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    root,
    rightPalmAnchor,
    leftPalmAnchor,
    leftFootShadow,
    rightFootShadow,
    applyKitColors,
    applyCustomLook,
    update,
    resetAnimation,
    dispose,
  };
}
