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
  JERSEY_KITS,
  createCityWindowsTexture,
  createPlayerKitTextures,
  loadLocalPbrTextures,
} from './textures';
import { createPlayerRig, type KitAppearance } from './playerModel';
import { PlayerAnimator, applyPlayerPoseToRig } from './playerAnimator';
import {
  createMovementState,
  getContextualActionKind,
  getShotZonePoints,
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
import { courtAudio, triggerHaptic } from './audio';
import type {
  ActionButtonKind,
  CameraViewMode,
  GameState,
  GraphicsQuality,
  JerseyKitId,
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
  isOnFire: boolean;
  isLegendary: boolean;
  cameraView: CameraViewMode;
  kitId: JerseyKitId;
  graphicsQuality: GraphicsQuality;
  resetSignal: number;
  sceneHandleRef?: MutableRefObject<SceneControllerHandle | null>;
  onFirstThrow: () => void;
  onHudSync: (patch: SceneHudPatch) => void;
  onFrameTelemetry?: (telemetry: SceneFrameTelemetry) => void;
  onCameraCycleRequest?: () => void;
  onTimingFeedback?: (grade: ShotTimingGrade | 'dunk', screenPos: { x: number; y: number }) => void;
  onShotResolved: (outcome: SceneShotOutcome) => void;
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
  isOnFire,
  isLegendary,
  cameraView,
  kitId,
  graphicsQuality,
  resetSignal,
  sceneHandleRef,
  onFirstThrow,
  onHudSync,
  onFrameTelemetry,
  onCameraCycleRequest,
  onTimingFeedback,
  onShotResolved,
}: BasketballSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  // Refs synced from React props without tearing down the WebGL canvas
  const gameStateRef = useRef<GameState>(gameState);
  const isOnFireRef = useRef<boolean>(isOnFire);
  const isLegendaryRef = useRef<boolean>(isLegendary);
  const cameraViewRef = useRef<CameraViewMode>(cameraView);
  const kitIdRef = useRef<JerseyKitId>(kitId);
  const graphicsQualityRef = useRef<GraphicsQuality>(graphicsQuality);
  const onFirstThrowRef = useRef(onFirstThrow);
  const onHudSyncRef = useRef(onHudSync);
  const onFrameTelemetryRef = useRef(onFrameTelemetry);
  const onCameraCycleRequestRef = useRef(onCameraCycleRequest);
  const onTimingFeedbackRef = useRef(onTimingFeedback);
  const onShotResolvedRef = useRef(onShotResolved);

  gameStateRef.current = gameState;
  isOnFireRef.current = isOnFire;
  isLegendaryRef.current = isLegendary;
  cameraViewRef.current = cameraView;
  kitIdRef.current = kitId;
  graphicsQualityRef.current = graphicsQuality;
  onFirstThrowRef.current = onFirstThrow;
  onHudSyncRef.current = onHudSync;
  onFrameTelemetryRef.current = onFrameTelemetry;
  onCameraCycleRequestRef.current = onCameraCycleRequest;
  onTimingFeedbackRef.current = onTimingFeedback;
  onShotResolvedRef.current = onShotResolved;

  const resetFlagRef = useRef<number>(resetSignal);
  const needsResetRef = useRef<boolean>(false);

  useEffect(() => {
    if (resetSignal !== resetFlagRef.current) {
      resetFlagRef.current = resetSignal;
      needsResetRef.current = true;
    }
  }, [resetSignal]);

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
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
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
    const initialHigh = graphicsQualityRef.current === 'high' && !isSoftwareGl;
    sunLight.shadow.mapSize.set(initialHigh ? 2048 : 1024, initialHigh ? 2048 : 1024);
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
    const pbr = loadLocalPbrTextures(maxAniso, (loadedSunsetEnv) => {
      if (disposed) return;
      const sunsetTarget = pmremGenerator.fromEquirectangular(loadedSunsetEnv);
      const prev = activeEnvTarget;
      activeEnvTarget = sunsetTarget;
      scene.environment = sunsetTarget.texture;
      prev.dispose();
    });
    const cityWinTex = createCityWindowsTexture();
    const glowTex = pbr.softGlow;

    track(pbr);
    track(cityWinTex);

    // 5b. 3D Streetball Player Kits, Skeletal Rig & Animator
    const kitAppearances: Record<JerseyKitId, KitAppearance> = {
      sunset: {
        textures: createPlayerKitTextures(JERSEY_KITS.sunset, maxAniso),
        jerseyBaseColor: JERSEY_KITS.sunset.jerseyBgShade,
        shortsBaseColor: JERSEY_KITS.sunset.shortsBg,
        headbandColor: JERSEY_KITS.sunset.headband,
        trimColor: JERSEY_KITS.sunset.trimPrimary,
      },
      concrete: {
        textures: createPlayerKitTextures(JERSEY_KITS.concrete, maxAniso),
        jerseyBaseColor: JERSEY_KITS.concrete.jerseyBgShade,
        shortsBaseColor: JERSEY_KITS.concrete.shortsBg,
        headbandColor: JERSEY_KITS.concrete.headband,
        trimColor: JERSEY_KITS.concrete.trimPrimary,
      },
      night: {
        textures: createPlayerKitTextures(JERSEY_KITS.night, maxAniso),
        jerseyBaseColor: JERSEY_KITS.night.jerseyBgShade,
        shortsBaseColor: JERSEY_KITS.night.shortsBg,
        headbandColor: JERSEY_KITS.night.headband,
        trimColor: JERSEY_KITS.night.trimPrimary,
      },
    };
    for (const k of Object.values(kitAppearances)) {
      track(k.textures.jersey);
      track(k.textures.shorts);
      track(k.textures.shoe);
    }

    let appliedKitId: JerseyKitId = kitIdRef.current;
    const playerRig = createPlayerRig(
      kitAppearances,
      {
        fabricNormal: pbr.fabricNormal,
        fabricRoughness: pbr.fabricRoughness,
        skinNormal: pbr.skinNormal,
        skinRoughness: pbr.skinRoughness,
        shoeNormal: pbr.shoeNormal,
        shoeRoughness: pbr.shoeRoughness,
      },
      glowTex,
      appliedKitId,
    );
    disposables.push(playerRig);
    scene.add(playerRig.root);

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
      new THREE.MeshStandardMaterial({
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
    scene.add(postInst);

    const railSideGeo = track(new THREE.CylinderGeometry(0.026, 0.026, 16.12, 8));
    const railBackGeo = track(new THREE.CylinderGeometry(0.026, 0.026, 16.12, 8));

    const railL = new THREE.Mesh(railSideGeo, steelMat);
    railL.rotation.x = Math.PI / 2;
    railL.position.set(-8.06, fenceHeight - 0.04, 0);
    scene.add(railL);

    const railR = new THREE.Mesh(railSideGeo, steelMat);
    railR.rotation.x = Math.PI / 2;
    railR.position.set(8.06, fenceHeight - 0.04, 0);
    scene.add(railR);

    const railB = new THREE.Mesh(railBackGeo, steelMat);
    railB.rotation.z = Math.PI / 2;
    railB.position.set(0, fenceHeight - 0.04, -8.06);
    scene.add(railB);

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
    scene.add(fenceL);

    const fenceR = new THREE.Mesh(fenceSidePanelGeo, fencePanelMat);
    fenceR.rotation.y = -Math.PI / 2;
    fenceR.position.set(8.06, fenceHeight * 0.5, 0);
    scene.add(fenceR);

    const fenceB = new THREE.Mesh(fenceBackPanelGeo, fencePanelMat);
    fenceB.position.set(0, fenceHeight * 0.5, -8.06);
    scene.add(fenceB);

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
      scene.add(poleGroup);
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
    scene.add(new THREE.Mesh(cableGeo, cableMat));

    const bulbCount = 15;
    const bulbGeo = track(new THREE.SphereGeometry(0.055, 8, 8));
    const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);
    for (let i = 0; i < bulbCount; i++) {
      const pt = cableCurve.getPoint((i + 0.5) / bulbCount);
      _mat4A.makeTranslation(pt.x, pt.y - 0.055, pt.z);
      bulbInst.setMatrixAt(i, _mat4A);
    }
    bulbInst.computeBoundingSphere();
    scene.add(bulbInst);

    // 10. Evening City Skyline Beyond the Fence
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
      0.38, // subtle glow strength
      0.32, // tight bloom radius
      0.94, // high threshold so ONLY sun, lamp bulbs, fire & green flashes bloom!
    );
    composer.addPass(bloomPass);

    const vignettePass = new ShaderPass(VignetteGradeShader);
    composer.addPass(vignettePass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    let appliedQuality: GraphicsQuality = graphicsQualityRef.current;

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 16. Game Loop & Possession State
    let ball = createBallState(START_PLAYER_POS);
    let hasBall = true;
    let ballPhase: 'in_hand' | 'jumping' | 'flying' = 'in_hand';
    let ballReturning = false;
    let ballReturnTimer = 0;
    const ballReturnStart: Vec3 = { ...START_PLAYER_POS };

    let reboundCooldown = 0;
    let missNotifiedThisShot = false;
    let shotHadStyleBonus = false;
    let shotReleaseZone: 2 | 3 = 2;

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
    let fireTrailTimer = 0;
    let elapsedTotal = 0;

    const projectWorldToScreen = (pos: Vec3): { x: number; y: number } => {
      _vec3A.set(pos.x, pos.y, pos.z).project(camera);
      const w = renderer.domElement.clientWidth || initialW;
      const h = renderer.domElement.clientHeight || initialH;
      return {
        x: (_vec3A.x + 1) * 0.5 * w,
        y: (-_vec3A.y + 1) * 0.5 * h,
      };
    };

    const resetMatchState = () => {
      inputController.clearAll();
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

      playerAnimator.resetAtPosition(START_PLAYER_POS);
      ball = createBallState(START_PLAYER_POS);
      ballMesh.scale.set(1, 1, 1);
      ballMesh.quaternion.identity();
      hasBall = true;
      ballPhase = 'in_hand';
      ballReturning = false;
      reboundCooldown = 0;
      missNotifiedThisShot = false;
      shotHadStyleBonus = false;
      shotChargeSec = 0;
      lastMeterEval = null;
      currentZonePoints = getShotZonePoints(START_PLAYER_POS.x, START_PLAYER_POS.z);
      currentActionKind = 'shoot';

      onHudSyncRef.current({
        zonePoints: currentZonePoints,
        actionKind: 'shoot',
        hasBall: true,
        crossoverStyleActive: false,
        stamina: 1,
      });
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
      if (graphicsQualityRef.current === 'high' && !isSoftwareGl) {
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
    let disposed = false;
    let frameId = 0;
    let prevTime = performance.now();

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const rawDt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      const curState = gameStateRef.current;
      courtAudio.setWindPaused(curState === 'paused');

      if (kitIdRef.current !== appliedKitId) {
        appliedKitId = kitIdRef.current;
        playerRig.applyKit(appliedKitId);
      }

      if (needsResetRef.current) {
        needsResetRef.current = false;
        resetMatchState();
      }

      if (graphicsQualityRef.current !== appliedQuality) {
        appliedQuality = graphicsQualityRef.current;
        if (!isSoftwareGl) {
          const mapRes = appliedQuality === 'high' ? 2048 : 1024;
          sunLight.shadow.mapSize.set(mapRes, mapRes);
          sunLight.shadow.map?.dispose();
          sunLight.shadow.map = null;
        }
      }

      if (curState !== 'playing') {
        inputController.clearAll();
        shotChargeSec = 0;
      }

      if (curState !== 'paused') {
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

        // Input + Free-Roam Movement (only during 'playing')
        const inputSnap = inputController.consumeFrame(now);
        if (curState === 'playing' && inputSnap.cameraCycleEdge) {
          onCameraCycleRequestRef.current?.();
        }

        const camForwardX = camLook.x - camPos.x;
        const camForwardZ = camLook.z - camPos.z;
        const isChargingNow =
          curState === 'playing' &&
          hasBall &&
          ballPhase === 'in_hand' &&
          !playerAnimator.isMovementLocked() &&
          inputSnap.isChargingShot;

        const lockedLocomotion =
          curState !== 'playing' ||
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
        }

        currentZonePoints = getShotZonePoints(movementState.pos.x, movementState.pos.z);
        currentActionKind = getContextualActionKind(
          movementState.pos,
          movementState.velX,
          movementState.velZ,
          movementState.isSprinting,
          movementState.stamina,
          hasBall,
        );

        // Trigger Actions from Input Snapshot
        if (
          curState === 'playing' &&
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
              onFirstThrowRef.current();
            } else if (playerAnimator.triggerLayup()) {
              ballPhase = 'jumping';
              onFirstThrowRef.current();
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
            }
          } else if (inputSnap.pumpFakeEdge) {
            shotChargeSec = 0;
            playerAnimator.cancelHoldAim();
            playerAnimator.triggerPumpFake();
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
            });
            lastMeterEval = evaluateShotMeter(meterVal, greenWin);

            // Trigger fadeaway after step-back or when fading away from hoop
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
              onFirstThrowRef.current();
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

        // Manual Ball Recall ("МЯЧ" / F)
        if (
          curState === 'playing' &&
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

        // Step Skeletal Player Animation
        const animEvents = playerAnimator.step(simDt, {
          moveTier: movementState.moveTier,
          speed: movementState.speed,
          isHardCut: movementState.isHardCut,
          hasBall,
          worldPos: movementState.pos,
          facingYaw: movementState.facingYaw,
        });
        const animSnap = playerAnimator.getSnapshot();
        const playerPose = playerAnimator.getPose();

        // Keep movementState position in sync with authored displacement (Step-Back, Spin, Layup, Dunk)
        if (animSnap.isMovementLocked) {
          movementState.pos.x = animSnap.playerPos.x;
          movementState.pos.z = animSnap.playerPos.z;
        }

        applyPlayerPoseToRig(
          playerRig,
          playerPose,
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

        // Slam Dunk Release at Rim Apex! (14-16 deg rim bend)
        if (animEvents.dunkSlam && ballPhase === 'jumping') {
          hasBall = false;
          ballPhase = 'flying';
          ballReturning = false;
          reboundCooldown = 0.42;
          missNotifiedThisShot = false;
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
          rimTiltVel -= 9.8; // bends rim ~15 degrees cleanly
          hitStopTimer = 0.14;
          camTrauma = 0.82;
          fovPulse = -4.8;
          courtAudio.playDunkSlam();
          triggerHaptic([45, 22, 22]);
          emitSwishSparks(
            { x: COURT_CONSTANTS.RIM_X, y: COURT_CONSTANTS.RIM_Y, z: COURT_CONSTANTS.RIM_Z },
            true,
          );
          const rimScreen = projectWorldToScreen({
            x: COURT_CONSTANTS.RIM_X,
            y: COURT_CONSTANTS.RIM_Y + 0.4,
            z: COURT_CONSTANTS.RIM_Z,
          });
          onTimingFeedbackRef.current?.('dunk', rimScreen);
        }

        // Release Ball from Shooting Hand (Jump Shot / Fadeaway / Layup)
        if (animEvents.release && ballPhase === 'jumping') {
          hasBall = false;
          ballPhase = 'flying';
          ballReturning = false;
          reboundCooldown = 0.38;
          missNotifiedThisShot = false;

          const releaseOrigin: Vec3 = {
            x: animBallWorldPos.x,
            y: animBallWorldPos.y,
            z: animBallWorldPos.z,
          };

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
              } else if (ev.type === 'backboard') {
                courtAudio.playBackboardHit(ev.impactSpeed);
                camTrauma = Math.min(0.42, camTrauma + Math.min(0.28, ev.impactSpeed * 0.04));
              } else if (ev.type === 'score' && ev.shotResult) {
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
                const screenPos = projectWorldToScreen({
                  x: COURT_CONSTANTS.RIM_X,
                  y: COURT_CONSTANTS.RIM_Y + 0.35,
                  z: COURT_CONSTANTS.RIM_Z,
                });
                onShotResolvedRef.current({
                  result: ev.shotResult,
                  zonePoints: shotReleaseZone,
                  styleBonus: shotHadStyleBonus,
                  screenPos,
                });
                shotHadStyleBonus = false;
              }
            }

            if (!ball.scored && ball.result === 'miss' && !missNotifiedThisShot) {
              missNotifiedThisShot = true;
              playerAnimator.triggerReaction('miss');
              const screenPos = projectWorldToScreen({
                x: COURT_CONSTANTS.RIM_X,
                y: COURT_CONSTANTS.RIM_Y + 0.25,
                z: COURT_CONSTANTS.RIM_Z,
              });
              onShotResolvedRef.current({
                result: 'miss',
                zonePoints: shotReleaseZone,
                styleBonus: false,
                screenPos,
              });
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
            if (isOnFireRef.current && !ball.touchedFloor && curState === 'playing') {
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

            // Auto-Rebound Pickup when running close to the ball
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
        } else {
          // Ball in player's hands / dribble
          ballMesh.position.copy(animBallWorldPos);
          const sq = playerPose.ballSquash;
          const sy = 1 - 0.1 * sq;
          const sxz = 1 + 0.06 * sq;
          ballMesh.scale.set(sxz, sy, sxz);
          if (playerPose.ballControl === 'dribble') {
            ballMesh.rotation.x += rawDt * 2.4;
          }
        }

        // Sync Under-Foot Court Ring + Stamina Arc + Direction Chevron
        courtRingGroup.position.set(animSnap.playerPos.x, 0.022, animSnap.playerPos.z);
        courtRingGroup.visible = curState === 'playing';
        if (curState === 'playing') {
          if (isLegendaryRef.current) {
            zoneRingMat.color.setHex(0xff5a1f);
            zoneRingMat.opacity = 0.96;
          } else if (isOnFireRef.current) {
            zoneRingMat.color.setHex(0xf97316);
            zoneRingMat.opacity = 0.94;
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

        stepNetPhysics(simDt);
        stepParticles(rawDt);

        // 19. Dynamic 3rd-Person Camera Choreography
        if (curState === 'title') {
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
        } else {
          const px = animSnap.playerPos.x;
          const pz = animSnap.playerPos.z;
          const toRimX = COURT_CONSTANTS.RIM_X - px;
          const toRimZ = COURT_CONSTANTS.RIM_Z - pz;
          const rimDist = Math.hypot(toRimX, toRimZ) || 1;
          const fwdX = toRimX / rimDist;
          const fwdZ = toRimZ / rimDist;
          const rightX = -fwdZ;
          const rightZ = fwdX;

          const mode = cameraViewRef.current;
          let backDist = mode === 'close' ? 2.15 : mode === 'wide' ? 4.65 : 3.55;
          let sideOffset = mode === 'close' ? 0.44 : mode === 'wide' ? 0.68 : 0.56;
          let camHeight = mode === 'close' ? 1.62 : mode === 'wide' ? 2.08 : 1.58;

          if (currentZonePoints === 3) {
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

          let lookX = px + fwdX * 5.2;
          let lookY = mode === 'close' ? 2.12 : mode === 'wide' ? 1.82 : 1.88;
          let lookZ = pz + fwdZ * 5.2;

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
            ? 60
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

          staminaSyncTimer += rawDt;
          const staminaDelta = Math.abs(movementState.stamina - lastHudStamina);
          if (
            currentZonePoints !== lastHudZone ||
            currentActionKind !== lastHudAction ||
            hasBall !== lastHudHasBall ||
            animSnap.crossoverStyleActive !== lastHudStyle ||
            (staminaSyncTimer >= 0.22 && staminaDelta >= 0.03)
          ) {
            lastHudZone = currentZonePoints;
            lastHudAction = currentActionKind;
            lastHudHasBall = hasBall;
            lastHudStyle = animSnap.crossoverStyleActive;
            lastHudStamina = movementState.stamina;
            staminaSyncTimer = 0;
            onHudSyncRef.current({
              zonePoints: currentZonePoints,
              actionKind: currentActionKind,
              hasBall,
              crossoverStyleActive: animSnap.crossoverStyleActive,
              stamina: movementState.stamina,
            });
          }
        }
      }

      if (graphicsQualityRef.current === 'high' && !isSoftwareGl) {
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
