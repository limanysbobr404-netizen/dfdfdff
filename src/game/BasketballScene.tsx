import { useEffect, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  COURT_CONSTANTS,
  createBallState,
  launchBall,
  solveLaunchVelocityForTarget,
  stepBallPhysics,
} from './physics';
import {
  BALL_SKINS,
  JERSEY_KITS,
  RIVAL_KIT_CONFIG,
  createBallSkinTexture,
  createCityWindowsTexture,
  createCourtSkyEquirectTexture,
  createCourtSurfaceTexture,
  createPlayerKitTextures,
  loadLocalPbrTextures,
  type PlayerKitTextures,
} from './textures';
import { createPlayerRig, type KitAppearance } from './playerModel';
import {
  createGltfCharacterRig,
  loadHumanoidGltfTemplate,
  resolveKitColorsFromAppearance,
  resolveKitColorsFromConfig,
  type GltfCharacterRig,
} from './gltfCharacter';
import { PlayerAnimator, applyPlayerPoseToRig, computeFacingYaw } from './playerAnimator';
import {
  COURT_MOVE_BOUNDS,
  createMovementState,
  getContextualActionKind,
  getShotZonePoints,
  resolveCourtCollisions,
  selectContextualFint,
  stepMovement,
  stickToWorldDirection,
} from './movement';
import { InputController, type TouchButtonId } from './inputController';
import {
  buildShotPlanFromMeter,
  computeGreenWindow,
  computeLayupLaunchVelocity,
  computeShotMeterValue,
  evaluateShotMeter,
  type ShotMeterEval,
} from './shotMeter';
import {
  createDefenderBrain,
  evaluateShotContest,
  notifyDefenderOfPumpFake,
  notifyDefenderOfShot,
  stepDefenderAI,
  tryTriggerAnkleBreaker,
} from './defenderAI';
import {
  CHECK_BALL_DEFENSE_POS,
  CHECK_BALL_OFFENSE_POS,
  applyMatchTurnover,
  createMatch1v1State,
  recordMatchBasket,
  resetShotClockOnRimHit,
  stepMatchClock,
  updateClearStatus,
  type Match1v1State,
} from './matchState';
import { COURT_CONFIGS } from './courts';
import {
  REPLAY_CAPACITY,
  REPLAY_PLAYBACK_SPEED,
  captureHighlightClip,
  clearReplayBuffer,
  copyPoseInto,
  createReplayBuffer,
  createReplayFrameSlot,
  recordReplayFrame,
  sampleReplayClip,
  type CapturedReplayClip,
} from './replayBuffer';
import { courtAudio, triggerHaptic } from './audio';
import type {
  ActionButtonKind,
  BallSkinId,
  CameraViewMode,
  ContestLevel,
  CourtId,
  DifficultyLevel,
  GameMode,
  GameState,
  GraphicsQuality,
  JerseyKitId,
  MatchTargetPoints,
  PlayerCustomization,
  PossessionOwner,
  ReplayHighlightKind,
  ShotResultKind,
  ShotTimingGrade,
  Vec3,
} from './types';

const VignetteGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    darkness: { value: 0.28 },
    offset: { value: 1.08 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float darkness;
    uniform float offset;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec2 uv = (vUv - 0.5) * 2.0;
      float dist = dot(uv, uv);
      float vig = clamp(1.0 - dist * darkness * 0.42 * offset, 0.55, 1.0);
      vec3 graded = texel.rgb * vig;
      // Gentle golden sunset highlight warmth without washing blacks
      graded.r *= 1.02;
      graded.b *= 0.985;
      gl_FragColor = vec4(graded, texel.a);
    }
  `,
};

export interface SceneShotOutcome {
  scorer: PossessionOwner;
  result: ShotResultKind;
  zonePoints: 2 | 3;
  styleBonus: boolean;
  screenPos: { x: number; y: number };
}

export interface SceneFrameTelemetry {
  joystickActive: boolean;
  joystickOriginX: number;
  joystickOriginY: number;
  joystickKnobX: number;
  joystickKnobY: number;
  stamina: number;
  staminaExhausted: boolean;
  sprintHeld: boolean;
  shootHeld: boolean;
  shotMeterVisible: boolean;
  shotMeterValue: number;
  greenMin: number;
  greenMax: number;
  meterScreenX: number;
  meterScreenY: number;
}

export interface SceneHudPatch {
  zonePoints: 2 | 3;
  actionKind: ActionButtonKind;
  hasBall: boolean;
  crossoverStyleActive: boolean;
  stamina: number;
  contestLevel: ContestLevel;
  ankleBreakerBuff: boolean;
}

export interface SceneMatchPatch {
  playerScore: number;
  cpuScore: number;
  shotClock: number;
  possession: PossessionOwner;
  needsClear: boolean;
  checkBallActive: boolean;
  blocks: number;
  steals: number;
  ankleBreakers: number;
  showDefenseHint: boolean;
  winner: PossessionOwner | null;
}

export interface SceneCalloutEvent {
  kind:
    | 'block'
    | 'steal'
    | 'ankle_breaker'
    | 'need_clear'
    | 'cleared'
    | 'check_ball'
    | 'shot_clock'
    | 'cpu_score';
  title: string;
  subtitle?: string;
  screenPos: { x: number; y: number };
}

export interface SceneControllerHandle {
  handleTouchButtonDown: (
    btn: TouchButtonId,
    pointerId: number,
    actionKindOverride?: ActionButtonKind,
  ) => void;
  handleTouchButtonUp: (btn: TouchButtonId, pointerId: number) => void;
  handleJoystickPointerDown: (
    pointerId: number,
    clientX: number,
    clientY: number,
    anchorOrigin?: { x: number; y: number },
  ) => void;
  handleJoystickPointerMove: (pointerId: number, clientX: number, clientY: number) => void;
  handleJoystickPointerUp: (pointerId: number) => void;
  handlePointerCancel: (pointerId: number) => void;
}

export interface BasketballSceneProps {
  gameState: GameState;
  mode: GameMode;
  courtId: CourtId;
  difficulty: DifficultyLevel;
  targetPoints: MatchTargetPoints;
  arcadeWithDefender: boolean;
  isOnFire: boolean;
  isLegendary: boolean;
  cameraView: CameraViewMode;
  customization: PlayerCustomization;
  lockerPreviewActive: boolean;
  graphicsQuality: GraphicsQuality;
  resetSignal: number;
  replayCommandSignal?: { action: 'play' | 'close'; seq: number };
  sceneHandleRef?: MutableRefObject<SceneControllerHandle | null>;
  onFirstThrow: () => void;
  onShotInFlightChange?: (inFlight: boolean) => void;
  onHudSync: (patch: SceneHudPatch) => void;
  onMatchStateSync?: (patch: SceneMatchPatch) => void;
  onCourtCallout?: (event: SceneCalloutEvent) => void;
  onFrameTelemetry?: (telemetry: SceneFrameTelemetry) => void;
  onCameraCycleRequest?: () => void;
  onTimingFeedback?: (grade: ShotTimingGrade | 'dunk', screenPos: { x: number; y: number }) => void;
  onShotResolved: (outcome: SceneShotOutcome) => void;
  onHighlightCaptured?: (kind: ReplayHighlightKind) => void;
  onReplayEnded?: () => void;
  onAutoQualityReduced?: () => void;
}

// Reusable module-scope math helpers (zero GC inside render loop)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _quatA = new THREE.Quaternion();
const _mat4A = new THREE.Matrix4();
const _scaleA = new THREE.Vector3();
const _colorA = new THREE.Color();

const START_PLAYER_POS: Vec3 = { x: 0, y: 0, z: -0.7 };

interface NetNode {
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  rest: THREE.Vector3;
  pinned: boolean;
}

interface NetConstraint {
  a: number;
  b: number;
  restLen: number;
  stiffness: number;
}

interface ParticleItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  r: number;
  g: number;
  b: number;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function BasketballScene({
  gameState,
  mode,
  courtId,
  difficulty,
  targetPoints,
  arcadeWithDefender,
  isOnFire,
  isLegendary,
  cameraView,
  customization,
  lockerPreviewActive,
  graphicsQuality,
  resetSignal,
  replayCommandSignal,
  sceneHandleRef,
  onFirstThrow,
  onShotInFlightChange,
  onHudSync,
  onMatchStateSync,
  onCourtCallout,
  onFrameTelemetry,
  onCameraCycleRequest,
  onTimingFeedback,
  onShotResolved,
  onHighlightCaptured,
  onReplayEnded,
  onAutoQualityReduced,
}: BasketballSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  // Refs synced from React props without tearing down the WebGL canvas
  const gameStateRef = useRef<GameState>(gameState);
  const modeRef = useRef<GameMode>(mode);
  const courtIdRef = useRef<CourtId>(courtId);
  const difficultyRef = useRef<DifficultyLevel>(difficulty);
  const targetPointsRef = useRef<MatchTargetPoints>(targetPoints);
  const arcadeWithDefenderRef = useRef<boolean>(arcadeWithDefender);
  const isOnFireRef = useRef<boolean>(isOnFire);
  const isLegendaryRef = useRef<boolean>(isLegendary);
  const cameraViewRef = useRef<CameraViewMode>(cameraView);
  const customizationRef = useRef<PlayerCustomization>(customization);
  const lockerPreviewActiveRef = useRef<boolean>(lockerPreviewActive);
  const graphicsQualityRef = useRef<GraphicsQuality>(graphicsQuality);
  const onFirstThrowRef = useRef(onFirstThrow);
  const onShotInFlightChangeRef = useRef(onShotInFlightChange);
  const onHudSyncRef = useRef(onHudSync);
  const onMatchStateSyncRef = useRef(onMatchStateSync);
  const onCourtCalloutRef = useRef(onCourtCallout);
  const onFrameTelemetryRef = useRef(onFrameTelemetry);
  const onCameraCycleRequestRef = useRef(onCameraCycleRequest);
  const onTimingFeedbackRef = useRef(onTimingFeedback);
  const onShotResolvedRef = useRef(onShotResolved);
  const onHighlightCapturedRef = useRef(onHighlightCaptured);
  const onReplayEndedRef = useRef(onReplayEnded);
  const onAutoQualityReducedRef = useRef(onAutoQualityReduced);

  gameStateRef.current = gameState;
  modeRef.current = mode;
  courtIdRef.current = courtId;
  difficultyRef.current = difficulty;
  targetPointsRef.current = targetPoints;
  arcadeWithDefenderRef.current = arcadeWithDefender;
  isOnFireRef.current = isOnFire;
  isLegendaryRef.current = isLegendary;
  cameraViewRef.current = cameraView;
  customizationRef.current = customization;
  lockerPreviewActiveRef.current = lockerPreviewActive;
  graphicsQualityRef.current = graphicsQuality;
  onFirstThrowRef.current = onFirstThrow;
  onShotInFlightChangeRef.current = onShotInFlightChange;
  onHudSyncRef.current = onHudSync;
  onMatchStateSyncRef.current = onMatchStateSync;
  onCourtCalloutRef.current = onCourtCallout;
  onFrameTelemetryRef.current = onFrameTelemetry;
  onCameraCycleRequestRef.current = onCameraCycleRequest;
  onTimingFeedbackRef.current = onTimingFeedback;
  onShotResolvedRef.current = onShotResolved;
  onHighlightCapturedRef.current = onHighlightCaptured;
  onReplayEndedRef.current = onReplayEnded;
  onAutoQualityReducedRef.current = onAutoQualityReduced;

  const resetFlagRef = useRef<number>(resetSignal);
  const needsResetRef = useRef<boolean>(false);
  const replayCmdSeqRef = useRef<number>(replayCommandSignal?.seq ?? 0);
  const pendingReplayCmdRef = useRef<'play' | 'close' | null>(null);

  useEffect(() => {
    if (resetSignal !== resetFlagRef.current) {
      resetFlagRef.current = resetSignal;
      needsResetRef.current = true;
    }
  }, [resetSignal]);

  useEffect(() => {
    if (replayCommandSignal && replayCommandSignal.seq !== replayCmdSeqRef.current) {
      replayCmdSeqRef.current = replayCommandSignal.seq;
      pendingReplayCmdRef.current = replayCommandSignal.action;
    }
  }, [replayCommandSignal]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // 1. Renderer
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    const isMobileViewport = Math.min(window.innerWidth || 844, window.innerHeight || 390) < 768;
    const getEffectivePixelRatio = (q: GraphicsQuality, tier: number) => {
      if (isSoftwareGl) return 1;
      const dpr = window.devicePixelRatio || 1;
      if (q === 'high') return Math.min(dpr, 2);
      if (q === 'balanced') return Math.min(dpr, 1.35);
      if (tier >= 2) return 1;
      if (tier === 1) return Math.min(dpr, 1.15);
      return Math.min(dpr, isMobileViewport ? 1.5 : 1.85);
    };

    renderer.setPixelRatio(getEffectivePixelRatio(graphicsQualityRef.current, 0));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initialW = container.clientWidth || window.innerWidth || 844;
    const initialH = container.clientHeight || window.innerHeight || 390;
    renderer.setSize(initialW, initialH);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    // 2. Scene, Fog & Sunset Equirectangular PMREM Environment
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xd87d56, 0.0112);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    let activeEnvTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = activeEnvTarget.texture;
    roomEnv.dispose();

    // 3. Camera (Dynamic 3rd-person)
    const camera = new THREE.PerspectiveCamera(60, initialW / initialH, 0.1, 200);
    camera.position.set(START_PLAYER_POS.x + 0.56, 1.58, START_PLAYER_POS.z + 3.55);
    camera.lookAt(COURT_CONSTANTS.RIM_X, 1.88, COURT_CONSTANTS.RIM_Z);

    // 4. Golden Hour Lighting Rig + Sunset Rim Light
    const hemiLight = new THREE.HemisphereLight(0x88a4e8, 0x763b29, 0.92);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffb56b, 2.55);
    sunLight.position.set(5.5, 11.5, -17.5);
    sunLight.target.position.set(0, 0, -2.5);
    scene.add(sunLight.target);
    sunLight.castShadow = !isSoftwareGl;
    const initialHigh = graphicsQualityRef.current !== 'balanced' && !isSoftwareGl;
    sunLight.shadow.mapSize.set(
      initialHigh && !isMobileViewport ? 2048 : 1024,
      initialHigh && !isMobileViewport ? 2048 : 1024,
    );
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 36;
    sunLight.shadow.camera.left = -9.5;
    sunLight.shadow.camera.right = 9.5;
    sunLight.shadow.camera.top = 9.5;
    sunLight.shadow.camera.bottom = -9.5;
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.018;
    scene.add(sunLight);

    // Warm golden-orange rim light separating player silhouette from court
    const rimBackLight = new THREE.DirectionalLight(0xff9b48, 1.25);
    rimBackLight.position.set(-4.2, 4.4, -12.5);
    rimBackLight.target.position.set(0, 1.3, -1.5);
    scene.add(rimBackLight.target);
    scene.add(rimBackLight);

    const frontFill = new THREE.DirectionalLight(0xffe0c4, 0.44);
    frontFill.position.set(-4, 5, 8);
    scene.add(frontFill);

    const lampLightL = new THREE.PointLight(0xffba63, 1.45, 15, 1.7);
    lampLightL.position.set(-6.0, 4.6, -6.1);
    scene.add(lampLightL);

    const lampLightR = new THREE.PointLight(0xffba63, 1.45, 15, 1.7);
    lampLightR.position.set(6.0, 4.6, -6.1);
    scene.add(lampLightR);

    // 5. Local PBR Textures (public/textures/*.png) + Kit Canvas Textures
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    let sunsetEnvLoaded = false;
    const pbr = loadLocalPbrTextures(maxAniso, (loadedSunsetEnv) => {
      if (disposed) return;
      sunsetEnvLoaded = true;
      if (courtIdRef.current === 'rooftop_sunset') {
        const sunsetTarget = pmremGenerator.fromEquirectangular(loadedSunsetEnv);
        const prev = activeEnvTarget;
        activeEnvTarget = sunsetTarget;
        scene.environment = sunsetTarget.texture;
        prev.dispose();
      }
    });
    const cityWinTex = createCityWindowsTexture();
    const glowTex = pbr.softGlow;

    track(pbr);
    track(cityWinTex);

    // 5b. 3D Streetball Player Dynamic Customization Kit, Skeletal Rig & Animator
    const buildCustomKitAppearance = (cust: PlayerCustomization): {
      appearance: KitAppearance;
      textures: PlayerKitTextures;
    } => {
      const cfg = JERSEY_KITS[cust.kitId] ?? JERSEY_KITS.sunset;
      const textures = createPlayerKitTextures(cfg, maxAniso, {
        numberText: String(cust.jerseyNumber),
        sneakerStyle: cust.sneakerStyle,
      });
      return {
        textures,
        appearance: {
          textures,
          jerseyBaseColor: cfg.jerseyBgShade,
          shortsBaseColor: cfg.shortsBg,
          headbandColor: cfg.headband,
          trimColor: cfg.trimPrimary,
        },
      };
    };

    let appliedCustomization: PlayerCustomization = { ...customizationRef.current };
    let activePlayerKit = buildCustomKitAppearance(appliedCustomization);
    const playerRig = createPlayerRig(
      { [appliedCustomization.kitId]: activePlayerKit.appearance },
      {
        fabricNormal: pbr.fabricNormal,
        fabricRoughness: pbr.fabricRoughness,
        skinNormal: pbr.skinNormal,
        skinRoughness: pbr.skinRoughness,
        shoeNormal: pbr.shoeNormal,
        shoeRoughness: pbr.shoeRoughness,
      },
      glowTex,
      appliedCustomization.kitId,
      {
        hairStyle: appliedCustomization.hairStyle,
        headbandEnabled: appliedCustomization.headbandEnabled,
      },
    );
    disposables.push(playerRig);
    disposables.push({
      dispose: () => {
        activePlayerKit.textures.jersey.dispose();
        activePlayerKit.textures.shorts.dispose();
        activePlayerKit.textures.shoe.dispose();
      },
    });
    scene.add(playerRig.root);

    // Contrasting 3D Opponent Rig (#15 burgundy/sky-blue, braided hair, right sleeve, leg pad)
    const rivalTextures = createPlayerKitTextures(RIVAL_KIT_CONFIG, maxAniso);
    track(rivalTextures.jersey);
    track(rivalTextures.shorts);
    track(rivalTextures.shoe);
    const rivalKitAppearance: KitAppearance = {
      textures: rivalTextures,
      jerseyBaseColor: RIVAL_KIT_CONFIG.jerseyBgShade,
      shortsBaseColor: RIVAL_KIT_CONFIG.shortsBg,
      headbandColor: RIVAL_KIT_CONFIG.headband,
      trimColor: RIVAL_KIT_CONFIG.trimPrimary,
    };
    const opponentRig = createPlayerRig(
      { sunset: rivalKitAppearance, concrete: rivalKitAppearance, night: rivalKitAppearance },
      {
        fabricNormal: pbr.fabricNormal,
        fabricRoughness: pbr.fabricRoughness,
        skinNormal: pbr.skinNormal,
        skinRoughness: pbr.skinRoughness,
        shoeNormal: pbr.shoeNormal,
        shoeRoughness: pbr.shoeRoughness,
      },
      glowTex,
      'sunset',
      {
        skinColor: 0x6c422c,
        hairColor: 0x111015,
        hairStyle: 'fade_braids',
        sleeveSide: 'right',
        hasHeadbandTails: false,
        legCompressionSide: 'left',
      },
    );
    disposables.push(opponentRig);
    opponentRig.root.visible = false;
    scene.add(opponentRig.root);

    let playerGltfRig: GltfCharacterRig | null = null;
    let opponentGltfRig: GltfCharacterRig | null = null;
    void loadHumanoidGltfTemplate()
      .then((template) => {
        if (disposed) return;
        const initCust = customizationRef.current;
        const initKitColors = resolveKitColorsFromAppearance(
          activePlayerKit.appearance,
          initCust.kitId,
          initCust.jerseyNumber,
          initCust.sneakerStyle,
        );
        playerGltfRig = createGltfCharacterRig(
          template,
          { fabricNormal: pbr.fabricNormal, fabricRoughness: pbr.fabricRoughness },
          glowTex,
          initKitColors,
          {
            hairStyle: initCust.hairStyle,
            headbandEnabled: initCust.headbandEnabled,
          },
        );
        disposables.push(playerGltfRig);
        scene.add(playerGltfRig.root);
        playerRig.root.visible = false;
        const pSnap = playerAnimator.getSnapshot();
        playerGltfRig.update(
          0.016,
          pSnap.state,
          playerAnimator.getPose(),
          0,
          pSnap.playerPos,
          pSnap.facingYaw,
          animBallWorldPos,
        );

        const rivalColors = resolveKitColorsFromConfig(RIVAL_KIT_CONFIG, 15, 'match_kit');
        opponentGltfRig = createGltfCharacterRig(
          template,
          { fabricNormal: pbr.fabricNormal, fabricRoughness: pbr.fabricRoughness },
          glowTex,
          rivalColors,
          {
            skinColor: 0x6c422c,
            hairColor: 0x111015,
            hairStyle: 'fade_braids',
            sleeveSide: 'right',
            hasHeadbandTails: false,
            legCompressionSide: 'left',
          },
        );
        disposables.push(opponentGltfRig);
        const oppWasVisible = opponentRig.root.visible;
        opponentGltfRig.root.visible = oppWasVisible;
        opponentRig.root.visible = false;
        scene.add(opponentGltfRig.root);
        const oSnap = opponentAnimator.getSnapshot();
        opponentGltfRig.update(
          0.016,
          oSnap.state,
          opponentAnimator.getPose(),
          0,
          oSnap.playerPos,
          oSnap.facingYaw,
          oppBallWorldPos,
        );
      })
      .catch((err) => {
        console.warn('Humanoid GLB load failed, using procedural rig fallback:', err);
      });

    const syncPlayerRigPose = (
      dt: number,
      animState: ReturnType<PlayerAnimator['getSnapshot']>['state'],
      pose: ReturnType<PlayerAnimator['getPose']>,
      locoSpeed: number,
      pos: Vec3,
      yaw: number,
      outBallPos: THREE.Vector3,
    ) => {
      if (playerGltfRig) {
        playerRig.root.visible = false;
        playerGltfRig.root.visible = true;
        playerGltfRig.update(dt, animState, pose, locoSpeed, pos, yaw, outBallPos);
      } else {
        applyPlayerPoseToRig(playerRig, pose, pos, yaw, outBallPos);
      }
    };

    const setOpponentRigVisible = (visible: boolean) => {
      if (opponentGltfRig) {
        opponentRig.root.visible = false;
        opponentGltfRig.root.visible = visible;
      } else {
        opponentRig.root.visible = visible;
      }
    };

    const isOpponentRigVisible = () =>
      opponentGltfRig ? opponentGltfRig.root.visible : opponentRig.root.visible;

    const syncOpponentRigPose = (
      dt: number,
      animState: ReturnType<PlayerAnimator['getSnapshot']>['state'],
      pose: ReturnType<PlayerAnimator['getPose']>,
      locoSpeed: number,
      pos: Vec3,
      yaw: number,
      outBallPos: THREE.Vector3,
    ) => {
      if (opponentGltfRig) {
        opponentRig.root.visible = false;
        opponentGltfRig.update(dt, animState, pose, locoSpeed, pos, yaw, outBallPos);
      } else {
        applyPlayerPoseToRig(opponentRig, pose, pos, yaw, outBallPos);
      }
    };

    const rimTargetVec: Vec3 = {
      x: COURT_CONSTANTS.RIM_X,
      y: COURT_CONSTANTS.RIM_Y,
      z: COURT_CONSTANTS.RIM_Z,
    };
    const playerAnimator = new PlayerAnimator(START_PLAYER_POS, rimTargetVec);
    const movementState = createMovementState(START_PLAYER_POS);
    const inputController = new InputController();
    const animBallWorldPos = new THREE.Vector3(
      START_PLAYER_POS.x + 0.27,
      0.84,
      START_PLAYER_POS.z - 0.24,
    );

    const opponentAnimator = new PlayerAnimator(CHECK_BALL_DEFENSE_POS, rimTargetVec);
    const defenderBrain = createDefenderBrain(difficultyRef.current, CHECK_BALL_DEFENSE_POS);
    const oppBallWorldPos = new THREE.Vector3(
      CHECK_BALL_DEFENSE_POS.x + 0.27,
      0.84,
      CHECK_BALL_DEFENSE_POS.z - 0.24,
    );
    const playerPalmWorldPos = new THREE.Vector3();
    const oppPalmWorldPos = new THREE.Vector3();

    // 5c. 3D Under-Foot Court Ring Indicator (2PT / 3PT / On-Fire + Stamina Arc + Move Chevron)
    const courtRingGroup = new THREE.Group();
    courtRingGroup.position.set(START_PLAYER_POS.x, 0.02, START_PLAYER_POS.z);
    scene.add(courtRingGroup);

    // Subtle dark backing ring for crisp contrast over sunlit key paint
    const zoneHaloGeo = track(new THREE.RingGeometry(0.49, 0.62, 42));
    const zoneHaloMat = track(
      new THREE.MeshBasicMaterial({
        color: 0x0b0f1c,
        transparent: true,
        opacity: 0.6,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const zoneHaloMesh = new THREE.Mesh(zoneHaloGeo, zoneHaloMat);
    zoneHaloMesh.rotation.x = -Math.PI / 2;
    zoneHaloMesh.position.y = -0.003;
    courtRingGroup.add(zoneHaloMesh);

    const zoneRingGeo = track(new THREE.RingGeometry(0.515, 0.59, 42));
    const zoneRingMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const zoneRingMesh = new THREE.Mesh(zoneRingGeo, zoneRingMat);
    zoneRingMesh.rotation.x = -Math.PI / 2;
    courtRingGroup.add(zoneRingMesh);

    // Stamina segmented ring (24 small arcs around outer perimeter, zero GC)
    const STAMINA_SEGS = 24;
    const staminaSegGeo = track(new THREE.BoxGeometry(0.11, 0.008, 0.048));
    const staminaSegMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      }),
    );
    const staminaInst = new THREE.InstancedMesh(staminaSegGeo, staminaSegMat, STAMINA_SEGS);
    staminaInst.frustumCulled = false;
    _mat4A.makeScale(0, 0, 0);
    for (let i = 0; i < STAMINA_SEGS; i++) {
      staminaInst.setMatrixAt(i, _mat4A);
      staminaInst.setColorAt(i, _colorA.setRGB(0.22, 0.88, 0.62));
    }
    staminaInst.instanceMatrix.needsUpdate = true;
    if (staminaInst.instanceColor) staminaInst.instanceColor.needsUpdate = true;
    courtRingGroup.add(staminaInst);

    // Direction chevron orbiting the court ring when moving
    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(0, 0.13);
    chevronShape.lineTo(-0.095, -0.05);
    chevronShape.lineTo(0, -0.005);
    chevronShape.lineTo(0.095, -0.05);
    chevronShape.closePath();
    const chevronGeo = track(new THREE.ShapeGeometry(chevronShape));
    const chevronMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const chevronMesh = new THREE.Mesh(chevronGeo, chevronMat);
    chevronMesh.rotation.x = -Math.PI / 2;
    chevronMesh.position.y = 0.004;
    chevronMesh.visible = false;
    courtRingGroup.add(chevronMesh);

    // Opponent under-foot ring (crisp sky-blue marker so rival #15 stands out instantly)
    const oppRingGeo = track(new THREE.RingGeometry(0.45, 0.52, 36));
    const oppRingMat = track(
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.84,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const oppRingMesh = new THREE.Mesh(oppRingGeo, oppRingMat);
    oppRingMesh.rotation.x = -Math.PI / 2;
    oppRingMesh.position.set(CHECK_BALL_DEFENSE_POS.x, 0.021, CHECK_BALL_DEFENSE_POS.z);
    oppRingMesh.visible = false;
    scene.add(oppRingMesh);

    // Glowing green CLEAR arc highlight along the 3PT line when player must clear the ball
    const clearArcGeo = track(
      new THREE.RingGeometry(
        COURT_MOVE_BOUNDS.THREE_POINT_RADIUS - 0.08,
        COURT_MOVE_BOUNDS.THREE_POINT_RADIUS + 0.14,
        56,
        1,
        Math.PI * 0.14,
        Math.PI * 0.72,
      ),
    );
    const clearArcMat = track(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.25, 1.45, 0.78),
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const clearArcMesh = new THREE.Mesh(clearArcGeo, clearArcMat);
    clearArcMesh.rotation.x = -Math.PI / 2;
    clearArcMesh.position.set(COURT_CONSTANTS.RIM_X, 0.024, COURT_CONSTANTS.RIM_Z);
    clearArcMesh.visible = false;
    scene.add(clearArcMesh);

    // 6. Sky Dome + Sunset Sun Orb + Drifting Clouds
    const skyGeo = track(new THREE.SphereGeometry(110, 32, 20));
    const skyMat = track(
      new THREE.MeshBasicMaterial({
        map: pbr.sunsetEnv,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    );
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.rotation.y = Math.PI / 2;
    skyDome.position.y = 6.5;
    scene.add(skyDome);

    const sunHaloMat = track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffcb74,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        fog: false,
      }),
    );
    const sunHalo = new THREE.Sprite(sunHaloMat);
    sunHalo.position.set(11.5, 16.5, -72);
    sunHalo.scale.set(24, 24, 1);
    scene.add(sunHalo);

    const sunCoreMat = track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: new THREE.Color(2.2, 1.85, 1.35), // exceeds bloom threshold for selective solar glow
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    const sunCore = new THREE.Sprite(sunCoreMat);
    sunCore.position.set(11.5, 16.5, -71);
    sunCore.scale.set(7.8, 7.8, 1);
    scene.add(sunCore);

    // Drifting ambient sunset clouds
    const cloudMat = track(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffbe88,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        fog: false,
      }),
    );
    const clouds: Array<{ sprite: THREE.Sprite; baseZ: number; speed: number; span: number }> = [];
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Sprite(cloudMat);
      const bx = -44 + i * 18;
      const by = 14 + (i % 3) * 4.2;
      const bz = -56 - (i % 2) * 14;
      sp.position.set(bx, by, bz);
      sp.scale.set(22 + (i % 3) * 7, 4.6 + (i % 2) * 1.8, 1);
      scene.add(sp);
      clouds.push({ sprite: sp, baseZ: bz, speed: 0.45 + i * 0.08, span: 65 });
    }

    // Distant circling birds across sunset skyline
    const birdMat = track(
      new THREE.MeshBasicMaterial({ color: 0x1e1828, side: THREE.DoubleSide }),
    );
    const wingGeo = track(new THREE.PlaneGeometry(0.32, 0.11));
    wingGeo.translate(0.16, 0, 0);
    const birds: Array<{
      group: THREE.Group;
      wingL: THREE.Mesh;
      wingR: THREE.Mesh;
      phase: number;
      radiusX: number;
      radiusZ: number;
      baseY: number;
      speed: number;
    }> = [];
    for (let i = 0; i < 3; i++) {
      const bg = new THREE.Group();
      const wingL = new THREE.Mesh(wingGeo, birdMat);
      const wingR = new THREE.Mesh(wingGeo, birdMat);
      wingL.rotation.y = Math.PI;
      bg.add(wingL, wingR);
      scene.add(bg);
      birds.push({
        group: bg,
        wingL,
        wingR,
        phase: i * 2.1,
        radiusX: 16 + i * 4.5,
        radiusZ: 10 + i * 3.2,
        baseY: 11.5 + i * 1.6,
        speed: 0.22 + i * 0.04,
      });
    }

    // 7. Rooftop Court Deck & PBR Court Surface (with uv2 for AO map)
    const roofDeckGeo = track(new THREE.PlaneGeometry(54, 54));
    const roofDeckMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x1c2130,
        roughness: 0.92,
        metalness: 0.04,
      }),
    );
    const roofDeck = new THREE.Mesh(roofDeckGeo, roofDeckMat);
    roofDeck.rotation.x = -Math.PI / 2;
    roofDeck.position.y = -0.18;
    scene.add(roofDeck);

    const courtGeo = track(new THREE.PlaneGeometry(16, 16));
    courtGeo.setAttribute('uv2', courtGeo.attributes.uv);
    const courtMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: pbr.courtAlbedo,
        normalMap: pbr.courtNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.courtRoughness,
        roughness: 1.0,
        aoMap: pbr.courtAo,
        aoMapIntensity: 0.72,
        metalness: 0.04,
        envMapIntensity: 0.88,
        clearcoat: 0,
        clearcoatRoughness: 0.5,
      }),
    );
    const courtMesh = new THREE.Mesh(courtGeo, courtMat);
    courtMesh.rotation.x = -Math.PI / 2;
    courtMesh.receiveShadow = true;
    scene.add(courtMesh);

    const curbMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x4b5363,
        normalMap: pbr.courtNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.84,
        metalness: 0.05,
      }),
    );
    const curbSideGeo = track(new THREE.BoxGeometry(0.32, 0.34, 16.64));
    const curbBackGeo = track(new THREE.BoxGeometry(16.64, 0.34, 0.32));

    const curbLeft = new THREE.Mesh(curbSideGeo, curbMat);
    curbLeft.position.set(-8.16, -0.01, 0);
    curbLeft.receiveShadow = true;
    curbLeft.castShadow = true;
    scene.add(curbLeft);

    const curbRight = new THREE.Mesh(curbSideGeo, curbMat);
    curbRight.position.set(8.16, -0.01, 0);
    curbRight.receiveShadow = true;
    curbRight.castShadow = true;
    scene.add(curbRight);

    const curbFar = new THREE.Mesh(curbBackGeo, curbMat);
    curbFar.position.set(0, -0.01, -8.16);
    curbFar.receiveShadow = true;
    curbFar.castShadow = true;
    scene.add(curbFar);

    const curbNear = new THREE.Mesh(curbBackGeo, curbMat);
    curbNear.position.set(0, -0.01, 8.16);
    curbNear.receiveShadow = true;
    scene.add(curbNear);

    // 8. Chain-Link Fence (PBR Albedo + Alpha + Wire Normal)
    const fenceGroup = new THREE.Group();
    const steelMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x6f7b8e,
        normalMap: pbr.metalNormal,
        normalScale: new THREE.Vector2(0.4, 0.4),
        roughnessMap: pbr.metalRoughness,
        roughness: 1.0,
        metalness: 0.80,
      }),
    );
    const fenceHeight = 2.6;
    const fencePostGeo = track(new THREE.CylinderGeometry(0.036, 0.04, fenceHeight, 10));
    const postPositions: Array<[number, number]> = [];
    for (let z = -8.0; z <= 8.0; z += 2.66) {
      postPositions.push([-8.06, z], [8.06, z]);
    }
    for (let x = -5.36; x <= 5.36; x += 2.68) {
      postPositions.push([x, -8.06]);
    }
    const postInst = new THREE.InstancedMesh(fencePostGeo, steelMat, postPositions.length);
    postPositions.forEach(([px, pz], idx) => {
      _mat4A.makeTranslation(px, fenceHeight * 0.5, pz);
      postInst.setMatrixAt(idx, _mat4A);
    });
    postInst.computeBoundingSphere();
    postInst.castShadow = true;
    fenceGroup.add(postInst);

    const railSideGeo = track(new THREE.CylinderGeometry(0.026, 0.026, 16.12, 8));
    const railBackGeo = track(new THREE.CylinderGeometry(0.026, 0.026, 16.12, 8));

    const railL = new THREE.Mesh(railSideGeo, steelMat);
    railL.rotation.x = Math.PI / 2;
    railL.position.set(-8.06, fenceHeight - 0.04, 0);
    fenceGroup.add(railL);

    const railR = new THREE.Mesh(railSideGeo, steelMat);
    railR.rotation.x = Math.PI / 2;
    railR.position.set(8.06, fenceHeight - 0.04, 0);
    fenceGroup.add(railR);

    const railB = new THREE.Mesh(railBackGeo, steelMat);
    railB.rotation.z = Math.PI / 2;
    railB.position.set(0, fenceHeight - 0.04, -8.06);
    fenceGroup.add(railB);

    const fencePanelMat = track(
      new THREE.MeshStandardMaterial({
        map: pbr.chainlinkAlbedo,
        alphaMap: pbr.chainlinkAlpha,
        normalMap: pbr.chainlinkNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        transparent: true,
        alphaTest: 0.25,
        side: THREE.DoubleSide,
        roughness: 0.36,
        metalness: 0.76,
      }),
    );
    const fenceSidePanelGeo = track(new THREE.PlaneGeometry(16.1, fenceHeight - 0.12));
    const fenceBackPanelGeo = track(new THREE.PlaneGeometry(16.1, fenceHeight - 0.12));

    const fenceL = new THREE.Mesh(fenceSidePanelGeo, fencePanelMat);
    fenceL.rotation.y = Math.PI / 2;
    fenceL.position.set(-8.06, fenceHeight * 0.5, 0);
    fenceGroup.add(fenceL);

    const fenceR = new THREE.Mesh(fenceSidePanelGeo, fencePanelMat);
    fenceR.rotation.y = -Math.PI / 2;
    fenceR.position.set(8.06, fenceHeight * 0.5, 0);
    fenceGroup.add(fenceR);

    const fenceB = new THREE.Mesh(fenceBackPanelGeo, fencePanelMat);
    fenceB.position.set(0, fenceHeight * 0.5, -8.06);
    fenceGroup.add(fenceB);
    scene.add(fenceGroup);

    // 9. Streetball Props (PBR Wood Bench + Contact AO Shadows + Cones + Lamps)
    const propAoMat = track(
      new THREE.MeshBasicMaterial({
        color: 0x05070e,
        map: glowTex,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );

    const benchGroup = new THREE.Group();
    const woodMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: pbr.woodAlbedo,
        normalMap: pbr.woodNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: pbr.woodRoughness,
        roughness: 1.0,
        metalness: 0.02,
      }),
    );
    const benchFrameMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x262b36,
        normalMap: pbr.metalNormal,
        normalScale: new THREE.Vector2(0.35, 0.35),
        roughnessMap: pbr.metalRoughness,
        roughness: 1.0,
        metalness: 0.76,
      }),
    );
    const benchAo = new THREE.Mesh(track(new THREE.PlaneGeometry(2.15, 0.85)), propAoMat);
    benchAo.rotation.x = -Math.PI / 2;
    benchAo.position.set(0, 0.012, -0.05);
    benchGroup.add(benchAo);
    const legGeo = track(new THREE.BoxGeometry(0.06, 0.44, 0.46));
    const plankGeo = track(new THREE.BoxGeometry(1.75, 0.045, 0.12));
    for (const lx of [-0.72, 0.72]) {
      const leg = new THREE.Mesh(legGeo, benchFrameMat);
      leg.position.set(lx, 0.22, 0);
      leg.castShadow = true;
      benchGroup.add(leg);
    }
    for (const pz of [-0.15, 0, 0.15]) {
      const plank = new THREE.Mesh(plankGeo, woodMat);
      plank.position.set(0, 0.46, pz);
      plank.castShadow = true;
      benchGroup.add(plank);
    }
    const backPostGeo = track(new THREE.BoxGeometry(0.05, 0.42, 0.05));
    for (const lx of [-0.72, 0.72]) {
      const post = new THREE.Mesh(backPostGeo, benchFrameMat);
      post.position.set(lx, 0.65, -0.21);
      post.rotation.x = -0.14;
      benchGroup.add(post);
    }
    for (const py of [0.64, 0.80]) {
      const backPlank = new THREE.Mesh(plankGeo, woodMat);
      backPlank.position.set(0, py, -0.22);
      backPlank.rotation.x = 1.43;
      backPlank.castShadow = true;
      benchGroup.add(backPlank);
    }
    benchGroup.position.set(-7.55, 0, -2.0);
    benchGroup.rotation.y = Math.PI / 2;
    scene.add(benchGroup);

    const coneMat = track(
      new THREE.MeshStandardMaterial({ color: 0xf46025, roughness: 0.55, metalness: 0.04 }),
    );
    const coneStripeMat = track(
      new THREE.MeshStandardMaterial({ color: 0xf3f4f6, roughness: 0.35, metalness: 0.1 }),
    );
    const coneBaseGeo = track(new THREE.BoxGeometry(0.32, 0.035, 0.32));
    const coneBodyGeo = track(new THREE.ConeGeometry(0.12, 0.44, 14));
    const coneBandGeo = track(new THREE.CylinderGeometry(0.068, 0.088, 0.085, 14, 1, true));
    const coneAoGeo = track(new THREE.CircleGeometry(0.28, 16));
    for (const [cx, cz] of [
      [7.45, -6.4],
      [7.55, -5.7],
    ]) {
      const cone = new THREE.Group();
      const cAo = new THREE.Mesh(coneAoGeo, propAoMat);
      cAo.rotation.x = -Math.PI / 2;
      cAo.position.y = 0.012;
      const base = new THREE.Mesh(coneBaseGeo, coneMat);
      base.position.y = 0.0175;
      base.castShadow = true;
      const body = new THREE.Mesh(coneBodyGeo, coneMat);
      body.position.y = 0.25;
      body.castShadow = true;
      const band = new THREE.Mesh(coneBandGeo, coneStripeMat);
      band.position.y = 0.28;
      cone.add(cAo, base, body, band);
      cone.position.set(cx, 0, cz);
      scene.add(cone);
    }

    const stringLightsGroup = new THREE.Group();
    const poleMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x2b3242,
        normalMap: pbr.metalNormal,
        normalScale: new THREE.Vector2(0.4, 0.4),
        roughnessMap: pbr.metalRoughness,
        roughness: 1.0,
        metalness: 0.80,
      }),
    );
    const bulbMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xffdca0,
        emissive: 0xffa842,
        emissiveIntensity: 2.8, // blooms softly in Высокое mode
        roughness: 0.2,
      }),
    );
    const poleTubeGeo = track(new THREE.CylinderGeometry(0.065, 0.095, 5.1, 12));
    const poleArmGeo = track(new THREE.BoxGeometry(0.08, 0.08, 0.95));
    const lampHoodGeo = track(new THREE.BoxGeometry(0.34, 0.1, 0.48));
    const lampLensGeo = track(new THREE.PlaneGeometry(0.28, 0.4));

    for (const side of [-1, 1]) {
      const poleGroup = new THREE.Group();
      const post = new THREE.Mesh(poleTubeGeo, poleMat);
      post.position.y = 2.55;
      post.castShadow = true;
      const arm = new THREE.Mesh(poleArmGeo, poleMat);
      arm.position.set(-side * 0.25, 5.02, 0.38);
      arm.rotation.y = -side * 0.45;
      const hood = new THREE.Mesh(lampHoodGeo, poleMat);
      hood.position.set(-side * 0.45, 4.98, 0.72);
      hood.rotation.x = 0.22;
      const lens = new THREE.Mesh(lampLensGeo, bulbMat);
      lens.position.set(-side * 0.45, 4.92, 0.72);
      lens.rotation.x = Math.PI / 2 + 0.22;
      poleGroup.add(post, arm, hood, lens);
      poleGroup.position.set(side * 7.25, 0, -7.25);
      stringLightsGroup.add(poleGroup);
    }

    const cableCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-7.25, 4.95, -7.25),
      new THREE.Vector3(-3.6, 4.72, -7.45),
      new THREE.Vector3(0, 4.62, -7.55),
      new THREE.Vector3(3.6, 4.72, -7.45),
      new THREE.Vector3(7.25, 4.95, -7.25),
    ]);
    const cableGeo = track(new THREE.TubeGeometry(cableCurve, 28, 0.012, 6, false));
    const cableMat = track(new THREE.MeshBasicMaterial({ color: 0x1d212b }));
    stringLightsGroup.add(new THREE.Mesh(cableGeo, cableMat));

    const bulbCount = 15;
    const bulbGeo = track(new THREE.SphereGeometry(0.055, 8, 8));
    const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);
    for (let i = 0; i < bulbCount; i++) {
      const pt = cableCurve.getPoint((i + 0.5) / bulbCount);
      _mat4A.makeTranslation(pt.x, pt.y - 0.055, pt.z);
      bulbInst.setMatrixAt(i, _mat4A);
    }
    bulbInst.computeBoundingSphere();
    stringLightsGroup.add(bulbInst);
    scene.add(stringLightsGroup);

    // 10. Evening City Skyline Beyond the Fence (shared by Rooftop & Night Park)
    const cityGroup = new THREE.Group();
    const buildingBodyMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x1e2238,
        roughness: 0.82,
        metalness: 0.15,
        emissive: 0xffb35c,
        emissiveMap: cityWinTex,
        emissiveIntensity: 0.85,
      }),
    );
    const buildingDarkMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x171b2d,
        roughness: 0.88,
        metalness: 0.1,
      }),
    );
    const skylineSpecs: Array<[number, number, number, number, number]> = [
      [-26, -24, 6.2, 16.5, 5.5],
      [-19, -20, 4.8, 12.5, 4.8],
      [-14.2, -26, 5.4, 15.5, 5.4],
      [-8.5, -19, 4.6, 8.8, 4.2],
      [-3.8, -28, 5.6, 9.6, 5.2],
      [3.9, -26, 5.4, 9.2, 5.2],
      [9.4, -20, 4.8, 9.8, 4.4],
      [15.2, -26, 6.0, 16.5, 5.8],
      [21.5, -21, 5.2, 13.5, 4.8],
      [28, -25, 6.0, 17.5, 5.5],
      [-24, -14, 4.0, 7.6, 4.0],
      [-14.5, -14.5, 4.2, 6.8, 4.2],
      [14.2, -14.5, 4.4, 7.4, 4.2],
      [23.5, -15, 4.5, 8.2, 4.2],
      [-19, -35, 8.0, 21, 6.5],
      [19, -35, 7.8, 20, 6.5],
    ];
    for (const [bx, bz, bw, bh, bd] of skylineSpecs) {
      const geo = track(new THREE.BoxGeometry(bw, bh, bd));
      const mesh = new THREE.Mesh(geo, buildingBodyMat);
      mesh.position.set(bx, bh * 0.5 - 4.0, bz);
      cityGroup.add(mesh);

      const capGeo = track(new THREE.BoxGeometry(bw + 0.25, 0.35, bd + 0.25));
      const cap = new THREE.Mesh(capGeo, buildingDarkMat);
      cap.position.set(bx, bh - 4.0 + 0.15, bz);
      cityGroup.add(cap);
    }

    const wtGroup = new THREE.Group();
    const wtTank = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.95, 0.95, 1.85, 12)),
      buildingDarkMat,
    );
    wtTank.position.y = 2.0;
    const wtRoof = new THREE.Mesh(
      track(new THREE.ConeGeometry(1.08, 0.72, 12)),
      buildingDarkMat,
    );
    wtRoof.position.y = 3.28;
    const wtLegGeo = track(new THREE.BoxGeometry(0.12, 1.25, 0.12));
    for (const [lx, lz] of [
      [-0.55, -0.55],
      [0.55, -0.55],
      [-0.55, 0.55],
      [0.55, 0.55],
    ]) {
      const leg = new THREE.Mesh(wtLegGeo, buildingDarkMat);
      leg.position.set(lx, 0.62, lz);
      wtGroup.add(leg);
    }
    wtGroup.add(wtTank, wtRoof);
    wtGroup.position.set(-8.2, 4.95, -19);
    cityGroup.add(wtGroup);

    const trunkMat = track(
      new THREE.MeshStandardMaterial({ color: 0x2a201c, roughness: 0.92, metalness: 0 }),
    );
    const treeMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x293b2f,
        roughness: 0.88,
        metalness: 0,
        flatShading: true,
      }),
    );
    const trunkGeo = track(new THREE.CylinderGeometry(0.14, 0.2, 2.2, 7));
    const canopyGeo = track(new THREE.IcosahedronGeometry(0.88, 0));
    const treeCanopies: Array<{ mesh: THREE.Object3D; phase: number; baseScale: number }> = [];
    for (const [tx, ty, tz, ts] of [
      [-11.2, 0, -10.8, 1.05],
      [-11.8, 0, -6.2, 0.88],
      [11.2, 0, -10.6, 1.08],
      [11.7, 0, -5.9, 0.86],
    ]) {
      const treeGrp = new THREE.Group();
      treeGrp.position.set(tx, ty, tz);
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.1;
      treeGrp.add(trunk);

      const crown = new THREE.Group();
      crown.position.y = 2.45;
      for (const [cx, cy, cz, cs] of [
        [0, 0.35, 0, 1.05],
        [-0.55, -0.1, 0.28, 0.78],
        [0.52, -0.05, -0.24, 0.82],
        [0.1, 0.05, 0.52, 0.72],
      ]) {
        const lobe = new THREE.Mesh(canopyGeo, treeMat);
        lobe.position.set(cx, cy, cz);
        lobe.scale.setScalar(cs);
        lobe.rotation.set(cx * 0.7, cz * 1.1, cy * 0.5);
        crown.add(lobe);
      }
      crown.scale.setScalar(ts);
      treeGrp.add(crown);
      cityGroup.add(treeGrp);
      treeCanopies.push({ mesh: crown, phase: tx * 0.7 + tz * 0.4, baseScale: ts });
    }
    scene.add(cityGroup);

    // 10b. Night Park Floodlight Masts, SpotLights & Volumetric Cones
    const nightParkGroup = new THREE.Group();
    const floodPoleGeo = track(new THREE.CylinderGeometry(0.08, 0.12, 7.6, 10));
    const floodHeadGeo = track(new THREE.BoxGeometry(0.68, 0.28, 0.36));
    const floodLensGeo = track(new THREE.PlaneGeometry(0.58, 0.22));
    const floodConeGeo = track(new THREE.ConeGeometry(3.4, 8.2, 18, 1, true));
    const floodLensMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        emissive: 0xbae6fd,
        emissiveIntensity: 3.2,
        roughness: 0.15,
      }),
    );
    const floodConeMat = track(
      new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.075,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const nightSpotLights: THREE.SpotLight[] = [];
    for (const [fx, fz, tx, tz] of [
      [-8.6, -8.5, -1.6, -3.2],
      [8.6, -8.5, 1.6, -3.2],
      [-8.6, 7.2, -1.6, 0.8],
      [8.6, 7.2, 1.6, 0.8],
    ]) {
      const mast = new THREE.Group();
      mast.position.set(fx, 0, fz);
      const pole = new THREE.Mesh(floodPoleGeo, poleMat);
      pole.position.y = 3.8;
      mast.add(pole);

      const headGroup = new THREE.Group();
      headGroup.position.set(0, 7.55, 0);
      headGroup.lookAt(tx, 0, tz);
      const headBox = new THREE.Mesh(floodHeadGeo, poleMat);
      const headLens = new THREE.Mesh(floodLensGeo, floodLensMat);
      headLens.position.z = 0.19;
      headGroup.add(headBox, headLens);

      const cone = new THREE.Mesh(floodConeGeo, floodConeMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.z = 4.25;
      headGroup.add(cone);
      mast.add(headGroup);
      nightParkGroup.add(mast);

      const spot = new THREE.SpotLight(0xcfe9ff, 0, 26, Math.PI * 0.29, 0.55, 1.25);
      spot.position.set(fx, 7.4, fz);
      spot.target.position.set(tx, 0, tz);
      nightParkGroup.add(spot, spot.target);
      nightSpotLights.push(spot);
    }
    nightParkGroup.visible = false;
    scene.add(nightParkGroup);

    // 10c. Beach Court Scenery (Ocean, Shore, Palm Trees & Surfboards)
    const beachGroup = new THREE.Group();
    const oceanGeo = track(new THREE.PlaneGeometry(130, 56, 24, 12));
    const oceanMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0x0ea5e9,
        emissive: 0x0369a1,
        emissiveIntensity: 0.22,
        roughness: 0.18,
        metalness: 0.08,
        clearcoat: 0.9,
        clearcoatRoughness: 0.14,
      }),
    );
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.rotation.x = -Math.PI / 2;
    oceanMesh.position.set(0, -0.22, -37.5);
    beachGroup.add(oceanMesh);

    const foamMat = track(
      new THREE.MeshBasicMaterial({ color: 0xe0f7fa, transparent: true, opacity: 0.55 }),
    );
    const foamStrip = new THREE.Mesh(track(new THREE.PlaneGeometry(130, 1.1)), foamMat);
    foamStrip.rotation.x = -Math.PI / 2;
    foamStrip.position.set(0, -0.19, -9.8);
    beachGroup.add(foamStrip);

    const palmTrunkMat = track(
      new THREE.MeshStandardMaterial({ color: 0x7c5c3e, roughness: 0.9, metalness: 0 }),
    );
    const palmLeafMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x16a34a,
        roughness: 0.72,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
    );
    const palmSegGeo = track(new THREE.CylinderGeometry(0.14, 0.19, 1.2, 8));
    const palmLeafGeo = track(new THREE.ConeGeometry(0.42, 2.35, 5));
    palmLeafGeo.scale(1, 1, 0.18);
    palmLeafGeo.translate(0, 1.15, 0);
    const palmCrowns: Array<{ mesh: THREE.Object3D; phase: number }> = [];
    for (const [px, pz, leanDir, hScale] of [
      [-11.2, -9.8, 1, 1.08],
      [-12.6, -3.5, 0.8, 0.94],
      [11.0, -10.2, -1, 1.12],
      [12.4, -4.0, -0.8, 0.96],
      [-10.8, 4.6, 0.7, 0.9],
      [11.4, 4.2, -0.7, 0.92],
    ]) {
      const palm = new THREE.Group();
      palm.position.set(px, -0.15, pz);
      let curY = 0;
      let curX = 0;
      for (let s = 0; s < 5; s++) {
        const seg = new THREE.Mesh(palmSegGeo, palmTrunkMat);
        seg.position.set(curX, curY + 0.55 * hScale, 0);
        seg.scale.setScalar(hScale * (1 - s * 0.07));
        seg.rotation.z = -leanDir * (0.06 + s * 0.045);
        palm.add(seg);
        curX += leanDir * (0.08 + s * 0.055) * hScale;
        curY += 1.06 * hScale;
      }
      const crown = new THREE.Group();
      crown.position.set(curX, curY, 0);
      for (let f = 0; f < 7; f++) {
        const leaf = new THREE.Mesh(palmLeafGeo, palmLeafMat);
        leaf.rotation.y = (f / 7) * Math.PI * 2;
        leaf.rotation.x = 1.05 + (f % 2) * 0.24;
        crown.add(leaf);
      }
      palm.add(crown);
      beachGroup.add(palm);
      palmCrowns.push({ mesh: crown, phase: px * 0.4 + pz * 0.3 });
    }

    const surfGeo = track(new THREE.CapsuleGeometry(0.24, 1.35, 6, 12));
    surfGeo.scale(1.1, 1, 0.22);
    for (const [sx, sz, col, ry] of [
      [8.55, -7.2, 0xf43f5e, -0.35],
      [8.85, -6.5, 0xfacc15, -0.55],
    ] as Array<[number, number, number, number]>) {
      const surfMat = track(
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.28, metalness: 0.08 }),
      );
      const board = new THREE.Mesh(surfGeo, surfMat);
      board.position.set(sx, 0.82, sz);
      board.rotation.set(-0.22, ry, 0.14);
      beachGroup.add(board);
    }
    beachGroup.visible = false;
    scene.add(beachGroup);

    // 10d. Indoor Streetball Hall Scenery (Walls, Ceiling, Steel Trusses, Pendant Lamps)
    const indoorGroup = new THREE.Group();
    const hallWallMat = track(
      new THREE.MeshStandardMaterial({ color: 0x222531, roughness: 0.88, metalness: 0.06 }),
    );
    const hallTrimMat = track(
      new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.65, metalness: 0.45 }),
    );
    const hallPaddingMat = track(
      new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.72, metalness: 0.05 }),
    );
    const backWall = new THREE.Mesh(track(new THREE.BoxGeometry(22, 9.6, 0.4)), hallWallMat);
    backWall.position.set(0, 4.6, -10.2);
    const leftWall = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 9.6, 24)), hallWallMat);
    leftWall.position.set(-10.8, 4.6, 1.5);
    const rightWall = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 9.6, 24)), hallWallMat);
    rightWall.position.set(10.8, 4.6, 1.5);
    const ceilingMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(22, 24)), hallWallMat);
    ceilingMesh.rotation.x = Math.PI / 2;
    ceilingMesh.position.set(0, 9.2, 1.5);
    const wallPadBack = new THREE.Mesh(track(new THREE.BoxGeometry(14, 2.2, 0.16)), hallPaddingMat);
    wallPadBack.position.set(0, 1.1, -9.94);
    indoorGroup.add(backWall, leftWall, rightWall, ceilingMesh, wallPadBack);

    const trussBeamGeo = track(new THREE.BoxGeometry(21.2, 0.36, 0.28));
    for (const tz of [-7.5, -3.0, 1.5, 6.0]) {
      const truss = new THREE.Mesh(trussBeamGeo, hallTrimMat);
      truss.position.set(0, 8.6, tz);
      indoorGroup.add(truss);
    }

    const pendantShadeGeo = track(new THREE.ConeGeometry(0.62, 0.45, 16, 1, true));
    const pendantCordGeo = track(new THREE.CylinderGeometry(0.02, 0.02, 1.4, 6));
    const pendantBulbGeo = track(new THREE.SphereGeometry(0.18, 12, 8));
    const pendantBulbMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xfff3d1,
        emissive: 0xffc864,
        emissiveIntensity: 3.4,
        roughness: 0.15,
      }),
    );
    const indoorSpotLights: THREE.SpotLight[] = [];
    for (const [lx, lz] of [
      [-3.4, -4.2],
      [3.4, -4.2],
      [-3.4, 1.2],
      [3.4, 1.2],
    ]) {
      const cord = new THREE.Mesh(pendantCordGeo, hallTrimMat);
      cord.position.set(lx, 7.9, lz);
      const shade = new THREE.Mesh(pendantShadeGeo, hallTrimMat);
      shade.position.set(lx, 7.1, lz);
      const pBulb = new THREE.Mesh(pendantBulbGeo, pendantBulbMat);
      pBulb.position.set(lx, 6.96, lz);
      indoorGroup.add(cord, shade, pBulb);

      const spot = new THREE.SpotLight(0xffe1ad, 0, 19, Math.PI * 0.34, 0.65, 1.2);
      spot.position.set(lx, 6.9, lz);
      spot.target.position.set(lx * 0.75, 0, lz);
      indoorGroup.add(spot, spot.target);
      indoorSpotLights.push(spot);
    }
    indoorGroup.visible = false;
    scene.add(indoorGroup);

    // 11. Hero Basketball Hoop Assembly (PBR Metal Wear + Contact AO + Tempered Glass)
    const hoopGroup = new THREE.Group();
    const hoopSteelMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x222733,
        normalMap: pbr.metalNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: pbr.metalRoughness,
        roughness: 1.0,
        metalness: 0.84,
      }),
    );
    const padMat = track(
      new THREE.MeshStandardMaterial({ color: 0x1b1e26, roughness: 0.78, metalness: 0.06 }),
    );
    const padAccentMat = track(
      new THREE.MeshStandardMaterial({ color: 0xeb5a28, roughness: 0.65, metalness: 0.08 }),
    );
    const alumFrameMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        normalMap: pbr.metalNormal,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughnessMap: pbr.metalRoughness,
        roughness: 0.72,
        metalness: 0.88,
      }),
    );

    const hoopBaseAo = new THREE.Mesh(track(new THREE.PlaneGeometry(0.95, 0.95)), propAoMat);
    hoopBaseAo.rotation.x = -Math.PI / 2;
    hoopBaseAo.position.set(0, 0.013, -6.32);
    hoopGroup.add(hoopBaseAo);

    const basePlate = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.56, 0.05, 0.56)),
      hoopSteelMat,
    );
    basePlate.position.set(0, 0.025, -6.32);
    basePlate.castShadow = true;
    hoopGroup.add(basePlate);

    const boltGeo = track(new THREE.CylinderGeometry(0.022, 0.022, 0.06, 8));
    for (const [bx, bz] of [
      [-0.2, -6.52],
      [0.2, -6.52],
      [-0.2, -6.12],
      [0.2, -6.12],
    ]) {
      const bolt = new THREE.Mesh(boltGeo, alumFrameMat);
      bolt.position.set(bx, 0.05, bz);
      hoopGroup.add(bolt);
    }

    const mainPost = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.18, 3.65, 0.18)),
      hoopSteelMat,
    );
    mainPost.position.set(0, 1.825, -6.32);
    mainPost.castShadow = true;
    hoopGroup.add(mainPost);

    const polePad = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.25, 1.75, 0.25)),
      padMat,
    );
    polePad.position.set(0, 1.0, -6.32);
    polePad.castShadow = true;
    hoopGroup.add(polePad);

    const polePadStripe = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.26, 0.22, 0.26)),
      padAccentMat,
    );
    polePadStripe.position.set(0, 1.72, -6.32);
    hoopGroup.add(polePadStripe);

    const boomArm = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.16, 0.16, 0.72)),
      hoopSteelMat,
    );
    boomArm.position.set(0, 3.45, -6.02);
    boomArm.castShadow = true;
    hoopGroup.add(boomArm);

    const brace = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.11, 0.11, 0.85)),
      hoopSteelMat,
    );
    brace.position.set(0, 3.08, -6.04);
    brace.rotation.x = -0.68;
    brace.castShadow = true;
    hoopGroup.add(brace);

    const bbGlassGeo = track(new THREE.BoxGeometry(1.84, 1.08, 0.044));
    const bbGlassMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: pbr.backboardAlbedo,
        normalMap: pbr.backboardNormal,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughnessMap: pbr.backboardRoughness,
        roughness: 1.0,
        transparent: true,
        opacity: isSoftwareGl ? 0.68 : 0.92,
        transmission: isSoftwareGl ? 0 : 0.34,
        metalness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.07,
        ior: 1.5,
        reflectivity: 0.92,
        envMapIntensity: 1.35,
        depthWrite: false,
      }),
    );
    const backboardMesh = new THREE.Mesh(bbGlassGeo, bbGlassMat);
    backboardMesh.position.set(0, 3.42, COURT_CONSTANTS.BACKBOARD_Z);
    backboardMesh.renderOrder = 2;
    hoopGroup.add(backboardMesh);

    const frameHGeo = track(new THREE.BoxGeometry(1.9, 0.042, 0.056));
    const frameVGeo = track(new THREE.BoxGeometry(0.042, 1.12, 0.056));

    const frameTop = new THREE.Mesh(frameHGeo, alumFrameMat);
    frameTop.position.set(0, 3.96, COURT_CONSTANTS.BACKBOARD_Z);
    frameTop.castShadow = true;

    const frameBot = new THREE.Mesh(frameHGeo, alumFrameMat);
    frameBot.position.set(0, 2.88, COURT_CONSTANTS.BACKBOARD_Z);

    const frameL = new THREE.Mesh(frameVGeo, alumFrameMat);
    frameL.position.set(-0.92, 3.42, COURT_CONSTANTS.BACKBOARD_Z);
    frameL.castShadow = true;

    const frameR = new THREE.Mesh(frameVGeo, alumFrameMat);
    frameR.position.set(0.92, 3.42, COURT_CONSTANTS.BACKBOARD_Z);
    frameR.castShadow = true;

    const bbPadBottom = new THREE.Mesh(
      track(new THREE.BoxGeometry(1.92, 0.075, 0.075)),
      padMat,
    );
    bbPadBottom.position.set(0, 2.84, COURT_CONSTANTS.BACKBOARD_Z);
    bbPadBottom.castShadow = true;

    hoopGroup.add(frameTop, frameBot, frameL, frameR, bbPadBottom);

    const targetMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xf23818,
        emissive: 0xe62e10,
        emissiveIntensity: 0.25,
        roughness: 0.38,
        metalness: 0.08,
      }),
    );
    const sqZ = COURT_CONSTANTS.BACKBOARD_Z + 0.028;
    const sqTop = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.038, 0.008)), targetMat);
    sqTop.position.set(0, 3.52, sqZ);
    const sqBot = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.038, 0.008)), targetMat);
    sqBot.position.set(0, 3.06, sqZ);
    const sqL = new THREE.Mesh(track(new THREE.BoxGeometry(0.038, 0.498, 0.008)), targetMat);
    sqL.position.set(-0.292, 3.29, sqZ);
    const sqR = new THREE.Mesh(track(new THREE.BoxGeometry(0.038, 0.498, 0.008)), targetMat);
    sqR.position.set(0.292, 3.29, sqZ);
    sqTop.renderOrder = 3;
    sqBot.renderOrder = 3;
    sqL.renderOrder = 3;
    sqR.renderOrder = 3;
    hoopGroup.add(sqTop, sqBot, sqL, sqR);

    const rimPivot = new THREE.Group();
    rimPivot.position.set(0, COURT_CONSTANTS.RIM_Y, -5.64);
    hoopGroup.add(rimPivot);

    const rimMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xff4b1f,
        normalMap: pbr.metalNormal,
        normalScale: new THREE.Vector2(0.38, 0.38),
        roughnessMap: pbr.metalRoughness,
        roughness: 0.72,
        metalness: 0.58,
        emissive: new THREE.Color(0xff5214),
        emissiveIntensity: 0.04,
      }),
    );

    const rimMountPlate = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.18, 0.14, 0.04)),
      rimMat,
    );
    rimMountPlate.position.set(0, -0.02, 0.01);

    const rimNeck = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.06, 0.032, 0.155)),
      rimMat,
    );
    rimNeck.position.set(0, 0, 0.085);

    const springCapGeo = track(new THREE.CylinderGeometry(0.024, 0.024, 0.07, 10));
    for (const sx of [-0.048, 0.048]) {
      const cap = new THREE.Mesh(springCapGeo, hoopSteelMat);
      cap.position.set(sx, -0.035, 0.045);
      rimPivot.add(cap);
    }

    const rimTorus = new THREE.Mesh(
      track(
        new THREE.TorusGeometry(
          COURT_CONSTANTS.RIM_RING_RADIUS,
          COURT_CONSTANTS.RIM_TUBE_RADIUS,
          14,
          40,
        ),
      ),
      rimMat,
    );
    rimTorus.rotation.x = Math.PI / 2;
    rimTorus.position.set(0, 0, COURT_CONSTANTS.RIM_Z - -5.64);
    rimTorus.castShadow = true;

    rimPivot.add(rimMountPlate, rimNeck, rimTorus);
    scene.add(hoopGroup);

    // 12. Deformable 3D Spring-Mass Nylon Net
    const NET_COLS = 12;
    const NET_RINGS = 5;
    const netNodes: NetNode[] = [];
    const netConstraints: NetConstraint[] = [];
    const netLocalCenterZ = COURT_CONSTANTS.RIM_Z;

    for (let r = 0; r < NET_RINGS; r++) {
      const t = r / (NET_RINGS - 1);
      const radius = 0.232 * (1 - t) + 0.146 * t;
      const y = COURT_CONSTANTS.RIM_Y - 0.015 - t * 0.44;
      for (let c = 0; c < NET_COLS; c++) {
        const angle = ((c + (r % 2) * 0.5) / NET_COLS) * Math.PI * 2;
        const px = COURT_CONSTANTS.RIM_X + Math.cos(angle) * radius;
        const pz = netLocalCenterZ + Math.sin(angle) * radius;
        const pos = new THREE.Vector3(px, y, pz);
        netNodes.push({
          pos: pos.clone(),
          prev: pos.clone(),
          rest: pos.clone(),
          pinned: r === 0,
        });
      }
    }

    const addConstraint = (a: number, b: number, stiffness: number) => {
      const restLen = netNodes[a].rest.distanceTo(netNodes[b].rest);
      netConstraints.push({ a, b, restLen, stiffness });
    };

    const cordPairs: Array<[number, number]> = [];
    for (let r = 0; r < NET_RINGS; r++) {
      for (let c = 0; c < NET_COLS; c++) {
        const idx = r * NET_COLS + c;
        const nextCol = r * NET_COLS + ((c + 1) % NET_COLS);
        addConstraint(idx, nextCol, r === 0 ? 1.0 : 0.45);
        if (r < NET_RINGS - 1) {
          const evenRow = r % 2 === 0;
          const lowerA = (r + 1) * NET_COLS + c;
          const lowerB =
            (r + 1) * NET_COLS + ((evenRow ? c - 1 + NET_COLS : c + 1) % NET_COLS);
          addConstraint(idx, lowerA, 0.88);
          addConstraint(idx, lowerB, 0.88);
          cordPairs.push([idx, lowerA], [idx, lowerB]);
        }
      }
    }

    const vertsPerCord = 12;
    const netPositions = new Float32Array(cordPairs.length * vertsPerCord * 3);
    const netNormals = new Float32Array(cordPairs.length * vertsPerCord * 3);
    const netUvs = new Float32Array(cordPairs.length * vertsPerCord * 2);
    for (let i = 0; i < cordPairs.length; i++) {
      let uPtr = i * vertsPerCord * 2;
      let nPtr = i * vertsPerCord * 3;
      for (let v = 0; v < 6; v++) {
        netNormals[nPtr++] = 0; netNormals[nPtr++] = 0.25; netNormals[nPtr++] = 0.96;
      }
      for (let v = 0; v < 6; v++) {
        netNormals[nPtr++] = 0.96; netNormals[nPtr++] = 0.25; netNormals[nPtr++] = 0;
      }
      for (let strip = 0; strip < 2; strip++) {
        netUvs[uPtr++] = 0; netUvs[uPtr++] = 0;
        netUvs[uPtr++] = 1; netUvs[uPtr++] = 0;
        netUvs[uPtr++] = 0; netUvs[uPtr++] = 2;
        netUvs[uPtr++] = 0; netUvs[uPtr++] = 2;
        netUvs[uPtr++] = 1; netUvs[uPtr++] = 0;
        netUvs[uPtr++] = 1; netUvs[uPtr++] = 2;
      }
    }
    const netGeo = track(new THREE.BufferGeometry());
    const netPosAttr = new THREE.BufferAttribute(netPositions, 3);
    netPosAttr.setUsage(THREE.DynamicDrawUsage);
    netGeo.setAttribute('position', netPosAttr);
    netGeo.setAttribute('normal', new THREE.BufferAttribute(netNormals, 3));
    netGeo.setAttribute('uv', new THREE.BufferAttribute(netUvs, 2));

    const netMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xf7f3ea,
        map: pbr.netAlbedo,
        normalMap: pbr.netNormal,
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughness: 0.78,
        metalness: 0.02,
        emissive: 0x302216,
        emissiveIntensity: 0.16,
        side: THREE.DoubleSide,
      }),
    );
    const netMesh = new THREE.Mesh(netGeo, netMat);
    netMesh.frustumCulled = false;
    scene.add(netMesh);

    const updateNetGeometry = () => {
      const halfW = 0.0056;
      let ptr = 0;
      for (let i = 0; i < cordPairs.length; i++) {
        const [ia, ib] = cordPairs[i];
        const a = netNodes[ia].pos;
        const b = netNodes[ib].pos;

        _vec3A.subVectors(b, a);
        const len = _vec3A.length() || 0.001;
        _vec3A.divideScalar(len);

        _vec3B.set(-_vec3A.z, 0, _vec3A.x);
        if (_vec3B.lengthSq() < 1e-4) _vec3B.set(1, 0, 0);
        _vec3B.normalize().multiplyScalar(halfW);

        _vec3C.crossVectors(_vec3A, _vec3B).normalize().multiplyScalar(halfW);

        const ax1 = a.x + _vec3B.x, ay1 = a.y + _vec3B.y, az1 = a.z + _vec3B.z;
        const ax2 = a.x - _vec3B.x, ay2 = a.y - _vec3B.y, az2 = a.z - _vec3B.z;
        const bx1 = b.x + _vec3B.x, by1 = b.y + _vec3B.y, bz1 = b.z + _vec3B.z;
        const bx2 = b.x - _vec3B.x, by2 = b.y - _vec3B.y, bz2 = b.z - _vec3B.z;

        netPositions[ptr++] = ax1; netPositions[ptr++] = ay1; netPositions[ptr++] = az1;
        netPositions[ptr++] = ax2; netPositions[ptr++] = ay2; netPositions[ptr++] = az2;
        netPositions[ptr++] = bx1; netPositions[ptr++] = by1; netPositions[ptr++] = bz1;

        netPositions[ptr++] = bx1; netPositions[ptr++] = by1; netPositions[ptr++] = bz1;
        netPositions[ptr++] = ax2; netPositions[ptr++] = ay2; netPositions[ptr++] = az2;
        netPositions[ptr++] = bx2; netPositions[ptr++] = by2; netPositions[ptr++] = bz2;

        const cx1 = a.x + _vec3C.x, cy1 = a.y + _vec3C.y, cz1 = a.z + _vec3C.z;
        const cx2 = a.x - _vec3C.x, cy2 = a.y - _vec3C.y, cz2 = a.z - _vec3C.z;
        const dx1 = b.x + _vec3C.x, dy1 = b.y + _vec3C.y, dz1 = b.z + _vec3C.z;
        const dx2 = b.x - _vec3C.x, dy2 = b.y - _vec3C.y, dz2 = b.z - _vec3C.z;

        netPositions[ptr++] = cx1; netPositions[ptr++] = cy1; netPositions[ptr++] = cz1;
        netPositions[ptr++] = cx2; netPositions[ptr++] = cy2; netPositions[ptr++] = cz2;
        netPositions[ptr++] = dx1; netPositions[ptr++] = dy1; netPositions[ptr++] = dz1;

        netPositions[ptr++] = dx1; netPositions[ptr++] = dy1; netPositions[ptr++] = dz1;
        netPositions[ptr++] = cx2; netPositions[ptr++] = cy2; netPositions[ptr++] = cz2;
        netPositions[ptr++] = dx2; netPositions[ptr++] = dy2; netPositions[ptr++] = dz2;
      }
      netPosAttr.needsUpdate = true;
    };
    updateNetGeometry();

    // 13. Basketball PBR Mesh + Contact Shadow + Airborne Ribbon Trail
    const ballGeo = track(new THREE.SphereGeometry(COURT_CONSTANTS.BALL_RADIUS, 32, 24));
    const ballMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: pbr.ballAlbedo,
        normalMap: pbr.ballNormal,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: pbr.ballRoughness,
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 0.92,
      }),
    );
    const ballMesh = new THREE.Mesh(ballGeo, ballMat);
    ballMesh.castShadow = true;
    scene.add(ballMesh);

    const ballShadowGeo = track(new THREE.CircleGeometry(0.18, 24));
    const ballShadowMat = track(
      new THREE.MeshBasicMaterial({
        color: 0x090b12,
        map: glowTex,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
      }),
    );
    const ballShadow = new THREE.Mesh(ballShadowGeo, ballShadowMat);
    ballShadow.rotation.x = -Math.PI / 2;
    ballShadow.position.y = 0.016;
    scene.add(ballShadow);

    // Airborne Ball Ribbon Trail (triangle strip, zero per-frame allocations)
    const TRAIL_LEN = 16;
    const trailHistory: THREE.Vector3[] = Array.from({ length: TRAIL_LEN }, () => new THREE.Vector3());
    let trailActiveCount = 0;
    const trailVerts = new Float32Array(TRAIL_LEN * 2 * 3);
    const trailUvs = new Float32Array(TRAIL_LEN * 2 * 2);
    const trailIndices: number[] = [];
    for (let i = 0; i < TRAIL_LEN; i++) {
      const u = i / (TRAIL_LEN - 1);
      trailUvs[i * 4] = u;
      trailUvs[i * 4 + 1] = 0;
      trailUvs[i * 4 + 2] = u;
      trailUvs[i * 4 + 3] = 1;
      if (i < TRAIL_LEN - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        trailIndices.push(a, b, c, b, d, c);
      }
    }
    const trailGeo = track(new THREE.BufferGeometry());
    const trailPosAttr = new THREE.BufferAttribute(trailVerts, 3);
    trailPosAttr.setUsage(THREE.DynamicDrawUsage);
    trailGeo.setAttribute('position', trailPosAttr);
    trailGeo.setAttribute('uv', new THREE.BufferAttribute(trailUvs, 2));
    trailGeo.setIndex(trailIndices);
    const trailMat = track(
      new THREE.MeshBasicMaterial({
        map: pbr.trailRibbon,
        color: new THREE.Color(1.4, 0.85, 0.35),
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.frustumCulled = false;
    trailMesh.visible = false;
    scene.add(trailMesh);

    // Dunk landing shockwave ring
    const shockwaveGeo = track(new THREE.RingGeometry(0.18, 0.36, 36));
    const shockwaveMat = track(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(1.25, 0.95, 0.65),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const shockwaveMesh = new THREE.Mesh(shockwaveGeo, shockwaveMat);
    shockwaveMesh.rotation.x = -Math.PI / 2;
    shockwaveMesh.position.y = 0.025;
    shockwaveMesh.visible = false;
    scene.add(shockwaveMesh);
    let shockwaveTimer = 0;

    // 14. Pooled Particle Ring Buffer (dust, swish sparks, В ОГНЕ! / ЛЕГЕНДА fire trail)
    const PARTICLE_CAP = 140;
    const particles: ParticleItem[] = Array.from({ length: PARTICLE_CAP }, () => ({
      active: false,
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 1,
      size: 0.05,
      gravity: 0,
      r: 1,
      g: 0.7,
      b: 0.3,
    }));
    let particleCursor = 0;

    const pGeo = track(new THREE.SphereGeometry(1, 8, 8));
    const pMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    const particleInst = new THREE.InstancedMesh(pGeo, pMat, PARTICLE_CAP);
    particleInst.frustumCulled = false;
    _mat4A.makeScale(0, 0, 0);
    for (let i = 0; i < PARTICLE_CAP; i++) {
      particleInst.setMatrixAt(i, _mat4A);
      particleInst.setColorAt(i, _colorA.setRGB(1, 0.8, 0.3));
    }
    particleInst.instanceMatrix.needsUpdate = true;
    if (particleInst.instanceColor) particleInst.instanceColor.needsUpdate = true;
    scene.add(particleInst);

    const spawnParticle = (
      x: number,
      y: number,
      z: number,
      vx: number,
      vy: number,
      vz: number,
      size: number,
      maxLife: number,
      gravity: number,
      r: number,
      g: number,
      b: number,
    ) => {
      const p = particles[particleCursor];
      particleCursor = (particleCursor + 1) % PARTICLE_CAP;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = vx;
      p.vy = vy;
      p.vz = vz;
      p.size = size;
      p.life = 0;
      p.maxLife = maxLife;
      p.gravity = gravity;
      p.r = r;
      p.g = g;
      p.b = b;
    };

    const emitFloorDust = (pos: Vec3, speed: number) => {
      const count = Math.min(10, Math.max(4, Math.round(speed * 1.1)));
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
        const spd = 0.6 + Math.random() * 1.1;
        spawnParticle(
          pos.x,
          0.04,
          pos.z,
          Math.cos(ang) * spd,
          0.25 + Math.random() * 0.45,
          Math.sin(ang) * spd,
          0.045 + Math.random() * 0.035,
          0.42 + Math.random() * 0.22,
          0.4,
          0.86,
          0.74,
          0.62,
        );
      }
    };

    const emitSwishSparks = (pos: Vec3, intense: boolean) => {
      const count = intense ? 28 : 14;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const radSpd = 0.9 + Math.random() * 2.2;
        const warmGold = Math.random() > 0.35;
        spawnParticle(
          pos.x + (Math.random() - 0.5) * 0.16,
          pos.y,
          pos.z + (Math.random() - 0.5) * 0.16,
          Math.cos(ang) * radSpd,
          1.2 + Math.random() * 2.5,
          Math.sin(ang) * radSpd,
          0.025 + Math.random() * 0.022,
          0.55 + Math.random() * 0.35,
          4.8,
          1.0,
          warmGold ? 0.78 : 0.42,
          warmGold ? 0.22 : 0.12,
        );
      }
    };

    // 15. Ambient Floating Golden Dust Motes
    const MOTE_COUNT = 80;
    const motePos = new Float32Array(MOTE_COUNT * 3);
    for (let i = 0; i < MOTE_COUNT; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 14;
      motePos[i * 3 + 1] = 0.5 + Math.random() * 4.5;
      motePos[i * 3 + 2] = -7 + Math.random() * 11;
    }
    const moteGeo = track(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = track(
      new THREE.PointsMaterial({
        color: 0xffd28a,
        map: glowTex,
        size: 0.075,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    const motes = new THREE.Points(moteGeo, moteMat);
    scene.add(motes);

    // 15b. Selective Post-Processing Pipeline (EffectComposer + UnrealBloomPass + Vignette + OutputPass)
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(initialW, initialH);

    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initialW, initialH),
      0.38,
      0.32,
      0.94,
    );
    composer.addPass(bloomPass);

    const vignettePass = new ShaderPass(VignetteGradeShader);
    composer.addPass(vignettePass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    // 15c. Court Theme Switcher, Ball Skin Cache & Auto-Quality Tier
    const courtSurfaceCache = new Map<CourtId, THREE.CanvasTexture>();
    const courtSkyCache = new Map<CourtId, THREE.CanvasTexture>();
    const courtPmremCache = new Map<CourtId, THREE.WebGLRenderTarget>();
    const ballSkinCache = new Map<BallSkinId, THREE.CanvasTexture>();

    disposables.push({
      dispose: () => {
        for (const tex of courtSurfaceCache.values()) tex.dispose();
        for (const tex of courtSkyCache.values()) tex.dispose();
        for (const rt of courtPmremCache.values()) rt.dispose();
        for (const tex of ballSkinCache.values()) tex.dispose();
        courtSurfaceCache.clear();
        courtSkyCache.clear();
        courtPmremCache.clear();
        ballSkinCache.clear();
      },
    });

    let appliedCourtId: CourtId = courtIdRef.current;
    const applyCourtTheme = (nextId: CourtId) => {
      const cfg = COURT_CONFIGS[nextId] ?? COURT_CONFIGS.rooftop_sunset;
      appliedCourtId = cfg.id;

      // Fog & Exposure
      scene.fog = new THREE.FogExp2(cfg.sky.fogColor, cfg.sky.fogDensity);
      renderer.toneMappingExposure = cfg.lighting.exposure;

      // Lighting rig
      hemiLight.color.setHex(cfg.lighting.hemiSky);
      hemiLight.groundColor.setHex(cfg.lighting.hemiGround);
      hemiLight.intensity = cfg.lighting.hemiIntensity;
      sunLight.color.setHex(cfg.lighting.keyColor);
      sunLight.intensity = cfg.lighting.keyIntensity;
      sunLight.position.set(cfg.lighting.keyPos[0], cfg.lighting.keyPos[1], cfg.lighting.keyPos[2]);
      rimBackLight.color.setHex(cfg.lighting.rimColor);
      rimBackLight.intensity = cfg.lighting.rimIntensity;
      frontFill.color.setHex(cfg.lighting.fillColor);
      frontFill.intensity = cfg.lighting.fillIntensity;
      lampLightL.color.setHex(cfg.lighting.lampColor);
      lampLightL.intensity = cfg.lighting.lampIntensity;
      lampLightL.distance = cfg.lighting.lampDistance;
      lampLightR.color.setHex(cfg.lighting.lampColor);
      lampLightR.intensity = cfg.lighting.lampIntensity;
      lampLightR.distance = cfg.lighting.lampDistance;

      bloomPass.strength = cfg.lighting.bloomStrength;
      bloomPass.threshold = cfg.lighting.bloomThreshold;

      // Sky dome, sun/moon, clouds & birds
      skyDome.visible = cfg.scenery !== 'indoor';
      if (cfg.id === 'rooftop_sunset') {
        skyMat.map = pbr.sunsetEnv;
        if (sunsetEnvLoaded) {
          let rt = courtPmremCache.get('rooftop_sunset');
          if (!rt) {
            rt = pmremGenerator.fromEquirectangular(pbr.sunsetEnv);
            courtPmremCache.set('rooftop_sunset', rt);
          }
          scene.environment = rt.texture;
        }
      } else {
        let skyTex = courtSkyCache.get(cfg.id);
        if (!skyTex) {
          skyTex = createCourtSkyEquirectTexture(cfg);
          courtSkyCache.set(cfg.id, skyTex);
        }
        skyMat.map = skyTex;
        let rt = courtPmremCache.get(cfg.id);
        if (!rt) {
          rt = pmremGenerator.fromEquirectangular(skyTex);
          courtPmremCache.set(cfg.id, rt);
        }
        scene.environment = rt.texture;
      }
      skyMat.needsUpdate = true;

      const orbVisible = cfg.sky.showSun || cfg.sky.showMoon;
      sunHalo.visible = orbVisible;
      sunCore.visible = orbVisible;
      if (orbVisible) {
        sunHalo.position.set(cfg.sky.sunPos[0], cfg.sky.sunPos[1], cfg.sky.sunPos[2]);
        sunCore.position.set(cfg.sky.sunPos[0], cfg.sky.sunPos[1], cfg.sky.sunPos[2] + 1);
        sunHaloMat.color.set(cfg.sky.sunGlowColor);
        sunHaloMat.opacity = cfg.sky.showMoon ? 0.48 : 0.78;
        sunHalo.scale.setScalar(cfg.sky.showMoon ? 16 : 24);
        sunCoreMat.color.set(cfg.sky.sunColor);
        if (!cfg.sky.showMoon) {
          sunCoreMat.color.multiplyScalar(1.8);
        }
        sunCore.scale.setScalar(cfg.sky.showMoon ? 4.4 : 7.8);
      }

      cloudMat.color.set(cfg.sky.cloudColor);
      cloudMat.opacity = cfg.sky.cloudOpacity;
      for (let i = 0; i < clouds.length; i++) {
        clouds[i].sprite.visible = cfg.sky.cloudOpacity > 0;
      }
      const showBirds = cfg.scenery === 'rooftop' || cfg.scenery === 'beach';
      for (let i = 0; i < birds.length; i++) {
        birds[i].group.visible = showBirds;
      }

      // Court surface & physical reflections
      if (cfg.id === 'rooftop_sunset') {
        courtMat.map = pbr.courtAlbedo;
        courtMat.roughnessMap = pbr.courtRoughness;
        courtMat.normalScale.set(0.85, 0.85);
      } else {
        let surfTex = courtSurfaceCache.get(cfg.id);
        if (!surfTex) {
          surfTex = createCourtSurfaceTexture(cfg, maxAniso);
          courtSurfaceCache.set(cfg.id, surfTex);
        }
        courtMat.map = surfTex;
        courtMat.roughnessMap = null;
        const nScale = cfg.surface.isWoodParquet ? 0.24 : cfg.surface.isWetAsphalt ? 0.42 : 0.72;
        courtMat.normalScale.set(nScale, nScale);
      }
      courtMat.roughness = cfg.surface.roughness;
      courtMat.metalness = cfg.surface.metalness;
      courtMat.envMapIntensity = cfg.surface.envMapIntensity;
      courtMat.clearcoat = cfg.surface.clearcoat;
      courtMat.clearcoatRoughness = cfg.surface.clearcoatRoughness;
      courtMat.needsUpdate = true;

      curbMat.color.setHex(cfg.surface.curbColor);
      roofDeckMat.color.setHex(cfg.surface.deckColor);

      // Palette & Scenery groups
      hoopSteelMat.color.setHex(cfg.palette.hoopSteelColor);
      padMat.color.setHex(cfg.palette.padColor);
      padAccentMat.color.setHex(cfg.palette.padAccentColor);
      fenceGroup.visible = cfg.palette.fenceVisible;
      treeMat.color.setHex(cfg.palette.treeLeafColor);
      trunkMat.color.setHex(cfg.palette.treeTrunkColor);
      moteMat.color.setHex(cfg.palette.moteColor);
      moteMat.opacity = cfg.palette.moteOpacity;

      stringLightsGroup.visible = cfg.scenery === 'rooftop';
      cityGroup.visible = cfg.scenery === 'rooftop' || cfg.scenery === 'night_park';
      wtGroup.visible = cfg.scenery === 'rooftop';
      buildingBodyMat.emissiveIntensity = cfg.scenery === 'night_park' ? 1.35 : 0.85;

      nightParkGroup.visible = cfg.scenery === 'night_park';
      for (let i = 0; i < nightSpotLights.length; i++) {
        nightSpotLights[i].intensity =
          cfg.scenery === 'night_park' ? cfg.lighting.spotlightIntensity : 0;
      }

      beachGroup.visible = cfg.scenery === 'beach';
      indoorGroup.visible = cfg.scenery === 'indoor';
      for (let i = 0; i < indoorSpotLights.length; i++) {
        indoorSpotLights[i].intensity =
          cfg.scenery === 'indoor' ? cfg.lighting.spotlightIntensity : 0;
      }
    };

    const applyBallSkin = (skinId: BallSkinId) => {
      const meta = BALL_SKINS[skinId] ?? BALL_SKINS.classic;
      if (skinId === 'classic') {
        ballMat.map = pbr.ballAlbedo;
      } else {
        let tex = ballSkinCache.get(skinId);
        if (!tex) {
          tex = createBallSkinTexture(skinId, maxAniso);
          ballSkinCache.set(skinId, tex);
        }
        ballMat.map = tex;
      }
      ballMat.metalness = meta.metalness;
      ballMat.roughness = meta.roughness;
      ballMat.envMapIntensity = meta.envMapIntensity;
      ballMat.needsUpdate = true;
    };

    applyCourtTheme(appliedCourtId);
    applyBallSkin(appliedCustomization.ballSkinId);

    let appliedQuality: GraphicsQuality = graphicsQualityRef.current;
    let autoQualityTier = 0;
    let fpsSampleSec = 0;
    let fpsFrameCount = 0;
    let autoDowngradeReported = false;

    const isPostProcessingActive = () =>
      !isSoftwareGl &&
      (graphicsQualityRef.current === 'high' ||
        (graphicsQualityRef.current === 'auto' && autoQualityTier < 2));

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 16. Game Loop & Possession State
    let ball = createBallState(START_PLAYER_POS);
    let hasBall = true;
    let ballHolder: 'player' | 'cpu' | 'none' = 'player';
    let ballPhase: 'in_hand' | 'jumping' | 'flying' = 'in_hand';
    let ballReturning = false;
    let ballReturnTimer = 0;
    const ballReturnStart: Vec3 = { ...START_PLAYER_POS };

    let reboundCooldown = 0;
    let missNotifiedThisShot = false;
    let shotHadStyleBonus = false;
    let shotReleaseZone: 2 | 3 = 2;
    let shotShooter: PossessionOwner = 'player';
    let shotSeqId = 0;
    let ballBlockedThisShot = false;

    // 1v1 & Defender State
    let matchState: Match1v1State = createMatch1v1State(
      targetPointsRef.current,
      difficultyRef.current,
    );
    let currentContestLevel: ContestLevel = 'open';
    let ankleBreakerBuffTimer = 0;
    let postBasketResetTimer = 0;
    let playerMatchBlocks = 0;
    let playerMatchSteals = 0;
    let playerMatchAnkleBreakers = 0;
    let hasShownDefenseHint = false;
    let pendingCpuShotEval: ShotMeterEval | null = null;
    let lastSyncedMatchKey = '';

    // Shot Meter state
    let shotChargeSec = 0;
    let lastMeterEval: ShotMeterEval | null = null;
    let currentActionKind: ActionButtonKind = 'shoot';
    let currentZonePoints: 2 | 3 = 2;

    // Throttled HUD sync tracking
    let lastHudZone: 2 | 3 = 2;
    let lastHudAction: ActionButtonKind = 'shoot';
    let lastHudHasBall = true;
    let lastHudStyle = false;
    let lastHudStamina = 1;
    let lastHudContest: ContestLevel = 'open';
    let lastHudAnkleBuff = false;
    let staminaSyncTimer = 0;

    // Rim spring physics
    let rimTiltAngle = 0;
    let rimTiltVel = 0;

    // Camera state
    const camPos = camera.position.clone();
    const camLook = new THREE.Vector3(COURT_CONSTANTS.RIM_X, 1.88, COURT_CONSTANTS.RIM_Z);
    let camTrauma = 0;
    let hitStopTimer = 0;
    let fovPulse = 0;
    let sprintFovOffset = 0;
    // Instant Replay Ring Buffer (zero GC)
    const replayBuffer = createReplayBuffer(REPLAY_CAPACITY);
    const scratchRecordFrame = createReplayFrameSlot();
    const scratchSampleFrame = createReplayFrameSlot();
    let capturedClip: CapturedReplayClip | null = null;
    let pendingHighlight: {
      kind: ReplayHighlightKind;
      delayTimer: number;
      focusPos: Vec3;
    } | null = null;
    let replayPlaybackActive = false;
    let replayElapsed = 0;
    let replayEndHoldTimer = 0;
    let prevShotInFlight = false;

    const HIGHLIGHT_PRIORITY: Record<ReplayHighlightKind, number> = {
      three_swish: 1,
      ankle_breaker: 2,
      block: 3,
      dunk: 4,
      game_winner: 5,
    };

    const armHighlight = (kind: ReplayHighlightKind, delaySec: number, focusPos: Vec3) => {
      if (pendingHighlight && HIGHLIGHT_PRIORITY[pendingHighlight.kind] > HIGHLIGHT_PRIORITY[kind]) {
        return;
      }
      pendingHighlight = {
        kind,
        delayTimer: delaySec,
        focusPos: { ...focusPos },
      };
    };

    const projectWorldToScreen = (pos: Vec3): { x: number; y: number } => {
      _vec3A.set(pos.x, pos.y, pos.z).project(camera);
      const w = renderer.domElement.clientWidth || initialW;
      const h = renderer.domElement.clientHeight || initialH;
      return {
        x: (_vec3A.x + 1) * 0.5 * w,
        y: (-_vec3A.y + 1) * 0.5 * h,
      };
    };

    const emitMatchStateIfChanged = (force = false) => {
      if (modeRef.current !== '1v1') return;
      const clockInt = Math.ceil(matchState.shotClock);
      const checkActive = matchState.checkBallTimer > 0;
      const defHint =
        matchState.possession === 'cpu' && !hasShownDefenseHint && matchState.winner === null;
      const key = `${matchState.playerScore}:${matchState.cpuScore}:${clockInt}:${matchState.possession}:${matchState.needsClear}:${checkActive}:${playerMatchBlocks}:${playerMatchSteals}:${playerMatchAnkleBreakers}:${defHint}:${matchState.winner}`;
      if (!force && key === lastSyncedMatchKey) return;
      lastSyncedMatchKey = key;
      onMatchStateSyncRef.current?.({
        playerScore: matchState.playerScore,
        cpuScore: matchState.cpuScore,
        shotClock: clockInt,
        possession: matchState.possession,
        needsClear: matchState.needsClear,
        checkBallActive: checkActive,
        blocks: playerMatchBlocks,
        steals: playerMatchSteals,
        ankleBreakers: playerMatchAnkleBreakers,
        showDefenseHint: defHint,
        winner: matchState.winner,
      });
    };

    const applyCheckBallSetup = () => {
      shotChargeSec = 0;
      lastMeterEval = null;
      inputController.clearAll();
      ballReturning = false;
      ballBlockedThisShot = false;
      pendingCpuShotEval = null;
      ankleBreakerBuffTimer = 0;
      reboundCooldown = 0;
      postBasketResetTimer = 0;

      if (matchState.possession === 'player') {
        movementState.pos = { ...CHECK_BALL_OFFENSE_POS };
        movementState.velX = 0;
        movementState.velZ = 0;
        movementState.speed = 0;
        movementState.isSprinting = false;
        movementState.isHardCut = false;
        movementState.hardCutTimer = 0;
        movementState.moveTier = 'idle';
        playerAnimator.resetAtPosition(CHECK_BALL_OFFENSE_POS, 'IDLE_DRIBBLE');
        movementState.facingYaw = playerAnimator.getSnapshot().facingYaw;

        defenderBrain.pos = { ...CHECK_BALL_DEFENSE_POS };
        defenderBrain.velX = 0;
        defenderBrain.velZ = 0;
        defenderBrain.lateralMomentum = 0;
        defenderBrain.ankleBrokenTimer = 0;
        defenderBrain.pendingJumpKind = 'none';
        defenderBrain.stealCooldownTimer = 1.2;
        opponentAnimator.resetAtPosition(CHECK_BALL_DEFENSE_POS, 'DEF_STANCE');
        const oppYaw = computeFacingYaw(CHECK_BALL_DEFENSE_POS, CHECK_BALL_OFFENSE_POS);
        opponentAnimator.setFacingYawImmediate(oppYaw);
        defenderBrain.facingYaw = oppYaw;

        ball = createBallState(CHECK_BALL_OFFENSE_POS);
        ballHolder = 'player';
        hasBall = true;
        ballPhase = 'in_hand';
      } else {
        defenderBrain.pos = { ...CHECK_BALL_OFFENSE_POS };
        defenderBrain.velX = 0;
        defenderBrain.velZ = 0;
        defenderBrain.lateralMomentum = 0;
        defenderBrain.ankleBrokenTimer = 0;
        defenderBrain.pendingJumpKind = 'none';
        defenderBrain.cpuPhase = 'probe';
        defenderBrain.cpuDecisionTimer = 0.55;
        defenderBrain.cpuFintCooldown = 0.8;
        opponentAnimator.resetAtPosition(CHECK_BALL_OFFENSE_POS, 'IDLE_DRIBBLE');
        defenderBrain.facingYaw = opponentAnimator.getSnapshot().facingYaw;

        movementState.pos = { ...CHECK_BALL_DEFENSE_POS };
        movementState.velX = 0;
        movementState.velZ = 0;
        movementState.speed = 0;
        movementState.isSprinting = false;
        movementState.isHardCut = false;
        movementState.hardCutTimer = 0;
        movementState.moveTier = 'idle';
        playerAnimator.resetAtPosition(CHECK_BALL_DEFENSE_POS, 'DEF_STANCE');
        const plYaw = computeFacingYaw(CHECK_BALL_DEFENSE_POS, CHECK_BALL_OFFENSE_POS);
        playerAnimator.setFacingYawImmediate(plYaw);
        movementState.facingYaw = plYaw;

        ball = createBallState(CHECK_BALL_OFFENSE_POS);
        ballHolder = 'cpu';
        hasBall = false;
        ballPhase = 'in_hand';
      }
      ballMesh.scale.set(1, 1, 1);
      ballMesh.quaternion.identity();
      playerGltfRig?.resetAnimation(playerAnimator.getSnapshot().state);
      opponentGltfRig?.resetAnimation(opponentAnimator.getSnapshot().state);
    };

    const resetMatchState = () => {
      inputController.clearAll();
      inputController.setDefenseMode(false);
      clearReplayBuffer(replayBuffer);
      capturedClip = null;
      pendingHighlight = null;
      replayPlaybackActive = false;
      replayElapsed = 0;
      replayEndHoldTimer = 0;
      prevShotInFlight = false;
      onShotInFlightChangeRef.current?.(false);
      matchState = createMatch1v1State(targetPointsRef.current, difficultyRef.current);
      defenderBrain.difficulty = difficultyRef.current;
      playerMatchBlocks = 0;
      playerMatchSteals = 0;
      playerMatchAnkleBreakers = 0;
      hasShownDefenseHint = false;
      postBasketResetTimer = 0;
      ankleBreakerBuffTimer = 0;
      currentContestLevel = 'open';
      lastSyncedMatchKey = '';

      if (modeRef.current === '1v1') {
        applyCheckBallSetup();
      } else {
        movementState.pos = { ...START_PLAYER_POS };
        movementState.velX = 0;
        movementState.velZ = 0;
        movementState.speed = 0;
        movementState.stamina = 1;
        movementState.staminaExhausted = false;
        movementState.isSprinting = false;
        movementState.isHardCut = false;
        movementState.hardCutTimer = 0;
        movementState.moveTier = 'idle';
        playerAnimator.resetAtPosition(START_PLAYER_POS, 'IDLE_DRIBBLE');
        movementState.facingYaw = playerAnimator.getSnapshot().facingYaw;

        defenderBrain.pos = { ...CHECK_BALL_DEFENSE_POS };
        defenderBrain.velX = 0;
        defenderBrain.velZ = 0;
        defenderBrain.lateralMomentum = 0;
        defenderBrain.ankleBrokenTimer = 0;
        defenderBrain.pendingJumpKind = 'none';
        defenderBrain.stealCooldownTimer = 1.4;
        opponentAnimator.resetAtPosition(CHECK_BALL_DEFENSE_POS, 'DEF_STANCE');
        const oppYaw = computeFacingYaw(CHECK_BALL_DEFENSE_POS, START_PLAYER_POS);
        opponentAnimator.setFacingYawImmediate(oppYaw);
        defenderBrain.facingYaw = oppYaw;

        ball = createBallState(START_PLAYER_POS);
        ballMesh.scale.set(1, 1, 1);
        ballMesh.quaternion.identity();
        ballHolder = 'player';
        hasBall = true;
        ballPhase = 'in_hand';
        ballReturning = false;
        reboundCooldown = 0;
        missNotifiedThisShot = false;
        shotHadStyleBonus = false;
        shotChargeSec = 0;
        lastMeterEval = null;
      }

      movementState.stamina = 1;
      movementState.staminaExhausted = false;
      currentZonePoints = getShotZonePoints(movementState.pos.x, movementState.pos.z);
      currentActionKind = 'shoot';

      onHudSyncRef.current({
        zonePoints: currentZonePoints,
        actionKind: 'shoot',
        hasBall,
        crossoverStyleActive: false,
        stamina: 1,
        contestLevel: 'open',
        ankleBreakerBuff: false,
      });
      emitMatchStateIfChanged(true);
      playerGltfRig?.resetAnimation(playerAnimator.getSnapshot().state);
      opponentGltfRig?.resetAnimation(opponentAnimator.getSnapshot().state);
    };

    // Expose imperative touch bridge for React dual-thumb buttons & left joystick overlay
    if (sceneHandleRef) {
      sceneHandleRef.current = {
        handleTouchButtonDown: (btn, pointerId, actionKindOverride) => {
          courtAudio.unlock();
          if (gameStateRef.current !== 'playing') return;
          inputController.handleTouchButtonDown(
            btn,
            pointerId,
            performance.now(),
            actionKindOverride ?? currentActionKind,
          );
        },
        handleTouchButtonUp: (btn, pointerId) => {
          inputController.handleTouchButtonUp(btn, pointerId, performance.now());
        },
        handleJoystickPointerDown: (pointerId, clientX, clientY, anchorOrigin) => {
          courtAudio.unlock();
          if (gameStateRef.current !== 'playing') return;
          inputController.handleJoystickPointerDown(pointerId, clientX, clientY, anchorOrigin);
        },
        handleJoystickPointerMove: (pointerId, clientX, clientY) => {
          inputController.handleJoystickPointerMove(pointerId, clientX, clientY);
        },
        handleJoystickPointerUp: (pointerId) => {
          inputController.handleJoystickPointerUp(pointerId);
        },
        handlePointerCancel: (pointerId) => {
          inputController.handlePointerCancelOrLeave(pointerId, performance.now());
        },
      };
    }

    // Canvas pointer listeners (left-half floating touch joystick + desktop mouse LMB/RMB)
    const domEl = renderer.domElement;

    const onCanvasPointerDown = (e: PointerEvent) => {
      courtAudio.unlock();
      if (gameStateRef.current !== 'playing') return;

      if (e.pointerType === 'mouse') {
        inputController.handleMouseDown(e.button, performance.now(), currentActionKind);
        return;
      }

      const rect = domEl.getBoundingClientRect();
      if (e.clientX <= rect.left + rect.width * 0.56) {
        const captured = inputController.handleJoystickPointerDown(
          e.pointerId,
          e.clientX,
          e.clientY,
        );
        if (captured) {
          try {
            domEl.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }
      }
    };

    const onCanvasPointerMove = (e: PointerEvent) => {
      if (inputController.getJoystickPointerId() === e.pointerId) {
        inputController.handleJoystickPointerMove(e.pointerId, e.clientX, e.clientY);
      }
    };

    const onCanvasPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        inputController.handleMouseUp(e.button, performance.now());
      }
      inputController.handlePointerCancelOrLeave(e.pointerId, performance.now());
      try {
        if (domEl.hasPointerCapture(e.pointerId)) {
          domEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (replayPlaybackActive && (e.code === 'Space' || e.code === 'Escape')) {
        e.preventDefault();
        pendingReplayCmdRef.current = 'close';
        return;
      }
      if (gameStateRef.current !== 'playing') return;
      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      courtAudio.unlock();
      inputController.handleKeyDown(e.code, e.repeat, performance.now(), currentActionKind);
    };

    const onWindowKeyUp = (e: KeyboardEvent) => {
      inputController.handleKeyUp(e.code, performance.now());
    };

    const onWindowBlur = () => {
      inputController.clearAll();
      shotChargeSec = 0;
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        inputController.clearAll();
        shotChargeSec = 0;
      }
    };

    domEl.addEventListener('pointerdown', onCanvasPointerDown);
    domEl.addEventListener('pointermove', onCanvasPointerMove);
    domEl.addEventListener('pointerup', onCanvasPointerUp);
    domEl.addEventListener('pointercancel', onCanvasPointerUp);
    domEl.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onWindowKeyDown);
    window.addEventListener('keyup', onWindowKeyUp);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // ResizeObserver
    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
      if (isPostProcessingActive()) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // 17. Net & Particle Steppers
    const stepNetPhysics = (dt: number) => {
      const stepDt = Math.min(dt, 0.022);
      const damping = 0.91;
      const pivotWorldY = rimPivot.position.y;
      const pivotWorldZ = rimPivot.position.z;
      const sinT = Math.sin(rimTiltAngle);
      const cosT = Math.cos(rimTiltAngle);

      for (let i = 0; i < netNodes.length; i++) {
        const n = netNodes[i];
        if (n.pinned) {
          const ly = n.rest.y - pivotWorldY;
          const lz = n.rest.z - pivotWorldZ;
          n.pos.set(
            n.rest.x,
            pivotWorldY + ly * cosT - lz * sinT,
            pivotWorldZ + ly * sinT + lz * cosT,
          );
          n.prev.copy(n.pos);
          continue;
        }

        const vx = (n.pos.x - n.prev.x) * damping;
        const vy = (n.pos.y - n.prev.y) * damping;
        const vz = (n.pos.z - n.prev.z) * damping;
        n.prev.copy(n.pos);

        const breeze = Math.sin(elapsedTotal * 1.9 + n.rest.x * 3.1) * 0.25;
        n.pos.x += vx + breeze * stepDt * stepDt;
        n.pos.y += vy - 6.8 * stepDt * stepDt;
        n.pos.z += vz + (n.rest.z - n.pos.z) * 0.02;
        n.pos.x += (n.rest.x - n.pos.x) * 0.02;

        if (ball.active && !ballReturning) {
          const dx = n.pos.x - ball.pos.x;
          const dy = n.pos.y - ball.pos.y;
          const dz = n.pos.z - ball.pos.z;
          const minR = COURT_CONSTANTS.BALL_RADIUS + 0.022;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq < minR * minR && distSq > 1e-8) {
            const dist = Math.sqrt(distSq);
            const push = (minR - dist) * 0.85;
            n.pos.x += (dx / dist) * push + ball.vel.x * stepDt * 0.22;
            n.pos.y += (dy / dist) * push + ball.vel.y * stepDt * 0.14;
            n.pos.z += (dz / dist) * push + ball.vel.z * stepDt * 0.22;
          }
        }
      }

      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < netConstraints.length; i++) {
          const c = netConstraints[i];
          const na = netNodes[c.a];
          const nb = netNodes[c.b];
          _vec3A.subVectors(nb.pos, na.pos);
          const dist = _vec3A.length() || 0.0001;
          const diff = ((dist - c.restLen) / dist) * c.stiffness;
          if (na.pinned && nb.pinned) continue;
          if (na.pinned) {
            nb.pos.addScaledVector(_vec3A, -diff);
          } else if (nb.pinned) {
            na.pos.addScaledVector(_vec3A, diff);
          } else {
            na.pos.addScaledVector(_vec3A, diff * 0.5);
            nb.pos.addScaledVector(_vec3A, -diff * 0.5);
          }
        }
      }

      updateNetGeometry();
    };

    const stepParticles = (dt: number) => {
      let dirty = false;
      for (let i = 0; i < PARTICLE_CAP; i++) {
        const p = particles[i];
        if (!p.active) continue;
        dirty = true;
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          _mat4A.makeScale(0, 0, 0);
          particleInst.setMatrixAt(i, _mat4A);
          continue;
        }
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const lifeT = 1 - p.life / p.maxLife;
        const sc = p.size * (0.35 + 0.65 * lifeT);
        _mat4A.makeTranslation(p.x, p.y, p.z);
        _scaleA.set(sc, sc, sc);
        _mat4A.scale(_scaleA);
        particleInst.setMatrixAt(i, _mat4A);
        _colorA.setRGB(p.r * lifeT, p.g * lifeT, p.b * lifeT);
        particleInst.setColorAt(i, _colorA);
      }
      if (dirty) {
        particleInst.instanceMatrix.needsUpdate = true;
        if (particleInst.instanceColor) particleInst.instanceColor.needsUpdate = true;
      }
    };

    // 18. Main Game & Render Loop
    let fireTrailTimer = 0;
    let elapsedTotal = 0;
    // Note: keep fireTrailTimer/elapsedTotal below if not moved — wait, they were before projectWorldToScreen!
    // Re-checking: fireTrailTimer and elapsedTotal were replaced above, so ensure they exist right here!
    // Wait: let's declare them cleanly above in the replay chunk? No, let's check our previous chunk:
    // In chunk 7 we replaced lines 1915..1925 which REMOVED `let fireTrailTimer = 0; let elapsedTotal = 0;`.
    // Good catch! Let's include `let fireTrailTimer = 0; let elapsedTotal = 0;` right in tick setup OR put them back in chunk 7!
    // Better: put them right before `// 18. Main Game & Render Loop`? No, `stepNetPhysics` (line 2273) reads `elapsedTotal` inside its body (called during tick). Putting `let fireTrailTimer = 0; let elapsedTotal = 0;` right here before `tick` works identically.
    let disposed = false;
    let frameId = 0;
    let prevTime = performance.now();

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const rawDt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      const curState = gameStateRef.current;
      const is1v1 = modeRef.current === '1v1';
      const hasOpponent =
        is1v1 || (modeRef.current === 'arcade' && arcadeWithDefenderRef.current);
      courtAudio.setWindPaused(curState === 'paused');

      // Live Court Switching
      if (courtIdRef.current !== appliedCourtId) {
        applyCourtTheme(courtIdRef.current);
      }

      // Live Customization Updates (Kit, Number, Sneakers, Hair, Headband, Ball Skin)
      const nextCust = customizationRef.current;
      if (
        nextCust.kitId !== appliedCustomization.kitId ||
        nextCust.jerseyNumber !== appliedCustomization.jerseyNumber ||
        nextCust.sneakerStyle !== appliedCustomization.sneakerStyle
      ) {
        const prevKit = activePlayerKit;
        activePlayerKit = buildCustomKitAppearance(nextCust);
        playerRig.applyKitAppearance(activePlayerKit.appearance);
        playerGltfRig?.applyKitColors(
          resolveKitColorsFromAppearance(
            activePlayerKit.appearance,
            nextCust.kitId,
            nextCust.jerseyNumber,
            nextCust.sneakerStyle,
          ),
        );
        prevKit.textures.jersey.dispose();
        prevKit.textures.shorts.dispose();
        prevKit.textures.shoe.dispose();
      }
      if (
        nextCust.hairStyle !== appliedCustomization.hairStyle ||
        nextCust.headbandEnabled !== appliedCustomization.headbandEnabled
      ) {
        playerRig.applyCustomLook({
          hairStyle: nextCust.hairStyle,
          headbandEnabled: nextCust.headbandEnabled,
        });
        playerGltfRig?.applyCustomLook({
          hairStyle: nextCust.hairStyle,
          headbandEnabled: nextCust.headbandEnabled,
        });
      }
      if (nextCust.ballSkinId !== appliedCustomization.ballSkinId) {
        applyBallSkin(nextCust.ballSkinId);
      }
      appliedCustomization = { ...nextCust };

      // Replay command handling
      if (pendingReplayCmdRef.current) {
        const cmd = pendingReplayCmdRef.current;
        pendingReplayCmdRef.current = null;
        if (cmd === 'play' && capturedClip) {
          replayPlaybackActive = true;
          replayElapsed = 0;
          replayEndHoldTimer = 0;
          inputController.clearAll();
        } else if (cmd === 'close') {
          if (replayPlaybackActive) {
            replayPlaybackActive = false;
            replayElapsed = 0;
            replayEndHoldTimer = 0;
            const livePl = playerAnimator.getSnapshot();
            syncPlayerRigPose(
              0.016,
              livePl.state,
              playerAnimator.getPose(),
              movementState.speed,
              livePl.playerPos,
              livePl.facingYaw,
              animBallWorldPos,
            );
            const liveOpp = opponentAnimator.getSnapshot();
            setOpponentRigVisible(hasOpponent || curState === 'title');
            syncOpponentRigPose(
              0.016,
              liveOpp.state,
              opponentAnimator.getPose(),
              0,
              liveOpp.playerPos,
              liveOpp.facingYaw,
              oppBallWorldPos,
            );
            ballMesh.visible = true;
            ballMesh.position.set(ball.pos.x, ball.pos.y, ball.pos.z);
            ballMesh.scale.set(1, 1, 1);
            rimPivot.rotation.x = rimTiltAngle;
            onReplayEndedRef.current?.();
          }
        }
      }

      if (needsResetRef.current) {
        needsResetRef.current = false;
        resetMatchState();
      }

      // Graphics quality & Auto-FPS monitor
      if (graphicsQualityRef.current !== appliedQuality) {
        appliedQuality = graphicsQualityRef.current;
        autoQualityTier = 0;
        fpsSampleSec = 0;
        fpsFrameCount = 0;
        autoDowngradeReported = false;
        const nextPr = getEffectivePixelRatio(appliedQuality, autoQualityTier);
        renderer.setPixelRatio(nextPr);
        composer.setPixelRatio(nextPr);
        if (!isSoftwareGl) {
          const mapRes = appliedQuality === 'high' ? 2048 : appliedQuality === 'auto' && !isMobileViewport ? 2048 : 1024;
          sunLight.shadow.mapSize.set(mapRes, mapRes);
          sunLight.shadow.map?.dispose();
          sunLight.shadow.map = null;
        }
      }

      if (
        appliedQuality === 'auto' &&
        !isSoftwareGl &&
        curState !== 'paused' &&
        !document.hidden &&
        autoQualityTier < 2
      ) {
        fpsSampleSec += rawDt;
        fpsFrameCount += 1;
        if (fpsSampleSec >= 1.6) {
          const avgFps = fpsFrameCount / fpsSampleSec;
          fpsSampleSec = 0;
          fpsFrameCount = 0;
          if (avgFps < 38 && autoQualityTier === 0) {
            autoQualityTier = 1;
            const nextPr = getEffectivePixelRatio('auto', 1);
            renderer.setPixelRatio(nextPr);
            composer.setPixelRatio(nextPr);
            sunLight.shadow.mapSize.set(1024, 1024);
            sunLight.shadow.map?.dispose();
            sunLight.shadow.map = null;
          } else if (avgFps < 36 && autoQualityTier === 1) {
            autoQualityTier = 2;
            const nextPr = getEffectivePixelRatio('auto', 2);
            renderer.setPixelRatio(nextPr);
            composer.setPixelRatio(nextPr);
            if (!autoDowngradeReported) {
              autoDowngradeReported = true;
              onAutoQualityReducedRef.current?.();
            }
          }
        }
      }

      if (curState !== 'playing') {
        inputController.clearAll();
        inputController.setDefenseMode(false);
        shotChargeSec = 0;
      }

      if (replayPlaybackActive && capturedClip) {
        elapsedTotal += rawDt * REPLAY_PLAYBACK_SPEED;
        replayElapsed += rawDt;
        const sampleRes = sampleReplayClip(
          capturedClip,
          replayElapsed,
          scratchSampleFrame,
          REPLAY_PLAYBACK_SPEED,
        );

        ballMesh.visible = scratchSampleFrame.ballVisible;
        ballMesh.position.set(
          scratchSampleFrame.ballPos.x,
          scratchSampleFrame.ballPos.y,
          scratchSampleFrame.ballPos.z,
        );
        ballMesh.quaternion.set(
          scratchSampleFrame.ballQuat.x,
          scratchSampleFrame.ballQuat.y,
          scratchSampleFrame.ballQuat.z,
          scratchSampleFrame.ballQuat.w,
        );
        ballMesh.scale.set(
          scratchSampleFrame.ballScale.x,
          scratchSampleFrame.ballScale.y,
          scratchSampleFrame.ballScale.z,
        );
        rimPivot.rotation.x = scratchSampleFrame.rimTiltAngle;

        syncPlayerRigPose(
          rawDt * REPLAY_PLAYBACK_SPEED,
          scratchSampleFrame.playerState,
          scratchSampleFrame.playerPose,
          2.2,
          scratchSampleFrame.playerPos,
          scratchSampleFrame.playerYaw,
          animBallWorldPos,
        );
        setOpponentRigVisible(scratchSampleFrame.opponentVisible);
        if (scratchSampleFrame.opponentVisible) {
          syncOpponentRigPose(
            rawDt * REPLAY_PLAYBACK_SPEED,
            scratchSampleFrame.opponentState,
            scratchSampleFrame.opponentPose,
            2.2,
            scratchSampleFrame.opponentPos,
            scratchSampleFrame.opponentYaw,
            oppBallWorldPos,
          );
        }

        courtRingGroup.visible = false;
        oppRingMesh.visible = false;
        clearArcMesh.visible = false;
        trailMesh.visible = false;

        ballShadow.position.set(ballMesh.position.x, 0.016, ballMesh.position.z);
        const hNorm = Math.min(1, (Math.max(0.12, ballMesh.position.y) - 0.12) / 4.2);
        const sScale = 0.88 + hNorm * 1.15;
        ballShadow.scale.set(sScale, sScale, 1);
        ballShadowMat.opacity = Math.max(0.06, 0.44 * (1 - hNorm * 0.82));

        stepNetPhysics(rawDt * REPLAY_PLAYBACK_SPEED);
        stepParticles(rawDt * REPLAY_PLAYBACK_SPEED);

        const fx = capturedClip.focusPos.x;
        const fy = Math.max(1.25, capturedClip.focusPos.y * 0.8);
        const fz = capturedClip.focusPos.z;
        const orbitAngle = -0.58 + sampleRes.progress * 1.35;
        const camDist = 3.85;
        const targetCamX = Math.max(-7.3, Math.min(7.3, fx + Math.sin(orbitAngle) * camDist));
        const targetCamZ = Math.max(-7.3, Math.min(7.3, fz + Math.cos(orbitAngle) * camDist));
        const targetCamY = Math.max(1.15, fy - 0.45 + sampleRes.progress * 0.45);
        camera.position.set(targetCamX, targetCamY, targetCamZ);
        camera.fov = 54;
        camera.updateProjectionMatrix();
        camera.lookAt(fx, fy, fz);
        camera.updateMatrixWorld();

        if (sampleRes.finished) {
          replayEndHoldTimer += rawDt;
          if (replayEndHoldTimer >= 0.6) {
            pendingReplayCmdRef.current = 'close';
          }
        }
      } else if (curState !== 'paused' || pendingHighlight !== null) {
        elapsedTotal += rawDt;

        let timeScale = 1.0;
        if (hitStopTimer > 0) {
          hitStopTimer = Math.max(0, hitStopTimer - rawDt);
          timeScale = 0.62;
        }
        const simDt = rawDt * timeScale;

        // Ambient dust motes
        const moteAttr = moteGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < MOTE_COUNT; i++) {
          const baseY = motePos[i * 3 + 1] + Math.sin(elapsedTotal * 0.7 + i) * 0.0025;
          motePos[i * 3 + 1] = baseY > 5.2 ? 0.5 : baseY;
        }
        moteAttr.needsUpdate = true;

        // Ambient clouds drift, distant birds flap & tree canopies sway
        for (let i = 0; i < clouds.length; i++) {
          const c = clouds[i];
          c.sprite.position.x += c.speed * rawDt;
          if (c.sprite.position.x > c.span) {
            c.sprite.position.x = -c.span;
          }
        }
        for (let i = 0; i < birds.length; i++) {
          const b = birds[i];
          const ang = elapsedTotal * b.speed + b.phase;
          const bx = Math.cos(ang) * b.radiusX;
          const bz = -24 + Math.sin(ang) * b.radiusZ;
          const by = b.baseY + Math.sin(ang * 2.0) * 0.6;
          b.group.position.set(bx, by, bz);
          b.group.rotation.y = -ang + Math.PI * 0.5;
          const flap = Math.sin(elapsedTotal * 7.5 + b.phase * 3) * 0.55;
          b.wingL.rotation.z = -flap;
          b.wingR.rotation.z = flap;
        }
        for (let i = 0; i < treeCanopies.length; i++) {
          const tc = treeCanopies[i];
          tc.mesh.rotation.z = Math.sin(elapsedTotal * 1.15 + tc.phase) * 0.045;
          tc.mesh.rotation.x = Math.cos(elapsedTotal * 0.85 + tc.phase) * 0.025;
        }
        if (beachGroup.visible) {
          for (let i = 0; i < palmCrowns.length; i++) {
            const pc = palmCrowns[i];
            pc.mesh.rotation.z = Math.sin(elapsedTotal * 1.3 + pc.phase) * 0.055;
            pc.mesh.rotation.x = Math.cos(elapsedTotal * 0.95 + pc.phase) * 0.035;
          }
          foamStrip.position.z = -9.8 + Math.sin(elapsedTotal * 1.4) * 0.28;
        }

        // Rim spring (dunk slam delivers realistic ~14-16 degree flex)
        const rimAccel = -145 * rimTiltAngle - 10.2 * rimTiltVel;
        rimTiltVel += rimAccel * simDt;
        rimTiltAngle += rimTiltVel * simDt;
        rimPivot.rotation.x = rimTiltAngle;

        const targetRimEmissive =
          isLegendaryRef.current && curState === 'playing'
            ? 2.6
            : isOnFireRef.current && curState === 'playing'
              ? 1.85
              : 0.04;
        rimMat.emissiveIntensity = THREE.MathUtils.damp(
          rimMat.emissiveIntensity,
          targetRimEmissive,
          6,
          rawDt,
        );

        // 1v1 Timers: post-basket delay, check-ball pause, 14s shot clock, ankle-breaker buff
        if (curState === 'playing') {
          if (ankleBreakerBuffTimer > 0) {
            ankleBreakerBuffTimer = Math.max(0, ankleBreakerBuffTimer - simDt);
          }

          if (is1v1) {
            if (postBasketResetTimer > 0) {
              postBasketResetTimer = Math.max(0, postBasketResetTimer - rawDt);
              if (postBasketResetTimer <= 0 && matchState.winner === null) {
                applyCheckBallSetup();
                onCourtCalloutRef.current?.({
                  kind: 'check_ball',
                  title: 'CHECK BALL',
                  subtitle: matchState.possession === 'player' ? 'ТВОЙ МЯЧ' : 'ЗАЩИТА!',
                  screenPos: projectWorldToScreen({ x: 0, y: 2.1, z: -0.4 }),
                });
              }
            }

            const isClockLive =
              matchState.winner === null &&
              postBasketResetTimer <= 0 &&
              matchState.checkBallTimer <= 0 &&
              ballPhase === 'in_hand';

            const clockEv = stepMatchClock(matchState, simDt, isClockLive);
            if (clockEv.clockTick) {
              courtAudio.playClockTick(clockEv.clockUrgent);
            }
            if (clockEv.checkBallEnded) {
              courtAudio.playWhistle();
            }
            if (clockEv.shotClockExpired) {
              courtAudio.playBuzzer();
              applyCheckBallSetup();
              onCourtCalloutRef.current?.({
                kind: 'shot_clock',
                title: '14 СЕК!',
                subtitle: 'СМЕНА ВЛАДЕНИЯ',
                screenPos: projectWorldToScreen({ x: 0, y: 2.25, z: -1.2 }),
              });
            }

            if (matchState.needsClear && matchState.checkBallTimer <= 0) {
              if (matchState.possession === 'player' && ballHolder === 'player') {
                if (updateClearStatus(matchState, movementState.pos)) {
                  onCourtCalloutRef.current?.({
                    kind: 'cleared',
                    title: 'ЧИСТО!',
                    subtitle: 'АТАКУЙ КОЛЬЦО',
                    screenPos: projectWorldToScreen({
                      x: movementState.pos.x,
                      y: 2.35,
                      z: movementState.pos.z,
                    }),
                  });
                }
              } else if (matchState.possession === 'cpu' && ballHolder === 'cpu') {
                updateClearStatus(matchState, defenderBrain.pos);
              }
            }
          }
        }

        const isCheckBallFreeze =
          is1v1 && curState === 'playing' && matchState.checkBallTimer > 0;
        const isPlayerDefending =
          is1v1 &&
          curState === 'playing' &&
          matchState.possession === 'cpu' &&
          ballHolder === 'cpu';

        inputController.setDefenseMode(isPlayerDefending);

        // Input + Free-Roam Movement (only during 'playing')
        const inputSnap = inputController.consumeFrame(now);
        if (curState === 'playing' && inputSnap.cameraCycleEdge) {
          onCameraCycleRequestRef.current?.();
        }
        if (isPlayerDefending && (inputSnap.guardHeld || inputSnap.blockEdge || inputSnap.stealEdge)) {
          hasShownDefenseHint = true;
        }

        const camForwardX = camLook.x - camPos.x;
        const camForwardZ = camLook.z - camPos.z;
        const isChargingNow =
          curState === 'playing' &&
          !isCheckBallFreeze &&
          ballHolder === 'player' &&
          hasBall &&
          ballPhase === 'in_hand' &&
          !playerAnimator.isMovementLocked() &&
          inputSnap.isChargingShot;

        const lockedLocomotion =
          curState !== 'playing' ||
          isCheckBallFreeze ||
          playerAnimator.isMovementLocked() ||
          isChargingNow ||
          ballPhase === 'jumping';

        if (curState === 'playing') {
          stepMovement(movementState, {
            dt: simDt,
            stickX: inputSnap.stickX,
            stickY: inputSnap.stickY,
            sprintHeld: inputSnap.sprintHeld,
            camForwardX,
            camForwardZ,
            hasBall,
            lockedInAction: lockedLocomotion,
          });

          // When guarding CPU ball-handler, face opponent cleanly for lateral DEF_SLIDE
          if (isPlayerDefending && !lockedLocomotion) {
            const faceCpuYaw = computeFacingYaw(movementState.pos, defenderBrain.pos);
            if (inputSnap.guardHeld || movementState.speed < 4.35) {
              movementState.facingYaw = faceCpuYaw;
            }
          }
        }

        currentZonePoints = getShotZonePoints(movementState.pos.x, movementState.pos.z);
        currentActionKind = getContextualActionKind(
          movementState.pos,
          movementState.velX,
          movementState.velZ,
          movementState.isSprinting,
          movementState.stamina,
          hasBall && ballHolder === 'player',
        );

        // Player Offense Actions
        if (
          curState === 'playing' &&
          !isCheckBallFreeze &&
          ballHolder === 'player' &&
          hasBall &&
          ballPhase === 'in_hand' &&
          !playerAnimator.isMovementLocked()
        ) {
          if (inputSnap.driveTriggerEdge) {
            shotChargeSec = 0;
            shotReleaseZone = 2;
            shotHadStyleBonus = playerAnimator.consumeStyleBonus();
            const isDunk = currentActionKind === 'dunk';
            if (isDunk && playerAnimator.triggerDunk()) {
              ballPhase = 'jumping';
              shotShooter = 'player';
              onFirstThrowRef.current();
              if (hasOpponent) {
                notifyDefenderOfShot(
                  defenderBrain,
                  movementState.pos,
                  opponentAnimator.getSnapshot().state,
                );
              }
            } else if (playerAnimator.triggerLayup()) {
              ballPhase = 'jumping';
              shotShooter = 'player';
              onFirstThrowRef.current();
              if (hasOpponent) {
                notifyDefenderOfShot(
                  defenderBrain,
                  movementState.pos,
                  opponentAnimator.getSnapshot().state,
                );
              }
            }
          } else if (inputSnap.fintEdge) {
            shotChargeSec = 0;
            const worldMove = stickToWorldDirection(
              inputSnap.stickX,
              inputSnap.stickY,
              camForwardX,
              camForwardZ,
            );
            const fintKind = selectContextualFint(
              movementState.pos,
              worldMove.x,
              worldMove.z,
              movementState.isSprinting,
            );
            if (playerAnimator.triggerFint(fintKind, worldMove.x, worldMove.z)) {
              triggerHaptic(12);
              if (hasOpponent) {
                const oppState = opponentAnimator.getSnapshot().state;
                if (
                  tryTriggerAnkleBreaker(
                    defenderBrain,
                    movementState.pos,
                    fintKind,
                    worldMove.x,
                    worldMove.z,
                    oppState,
                  ) &&
                  opponentAnimator.triggerAnkleBroken()
                ) {
                  ankleBreakerBuffTimer = 3.2;
                  playerMatchAnkleBreakers += 1;
                  emitFloorDust(defenderBrain.pos, 4.2);
                  courtAudio.playShoeSqueak(0.95);
                  courtAudio.playCrowdReaction('hype');
                  camTrauma = Math.min(0.78, camTrauma + 0.28);
                  triggerHaptic([20, 18, 28]);
                  armHighlight('ankle_breaker', 0.55, {
                    x: (movementState.pos.x + defenderBrain.pos.x) * 0.5,
                    y: 1.35,
                    z: (movementState.pos.z + defenderBrain.pos.z) * 0.5,
                  });
                  onCourtCalloutRef.current?.({
                    kind: 'ankle_breaker',
                    title: 'ANKLE BREAKER!',
                    subtitle: 'ОТКРЫТЫЙ БРОСОК',
                    screenPos: projectWorldToScreen({
                      x: defenderBrain.pos.x,
                      y: 2.15,
                      z: defenderBrain.pos.z,
                    }),
                  });
                }
              }
            }
          } else if (inputSnap.pumpFakeEdge) {
            shotChargeSec = 0;
            playerAnimator.cancelHoldAim();
            if (playerAnimator.triggerPumpFake() && hasOpponent) {
              notifyDefenderOfPumpFake(
                defenderBrain,
                movementState.pos,
                opponentAnimator.getSnapshot().state,
              );
            }
          } else if (isChargingNow) {
            shotChargeSec += simDt;
            const meterVal = computeShotMeterValue(shotChargeSec);
            playerAnimator.beginHoldAim(meterVal);
          } else if (inputSnap.shootReleaseEdge) {
            const holdSec = Math.max(0.15, inputSnap.shootReleaseHoldMs / 1000);
            const meterVal = computeShotMeterValue(holdSec);
            const rimDist = Math.hypot(
              movementState.pos.x - COURT_CONSTANTS.RIM_X,
              movementState.pos.z - COURT_CONSTANTS.RIM_Z,
            );
            const greenWin = computeGreenWindow({
              distMeters: rimDist,
              isMoving: movementState.speed > 0.75,
              styleBonus: playerAnimator.isStyleBonusActive(),
              stamina: movementState.stamina,
              contestLevel: hasOpponent ? currentContestLevel : 'open',
              ankleBreakerBuff: ankleBreakerBuffTimer > 0,
            });
            lastMeterEval = evaluateShotMeter(meterVal, greenWin);

            const toRimX = COURT_CONSTANTS.RIM_X - movementState.pos.x;
            const toRimZ = COURT_CONSTANTS.RIM_Z - movementState.pos.z;
            const movingAway =
              movementState.speed > 1.2 &&
              movementState.velX * toRimX + movementState.velZ * toRimZ < -0.35;
            const useFadeaway = playerAnimator.getSnapshot().stepBackFadeReady || movingAway;

            shotReleaseZone = currentZonePoints;
            shotHadStyleBonus = playerAnimator.consumeStyleBonus();
            shotChargeSec = 0;

            if (playerAnimator.triggerShot(useFadeaway)) {
              ballPhase = 'jumping';
              shotShooter = 'player';
              onFirstThrowRef.current();
              if (hasOpponent) {
                notifyDefenderOfShot(
                  defenderBrain,
                  movementState.pos,
                  opponentAnimator.getSnapshot().state,
                );
              }
              if (lastMeterEval.grade === 'perfect') {
                courtAudio.playGreenRelease();
                triggerHaptic([14, 24, 14]);
              }
              const headScreen = projectWorldToScreen({
                x: movementState.pos.x,
                y: 2.35,
                z: movementState.pos.z,
              });
              onTimingFeedbackRef.current?.(lastMeterEval.grade, headScreen);
            }
          } else {
            shotChargeSec = 0;
            playerAnimator.cancelHoldAim();
          }
        } else {
          shotChargeSec = 0;
        }

        // Player Defense Actions (when defending CPU in 1v1, or jumping for block/rebound)
        if (curState === 'playing' && !isCheckBallFreeze && is1v1 && !hasBall) {
          if (inputSnap.blockEdge) {
            if (playerAnimator.triggerDefBlock()) {
              triggerHaptic(14);
            }
          } else if (inputSnap.stealEdge && isPlayerDefending && ballPhase === 'in_hand') {
            if (playerAnimator.triggerDefReach()) {
              const distToCpu = Math.hypot(
                movementState.pos.x - defenderBrain.pos.x,
                movementState.pos.z - defenderBrain.pos.z,
              );
              const oppStateNow = opponentAnimator.getSnapshot().state;
              const cpuCanBeStolen =
                oppStateNow !== 'JUMP_SHOT' &&
                oppStateNow !== 'FADEAWAY' &&
                oppStateNow !== 'LAYUP' &&
                oppStateNow !== 'DUNK' &&
                oppStateNow !== 'RIM_HANG';

              if (cpuCanBeStolen && distToCpu <= 1.48) {
                const stealSuccess = distToCpu <= 1.24 || Math.random() < 0.72;
                if (stealSuccess) {
                  playerMatchSteals += 1;
                  ballHolder = 'player';
                  hasBall = true;
                  ballPhase = 'in_hand';
                  ballReturning = false;
                  applyMatchTurnover(matchState, 'player', 'steal');
                  playerAnimator.triggerCatchRebound();
                  courtAudio.playSteal();
                  courtAudio.playCrowdReaction('normal');
                  camTrauma = Math.min(0.7, camTrauma + 0.36);
                  triggerHaptic([22, 16]);
                  onCourtCalloutRef.current?.({
                    kind: 'steal',
                    title: 'ПЕРЕХВАТ!',
                    subtitle: 'ВЫЙДИ ЗА ДУГУ!',
                    screenPos: projectWorldToScreen({
                      x: movementState.pos.x,
                      y: 2.25,
                      z: movementState.pos.z,
                    }),
                  });
                }
              }
            }
          }
        }

        // Manual Ball Recall ("МЯЧ" / F) — available in Arcade & Practice only
        if (
          curState === 'playing' &&
          !is1v1 &&
          !hasBall &&
          ballPhase === 'flying' &&
          !ballReturning &&
          inputSnap.ballCallEdge &&
          (ball.scored || ball.touchedFloor || ball.age >= 0.42)
        ) {
          ballReturning = true;
          ballReturnTimer = 0;
          ballReturnStart.x = ball.pos.x;
          ballReturnStart.y = ball.pos.y;
          ballReturnStart.z = ball.pos.z;
        }

        // Step Opponent / Defender AI & Animations
        if ((curState === 'title' && !lockerPreviewActiveRef.current) || (hasOpponent && curState === 'playing')) {
          setOpponentRigVisible(true);
          oppRingMesh.visible = curState === 'playing';

          if (curState === 'title') {
            defenderBrain.pos = { ...CHECK_BALL_DEFENSE_POS };
            opponentAnimator.resetAtPosition(CHECK_BALL_DEFENSE_POS, 'DEF_STANCE');
            const previewYaw = computeFacingYaw(CHECK_BALL_DEFENSE_POS, START_PLAYER_POS);
            opponentAnimator.setFacingYawImmediate(previewYaw);
            const titleOppEv = opponentAnimator.step(simDt, {
              moveTier: 'idle',
              speed: 0,
              isHardCut: false,
              hasBall: false,
              worldPos: defenderBrain.pos,
              facingYaw: previewYaw,
              isDefending: true,
              isDefensiveSlide: false,
            });
            void titleOppEv;
            const oppSnap = opponentAnimator.getSnapshot();
            syncOpponentRigPose(
              simDt,
              oppSnap.state,
              opponentAnimator.getPose(),
              0,
              oppSnap.playerPos,
              oppSnap.facingYaw,
              oppBallWorldPos,
            );
            oppRingMesh.position.set(oppSnap.playerPos.x, 0.021, oppSnap.playerPos.z);
          } else {
            const oppSnapBefore = opponentAnimator.getSnapshot();
            if (!isCheckBallFreeze && postBasketResetTimer <= 0) {
              const cpuRole: 'defense' | 'offense' | 'rebound' =
                ballPhase === 'flying'
                  ? 'rebound'
                  : ballHolder === 'cpu'
                    ? 'offense'
                    : 'defense';

              const aiOut = stepDefenderAI(defenderBrain, {
                dt: simDt,
                role: cpuRole,
                opponentPos: movementState.pos,
                opponentHasBall: ballHolder === 'player',
                opponentAnimState: playerAnimator.getSnapshot().state,
                ballPos: ball.pos,
                needsClear: is1v1 ? matchState.needsClear : false,
                shotClock: is1v1 ? matchState.shotClock : 14,
                animLocked: oppSnapBefore.isMovementLocked,
                animState: oppSnapBefore.state,
              });

              if (aiOut.triggerBlock) {
                opponentAnimator.triggerDefBlock();
              } else if (aiOut.triggerContest) {
                opponentAnimator.triggerDefContest();
              } else if (aiOut.triggerReach) {
                opponentAnimator.triggerDefReach();
              }

              // CPU Steal attempt on player
              if (
                aiOut.checkStealAttempt &&
                ballHolder === 'player' &&
                ballPhase === 'in_hand' &&
                !playerAnimator.isMovementLocked() &&
                playerAnimator.getSnapshot().state !== 'HOLD_AIM'
              ) {
                courtAudio.playSteal();
                camTrauma = Math.min(0.65, camTrauma + 0.34);
                triggerHaptic([18, 22]);
                if (is1v1) {
                  ballHolder = 'cpu';
                  hasBall = false;
                  ballPhase = 'in_hand';
                  applyMatchTurnover(matchState, 'cpu', 'steal');
                  opponentAnimator.triggerCatchRebound();
                  onCourtCalloutRef.current?.({
                    kind: 'steal',
                    title: 'ПЕРЕХВАТ!',
                    subtitle: 'МЯЧ У СОПЕРНИКА',
                    screenPos: projectWorldToScreen({
                      x: defenderBrain.pos.x,
                      y: 2.25,
                      z: defenderBrain.pos.z,
                    }),
                  });
                } else {
                  // Arcade with defender: knocks ball loose without flipping possession
                  hasBall = false;
                  ballHolder = 'none';
                  ballPhase = 'flying';
                  reboundCooldown = 0.42;
                  missNotifiedThisShot = true;
                  const awayX = movementState.pos.x - defenderBrain.pos.x;
                  const awayZ = movementState.pos.z - defenderBrain.pos.z;
                  const aLen = Math.hypot(awayX, awayZ) || 1;
                  launchBall(
                    ball,
                    { x: animBallWorldPos.x, y: 0.95, z: animBallWorldPos.z },
                    { x: (awayX / aLen) * 2.4, y: 2.3, z: (awayZ / aLen) * 2.4 },
                    undefined,
                    false,
                  );
                  ball.result = 'miss';
                  ball.resultEmitted = true;
                  onCourtCalloutRef.current?.({
                    kind: 'steal',
                    title: 'ПЕРЕХВАТ!',
                    subtitle: 'ПОДБЕРИ МЯЧ',
                    screenPos: projectWorldToScreen({
                      x: movementState.pos.x,
                      y: 2.25,
                      z: movementState.pos.z,
                    }),
                  });
                }
              }

              // CPU Offense triggers (fint, dunk, layup, jump shot)
              if (
                cpuRole === 'offense' &&
                ballHolder === 'cpu' &&
                ballPhase === 'in_hand' &&
                !oppSnapBefore.isMovementLocked
              ) {
                if (aiOut.triggerDunk && opponentAnimator.triggerDunk()) {
                  ballPhase = 'jumping';
                  shotShooter = 'cpu';
                  shotReleaseZone = 2;
                  pendingCpuShotEval = null;
                } else if (aiOut.triggerLayup && opponentAnimator.triggerLayup()) {
                  ballPhase = 'jumping';
                  shotShooter = 'cpu';
                  shotReleaseZone = 2;
                  pendingCpuShotEval = null;
                } else if (aiOut.triggerShot) {
                  let cpuEval = aiOut.triggerShot.eval;
                  // Honest player contest reduces CPU perfect shot consistency
                  const plContest = evaluateShotContest(
                    defenderBrain.pos,
                    movementState.pos,
                    playerAnimator.getSnapshot().state,
                  );
                  if (plContest.level === 'smothered' && cpuEval.grade === 'perfect' && Math.random() < 0.62) {
                    cpuEval = {
                      grade: 'late',
                      meterValue: 0.91,
                      delta: 0.17,
                      errorOutside: 0.08,
                    };
                  } else if (plContest.level === 'contested' && cpuEval.grade === 'perfect' && Math.random() < 0.30) {
                    cpuEval = {
                      grade: 'early',
                      meterValue: 0.56,
                      delta: -0.18,
                      errorOutside: 0.06,
                    };
                  }
                  if (opponentAnimator.triggerShot(aiOut.triggerShot.isFadeaway)) {
                    ballPhase = 'jumping';
                    shotShooter = 'cpu';
                    shotReleaseZone = getShotZonePoints(defenderBrain.pos.x, defenderBrain.pos.z);
                    pendingCpuShotEval = cpuEval;
                  }
                } else if (aiOut.triggerFint) {
                  opponentAnimator.triggerFint(aiOut.triggerFint, aiOut.moveX, aiOut.moveZ);
                }
              }

              const oppEvents = opponentAnimator.step(simDt, {
                moveTier: aiOut.moveTier,
                speed: aiOut.speed,
                isHardCut: false,
                hasBall: ballHolder === 'cpu',
                worldPos: defenderBrain.pos,
                facingYaw: aiOut.facingYaw,
                isDefending: cpuRole === 'defense',
                isDefensiveSlide: aiOut.isDefensiveSlide,
              });
              const oppSnapAfter = opponentAnimator.getSnapshot();
              if (oppSnapAfter.isMovementLocked) {
                defenderBrain.pos.x = oppSnapAfter.playerPos.x;
                defenderBrain.pos.z = oppSnapAfter.playerPos.z;
              }
              if (oppEvents.dribbleBounce && ballHolder === 'cpu') {
                courtAudio.playDribbleBounce(oppEvents.dribbleIntensity * 0.72);
              }
              if (oppEvents.shoeSqueak) {
                courtAudio.playShoeSqueak(0.45);
              }
              if (oppEvents.strideDust || oppEvents.landDust) {
                emitFloorDust(oppSnapAfter.playerPos, oppEvents.landDust ? 2.2 : 1.1);
              }

              // CPU Dunk Slam or Jump/Layup Release
              if (oppEvents.dunkSlam && shotShooter === 'cpu' && ballPhase === 'jumping') {
                ballHolder = 'none';
                ballPhase = 'flying';
                ballBlockedThisShot = false;
                reboundCooldown = 0.42;
                missNotifiedThisShot = false;
                shotSeqId += 1;
                launchBall(
                  ball,
                  {
                    x: COURT_CONSTANTS.RIM_X,
                    y: COURT_CONSTANTS.RIM_Y + 0.1,
                    z: COURT_CONSTANTS.RIM_Z,
                  },
                  { x: 0, y: -7.4, z: 0 },
                  undefined,
                  true,
                );
                ballMesh.scale.set(1, 1, 1);
                rimTiltVel -= 9.5;
                hitStopTimer = 0.12;
                camTrauma = Math.max(camTrauma, 0.68);
                courtAudio.playDunkSlam();
              }
              if (oppEvents.release && shotShooter === 'cpu' && ballPhase === 'jumping') {
                ballHolder = 'none';
                ballPhase = 'flying';
                ballBlockedThisShot = false;
                reboundCooldown = 0.38;
                missNotifiedThisShot = false;
                shotSeqId += 1;

                const oppOrigin: Vec3 = {
                  x: oppBallWorldPos.x,
                  y: oppBallWorldPos.y,
                  z: oppBallWorldPos.z,
                };
                let cpuLaunchVel: Vec3;
                if (oppEvents.releaseKind === 'layup') {
                  cpuLaunchVel = computeLayupLaunchVelocity(oppOrigin);
                } else {
                  const evalRes: ShotMeterEval = pendingCpuShotEval ?? {
                    grade: 'early',
                    meterValue: 0.56,
                    delta: -0.18,
                    errorOutside: 0.05,
                  };
                  const plan = buildShotPlanFromMeter(
                    oppOrigin,
                    evalRes,
                    oppEvents.releaseKind === 'fadeaway',
                  );
                  cpuLaunchVel = solveLaunchVelocityForTarget(oppOrigin, plan.target, plan.flightTime);
                }
                pendingCpuShotEval = null;
                launchBall(ball, oppOrigin, cpuLaunchVel, undefined, false);
                ballMesh.scale.set(1, 1, 1);
                courtAudio.playWhoosh();
              }
            } else {
              // Frozen during Check-Ball or post-basket pose
              opponentAnimator.step(simDt, {
                moveTier: 'idle',
                speed: 0,
                isHardCut: false,
                hasBall: ballHolder === 'cpu',
                worldPos: defenderBrain.pos,
                facingYaw: defenderBrain.facingYaw,
                isDefending: matchState.possession === 'player',
                isDefensiveSlide: false,
              });
            }

            const oppSnapFinal = opponentAnimator.getSnapshot();
            const oppSpeed = Math.hypot(defenderBrain.velX, defenderBrain.velZ);
            syncOpponentRigPose(
              simDt,
              oppSnapFinal.state,
              opponentAnimator.getPose(),
              oppSpeed,
              oppSnapFinal.playerPos,
              oppSnapFinal.facingYaw,
              oppBallWorldPos,
            );
            oppRingMesh.position.set(oppSnapFinal.playerPos.x, 0.021, oppSnapFinal.playerPos.z);
          }
        } else {
          setOpponentRigVisible(false);
          oppRingMesh.visible = false;
        }

        // Light body separation when both characters are active & grounded
        if (hasOpponent && curState === 'playing' && !isCheckBallFreeze) {
          const pS = playerAnimator.getSnapshot().state;
          const oS = opponentAnimator.getSnapshot().state;
          const pAir = pS === 'DUNK' || pS === 'RIM_HANG' || pS === 'LAYUP';
          const oAir = oS === 'DUNK' || oS === 'RIM_HANG' || oS === 'LAYUP';
          if (!pAir && !oAir) {
            const dx = movementState.pos.x - defenderBrain.pos.x;
            const dz = movementState.pos.z - defenderBrain.pos.z;
            const d = Math.hypot(dx, dz);
            const minSep = 0.66;
            if (d > 1e-4 && d < minSep) {
              const push = (minSep - d) * 0.5;
              const nx = dx / d;
              const nz = dz / d;
              const nextP = resolveCourtCollisions({
                x: movementState.pos.x + nx * push,
                y: 0,
                z: movementState.pos.z + nz * push,
              });
              const nextO = resolveCourtCollisions({
                x: defenderBrain.pos.x - nx * push,
                y: 0,
                z: defenderBrain.pos.z - nz * push,
              });
              movementState.pos.x = nextP.x;
              movementState.pos.z = nextP.z;
              defenderBrain.pos.x = nextO.x;
              defenderBrain.pos.z = nextO.z;
            }
          }
        }

        // Evaluate live shot contest rating for Player HUD
        if (hasOpponent && curState === 'playing' && (!is1v1 || matchState.possession === 'player')) {
          if (ankleBreakerBuffTimer > 0) {
            currentContestLevel = 'open';
          } else {
            currentContestLevel = evaluateShotContest(
              movementState.pos,
              defenderBrain.pos,
              opponentAnimator.getSnapshot().state,
            ).level;
          }
        } else {
          currentContestLevel = 'open';
        }

        // Step Skeletal Player Animation
        const animEvents = playerAnimator.step(simDt, {
          moveTier: movementState.moveTier,
          speed: movementState.speed,
          isHardCut: movementState.isHardCut,
          hasBall: hasBall && ballHolder === 'player',
          worldPos: movementState.pos,
          facingYaw: movementState.facingYaw,
          isDefending: isPlayerDefending,
          isDefensiveSlide: isPlayerDefending && (inputSnap.guardHeld || movementState.speed > 0.25),
        });
        const animSnap = playerAnimator.getSnapshot();
        const playerPose = playerAnimator.getPose();

        if (animSnap.isMovementLocked) {
          movementState.pos.x = animSnap.playerPos.x;
          movementState.pos.z = animSnap.playerPos.z;
        }

        syncPlayerRigPose(
          simDt,
          animSnap.state,
          playerPose,
          movementState.speed,
          animSnap.playerPos,
          animSnap.facingYaw,
          animBallWorldPos,
        );

        // Animator Audio & Dust Events
        if (animEvents.dribbleBounce) {
          courtAudio.playDribbleBounce(animEvents.dribbleIntensity);
          emitFloorDust({ x: animBallWorldPos.x, y: 0, z: animBallWorldPos.z }, 1.2);
        }
        if (animEvents.shoeSqueak) {
          courtAudio.playShoeSqueak(animSnap.state === 'HARD_CUT' ? 0.78 : 0.56);
        }
        if (animEvents.strideDust) {
          emitFloorDust(animSnap.playerPos, 1.3);
        }
        if (animEvents.jumpTakeoff) {
          courtAudio.playJumpTakeoff();
          emitFloorDust(animSnap.playerPos, 2.2);
        }
        if (animEvents.landDust) {
          emitFloorDust(animSnap.playerPos, 2.8);
        }
        if (animEvents.dunkLand) {
          courtAudio.playDunkLand();
          emitFloorDust(animSnap.playerPos, 4.4);
          shockwaveTimer = 0.36;
          shockwaveMesh.visible = true;
          shockwaveMesh.position.set(animSnap.playerPos.x, 0.025, animSnap.playerPos.z);
          shockwaveMesh.scale.setScalar(0.6);
          shockwaveMat.opacity = 0.75;
          camTrauma = Math.min(0.85, camTrauma + 0.34);
          triggerHaptic(22);
        }

        // Slam Dunk Release at Rim Apex! (with rare block check if defender protects rim)
        if (animEvents.dunkSlam && shotShooter === 'player' && ballPhase === 'jumping') {
          hasBall = false;
          ballHolder = 'none';
          ballPhase = 'flying';
          ballReturning = false;
          ballBlockedThisShot = false;
          reboundCooldown = 0.42;
          missNotifiedThisShot = false;
          shotSeqId += 1;

          let cpuBlockedDunk = false;
          if (hasOpponent) {
            const oppState = opponentAnimator.getSnapshot().state;
            if (oppState === 'DEF_BLOCK' || oppState === 'DEF_CONTEST') {
              const contest = evaluateShotContest(movementState.pos, defenderBrain.pos, oppState);
              if (Math.random() < contest.blockChance * 0.45) {
                cpuBlockedDunk = true;
              }
            }
          }

          if (cpuBlockedDunk) {
            ballBlockedThisShot = true;
            missNotifiedThisShot = true;
            const outX = (Math.random() - 0.5) * 3.2;
            launchBall(
              ball,
              {
                x: COURT_CONSTANTS.RIM_X,
                y: COURT_CONSTANTS.RIM_Y + 0.1,
                z: COURT_CONSTANTS.RIM_Z + 0.25,
              },
              { x: outX, y: 2.2, z: 3.8 },
              undefined,
              false,
            );
            ball.result = 'miss';
            ball.resultEmitted = true;
            hitStopTimer = 0.13;
            camTrauma = 0.72;
            courtAudio.playBlock();
            courtAudio.playCrowdReaction('normal');
            onShotResolvedRef.current({
              scorer: 'player',
              result: 'miss',
              zonePoints: shotReleaseZone,
              styleBonus: false,
              screenPos: projectWorldToScreen({
                x: COURT_CONSTANTS.RIM_X,
                y: COURT_CONSTANTS.RIM_Y + 0.2,
                z: COURT_CONSTANTS.RIM_Z,
              }),
            });
            onCourtCalloutRef.current?.({
              kind: 'block',
              title: 'БЛОКШОТ!',
              subtitle: 'СОПЕРНИК СНЯЛ МЯЧ',
              screenPos: projectWorldToScreen({
                x: COURT_CONSTANTS.RIM_X,
                y: COURT_CONSTANTS.RIM_Y + 0.35,
                z: COURT_CONSTANTS.RIM_Z,
              }),
            });
          } else {
            launchBall(
              ball,
              {
                x: COURT_CONSTANTS.RIM_X,
                y: COURT_CONSTANTS.RIM_Y + 0.1,
                z: COURT_CONSTANTS.RIM_Z,
              },
              { x: 0, y: -7.4, z: 0 },
              undefined,
              true,
            );
            ballMesh.scale.set(1, 1, 1);
            rimTiltVel -= 9.8;
            hitStopTimer = 0.14;
            camTrauma = 0.82;
            fovPulse = -4.8;
            courtAudio.playDunkSlam();
            if (is1v1) courtAudio.playCrowdReaction('hype');
            triggerHaptic([45, 22, 22]);
            emitSwishSparks(
              { x: COURT_CONSTANTS.RIM_X, y: COURT_CONSTANTS.RIM_Y, z: COURT_CONSTANTS.RIM_Z },
              true,
            );
            armHighlight('dunk', 0.52, {
              x: COURT_CONSTANTS.RIM_X,
              y: COURT_CONSTANTS.RIM_Y - 0.35,
              z: COURT_CONSTANTS.RIM_Z + 0.35,
            });
            const rimScreen = projectWorldToScreen({
              x: COURT_CONSTANTS.RIM_X,
              y: COURT_CONSTANTS.RIM_Y + 0.4,
              z: COURT_CONSTANTS.RIM_Z,
            });
            onTimingFeedbackRef.current?.('dunk', rimScreen);
          }
        }

        // Release Ball from Player's Shooting Hand (Jump Shot / Fadeaway / Layup)
        if (animEvents.release && shotShooter === 'player' && ballPhase === 'jumping') {
          hasBall = false;
          ballHolder = 'none';
          ballPhase = 'flying';
          ballReturning = false;
          ballBlockedThisShot = false;
          reboundCooldown = 0.38;
          missNotifiedThisShot = false;
          shotSeqId += 1;

          const releaseOrigin: Vec3 = {
            x: animBallWorldPos.x,
            y: animBallWorldPos.y,
            z: animBallWorldPos.z,
          };

          // Check honest mid-air CPU block at release
          let cpuBlockedShot = false;
          if (hasOpponent && ankleBreakerBuffTimer <= 0) {
            const oppState = opponentAnimator.getSnapshot().state;
            if (oppState === 'DEF_BLOCK' || oppState === 'DEF_CONTEST') {
              const contest = evaluateShotContest(movementState.pos, defenderBrain.pos, oppState);
              if (Math.random() < contest.blockChance) {
                cpuBlockedShot = true;
              }
            }
          }

          if (cpuBlockedShot) {
            lastMeterEval = null;
            ballBlockedThisShot = true;
            missNotifiedThisShot = true;
            const awayX = releaseOrigin.x - defenderBrain.pos.x;
            const awayZ = releaseOrigin.z - defenderBrain.pos.z;
            const aLen = Math.hypot(awayX, awayZ) || 1;
            launchBall(
              ball,
              releaseOrigin,
              {
                x: (awayX / aLen) * 3.6 + (Math.random() - 0.5) * 1.4,
                y: 2.1,
                z: (awayZ / aLen) * 3.6 + 1.6,
              },
              undefined,
              false,
            );
            ball.result = 'miss';
            ball.resultEmitted = true;
            ballMesh.scale.set(1, 1, 1);
            hitStopTimer = 0.13;
            camTrauma = 0.72;
            courtAudio.playBlock();
            courtAudio.playCrowdReaction('normal');
            emitSwishSparks(releaseOrigin, false);
            onShotResolvedRef.current({
              scorer: 'player',
              result: 'miss',
              zonePoints: shotReleaseZone,
              styleBonus: false,
              screenPos: projectWorldToScreen(releaseOrigin),
            });
            onCourtCalloutRef.current?.({
              kind: 'block',
              title: 'БЛОКШОТ!',
              subtitle: 'ПЛОТНАЯ ЗАЩИТА',
              screenPos: projectWorldToScreen({
                x: releaseOrigin.x,
                y: releaseOrigin.y + 0.35,
                z: releaseOrigin.z,
              }),
            });
          } else {
            let launchVel: Vec3;
            if (animEvents.releaseKind === 'layup') {
              launchVel = computeLayupLaunchVelocity(releaseOrigin);
            } else {
              const evalRes: ShotMeterEval = lastMeterEval ?? {
                grade: 'perfect',
                meterValue: 0.74,
                delta: 0,
                errorOutside: 0,
              };
              const plan = buildShotPlanFromMeter(
                releaseOrigin,
                evalRes,
                animEvents.releaseKind === 'fadeaway',
              );
              launchVel = solveLaunchVelocityForTarget(releaseOrigin, plan.target, plan.flightTime);
            }
            lastMeterEval = null;

            launchBall(ball, releaseOrigin, launchVel, undefined, false);
            ballMesh.scale.set(1, 1, 1);
            courtAudio.playWhoosh();
          }
        }

        // Active Player Mid-Air Block Check on CPU's flying shot (first 0.34s of flight)
        if (
          is1v1 &&
          curState === 'playing' &&
          ballPhase === 'flying' &&
          shotShooter === 'cpu' &&
          !ballBlockedThisShot &&
          !ball.touchedRim &&
          !ball.touchedFloor &&
          !ball.scored &&
          ball.age <= 0.34 &&
          animSnap.state === 'DEF_BLOCK' &&
          animSnap.stateTime >= 0.06 &&
          animSnap.stateTime <= 0.52
        ) {
          if (playerGltfRig) {
            playerGltfRig.rightPalmAnchor.getWorldPosition(playerPalmWorldPos);
          } else {
            playerRig.rightPalmAnchor.getWorldPosition(playerPalmWorldPos);
          }
          const palmDist = Math.hypot(
            playerPalmWorldPos.x - ball.pos.x,
            playerPalmWorldPos.y - ball.pos.y,
            playerPalmWorldPos.z - ball.pos.z,
          );
          const bodyHorizDist = Math.hypot(
            movementState.pos.x - ball.pos.x,
            movementState.pos.z - ball.pos.z,
          );
          if (
            palmDist <= 0.92 ||
            (bodyHorizDist <= 1.05 && ball.pos.y >= 1.60 && ball.pos.y <= 3.35)
          ) {
            ballBlockedThisShot = true;
            missNotifiedThisShot = true;
            reboundCooldown = 0.28;
            playerMatchBlocks += 1;

            const swatX = ball.pos.x - movementState.pos.x;
            const swatZ = ball.pos.z - movementState.pos.z;
            const sLen = Math.hypot(swatX, swatZ) || 1;
            launchBall(
              ball,
              ball.pos,
              {
                x: (swatX / sLen) * 3.8 + (Math.random() - 0.5) * 1.4,
                y: 2.35,
                z: Math.max(1.2, (swatZ / sLen) * 3.2 + 1.8),
              },
              undefined,
              false,
            );
            ball.result = 'miss';
            ball.resultEmitted = true;
            hitStopTimer = 0.13;
            camTrauma = 0.78;
            fovPulse = -3.2;
            courtAudio.playBlock();
            courtAudio.playCrowdReaction('hype');
            emitSwishSparks(ball.pos, false);
            triggerHaptic([38, 18, 26]);
            armHighlight('block', 0.55, {
              x: ball.pos.x,
              y: Math.max(1.8, ball.pos.y),
              z: ball.pos.z,
            });
            onCourtCalloutRef.current?.({
              kind: 'block',
              title: 'БЛОК!',
              subtitle: 'НАКРЫЛ БРОСОК',
              screenPos: projectWorldToScreen({
                x: ball.pos.x,
                y: ball.pos.y + 0.35,
                z: ball.pos.z,
              }),
            });
          }
        }

        // Flying Ball Physics + Rebound Pickup / Return
        if (ballPhase === 'flying') {
          if (reboundCooldown > 0) {
            reboundCooldown = Math.max(0, reboundCooldown - simDt);
          }

          if (ballReturning) {
            ballReturnTimer = Math.min(1, ballReturnTimer + rawDt * 4.4);
            const t = 1 - Math.pow(1 - ballReturnTimer, 2);
            const handTargetX = movementState.pos.x + Math.cos(animSnap.facingYaw) * 0.25;
            const handTargetZ = movementState.pos.z - Math.sin(animSnap.facingYaw) * 0.25;
            ball.pos.x = THREE.MathUtils.lerp(ballReturnStart.x, handTargetX, t);
            ball.pos.z = THREE.MathUtils.lerp(ballReturnStart.z, handTargetZ, t);
            ball.pos.y =
              THREE.MathUtils.lerp(ballReturnStart.y, 1.05, t) + Math.sin(t * Math.PI) * 0.52;

            ballMesh.position.set(ball.pos.x, ball.pos.y, ball.pos.z);
            ballMesh.scale.set(1, 1, 1);
            ballMesh.rotation.x += rawDt * 9;

            if (ballReturnTimer >= 1) {
              hasBall = true;
              ballHolder = 'player';
              ballReturning = false;
              ballPhase = 'in_hand';
              playerAnimator.triggerCatchRebound();
              courtAudio.playDribbleBounce(0.45);
              triggerHaptic(10);
            }
          } else {
            const events = stepBallPhysics(ball, simDt);

            for (let i = 0; i < events.length; i++) {
              const ev = events[i];
              if (ev.type === 'floor') {
                courtAudio.playBounce(ev.impactSpeed);
                emitFloorDust(ev.pos, ev.impactSpeed);
              } else if (ev.type === 'rim') {
                courtAudio.playRimClang(ev.impactSpeed);
                rimTiltVel -= Math.min(4.8, ev.impactSpeed * 0.58);
                camTrauma = Math.min(0.65, camTrauma + Math.min(0.45, ev.impactSpeed * 0.06));
                if (is1v1) {
                  resetShotClockOnRimHit(matchState);
                }
              } else if (ev.type === 'backboard') {
                courtAudio.playBackboardHit(ev.impactSpeed);
                camTrauma = Math.min(0.42, camTrauma + Math.min(0.28, ev.impactSpeed * 0.04));
              } else if (ev.type === 'score' && ev.shotResult) {
                if (is1v1) {
                  const basket = recordMatchBasket(
                    matchState,
                    shotShooter,
                    shotReleaseZone,
                    shotSeqId,
                  );
                  if (basket.violationNeedClear) {
                    courtAudio.playWhistle();
                    postBasketResetTimer = 0.55;
                    onCourtCalloutRef.current?.({
                      kind: 'need_clear',
                      title: 'CLEAR!',
                      subtitle: 'НЕ ВЫШЕЛ ЗА ДУГУ',
                      screenPos: projectWorldToScreen({
                        x: COURT_CONSTANTS.RIM_X,
                        y: COURT_CONSTANTS.RIM_Y + 0.35,
                        z: COURT_CONSTANTS.RIM_Z,
                      }),
                    });
                  } else if (basket.counted) {
                    courtAudio.playSwish();
                    emitSwishSparks(
                      ev.pos,
                      ev.shotResult === 'swish' || ev.shotResult === 'dunk',
                    );
                    if (ev.shotResult === 'swish') {
                      hitStopTimer = 0.11;
                      fovPulse = -3.4;
                    } else if (ev.shotResult !== 'dunk') {
                      fovPulse = -1.8;
                    }
                    const screenPos = projectWorldToScreen({
                      x: COURT_CONSTANTS.RIM_X,
                      y: COURT_CONSTANTS.RIM_Y + 0.35,
                      z: COURT_CONSTANTS.RIM_Z,
                    });
                    if (shotShooter === 'player') {
                      playerAnimator.triggerReaction(
                        ev.shotResult === 'swish' ? 'swish' : 'make',
                      );
                      if (basket.winner === 'player') {
                        armHighlight('game_winner', 0.48, {
                          x: COURT_CONSTANTS.RIM_X,
                          y: COURT_CONSTANTS.RIM_Y - 0.3,
                          z: COURT_CONSTANTS.RIM_Z + 0.3,
                        });
                      } else if (shotReleaseZone === 3 && ev.shotResult === 'swish') {
                        armHighlight('three_swish', 0.48, {
                          x: COURT_CONSTANTS.RIM_X,
                          y: COURT_CONSTANTS.RIM_Y - 0.2,
                          z: COURT_CONSTANTS.RIM_Z + 0.3,
                        });
                      }
                      onShotResolvedRef.current({
                        scorer: 'player',
                        result: ev.shotResult,
                        zonePoints: shotReleaseZone,
                        styleBonus: shotHadStyleBonus,
                        screenPos,
                      });
                    } else {
                      opponentAnimator.triggerReaction(
                        ev.shotResult === 'swish' ? 'swish' : 'make',
                      );
                      onCourtCalloutRef.current?.({
                        kind: 'cpu_score',
                        title: `СОП +${basket.pointsAwarded}`,
                        subtitle: ev.shotResult === 'swish' ? 'ЧИСТО' : 'МЯЧ В КОЛЬЦЕ',
                        screenPos,
                      });
                      courtAudio.playCrowdReaction('normal');
                    }
                    if (basket.winner !== null) {
                      courtAudio.playBuzzer();
                      courtAudio.playCrowdReaction('hype');
                      emitMatchStateIfChanged(true);
                    } else {
                      postBasketResetTimer = 0.65;
                    }
                  }
                  shotHadStyleBonus = false;
                } else {
                  if (ev.shotResult === 'swish') {
                    courtAudio.playSwish();
                    hitStopTimer = 0.11;
                    fovPulse = -3.4;
                    playerAnimator.triggerReaction(isOnFireRef.current ? 'on_fire' : 'swish');
                  } else if (ev.shotResult === 'dunk') {
                    courtAudio.playSwish();
                  } else {
                    courtAudio.playSwish();
                    fovPulse = -1.8;
                    playerAnimator.triggerReaction(isOnFireRef.current ? 'on_fire' : 'make');
                  }
                  emitSwishSparks(
                    ev.pos,
                    ev.shotResult === 'swish' || ev.shotResult === 'dunk',
                  );
                  if (shotReleaseZone === 3 && ev.shotResult === 'swish') {
                    armHighlight('three_swish', 0.48, {
                      x: COURT_CONSTANTS.RIM_X,
                      y: COURT_CONSTANTS.RIM_Y - 0.2,
                      z: COURT_CONSTANTS.RIM_Z + 0.3,
                    });
                  }
                  const screenPos = projectWorldToScreen({
                    x: COURT_CONSTANTS.RIM_X,
                    y: COURT_CONSTANTS.RIM_Y + 0.35,
                    z: COURT_CONSTANTS.RIM_Z,
                  });
                  onShotResolvedRef.current({
                    scorer: 'player',
                    result: ev.shotResult,
                    zonePoints: shotReleaseZone,
                    styleBonus: shotHadStyleBonus,
                    screenPos,
                  });
                  shotHadStyleBonus = false;
                }
              }
            }

            if (!ball.scored && ball.result === 'miss' && !missNotifiedThisShot) {
              missNotifiedThisShot = true;
              if (shotShooter === 'player') {
                playerAnimator.triggerReaction('miss');
                const screenPos = projectWorldToScreen({
                  x: COURT_CONSTANTS.RIM_X,
                  y: COURT_CONSTANTS.RIM_Y + 0.25,
                  z: COURT_CONSTANTS.RIM_Z,
                });
                onShotResolvedRef.current({
                  scorer: 'player',
                  result: 'miss',
                  zonePoints: shotReleaseZone,
                  styleBonus: false,
                  screenPos,
                });
              }
              shotHadStyleBonus = false;
            }

            ballMesh.position.set(ball.pos.x, ball.pos.y, ball.pos.z);
            ballMesh.scale.set(1, 1, 1);
            const spinMag = Math.hypot(ball.spin.x, ball.spin.y, ball.spin.z);
            if (spinMag > 0.01) {
              _vec3A.set(ball.spin.x / spinMag, ball.spin.y / spinMag, ball.spin.z / spinMag);
              _quatA.setFromAxisAngle(_vec3A, spinMag * simDt);
              ballMesh.quaternion.premultiply(_quatA).normalize();
            }

            // Fire trail when В ОГНЕ / ЛЕГЕНДА
            if (isOnFireRef.current && !ball.touchedFloor && curState === 'playing' && shotShooter === 'player') {
              fireTrailTimer += simDt;
              if (fireTrailTimer >= 0.016) {
                fireTrailTimer = 0;
                const hot = Math.random() > 0.35;
                spawnParticle(
                  ball.pos.x + (Math.random() - 0.5) * 0.08,
                  ball.pos.y + (Math.random() - 0.5) * 0.08,
                  ball.pos.z + (Math.random() - 0.5) * 0.08,
                  (Math.random() - 0.5) * 0.35,
                  0.6 + Math.random() * 0.8,
                  (Math.random() - 0.5) * 0.35,
                  0.065 + Math.random() * 0.04,
                  0.32,
                  -1.2,
                  1.0,
                  isLegendaryRef.current ? (hot ? 0.85 : 0.45) : hot ? 0.65 : 0.32,
                  isLegendaryRef.current ? 0.22 : hot ? 0.14 : 0.06,
                );
              }
            }

            // Rebound Pickup
            if (is1v1) {
              const canLiveRebound =
                postBasketResetTimer <= 0 &&
                !ball.scored &&
                reboundCooldown <= 0 &&
                (ball.touchedFloor || ball.touchedRim || ball.touchedBackboard || ball.age > 0.95);

              if (canLiveRebound) {
                const playerJumpReb =
                  animSnap.state === 'DEF_BLOCK' || animSnap.state === 'DEF_CONTEST';
                const playerMaxY = playerJumpReb ? 2.65 : 1.52;
                const distPl = Math.hypot(
                  ball.pos.x - movementState.pos.x,
                  ball.pos.z - movementState.pos.z,
                );

                const oppState = opponentAnimator.getSnapshot().state;
                const oppJumpReb = oppState === 'DEF_BLOCK' || oppState === 'DEF_CONTEST';
                const oppMaxY = oppJumpReb ? 2.55 : 1.46;
                const distCpu = Math.hypot(
                  ball.pos.x - defenderBrain.pos.x,
                  ball.pos.z - defenderBrain.pos.z,
                );

                const playerGrab = ball.pos.y <= playerMaxY && distPl <= 0.92;
                const cpuGrab = ball.pos.y <= oppMaxY && distCpu <= 0.88;

                if (playerGrab || cpuGrab) {
                  const winnerReb: PossessionOwner =
                    playerGrab && (!cpuGrab || distPl <= distCpu) ? 'player' : 'cpu';

                  if (winnerReb === 'player') {
                    hasBall = true;
                    ballHolder = 'player';
                    ballPhase = 'in_hand';
                    ballReturning = false;
                    playerAnimator.triggerCatchRebound();
                    courtAudio.playDribbleBounce(0.55);
                    triggerHaptic(14);
                    if (matchState.possession !== 'player') {
                      applyMatchTurnover(matchState, 'player', 'rebound');
                      onCourtCalloutRef.current?.({
                        kind: 'need_clear',
                        title: 'ПОДБОР!',
                        subtitle: 'ВЫЙДИ ЗА ДУГУ!',
                        screenPos: projectWorldToScreen({
                          x: movementState.pos.x,
                          y: 2.3,
                          z: movementState.pos.z,
                        }),
                      });
                    } else {
                      onCourtCalloutRef.current?.({
                        kind: 'cleared',
                        title: 'ПОДБОР В АТАКЕ!',
                        screenPos: projectWorldToScreen({
                          x: movementState.pos.x,
                          y: 2.3,
                          z: movementState.pos.z,
                        }),
                      });
                    }
                  } else {
                    hasBall = false;
                    ballHolder = 'cpu';
                    ballPhase = 'in_hand';
                    ballReturning = false;
                    opponentAnimator.triggerCatchRebound();
                    courtAudio.playDribbleBounce(0.5);
                    if (matchState.possession !== 'cpu') {
                      applyMatchTurnover(matchState, 'cpu', 'rebound');
                      onCourtCalloutRef.current?.({
                        kind: 'check_ball',
                        title: 'ПОДБОР СОПЕРНИКА',
                        screenPos: projectWorldToScreen({
                          x: defenderBrain.pos.x,
                          y: 2.25,
                          z: defenderBrain.pos.z,
                        }),
                      });
                    }
                  }
                }
              }

              // Safety out-of-bounds recovery in 1v1
              if (
                postBasketResetTimer <= 0 &&
                !ball.scored &&
                (ball.pos.y < -1.5 ||
                  Math.abs(ball.pos.x) > 8.15 ||
                  Math.abs(ball.pos.z) > 8.15 ||
                  (ball.settled && ball.age > 2.4) ||
                  ball.age > 5.5)
              ) {
                const nextOwner: PossessionOwner =
                  shotShooter === 'player' ? 'cpu' : 'player';
                applyMatchTurnover(matchState, nextOwner, 'shot_clock');
                applyCheckBallSetup();
              }
            } else {
              // Auto-Rebound Pickup in Arcade / Practice
              const canAutoPickup =
                reboundCooldown <= 0 &&
                (ball.touchedFloor || ball.scored || ball.age > 1.35) &&
                ball.pos.y <= 1.45;
              if (canAutoPickup) {
                const distXZ = Math.hypot(
                  ball.pos.x - movementState.pos.x,
                  ball.pos.z - movementState.pos.z,
                );
                if (distXZ <= 0.86) {
                  hasBall = true;
                  ballHolder = 'player';
                  ballPhase = 'in_hand';
                  ballReturning = false;
                  playerAnimator.triggerCatchRebound();
                  courtAudio.playDribbleBounce(0.55);
                  triggerHaptic(14);
                }
              }

              // Safety auto-return if ball settles far away or flies past fence
              if (
                !ballReturning &&
                ballPhase === 'flying' &&
                (ball.pos.y < -1.5 ||
                  Math.abs(ball.pos.x) > 8.15 ||
                  Math.abs(ball.pos.z) > 8.15 ||
                  (ball.settled && ball.age > 2.2) ||
                  ball.age > 5.0)
              ) {
                ballReturning = true;
                ballReturnTimer = 0;
                ballReturnStart.x = Math.max(-7.5, Math.min(7.5, ball.pos.x));
                ballReturnStart.y = Math.max(0.2, ball.pos.y);
                ballReturnStart.z = Math.max(-7.5, Math.min(7.5, ball.pos.z));
              }
            }
          }
        } else {
          // Ball in active ball-handler's hands / dribble
          if (ballHolder === 'cpu' && hasOpponent) {
            ballMesh.position.copy(oppBallWorldPos);
            const sq = opponentAnimator.getPose().ballSquash;
            const sy = 1 - 0.1 * sq;
            const sxz = 1 + 0.06 * sq;
            ballMesh.scale.set(sxz, sy, sxz);
            if (opponentAnimator.getPose().ballControl === 'dribble') {
              ballMesh.rotation.x += rawDt * 2.4;
            }
          } else {
            ballMesh.position.copy(animBallWorldPos);
            const sq = playerPose.ballSquash;
            const sy = 1 - 0.1 * sq;
            const sxz = 1 + 0.06 * sq;
            ballMesh.scale.set(sxz, sy, sxz);
            if (playerPose.ballControl === 'dribble') {
              ballMesh.rotation.x += rawDt * 2.4;
            }
          }
        }

        // Sync Glowing Green CLEAR Arc Indicator along 3PT line
        clearArcMesh.visible =
          is1v1 &&
          curState === 'playing' &&
          matchState.needsClear &&
          matchState.possession === 'player' &&
          ballHolder === 'player';
        if (clearArcMesh.visible) {
          clearArcMat.opacity = 0.52 + Math.sin(elapsedTotal * 5.2) * 0.24;
        }

        // Sync Under-Foot Court Ring + Stamina Arc + Direction Chevron
        courtRingGroup.position.set(animSnap.playerPos.x, 0.022, animSnap.playerPos.z);
        courtRingGroup.visible = curState === 'playing';
        if (curState === 'playing') {
          if (ankleBreakerBuffTimer > 0) {
            zoneRingMat.color.setHex(0xfde047);
            zoneRingMat.opacity = 0.98;
          } else if (isLegendaryRef.current) {
            zoneRingMat.color.setHex(0xff5a1f);
            zoneRingMat.opacity = 0.96;
          } else if (isOnFireRef.current) {
            zoneRingMat.color.setHex(0xf97316);
            zoneRingMat.opacity = 0.94;
          } else if (isPlayerDefending) {
            zoneRingMat.color.setHex(0x38bdf8);
            zoneRingMat.opacity = 0.90;
          } else if (currentZonePoints === 3) {
            zoneRingMat.color.setHex(0xfbbf24);
            zoneRingMat.opacity = 0.94;
          } else {
            zoneRingMat.color.setHex(0xf8fafc);
            zoneRingMat.opacity = 0.92;
          }

          const filledSegs = Math.round(movementState.stamina * STAMINA_SEGS);
          for (let i = 0; i < STAMINA_SEGS; i++) {
            if (i < filledSegs) {
              const ang = (i / STAMINA_SEGS) * Math.PI * 2 - Math.PI / 2;
              const rad = 0.655;
              _mat4A.makeRotationY(-ang + Math.PI / 2);
              _mat4A.setPosition(Math.cos(ang) * rad, 0.003, Math.sin(ang) * rad);
              staminaInst.setMatrixAt(i, _mat4A);
              if (movementState.staminaExhausted) {
                _colorA.setRGB(0.96, 0.28, 0.26);
              } else if (movementState.isSprinting) {
                _colorA.setRGB(0.98, 0.75, 0.14);
              } else {
                _colorA.setRGB(0.22, 0.88, 0.62);
              }
              staminaInst.setColorAt(i, _colorA);
            } else {
              _mat4A.makeScale(0, 0, 0);
              staminaInst.setMatrixAt(i, _mat4A);
            }
          }
          staminaInst.instanceMatrix.needsUpdate = true;
          if (staminaInst.instanceColor) staminaInst.instanceColor.needsUpdate = true;

          if (movementState.speed > 0.38 && !animSnap.isMovementLocked) {
            chevronMesh.visible = true;
            const moveAng = Math.atan2(movementState.velX, movementState.velZ);
            chevronMesh.position.set(Math.sin(moveAng) * 0.76, 0.005, Math.cos(moveAng) * 0.76);
            chevronMesh.rotation.z = moveAng - Math.PI;
            chevronMat.color.setHex(movementState.isSprinting ? 0xf97316 : 0xfbbf24);
          } else {
            chevronMesh.visible = false;
          }
        }

        // Ball contact shadow
        const bx = ballMesh.position.x;
        const by = Math.max(0.12, ballMesh.position.y);
        const bz = ballMesh.position.z;
        ballShadow.position.set(bx, 0.016, bz);
        const heightNorm = Math.min(1, (by - 0.12) / 4.2);
        const shadowScale = 0.88 + heightNorm * 1.15;
        ballShadow.scale.set(shadowScale, shadowScale, 1);
        ballShadowMat.opacity = Math.max(0.06, 0.44 * (1 - heightNorm * 0.82));

        // Update ball ribbon trail & dunk landing shockwave VFX
        if (ballPhase === 'flying' && !ball.touchedFloor && !ballReturning) {
          if (trailActiveCount === 0) {
            for (let i = 0; i < TRAIL_LEN; i++) {
              trailHistory[i].set(ball.pos.x, ball.pos.y, ball.pos.z);
            }
          } else {
            for (let i = TRAIL_LEN - 1; i > 0; i--) {
              trailHistory[i].copy(trailHistory[i - 1]);
            }
            trailHistory[0].set(ball.pos.x, ball.pos.y, ball.pos.z);
          }
          trailActiveCount = Math.min(TRAIL_LEN, trailActiveCount + 1);

          if (trailActiveCount >= 2) {
            trailMesh.visible = true;
            const widthBase = isLegendaryRef.current
              ? 0.15
              : isOnFireRef.current
                ? 0.125
                : 0.068;
            if (isLegendaryRef.current) {
              trailMat.color.setRGB(1.85, 1.45, 0.55);
              trailMat.opacity = 0.78;
            } else if (isOnFireRef.current) {
              trailMat.color.setRGB(1.65, 0.72, 0.18);
              trailMat.opacity = 0.72;
            } else {
              trailMat.color.setRGB(1.15, 0.78, 0.45);
              trailMat.opacity = 0.36;
            }

            for (let i = 0; i < TRAIL_LEN; i++) {
              const cur = trailHistory[i];
              const next = trailHistory[Math.min(TRAIL_LEN - 1, i + 1)];
              const prev = trailHistory[Math.max(0, i - 1)];
              _vec3A.subVectors(prev, next);
              if (_vec3A.lengthSq() < 1e-6) _vec3A.set(0, 0, -1);
              _vec3B.subVectors(camera.position, cur).normalize();
              _vec3C.crossVectors(_vec3A, _vec3B);
              if (_vec3C.lengthSq() < 1e-6) _vec3C.set(1, 0, 0);
              _vec3C.normalize();

              const taper = 1 - i / (TRAIL_LEN - 1);
              const hw = widthBase * (0.2 + 0.8 * taper);
              const baseIdx = i * 6;
              trailVerts[baseIdx] = cur.x + _vec3C.x * hw;
              trailVerts[baseIdx + 1] = cur.y + _vec3C.y * hw;
              trailVerts[baseIdx + 2] = cur.z + _vec3C.z * hw;
              trailVerts[baseIdx + 3] = cur.x - _vec3C.x * hw;
              trailVerts[baseIdx + 4] = cur.y - _vec3C.y * hw;
              trailVerts[baseIdx + 5] = cur.z - _vec3C.z * hw;
            }
            trailPosAttr.needsUpdate = true;
          }
        } else {
          trailActiveCount = 0;
          trailMesh.visible = false;
        }

        if (shockwaveTimer > 0) {
          shockwaveTimer = Math.max(0, shockwaveTimer - rawDt);
          const p = 1 - shockwaveTimer / 0.36;
          shockwaveMesh.scale.setScalar(0.6 + p * 3.8);
          shockwaveMat.opacity = (1 - p) * 0.65;
          if (shockwaveTimer <= 0) shockwaveMesh.visible = false;
        }

        // Record frame into zero-GC replay ring buffer & tick pending highlight follow-through
        if (curState === 'playing' || pendingHighlight !== null) {
          scratchRecordFrame.t = elapsedTotal;
          scratchRecordFrame.ballPos.x = ballMesh.position.x;
          scratchRecordFrame.ballPos.y = ballMesh.position.y;
          scratchRecordFrame.ballPos.z = ballMesh.position.z;
          scratchRecordFrame.ballQuat.x = ballMesh.quaternion.x;
          scratchRecordFrame.ballQuat.y = ballMesh.quaternion.y;
          scratchRecordFrame.ballQuat.z = ballMesh.quaternion.z;
          scratchRecordFrame.ballQuat.w = ballMesh.quaternion.w;
          scratchRecordFrame.ballScale.x = ballMesh.scale.x;
          scratchRecordFrame.ballScale.y = ballMesh.scale.y;
          scratchRecordFrame.ballScale.z = ballMesh.scale.z;
          scratchRecordFrame.ballVisible = ballMesh.visible;
          scratchRecordFrame.rimTiltAngle = rimTiltAngle;
          scratchRecordFrame.playerPos.x = animSnap.playerPos.x;
          scratchRecordFrame.playerPos.y = animSnap.playerPos.y;
          scratchRecordFrame.playerPos.z = animSnap.playerPos.z;
          scratchRecordFrame.playerYaw = animSnap.facingYaw;
          scratchRecordFrame.playerState = animSnap.state;
          copyPoseInto(scratchRecordFrame.playerPose, playerPose);
          const oppSnapRec = opponentAnimator.getSnapshot();
          scratchRecordFrame.opponentVisible = isOpponentRigVisible();
          scratchRecordFrame.opponentPos.x = oppSnapRec.playerPos.x;
          scratchRecordFrame.opponentPos.y = oppSnapRec.playerPos.y;
          scratchRecordFrame.opponentPos.z = oppSnapRec.playerPos.z;
          scratchRecordFrame.opponentYaw = oppSnapRec.facingYaw;
          scratchRecordFrame.opponentState = oppSnapRec.state;
          copyPoseInto(scratchRecordFrame.opponentPose, opponentAnimator.getPose());
          recordReplayFrame(replayBuffer, scratchRecordFrame);

          if (pendingHighlight !== null) {
            pendingHighlight.delayTimer -= rawDt;
            if (pendingHighlight.delayTimer <= 0) {
              const kind = pendingHighlight.kind;
              const focus = pendingHighlight.focusPos;
              pendingHighlight = null;
              const clip = captureHighlightClip(replayBuffer, kind, focus);
              if (clip) {
                capturedClip = clip;
                onHighlightCapturedRef.current?.(kind);
              }
            }
          }
        }

        // Shot-in-flight notification for Arcade 00:00 Buzzer-Beater grace window
        const nowShotInFlight =
          curState === 'playing' &&
          shotShooter === 'player' &&
          (ballPhase === 'jumping' ||
            (ballPhase === 'flying' &&
              !ballReturning &&
              !ball.touchedFloor &&
              !ball.resultEmitted));
        if (nowShotInFlight !== prevShotInFlight) {
          prevShotInFlight = nowShotInFlight;
          onShotInFlightChangeRef.current?.(nowShotInFlight);
        }

        stepNetPhysics(simDt);
        stepParticles(rawDt);

        // 19. Dynamic 3rd-Person Camera Choreography (Title Orbit / Locker Room Showcase / Gameplay)
        if (curState === 'title') {
          if (lockerPreviewActiveRef.current) {
            const orbitAng = Math.PI * 0.78 + elapsedTotal * 0.44;
            const orbitDist = 2.48;
            const px = animSnap.playerPos.x;
            const pz = animSnap.playerPos.z;
            const targetCamX = px + Math.sin(orbitAng) * orbitDist;
            const targetCamY = 1.22 + Math.sin(elapsedTotal * 0.65) * 0.06;
            const targetCamZ = pz + Math.cos(orbitAng) * orbitDist;
            // Offset look slightly right of player so player sits cleanly beside Locker Room drawer
            const lookOffsetRightX = Math.cos(orbitAng) * 0.46;
            const lookOffsetRightZ = -Math.sin(orbitAng) * 0.46;
            camPos.x = THREE.MathUtils.damp(camPos.x, targetCamX, 5.2, rawDt);
            camPos.y = THREE.MathUtils.damp(camPos.y, targetCamY, 5.2, rawDt);
            camPos.z = THREE.MathUtils.damp(camPos.z, targetCamZ, 5.2, rawDt);
            camLook.x = THREE.MathUtils.damp(camLook.x, px + lookOffsetRightX, 5.6, rawDt);
            camLook.y = THREE.MathUtils.damp(camLook.y, 1.02, 5.6, rawDt);
            camLook.z = THREE.MathUtils.damp(camLook.z, pz + lookOffsetRightZ, 5.6, rawDt);
          } else {
            const orbitAng = elapsedTotal * 0.15;
            const targetCamX = Math.sin(orbitAng) * 4.4 + 0.5;
            const targetCamY = 1.92 + Math.sin(elapsedTotal * 0.28) * 0.22;
            const targetCamZ = 2.65 + Math.cos(orbitAng) * 0.9;
            camPos.x = THREE.MathUtils.damp(camPos.x, targetCamX, 3.2, rawDt);
            camPos.y = THREE.MathUtils.damp(camPos.y, targetCamY, 3.2, rawDt);
            camPos.z = THREE.MathUtils.damp(camPos.z, targetCamZ, 3.2, rawDt);
            camLook.x = THREE.MathUtils.damp(camLook.x, 0, 3.5, rawDt);
            camLook.y = THREE.MathUtils.damp(camLook.y, 1.92, 3.5, rawDt);
            camLook.z = THREE.MathUtils.damp(camLook.z, -4.6, 3.5, rawDt);
          }
        } else {
          const px = animSnap.playerPos.x;
          const pz = animSnap.playerPos.z;
          // On defense in 1v1, blend aim target slightly toward CPU ball-handler so rival never slips out of frame
          const anchorTargetX = isPlayerDefending
            ? THREE.MathUtils.lerp(COURT_CONSTANTS.RIM_X, defenderBrain.pos.x, 0.35)
            : COURT_CONSTANTS.RIM_X;
          const anchorTargetZ = isPlayerDefending
            ? THREE.MathUtils.lerp(COURT_CONSTANTS.RIM_Z, defenderBrain.pos.z, 0.35)
            : COURT_CONSTANTS.RIM_Z;

          const toRimX = anchorTargetX - px;
          const toRimZ = anchorTargetZ - pz;
          const rimDist = Math.hypot(toRimX, toRimZ) || 1;
          const fwdX = toRimX / rimDist;
          const fwdZ = toRimZ / rimDist;
          const rightX = -fwdZ;
          const rightZ = fwdX;

          const mode = cameraViewRef.current;
          let backDist = mode === 'close' ? 2.15 : mode === 'wide' ? 4.65 : 3.55;
          let sideOffset = mode === 'close' ? 0.44 : mode === 'wide' ? 0.68 : 0.56;
          let camHeight = mode === 'close' ? 1.62 : mode === 'wide' ? 2.08 : 1.58;

          if (currentZonePoints === 3 || isPlayerDefending) {
            backDist += 0.35;
            camHeight += 0.08;
          }

          if (animSnap.state === 'HOLD_AIM') {
            backDist -= mode === 'close' ? 0.12 : 0.28;
            camHeight -= 0.05;
          } else if (
            animSnap.state === 'DUNK' ||
            animSnap.state === 'RIM_HANG' ||
            animSnap.state === 'LAYUP'
          ) {
            backDist = Math.min(backDist, 2.55);
            camHeight -= 0.16;
          } else if (animSnap.state === 'JUMP_SHOT' || animSnap.state === 'FADEAWAY') {
            camHeight += 0.22;
            backDist -= 0.15;
          }

          // Clamp cleanly inside fenced court
          const maxBackX =
            Math.abs(fwdX) > 0.08
              ? ((fwdX > 0 ? px - -7.55 : 7.55 - px) - Math.abs(rightX * sideOffset)) /
                Math.abs(fwdX)
              : 10;
          const maxBackZ =
            Math.abs(fwdZ) > 0.08
              ? ((fwdZ > 0 ? pz - -7.55 : 7.55 - pz) - Math.abs(rightZ * sideOffset)) /
                Math.abs(fwdZ)
              : 10;
          backDist = Math.max(1.65, Math.min(backDist, maxBackX, maxBackZ));

          let targetX = px - fwdX * backDist + rightX * sideOffset;
          let targetY = camHeight;
          let targetZ = pz - fwdZ * backDist + rightZ * sideOffset;

          let lookX = isPlayerDefending
            ? THREE.MathUtils.lerp(px + fwdX * 5.0, defenderBrain.pos.x, 0.38)
            : px + fwdX * 5.2;
          let lookY = mode === 'close' ? 2.12 : mode === 'wide' ? 1.82 : 1.88;
          let lookZ = isPlayerDefending
            ? THREE.MathUtils.lerp(pz + fwdZ * 5.0, defenderBrain.pos.z, 0.38)
            : pz + fwdZ * 5.2;

          if (!hasBall && ballPhase === 'flying' && !ball.touchedFloor && !ballReturning) {
            const flightT = Math.min(1, ball.age / 0.85);
            const push = 0.16 * flightT;
            targetX = THREE.MathUtils.lerp(targetX, COURT_CONSTANTS.RIM_X, push * 0.42);
            targetZ = THREE.MathUtils.lerp(targetZ, COURT_CONSTANTS.RIM_Z, push * 0.42);
            targetY += Math.max(0, (ball.pos.y - 1.8) * 0.12);
            lookX = THREE.MathUtils.lerp(
              lookX,
              COURT_CONSTANTS.RIM_X * 0.78 + ball.pos.x * 0.22,
              0.52,
            );
            lookY = THREE.MathUtils.lerp(lookY, Math.min(3.85, Math.max(2.05, ball.pos.y)), 0.34);
            lookZ = THREE.MathUtils.lerp(lookZ, COURT_CONSTANTS.RIM_Z, 0.52);
          }

          camPos.x = THREE.MathUtils.damp(camPos.x, targetX, 6.8, rawDt);
          camPos.y = THREE.MathUtils.damp(camPos.y, targetY, 6.8, rawDt);
          camPos.z = THREE.MathUtils.damp(camPos.z, targetZ, 6.8, rawDt);
          camLook.x = THREE.MathUtils.damp(camLook.x, lookX, 8.0, rawDt);
          camLook.y = THREE.MathUtils.damp(camLook.y, lookY, 8.0, rawDt);
          camLook.z = THREE.MathUtils.damp(camLook.z, lookZ, 8.0, rawDt);
        }

        // Dynamic FOV: mode base + sprint +4° boost + hit-stop pulse
        fovPulse = THREE.MathUtils.damp(fovPulse, 0, 8.5, rawDt);
        const targetSprintFov =
          curState === 'playing' && movementState.isSprinting ? 4.0 : 0.0;
        sprintFovOffset = THREE.MathUtils.damp(sprintFovOffset, targetSprintFov, 7.5, rawDt);
        const viewFov =
          curState === 'title'
            ? lockerPreviewActiveRef.current
              ? 46
              : 60
            : cameraViewRef.current === 'close'
              ? 56
              : cameraViewRef.current === 'wide'
                ? 64
                : 60;
        const targetFov = viewFov + sprintFovOffset + fovPulse;
        if (Math.abs(camera.fov - targetFov) > 0.02) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }

        camera.position.copy(camPos);
        const inspectCam = (window as unknown as { __INSPECT_CAM?: string }).__INSPECT_CAM;
        if (inspectCam) {
          const px = animSnap.playerPos.x;
          const pz = animSnap.playerPos.z;
          const yaw = animSnap.facingYaw;
          const fwdX = -Math.sin(yaw);
          const fwdZ = -Math.cos(yaw);
          const rightX = Math.cos(yaw);
          const rightZ = -Math.sin(yaw);
          if (inspectCam === 'front') {
            camera.position.set(px + fwdX * 1.95, 1.12, pz + fwdZ * 1.95);
            camLook.set(px, 1.02, pz);
          } else if (inspectCam === 'side') {
            camera.position.set(px + rightX * 2.25, 1.05, pz + rightZ * 2.25);
            camLook.set(px, 0.96, pz);
          } else if (inspectCam === 'rear') {
            camera.position.set(px - fwdX * 2.05, 1.12, pz - fwdZ * 2.05);
            camLook.set(px, 1.02, pz);
          } else if (inspectCam === 'dunk_side') {
            camera.position.set(2.35, 2.35, -4.15);
            camLook.set(0, 2.35, -4.95);
          } else if (inspectCam === 'shot_side') {
            camera.position.set(px + rightX * 2.45, 1.45, pz + rightZ * 2.45);
            camLook.set(px, 1.38, pz);
          }
          camera.fov = 52;
          camera.updateProjectionMatrix();
        }
        if (camTrauma > 0.002) {
          const shake = camTrauma * camTrauma * 0.1;
          camera.position.x += (Math.random() - 0.5) * shake;
          camera.position.y += (Math.random() - 0.5) * shake;
          camTrauma = Math.max(0, camTrauma - rawDt * 3.8);
        }
        camera.lookAt(camLook);
        camera.updateMatrixWorld();

        // 20. Emit 60Hz Telemetry (DOM ref updates) + Throttled Discrete HUD Sync
        if (curState === 'playing') {
          const rimDist = Math.hypot(
            movementState.pos.x - COURT_CONSTANTS.RIM_X,
            movementState.pos.z - COURT_CONSTANTS.RIM_Z,
          );
          const greenWin = computeGreenWindow({
            distMeters: rimDist,
            isMoving: movementState.speed > 0.75,
            styleBonus: animSnap.crossoverStyleActive,
            stamina: movementState.stamina,
            contestLevel: hasOpponent ? currentContestLevel : 'open',
            ankleBreakerBuff: ankleBreakerBuffTimer > 0,
          });
          const meterVal = isChargingNow ? computeShotMeterValue(shotChargeSec) : 0;
          const meterAnchor = projectWorldToScreen({
            x: animSnap.playerPos.x + 0.45,
            y: 1.92,
            z: animSnap.playerPos.z,
          });

          onFrameTelemetryRef.current?.({
            joystickActive: inputSnap.joystick.active,
            joystickOriginX: inputSnap.joystick.originX,
            joystickOriginY: inputSnap.joystick.originY,
            joystickKnobX: inputSnap.joystick.knobX,
            joystickKnobY: inputSnap.joystick.knobY,
            stamina: movementState.stamina,
            staminaExhausted: movementState.staminaExhausted,
            sprintHeld: inputSnap.sprintPointerActive || movementState.isSprinting,
            shootHeld: inputSnap.shootPointerActive || isChargingNow,
            shotMeterVisible: isChargingNow,
            shotMeterValue: meterVal,
            greenMin: greenWin.min,
            greenMax: greenWin.max,
            meterScreenX: meterAnchor.x,
            meterScreenY: meterAnchor.y,
          });

          const ankleBuffActive = ankleBreakerBuffTimer > 0;
          staminaSyncTimer += rawDt;
          const staminaDelta = Math.abs(movementState.stamina - lastHudStamina);
          if (
            currentZonePoints !== lastHudZone ||
            currentActionKind !== lastHudAction ||
            hasBall !== lastHudHasBall ||
            animSnap.crossoverStyleActive !== lastHudStyle ||
            currentContestLevel !== lastHudContest ||
            ankleBuffActive !== lastHudAnkleBuff ||
            (staminaSyncTimer >= 0.22 && staminaDelta >= 0.03)
          ) {
            lastHudZone = currentZonePoints;
            lastHudAction = currentActionKind;
            lastHudHasBall = hasBall;
            lastHudStyle = animSnap.crossoverStyleActive;
            lastHudStamina = movementState.stamina;
            lastHudContest = currentContestLevel;
            lastHudAnkleBuff = ankleBuffActive;
            staminaSyncTimer = 0;
            onHudSyncRef.current({
              zonePoints: currentZonePoints,
              actionKind: currentActionKind,
              hasBall,
              crossoverStyleActive: animSnap.crossoverStyleActive,
              stamina: movementState.stamina,
              contestLevel: currentContestLevel,
              ankleBreakerBuff: ankleBuffActive,
            });
          }

          emitMatchStateIfChanged(false);
        }
      }

      if (isPostProcessingActive()) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 40);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    if (isSoftwareGl) {
      tick();
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      domEl.removeEventListener('pointerdown', onCanvasPointerDown);
      domEl.removeEventListener('pointermove', onCanvasPointerMove);
      domEl.removeEventListener('pointerup', onCanvasPointerUp);
      domEl.removeEventListener('pointercancel', onCanvasPointerUp);
      domEl.removeEventListener('contextmenu', onContextMenu);
      domEl.removeEventListener('webglcontextlost', handleContextLost);
      window.removeEventListener('keydown', onWindowKeyDown);
      window.removeEventListener('keyup', onWindowKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sceneHandleRef) {
        sceneHandleRef.current = null;
      }
      bloomPass.dispose();
      composer.dispose();
      activeEnvTarget.dispose();
      pmremGenerator.dispose();
      for (const item of disposables) {
        item.dispose();
      }
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, [sceneHandleRef]);

  return (
    <div
      ref={mountRef}
      data-testid="court-canvas-mount"
      className="fixed inset-0 w-full h-full overflow-hidden"
    />
  );
}
