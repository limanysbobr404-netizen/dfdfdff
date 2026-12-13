import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Award,
  Camera,
  Check,
  CircleDot,
  Download,
  Film,
  Flame,
  Hand,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Shirt,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  BasketballScene,
  type SceneCalloutEvent,
  type SceneControllerHandle,
  type SceneFrameTelemetry,
  type SceneHudPatch,
  type SceneMatchPatch,
  type SceneShotOutcome,
} from './game/BasketballScene';
import { courtAudio } from './game/audio';
import {
  CHALLENGES,
  getUnlockHintForBall,
  getUnlockHintForCourt,
  getUnlockHintForHair,
  getUnlockHintForKit,
  getUnlockHintForSneaker,
  isBallUnlocked,
  isCourtUnlocked,
  isHairUnlocked,
  isKitUnlocked,
  isSneakerUnlocked,
  loadChallengeState,
  recordChallengeEvent,
  saveChallengeState,
  type ChallengeDef,
  type ChallengeRuntimeState,
} from './game/challenges';
import { COURT_CONFIGS, COURT_ORDER } from './game/courts';
import {
  BALL_SKIN_ORDER,
  HAIR_STYLE_LABELS,
  HAIR_STYLE_ORDER,
  KIT_ORDER,
  SNEAKER_STYLE_ORDER,
  clampJerseyNumber,
  loadCustomization,
  loadSelectedCourt,
  saveCustomization,
  saveSelectedCourt,
} from './game/customization';
import {
  GRAPHICS_QUALITY_LABELS,
  loadGraphicsQuality,
  saveGraphicsQuality,
} from './game/graphicsConfig';
import type { TouchButtonId } from './game/inputController';
import {
  ARCADE_INITIAL_SECONDS,
  applyShotResult,
  createScoreState,
  getAccuracyPercent,
  loadBestRecords,
  saveBestRecords,
  type ScoreEngineState,
} from './game/scoring';
import { BALL_SKINS, JERSEY_KITS, SNEAKER_STYLES } from './game/textures';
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
  HairStyleId,
  HudSnapshot,
  JerseyKitId,
  MatchTargetPoints,
  PlayerCustomization,
  PossessionOwner,
  ReplayHighlightKind,
  ShotTimingGrade,
  SneakerStyleId,
} from './game/types';
import { usePWAInstall } from './hooks/usePWAInstall';

type TitleSheet = 'none' | 'locker' | 'courts' | 'challenges' | 'settings';

interface FloatingCallout {
  id: number;
  title: string;
  subtitle?: string;
  bonusTime?: string;
  x: number;
  y: number;
  tone:
    | 'swish'
    | 'bank'
    | 'fire'
    | 'legend'
    | 'dunk'
    | 'score'
    | 'green'
    | 'timing'
    | 'block'
    | 'steal'
    | 'ankle'
    | 'clear'
    | 'cpu';
}

const DIFFICULTY_ORDER: DifficultyLevel[] = ['rookie', 'street', 'pro'];
const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  rookie: 'НОВИЧОК',
  street: 'УЛИЦА',
  pro: 'ПРОФИ',
};
const CAMERA_ORDER: CameraViewMode[] = ['third_person', 'close', 'wide'];
const CAMERA_LABELS: Record<CameraViewMode, string> = {
  third_person: '3-е лицо',
  close: 'Близко',
  wide: 'Обзор',
};

const HIGHLIGHT_LABELS: Record<ReplayHighlightKind, string> = {
  dunk: 'СЛЭМ-ДАНК',
  ankle_breaker: 'ANKLE BREAKER',
  block: 'БЛОКШОТ',
  three_swish: 'ЧИСТЫЙ 3PT',
  game_winner: 'ПОБЕДНЫЙ БРОСОК',
};

const GRAPHICS_ORDER: GraphicsQuality[] = ['auto', 'high', 'balanced'];

// Arc path geometry constants for Shot Meter SVG & Stamina Ring
const METER_ARC_LEN = 98;
const STAMINA_RING_R = 25;
const STAMINA_RING_C = 2 * Math.PI * STAMINA_RING_R;

interface MatchHudMutable {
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
  matchWinner: PossessionOwner | null;
  winStreak: number;
}

function buildSnapshot(
  gameState: GameState,
  engine: ScoreEngineState,
  courtId: CourtId,
  difficulty: DifficultyLevel,
  targetPoints: MatchTargetPoints,
  arcadeWithDefender: boolean,
  matchHud: MatchHudMutable,
  contestLevel: ContestLevel,
  ankleBreakerBuff: boolean,
  hasThrownOnce: boolean,
  cameraView: CameraViewMode,
  customization: PlayerCustomization,
  graphicsQuality: GraphicsQuality,
  autoReducedQuality: boolean,
  crossoverStyleActive: boolean,
  zonePoints: 2 | 3,
  stamina: number,
  actionKind: ActionButtonKind,
  hasBall: boolean,
  replayAvailable: boolean,
  replayActive: boolean,
  replayHighlightKind: ReplayHighlightKind | null,
): HudSnapshot {
  return {
    state: gameState,
    mode: engine.mode,
    courtId,
    difficulty,
    targetPoints,
    arcadeWithDefender,
    score: engine.score,
    bestScore: engine.bestScore,
    playerScore: matchHud.playerScore,
    cpuScore: matchHud.cpuScore,
    shotClock: matchHud.shotClock,
    possession: matchHud.possession,
    needsClear: matchHud.needsClear,
    checkBallActive: matchHud.checkBallActive,
    contestLevel,
    ankleBreakerBuff,
    timeLeft: engine.timeLeft,
    streak: engine.streak,
    bestStreak: engine.bestStreak,
    isOnFire: engine.isOnFire,
    isLegendary: engine.isLegendary,
    multiplier: engine.isLegendary ? 3 : engine.isOnFire ? 2 : 1,
    attempts: engine.attempts,
    makes: engine.makes,
    swishes: engine.swishes,
    banks: engine.banks,
    dunks: engine.dunks,
    blocks: matchHud.blocks,
    steals: matchHud.steals,
    ankleBreakers: matchHud.ankleBreakers,
    winStreak: matchHud.winStreak,
    matchWinner: matchHud.matchWinner,
    showDefenseHint: matchHud.showDefenseHint,
    isNewBest: engine.isNewBest,
    hasThrownOnce,
    cameraView,
    kitId: customization.kitId,
    jerseyNumber: customization.jerseyNumber,
    ballSkinId: customization.ballSkinId,
    hairStyle: customization.hairStyle,
    headbandEnabled: customization.headbandEnabled,
    sneakerStyle: customization.sneakerStyle,
    graphicsQuality,
    autoReducedQuality,
    crossoverStyleActive,
    zonePoints,
    stamina,
    actionKind,
    hasBall,
    replayAvailable,
    replayActive,
    replayHighlightKind,
  };
}

export default function App() {
  const initialRecords = useRef(loadBestRecords());
  const autostartRef = useRef(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1',
  );

  const initialChallengeState = useRef<ChallengeRuntimeState>(loadChallengeState());
  const initialCourtId = useRef<CourtId>(
    (() => {
      const saved = loadSelectedCourt();
      return isCourtUnlocked(initialChallengeState.current, saved) ? saved : 'rooftop_sunset';
    })(),
  );
  const initialCustomization = useRef<PlayerCustomization>(
    (() => {
      const saved = loadCustomization();
      const ch = initialChallengeState.current;
      return {
        ...saved,
        kitId: isKitUnlocked(ch, saved.kitId) ? saved.kitId : 'sunset',
        ballSkinId: isBallUnlocked(ch, saved.ballSkinId) ? saved.ballSkinId : 'classic',
        hairStyle: isHairUnlocked(ch, saved.hairStyle) ? saved.hairStyle : 'curls',
        sneakerStyle: isSneakerUnlocked(ch, saved.sneakerStyle)
          ? saved.sneakerStyle
          : 'match_kit',
      };
    })(),
  );

  const initialMode: GameMode = 'arcade';
  const initialState: GameState = autostartRef.current ? 'playing' : 'title';

  const scoreEngineRef = useRef<ScoreEngineState>(
    createScoreState(initialMode, initialRecords.current.arcadeBest),
  );
  const gameStateRef = useRef<GameState>(initialState);
  const modeRef = useRef<GameMode>(initialMode);
  const courtIdRef = useRef<CourtId>(initialCourtId.current);
  const difficultyRef = useRef<DifficultyLevel>('street');
  const targetPointsRef = useRef<MatchTargetPoints>(11);
  const arcadeWithDefenderRef = useRef<boolean>(false);
  const matchHudRef = useRef<MatchHudMutable>({
    playerScore: 0,
    cpuScore: 0,
    shotClock: 14,
    possession: 'player',
    needsClear: false,
    checkBallActive: false,
    blocks: 0,
    steals: 0,
    ankleBreakers: 0,
    showDefenseHint: false,
    matchWinner: null,
    winStreak: initialRecords.current.oneVOneWinStreak,
  });
  const contestLevelRef = useRef<ContestLevel>('open');
  const ankleBreakerBuffRef = useRef<boolean>(false);
  const hasThrownRef = useRef<boolean>(false);
  const cameraViewRef = useRef<CameraViewMode>('third_person');
  const customizationRef = useRef<PlayerCustomization>(initialCustomization.current);
  const graphicsQualityRef = useRef<GraphicsQuality>(loadGraphicsQuality());
  const autoReducedQualityRef = useRef<boolean>(false);
  const crossoverStyleRef = useRef<boolean>(false);
  const zonePointsRef = useRef<2 | 3>(2);
  const staminaRef = useRef<number>(1);
  const actionKindRef = useRef<ActionButtonKind>('shoot');
  const hasBallRef = useRef<boolean>(true);
  const replayAvailableRef = useRef<boolean>(false);
  const replayActiveRef = useRef<boolean>(false);
  const replayHighlightRef = useRef<ReplayHighlightKind | null>(null);

  const challengeStateRef = useRef<ChallengeRuntimeState>(initialChallengeState.current);
  const shotInFlightRef = useRef<boolean>(false);
  const buzzerGraceElapsedRef = useRef<number>(0);

  const sceneHandleRef = useRef<SceneControllerHandle | null>(null);
  const { canPromptInstall, isInstalled, isIOS, install: installPWA } = usePWAInstall();

  // 60Hz DOM refs for virtual joystick, Shot Meter & stamina arc (zero React re-renders!)
  const joystickRingRef = useRef<HTMLDivElement | null>(null);
  const joystickKnobRef = useRef<HTMLDivElement | null>(null);
  const shotMeterBoxRef = useRef<HTMLDivElement | null>(null);
  const shotMeterGreenArcRef = useRef<SVGPathElement | null>(null);
  const shotMeterFillArcRef = useRef<SVGPathElement | null>(null);
  const staminaArcRef = useRef<SVGCircleElement | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(() =>
    buildSnapshot(
      initialState,
      scoreEngineRef.current,
      courtIdRef.current,
      difficultyRef.current,
      targetPointsRef.current,
      arcadeWithDefenderRef.current,
      matchHudRef.current,
      'open',
      false,
      false,
      'third_person',
      customizationRef.current,
      graphicsQualityRef.current,
      false,
      false,
      2,
      1,
      'shoot',
      true,
      false,
      false,
      null,
    ),
  );
  const [activeSheet, setActiveSheet] = useState<TitleSheet>('none');
  const [challengeState, setChallengeState] = useState<ChallengeRuntimeState>(
    () => initialChallengeState.current,
  );
  const [unlockToast, setUnlockToast] = useState<ChallengeDef | null>(null);
  const [lockerLockHint, setLockerLockHint] = useState<string | null>(null);
  const [replayToastVisible, setReplayToastVisible] = useState<boolean>(false);
  const [replayCommandSignal, setReplayCommandSignal] = useState<{
    action: 'play' | 'close';
    seq: number;
  }>({ action: 'close', seq: 0 });
  const [muted, setMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [canFullscreen, setCanFullscreen] = useState<boolean>(false);
  const [resetSignal, setResetSignal] = useState<number>(0);
  const [callouts, setCallouts] = useState<FloatingCallout[]>([]);
  const [timeBonusFlash, setTimeBonusFlash] = useState<boolean>(false);
  const [guardBtnActive, setGuardBtnActive] = useState<boolean>(false);

  const calloutSeqRef = useRef<number>(1);
  const lastTimerShownRef = useRef<number>(ARCADE_INITIAL_SECONDS);
  const unlockToastTimerRef = useRef<number | null>(null);
  const replayToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.body.dataset.state = hud.state;
  }, [hud.state]);

  useEffect(() => {
    const supported =
      typeof document !== 'undefined' &&
      Boolean(
        document.fullscreenEnabled ||
          (document as unknown as { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled,
      );
    setCanFullscreen(supported);

    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement;
      setIsFullscreen(Boolean(fsEl));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const syncHud = useCallback(() => {
    setHud(
      buildSnapshot(
        gameStateRef.current,
        scoreEngineRef.current,
        courtIdRef.current,
        difficultyRef.current,
        targetPointsRef.current,
        arcadeWithDefenderRef.current,
        matchHudRef.current,
        contestLevelRef.current,
        ankleBreakerBuffRef.current,
        hasThrownRef.current,
        cameraViewRef.current,
        customizationRef.current,
        graphicsQualityRef.current,
        autoReducedQualityRef.current,
        crossoverStyleRef.current,
        zonePointsRef.current,
        staminaRef.current,
        actionKindRef.current,
        hasBallRef.current,
        replayAvailableRef.current,
        replayActiveRef.current,
        replayHighlightRef.current,
      ),
    );
  }, []);

  const pushChallengeEvent = useCallback(
    (event: Parameters<typeof recordChallengeEvent>[1]) => {
      const { newlyUnlocked } = recordChallengeEvent(challengeStateRef.current, event);
      saveChallengeState(challengeStateRef.current);
      setChallengeState({
        ...challengeStateRef.current,
        progress: { ...challengeStateRef.current.progress },
        completed: { ...challengeStateRef.current.completed },
      });
      if (newlyUnlocked.length > 0) {
        courtAudio.playChallengeUnlock();
        setUnlockToast(newlyUnlocked[0]);
        if (unlockToastTimerRef.current !== null) {
          window.clearTimeout(unlockToastTimerRef.current);
        }
        unlockToastTimerRef.current = window.setTimeout(() => {
          setUnlockToast(null);
          unlockToastTimerRef.current = null;
        }, 3400);
      }
    },
    [],
  );

  const spawnCallout = useCallback((item: Omit<FloatingCallout, 'id'>, durationMs = 1150) => {
    const id = calloutSeqRef.current++;
    const next: FloatingCallout = { id, ...item };
    setCallouts((prev) => [...prev.slice(-4), next]);
    window.setTimeout(() => {
      setCallouts((prev) => prev.filter((c) => c.id !== id));
    }, durationMs);
  }, []);

  const triggerReplay = useCallback(() => {
    if (!replayAvailableRef.current) return;
    courtAudio.unlock();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    replayActiveRef.current = true;
    setReplayToastVisible(false);
    setReplayCommandSignal((prev) => ({ action: 'play', seq: prev.seq + 1 }));
    syncHud();
  }, [syncHud]);

  const closeReplay = useCallback(() => {
    if (!replayActiveRef.current) return;
    replayActiveRef.current = false;
    setReplayCommandSignal((prev) => ({ action: 'close', seq: prev.seq + 1 }));
    syncHud();
  }, [syncHud]);

  const startGame = useCallback(
    (
      mode: GameMode,
      overrides?: {
        difficulty?: DifficultyLevel;
        targetPoints?: MatchTargetPoints;
        arcadeWithDefender?: boolean;
      },
    ) => {
      courtAudio.unlock();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      if (overrides?.difficulty) difficultyRef.current = overrides.difficulty;
      if (overrides?.targetPoints) targetPointsRef.current = overrides.targetPoints;
      if (typeof overrides?.arcadeWithDefender === 'boolean') {
        arcadeWithDefenderRef.current = overrides.arcadeWithDefender;
      }

      modeRef.current = mode;
      const records = loadBestRecords();
      const best =
        mode === '1v1'
          ? records.oneVOneBestStreak
          : mode === 'arcade'
            ? arcadeWithDefenderRef.current
              ? records.arcadeDefenderBest
              : records.arcadeBest
            : records.practiceBest;

      scoreEngineRef.current = createScoreState(mode, best);
      lastTimerShownRef.current = scoreEngineRef.current.timeLeft;
      matchHudRef.current = {
        playerScore: 0,
        cpuScore: 0,
        shotClock: 14,
        possession: 'player',
        needsClear: false,
        checkBallActive: false,
        blocks: 0,
        steals: 0,
        ankleBreakers: 0,
        showDefenseHint: false,
        matchWinner: null,
        winStreak: records.oneVOneWinStreak,
      };
      contestLevelRef.current = 'open';
      ankleBreakerBuffRef.current = false;
      crossoverStyleRef.current = false;
      zonePointsRef.current = 2;
      staminaRef.current = 1;
      actionKindRef.current = 'shoot';
      hasBallRef.current = true;
      shotInFlightRef.current = false;
      buzzerGraceElapsedRef.current = 0;
      replayAvailableRef.current = false;
      replayActiveRef.current = false;
      replayHighlightRef.current = null;
      setReplayToastVisible(false);
      setActiveSheet('none');
      setGuardBtnActive(false);
      gameStateRef.current = 'playing';
      setCallouts([]);
      pushChallengeEvent({ type: 'session_start', mode });
      setResetSignal((n) => n + 1);
      syncHud();
    },
    [pushChallengeEvent, syncHud],
  );

  const finishArcadeRound = useCallback(() => {
    gameStateRef.current = 'gameover';
    shotInFlightRef.current = false;
    buzzerGraceElapsedRef.current = 0;
    courtAudio.playBuzzer();
    const engine = scoreEngineRef.current;
    const records = loadBestRecords();
    if (arcadeWithDefenderRef.current) {
      if (engine.score > records.arcadeDefenderBest) {
        records.arcadeDefenderBest = engine.score;
        saveBestRecords(records);
      }
    } else if (engine.score > records.arcadeBest) {
      records.arcadeBest = engine.score;
      saveBestRecords(records);
    }
    syncHud();
  }, [syncHud]);

  const togglePause = useCallback(() => {
    if (replayActiveRef.current) {
      closeReplay();
      return;
    }
    if (gameStateRef.current === 'playing') {
      gameStateRef.current = 'paused';
      setGuardBtnActive(false);
      syncHud();
    } else if (gameStateRef.current === 'paused') {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      gameStateRef.current = 'playing';
      syncHud();
    }
  }, [closeReplay, syncHud]);

  const goToTitle = useCallback(() => {
    const engine = scoreEngineRef.current;
    const records = loadBestRecords();
    if (engine.mode === 'arcade') {
      if (arcadeWithDefenderRef.current && engine.score > records.arcadeDefenderBest) {
        records.arcadeDefenderBest = engine.score;
        saveBestRecords(records);
      } else if (!arcadeWithDefenderRef.current && engine.score > records.arcadeBest) {
        records.arcadeBest = engine.score;
        saveBestRecords(records);
      }
    } else if (engine.mode === 'practice' && engine.score > records.practiceBest) {
      records.practiceBest = engine.score;
      saveBestRecords(records);
    }
    gameStateRef.current = 'title';
    modeRef.current = 'arcade';
    scoreEngineRef.current = createScoreState('arcade', records.arcadeBest);
    matchHudRef.current.winStreak = records.oneVOneWinStreak;
    shotInFlightRef.current = false;
    buzzerGraceElapsedRef.current = 0;
    replayAvailableRef.current = false;
    replayActiveRef.current = false;
    replayHighlightRef.current = null;
    setReplayToastVisible(false);
    setActiveSheet('none');
    setGuardBtnActive(false);
    setCallouts([]);
    setResetSignal((n) => n + 1);
    syncHud();
  }, [syncHud]);

  const selectDifficulty = useCallback(
    (diff: DifficultyLevel) => {
      courtAudio.unlock();
      difficultyRef.current = diff;
      syncHud();
    },
    [syncHud],
  );

  const selectTargetPoints = useCallback(
    (pts: MatchTargetPoints) => {
      courtAudio.unlock();
      targetPointsRef.current = pts;
      syncHud();
    },
    [syncHud],
  );

  const toggleArcadeDefender = useCallback(() => {
    courtAudio.unlock();
    arcadeWithDefenderRef.current = !arcadeWithDefenderRef.current;
    const records = loadBestRecords();
    if (gameStateRef.current === 'title') {
      scoreEngineRef.current = createScoreState(
        'arcade',
        arcadeWithDefenderRef.current ? records.arcadeDefenderBest : records.arcadeBest,
      );
    }
    syncHud();
  }, [syncHud]);

  const cycleCameraView = useCallback(() => {
    courtAudio.unlock();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const idx = CAMERA_ORDER.indexOf(cameraViewRef.current);
    cameraViewRef.current = CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    syncHud();
  }, [syncHud]);

  const selectCameraView = useCallback(
    (view: CameraViewMode) => {
      courtAudio.unlock();
      cameraViewRef.current = view;
      syncHud();
    },
    [syncHud],
  );

  const selectCourt = useCallback(
    (id: CourtId) => {
      courtAudio.unlock();
      if (!isCourtUnlocked(challengeStateRef.current, id)) {
        const hint = getUnlockHintForCourt(id);
        if (hint) setLockerLockHint(hint);
        return;
      }
      setLockerLockHint(null);
      courtIdRef.current = id;
      saveSelectedCourt(id);
      syncHud();
    },
    [syncHud],
  );

  const updateCustomization = useCallback(
    (patch: Partial<PlayerCustomization>) => {
      const next: PlayerCustomization = {
        ...customizationRef.current,
        ...patch,
        jerseyNumber:
          patch.jerseyNumber !== undefined
            ? clampJerseyNumber(patch.jerseyNumber, customizationRef.current.jerseyNumber)
            : customizationRef.current.jerseyNumber,
      };
      customizationRef.current = saveCustomization(next);
      setLockerLockHint(null);
      syncHud();
    },
    [syncHud],
  );

  const selectKit = useCallback(
    (kit: JerseyKitId) => {
      courtAudio.unlock();
      if (!isKitUnlocked(challengeStateRef.current, kit)) {
        setLockerLockHint(getUnlockHintForKit(kit) ?? 'Выполни челлендж, чтобы открыть форму');
        return;
      }
      updateCustomization({ kitId: kit });
    },
    [updateCustomization],
  );

  const selectBallSkin = useCallback(
    (skin: BallSkinId) => {
      courtAudio.unlock();
      if (!isBallUnlocked(challengeStateRef.current, skin)) {
        setLockerLockHint(getUnlockHintForBall(skin) ?? 'Выполни челлендж, чтобы открыть мяч');
        return;
      }
      updateCustomization({ ballSkinId: skin });
    },
    [updateCustomization],
  );

  const selectHairStyle = useCallback(
    (hair: HairStyleId) => {
      courtAudio.unlock();
      if (!isHairUnlocked(challengeStateRef.current, hair)) {
        setLockerLockHint(
          getUnlockHintForHair(hair) ?? 'Выполни челлендж, чтобы открыть причёску',
        );
        return;
      }
      updateCustomization({ hairStyle: hair });
    },
    [updateCustomization],
  );

  const selectSneakerStyle = useCallback(
    (sneaker: SneakerStyleId) => {
      courtAudio.unlock();
      if (!isSneakerUnlocked(challengeStateRef.current, sneaker)) {
        setLockerLockHint(
          getUnlockHintForSneaker(sneaker) ?? 'Выполни челлендж, чтобы открыть кроссовки',
        );
        return;
      }
      updateCustomization({ sneakerStyle: sneaker });
    },
    [updateCustomization],
  );

  const setGraphicsQuality = useCallback(
    (quality: GraphicsQuality) => {
      courtAudio.unlock();
      graphicsQualityRef.current = quality;
      autoReducedQualityRef.current = false;
      saveGraphicsQuality(quality);
      syncHud();
    },
    [syncHud],
  );

  const toggleMute = useCallback(() => {
    courtAudio.unlock();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const next = !courtAudio.isMuted();
    courtAudio.setMuted(next);
    setMuted(next);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void>;
      webkitFullscreenElement?: Element;
    };
    const rootEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    const activeFs = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (!activeFs) {
      if (rootEl.requestFullscreen) {
        rootEl.requestFullscreen().catch(() => {});
      } else if (rootEl.webkitRequestFullscreen) {
        rootEl.webkitRequestFullscreen().catch(() => {});
      }
    } else {
      if (doc.exitFullscreen) {
        doc.exitFullscreen().catch(() => {});
      } else if (doc.webkitExitFullscreen) {
        doc.webkitExitFullscreen().catch(() => {});
      }
    }
  }, []);

  // Global UI shortcuts (Replay close, Title sheet Esc, Enter/Space start, Esc/P pause, M mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (replayActiveRef.current) {
        if (e.key === 'Escape' || e.key === ' ') {
          e.preventDefault();
          closeReplay();
        }
        return;
      }
      if (gameStateRef.current === 'title') {
        if (activeSheet !== 'none') {
          if (e.key === 'Escape') {
            e.preventDefault();
            setActiveSheet('none');
            setLockerLockHint(null);
          }
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          startGame('1v1');
        }
      } else if (
        (gameStateRef.current === 'playing' || gameStateRef.current === 'paused') &&
        (e.key === 'Escape' || e.key === 'p' || e.key === 'P')
      ) {
        e.preventDefault();
        togglePause();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSheet, closeReplay, startGame, toggleMute, togglePause]);

  // Arcade 60s countdown loop (with buzzer-beater grace window while shot is in flight!)
  useEffect(() => {
    if (hud.state !== 'playing' || hud.mode !== 'arcade') return;
    let lastTick = performance.now();
    const timerId = window.setInterval(() => {
      if (gameStateRef.current !== 'playing' || replayActiveRef.current) {
        lastTick = performance.now();
        return;
      }
      const now = performance.now();
      const dt = (now - lastTick) / 1000;
      lastTick = now;

      const engine = scoreEngineRef.current;
      engine.timeLeft = Math.max(0, engine.timeLeft - dt);
      const ceilSec = Math.ceil(engine.timeLeft);
      if (ceilSec !== lastTimerShownRef.current) {
        lastTimerShownRef.current = ceilSec;
        syncHud();
      }
      if (engine.timeLeft <= 0) {
        if (shotInFlightRef.current && buzzerGraceElapsedRef.current < 2.4) {
          buzzerGraceElapsedRef.current += dt;
        } else {
          finishArcadeRound();
        }
      }
    }, 80);
    return () => window.clearInterval(timerId);
  }, [finishArcadeRound, hud.mode, hud.state, syncHud]);

  const handleFirstThrow = useCallback(() => {
    if (!hasThrownRef.current) {
      hasThrownRef.current = true;
      syncHud();
    }
  }, [syncHud]);

  const handleShotInFlightChange = useCallback((inFlight: boolean) => {
    shotInFlightRef.current = inFlight;
    if (!inFlight) {
      buzzerGraceElapsedRef.current = 0;
    }
  }, []);

  const handleHighlightCaptured = useCallback(
    (kind: ReplayHighlightKind) => {
      replayAvailableRef.current = true;
      replayHighlightRef.current = kind;
      setReplayToastVisible(true);
      if (replayToastTimerRef.current !== null) {
        window.clearTimeout(replayToastTimerRef.current);
      }
      replayToastTimerRef.current = window.setTimeout(() => {
        setReplayToastVisible(false);
        replayToastTimerRef.current = null;
      }, 3800);
      syncHud();
    },
    [syncHud],
  );

  const handleReplayEnded = useCallback(() => {
    replayActiveRef.current = false;
    syncHud();
  }, [syncHud]);

  const handleAutoQualityReduced = useCallback(() => {
    if (!autoReducedQualityRef.current) {
      autoReducedQualityRef.current = true;
      syncHud();
    }
  }, [syncHud]);

  const handleHudSyncFromScene = useCallback(
    (patch: SceneHudPatch) => {
      zonePointsRef.current = patch.zonePoints;
      actionKindRef.current = patch.actionKind;
      hasBallRef.current = patch.hasBall;
      crossoverStyleRef.current = patch.crossoverStyleActive;
      staminaRef.current = patch.stamina;
      contestLevelRef.current = patch.contestLevel;
      ankleBreakerBuffRef.current = patch.ankleBreakerBuff;
      syncHud();
    },
    [syncHud],
  );

  const handleMatchStateSync = useCallback(
    (patch: SceneMatchPatch) => {
      const prevBlocks = matchHudRef.current.blocks;
      const prevSteals = matchHudRef.current.steals;

      matchHudRef.current = {
        ...matchHudRef.current,
        playerScore: patch.playerScore,
        cpuScore: patch.cpuScore,
        shotClock: patch.shotClock,
        possession: patch.possession,
        needsClear: patch.needsClear,
        checkBallActive: patch.checkBallActive,
        blocks: patch.blocks,
        steals: patch.steals,
        ankleBreakers: patch.ankleBreakers,
        showDefenseHint: patch.showDefenseHint,
        matchWinner: patch.winner,
      };
      if (patch.possession !== 'cpu') {
        setGuardBtnActive(false);
      }

      if (patch.blocks > prevBlocks) {
        for (let i = 0; i < patch.blocks - prevBlocks; i++) {
          pushChallengeEvent({ type: 'block' });
        }
      }
      if (patch.steals > prevSteals) {
        for (let i = 0; i < patch.steals - prevSteals; i++) {
          pushChallengeEvent({ type: 'steal' });
        }
      }

      if (patch.winner !== null && gameStateRef.current === 'playing') {
        gameStateRef.current = 'gameover';
        courtAudio.playBuzzer();
        const records = loadBestRecords();
        if (patch.winner === 'player') {
          records.oneVOneWins += 1;
          records.oneVOneWinStreak += 1;
          records.oneVOneBestStreak = Math.max(records.oneVOneBestStreak, records.oneVOneWinStreak);
          pushChallengeEvent({
            type: 'match_won',
            difficulty: difficultyRef.current,
            withGameWinnerShot: true,
          });
        } else {
          records.oneVOneWinStreak = 0;
        }
        saveBestRecords(records);
        matchHudRef.current.winStreak = records.oneVOneWinStreak;
      }
      syncHud();
    },
    [pushChallengeEvent, syncHud],
  );

  const handleCourtCallout = useCallback(
    (event: SceneCalloutEvent) => {
      const vw = window.innerWidth || 844;
      const vh = window.innerHeight || 390;
      const cx = Math.max(88, Math.min(vw - 88, event.screenPos.x));
      const cy = Math.max(74, Math.min(vh * 0.62, event.screenPos.y));

      let tone: FloatingCallout['tone'] = 'cpu';
      if (event.kind === 'block') tone = 'block';
      else if (event.kind === 'steal') tone = 'steal';
      else if (event.kind === 'ankle_breaker') tone = 'ankle';
      else if (event.kind === 'need_clear' || event.kind === 'cleared') tone = 'clear';

      spawnCallout(
        {
          title: event.title,
          subtitle: event.subtitle,
          x: cx,
          y: cy,
          tone,
        },
        event.kind === 'ankle_breaker' || event.kind === 'block' ? 1280 : 1050,
      );
    },
    [spawnCallout],
  );

  // 60Hz imperative DOM telemetry updates (joystick nub, Shot Meter arc, sprint stamina ring)
  const handleFrameTelemetry = useCallback((t: SceneFrameTelemetry) => {
    // 1. Virtual joystick ring & nub positioning
    const ringEl = joystickRingRef.current;
    const knobEl = joystickKnobRef.current;
    if (ringEl && knobEl) {
      if (t.joystickActive) {
        ringEl.style.left = `${t.joystickOriginX}px`;
        ringEl.style.top = `${t.joystickOriginY}px`;
        ringEl.style.bottom = 'auto';
        ringEl.style.transform = 'translate(-50%, -50%)';
        ringEl.style.opacity = '0.98';
        const dx = t.joystickKnobX - t.joystickOriginX;
        const dy = t.joystickKnobY - t.joystickOriginY;
        knobEl.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px)) scale(1.06)`;
      } else {
        ringEl.style.left = '';
        ringEl.style.top = '';
        ringEl.style.bottom = '';
        ringEl.style.transform = '';
        ringEl.style.opacity = '';
        knobEl.style.transform = 'translate(-50%, -50%) scale(1)';
      }
    }

    // 2. Curved Shot Meter arc next to player
    const meterBox = shotMeterBoxRef.current;
    const greenArc = shotMeterGreenArcRef.current;
    const fillArc = shotMeterFillArcRef.current;
    if (meterBox && greenArc && fillArc) {
      if (t.shotMeterVisible) {
        const vw = window.innerWidth || 844;
        const vh = window.innerHeight || 390;
        const px = Math.max(46, Math.min(vw - 64, t.meterScreenX));
        const py = Math.max(76, Math.min(vh - 76, t.meterScreenY));
        meterBox.style.opacity = '1';
        meterBox.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%)`;

        const gStart = t.greenMin * METER_ARC_LEN;
        const gSpan = Math.max(6, (t.greenMax - t.greenMin) * METER_ARC_LEN);
        greenArc.style.strokeDasharray = `${gSpan.toFixed(1)} ${METER_ARC_LEN}`;
        greenArc.style.strokeDashoffset = `${(-gStart).toFixed(1)}`;

        const fillLen = Math.max(2, t.shotMeterValue * METER_ARC_LEN);
        fillArc.style.strokeDasharray = `${fillLen.toFixed(1)} ${METER_ARC_LEN}`;

        const inGreen = t.shotMeterValue >= t.greenMin && t.shotMeterValue <= t.greenMax;
        fillArc.style.stroke = inGreen
          ? '#34d399'
          : t.shotMeterValue > t.greenMax
            ? '#fb7185'
            : '#fbbf24';
      } else {
        meterBox.style.opacity = '0';
      }
    }

    // 3. Stamina SVG ring on Sprint button
    const stamEl = staminaArcRef.current;
    if (stamEl) {
      const dash = STAMINA_RING_C * (1 - t.stamina);
      stamEl.style.strokeDashoffset = `${dash.toFixed(1)}`;
      stamEl.style.stroke = t.staminaExhausted
        ? '#f87171'
        : t.sprintHeld
          ? '#fbbf24'
          : '#34d399';
    }
  }, []);

  const handleTimingFeedback = useCallback(
    (grade: ShotTimingGrade | 'dunk', screenPos: { x: number; y: number }) => {
      const vw = window.innerWidth || 844;
      const vh = window.innerHeight || 390;
      const cx = Math.max(84, Math.min(vw - 84, screenPos.x));
      const cy = Math.max(66, Math.min(vh * 0.65, screenPos.y));

      if (grade === 'dunk') {
        spawnCallout({ title: 'ДАНК!', subtitle: 'МОЩНО', x: cx, y: cy, tone: 'dunk' }, 950);
      } else if (grade === 'perfect') {
        spawnCallout(
          { title: 'GREEN!', subtitle: 'ИДЕАЛЬНЫЙ БРОСОК', x: cx, y: cy, tone: 'green' },
          950,
        );
      } else {
        spawnCallout(
          {
            title: grade === 'early' ? 'РАНО' : 'ПОЗДНО',
            x: cx,
            y: cy,
            tone: 'timing',
          },
          780,
        );
      }
    },
    [spawnCallout],
  );

  const handleShotResolved = useCallback(
    (outcome: SceneShotOutcome) => {
      if (gameStateRef.current !== 'playing') return;
      const engine = scoreEngineRef.current;

      // In 1v1 mode, only count player's own shots in player stats (CPU callouts arrive via onCourtCallout)
      if (engine.mode === '1v1' && outcome.scorer !== 'player') {
        return;
      }

      const wasAtBuzzer = engine.mode === 'arcade' && engine.timeLeft <= 0.05;
      const scoreOutcome = applyShotResult(
        engine,
        outcome.result,
        outcome.zonePoints,
        outcome.styleBonus ? 1 : 0,
      );

      pushChallengeEvent({
        type: 'shot_resolved',
        mode: engine.mode,
        result: outcome.result,
        zonePoints: outcome.zonePoints,
        streak: engine.streak,
        withAnkleBreakerBuff: ankleBreakerBuffRef.current,
        isBuzzerBeater: wasAtBuzzer && outcome.result !== 'miss',
        isGameWinner: false,
      });

      if (engine.mode !== '1v1' && engine.isNewBest) {
        const records = loadBestRecords();
        if (engine.mode === 'arcade') {
          if (arcadeWithDefenderRef.current) {
            records.arcadeDefenderBest = engine.score;
          } else {
            records.arcadeBest = engine.score;
          }
        } else {
          records.practiceBest = engine.score;
        }
        saveBestRecords(records);
      }

      if (outcome.result !== 'miss') {
        courtAudio.playScore(engine.streak, outcome.result, scoreOutcome.becameOnFire);

        if (scoreOutcome.bonusSeconds > 0) {
          lastTimerShownRef.current = Math.ceil(engine.timeLeft);
          setTimeBonusFlash(true);
          window.setTimeout(() => setTimeBonusFlash(false), 650);
        }

        const vw = window.innerWidth || 844;
        const vh = window.innerHeight || 390;
        const cx = Math.max(84, Math.min(vw - 84, outcome.screenPos.x));
        const cy = Math.max(78, Math.min(vh * 0.56, outcome.screenPos.y));

        let subtitle: string | undefined;
        let tone: FloatingCallout['tone'] = 'score';

        if (engine.mode !== '1v1' && scoreOutcome.becameLegendary) {
          subtitle = 'ЛЕГЕНДА! x3';
          tone = 'legend';
        } else if (engine.mode !== '1v1' && scoreOutcome.becameOnFire) {
          subtitle = 'В ОГНЕ! x2';
          tone = 'fire';
        } else if (outcome.result === 'dunk') {
          subtitle = 'СЛЭМ-ДАНК!';
          tone = 'dunk';
        } else if (outcome.result === 'swish') {
          subtitle = 'ЧИСТО!';
          tone = 'swish';
        } else if (outcome.result === 'bank') {
          subtitle = 'ОТ ЩИТА!';
          tone = 'bank';
        } else if (engine.mode !== '1v1' && scoreOutcome.isLegendary) {
          subtitle = 'x3 ЛЕГЕНДА';
          tone = 'legend';
        } else if (engine.mode !== '1v1' && scoreOutcome.isOnFire) {
          subtitle = 'x2 ОГОНЬ';
          tone = 'fire';
        }

        if (engine.mode !== '1v1' && outcome.styleBonus) {
          subtitle = subtitle ? `${subtitle} · СТИЛЬ +1` : 'СТИЛЬ +1';
        }

        spawnCallout({
          title: `+${scoreOutcome.pointsAwarded}!`,
          subtitle,
          bonusTime: scoreOutcome.bonusSeconds > 0 ? `+${scoreOutcome.bonusSeconds}с` : undefined,
          x: cx,
          y: cy,
          tone,
        });
      }

      syncHud();
    },
    [pushChallengeEvent, spawnCallout, syncHud],
  );

  // Touch button pointer helpers (strict pointerId capture per thumb)
  const makeTouchBtnHandlers = (btn: TouchButtonId, actionKindOverride?: ActionButtonKind) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic tests
      }
      if (btn === 'guard') setGuardBtnActive(true);
      sceneHandleRef.current?.handleTouchButtonDown(btn, e.pointerId, actionKindOverride);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      if (btn === 'guard') setGuardBtnActive(false);
      sceneHandleRef.current?.handleTouchButtonUp(btn, e.pointerId);
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (btn === 'guard') setGuardBtnActive(false);
      sceneHandleRef.current?.handlePointerCancel(e.pointerId);
    },
    onLostPointerCapture: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (btn === 'guard') setGuardBtnActive(false);
      sceneHandleRef.current?.handlePointerCancel(e.pointerId);
    },
  });

  const displaySeconds = Math.ceil(hud.timeLeft);
  const accuracy = getAccuracyPercent(hud.attempts, hud.makes);
  const isDefending = hud.mode === '1v1' && hud.possession === 'cpu' && !hud.hasBall;
  const showContestBadge =
    hud.state === 'playing' &&
    (hud.mode === '1v1' || hud.arcadeWithDefender) &&
    (hud.mode !== '1v1' || hud.possession === 'player');

  const primaryLabel =
    hud.actionKind === 'dunk'
      ? 'ДАНК'
      : hud.actionKind === 'layup'
        ? 'ЛЭЙ-АП'
        : 'БРОСОК';

  const primaryBtnClasses =
    hud.actionKind === 'dunk'
      ? 'from-rose-600 via-orange-500 to-amber-400 border-amber-200 shadow-[0_0_26px_rgba(249,115,22,0.75)]'
      : hud.actionKind === 'layup'
        ? 'from-sky-600 to-cyan-500 border-sky-200 shadow-[0_8px_22px_rgba(14,165,233,0.45)]'
        : 'from-[#ea580c] to-[#f97316] border-amber-300/70 shadow-[0_10px_24px_rgba(234,88,12,0.48)]';

  const contestLabel =
    hud.contestLevel === 'smothered'
      ? 'ПЛОТНО'
      : hud.contestLevel === 'contested'
        ? 'ДАВЛЕНИЕ'
        : 'СВОБОДНО';
  const contestClasses =
    hud.contestLevel === 'smothered'
      ? 'bg-rose-500/25 border-rose-400/70 text-rose-200'
      : hud.contestLevel === 'contested'
        ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
        : 'bg-emerald-500/25 border-emerald-400/70 text-emerald-200';

  const completedChallengeCount = CHALLENGES.filter(
    (c) => challengeState.completed[c.id],
  ).length;
  const activeCourt = COURT_CONFIGS[hud.courtId];

  const customizationProp: PlayerCustomization = {
    kitId: hud.kitId,
    jerseyNumber: hud.jerseyNumber,
    ballSkinId: hud.ballSkinId,
    hairStyle: hud.hairStyle,
    headbandEnabled: hud.headbandEnabled,
    sneakerStyle: hud.sneakerStyle,
  };

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden select-none">
      {/* 3D WebGL Court Canvas */}
      <BasketballScene
        gameState={hud.state}
        mode={hud.mode}
        courtId={hud.courtId}
        difficulty={hud.difficulty}
        targetPoints={hud.targetPoints}
        arcadeWithDefender={hud.arcadeWithDefender}
        isOnFire={hud.isOnFire}
        isLegendary={hud.isLegendary}
        cameraView={hud.cameraView}
        customization={customizationProp}
        lockerPreviewActive={hud.state === 'title' && activeSheet === 'locker'}
        graphicsQuality={hud.graphicsQuality}
        resetSignal={resetSignal}
        replayCommandSignal={replayCommandSignal}
        sceneHandleRef={sceneHandleRef}
        onFirstThrow={handleFirstThrow}
        onShotInFlightChange={handleShotInFlightChange}
        onHudSync={handleHudSyncFromScene}
        onMatchStateSync={handleMatchStateSync}
        onCourtCallout={handleCourtCallout}
        onFrameTelemetry={handleFrameTelemetry}
        onCameraCycleRequest={cycleCameraView}
        onTimingFeedback={handleTimingFeedback}
        onShotResolved={handleShotResolved}
        onHighlightCaptured={handleHighlightCaptured}
        onReplayEnded={handleReplayEnded}
        onAutoQualityReduced={handleAutoQualityReduced}
      />

      {/* Challenge Unlock Banner Toast */}
      {unlockToast && (
        <div
          role="status"
          data-testid="challenge-unlock-toast"
          className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4"
        >
          <div className="flex items-center gap-2.5 rounded-xl bg-[#111728] border border-amber-400/75 px-3.5 py-2 shadow-[0_14px_32px_rgba(0,0,0,0.65)]">
            <Award className="h-5 w-5 shrink-0 text-amber-300" />
            <div className="text-left">
              <div className="text-[10px] font-extrabold tracking-widest uppercase text-amber-300">
                ЧЕЛЛЕНДЖ ВЫПОЛНЕН · {unlockToast.title}
              </div>
              <div className="text-xs font-bold text-white">
                Открыто: {unlockToast.rewardLabel}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Warm edge glow vignette when В ОГНЕ or ЛЕГЕНДА is active */}
      {hud.state === 'playing' && !hud.replayActive && hud.mode !== '1v1' && hud.isOnFire && (
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-10 border-2 ${
            hud.isLegendary
              ? 'border-amber-300/55 shadow-[inset_0_0_72px_rgba(245,158,11,0.34)]'
              : 'border-amber-400/35 shadow-[inset_0_0_64px_rgba(249,115,22,0.28)]'
          }`}
        />
      )}

      {/* Curved SVG Shot Meter (60Hz ref-driven, zero React re-renders) */}
      {hud.state === 'playing' && !hud.replayActive && (
        <div
          ref={shotMeterBoxRef}
          data-testid="shot-meter"
          style={{ opacity: 0, left: 0, top: 0 }}
          className="pointer-events-none fixed z-20 transition-opacity duration-75"
        >
          <svg width="64" height="114" viewBox="0 0 64 114" className="overflow-visible">
            {/* Dark curved background arc */}
            <path
              d="M 18 102 Q 48 57 18 12"
              fill="none"
              stroke="rgba(12,16,28,0.82)"
              strokeWidth="12"
              strokeLinecap="round"
            />
            {/* Dynamic GREEN sweet-spot window */}
            <path
              ref={shotMeterGreenArcRef}
              d="M 18 102 Q 48 57 18 12"
              fill="none"
              stroke="#10b981"
              strokeWidth="10"
              strokeLinecap="butt"
              opacity="0.92"
            />
            {/* Live rising charge fill */}
            <path
              ref={shotMeterFillArcRef}
              d="M 18 102 Q 48 57 18 12"
              fill="none"
              stroke="#fbbf24"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`0 ${METER_ARC_LEN}`}
            />
          </svg>
        </div>
      )}

      {/* Floating 3D-projected score, contest & timing callouts */}
      {hud.state === 'playing' && !hud.replayActive && (
        <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden">
          {callouts.map((c) => (
            <div
              key={c.id}
              style={{ left: `${c.x}px`, top: `${c.y}px` }}
              className="animate-callout absolute flex flex-col items-center text-center"
            >
              {c.subtitle && (
                <span
                  className={`font-display text-xs sm:text-sm font-extrabold tracking-wider uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.92)] ${
                    c.tone === 'legend'
                      ? 'text-yellow-300'
                      : c.tone === 'fire' || c.tone === 'dunk' || c.tone === 'ankle'
                        ? 'text-orange-300'
                        : c.tone === 'green' || c.tone === 'clear'
                          ? 'text-emerald-300'
                          : c.tone === 'block' || c.tone === 'steal'
                            ? 'text-cyan-300'
                            : c.tone === 'swish'
                              ? 'text-amber-300'
                              : 'text-sky-200'
                  }`}
                >
                  {c.subtitle}
                </span>
              )}
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`font-display font-extrabold italic leading-none drop-shadow-[0_3px_10px_rgba(0,0,0,0.95)] ${
                    c.tone === 'timing'
                      ? 'text-2xl text-rose-300'
                      : c.tone === 'green' || c.tone === 'clear'
                        ? 'text-3xl text-emerald-300'
                        : c.tone === 'block' || c.tone === 'steal'
                          ? 'text-3xl text-cyan-200'
                          : c.tone === 'ankle'
                            ? 'text-3xl text-amber-300'
                            : c.tone === 'cpu'
                              ? 'text-3xl text-sky-200'
                              : 'text-4xl text-white'
                  }`}
                >
                  {c.title}
                </span>
                {c.bonusTime && (
                  <span className="font-display text-lg font-bold text-emerald-300 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
                    {c.bonusTime}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TITLE SCREEN */}
      {hud.state === 'title' && (
        <main className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between safe-top safe-bottom safe-x">
          {activeSheet === 'none' && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 bottom-0 -z-10 h-[72%] bg-gradient-to-t from-[#0a0e1a]/95 via-[#0d111d]/70 to-transparent"
            />
          )}

          {/* Top bar: Best record, Active Court Chip & Audio/Fullscreen */}
          <div className="flex items-center justify-between pt-0.5">
            <div className="flex items-baseline gap-3 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
              <div className="flex items-baseline gap-1.5">
                <span className="text-[11px] font-bold tracking-[0.14em] uppercase text-amber-200/80">
                  РЕКОРД
                </span>
                <span
                  data-testid="title-best-score"
                  className="font-display text-2xl font-extrabold tabular-nums text-white"
                >
                  {hud.bestScore}
                </span>
              </div>
              {hud.winStreak > 0 && (
                <div className="flex items-baseline gap-1 text-emerald-300">
                  <span className="text-[10px] font-bold tracking-wider uppercase">1v1 СЕРИЯ</span>
                  <span className="font-display text-xl font-extrabold tabular-nums">
                    {hud.winStreak}
                  </span>
                </div>
              )}
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                data-testid="btn-title-court"
                onClick={() => {
                  setLockerLockHint(null);
                  setActiveSheet((cur) => (cur === 'courts' ? 'none' : 'courts'));
                }}
                aria-label={`Площадка: ${activeCourt.name}`}
                className="flex h-10 items-center gap-1.5 rounded-xl bg-[#141826]/90 px-2.5 text-[11px] font-bold tracking-wide text-white border border-white/15 active:scale-95 transition-transform"
              >
                <span
                  className="h-2.5 w-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: activeCourt.accentHex }}
                />
                <span>{activeCourt.shortName}</span>
              </button>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Включить звук' : 'Выключить звук'}
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#141826]/90 text-white/90 border border-white/15 active:scale-95 transition-transform"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              {canFullscreen && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#141826]/90 text-white/90 border border-white/15 active:scale-95 transition-transform"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Center-bottom lockup (compact enough for both 844x390 landscape and 390x844 portrait) */}
          {activeSheet === 'none' && (
            <div className="mx-auto flex w-full max-w-2xl flex-col items-center pb-0.5">
              <div className="mb-1.5 flex flex-col items-center text-center drop-shadow-[0_4px_18px_rgba(0,0,0,0.75)] [@media(max-height:460px)]:mb-1">
                <svg
                  viewBox="0 0 280 86"
                  className="h-13 w-48 sm:h-16 sm:w-56 [@media(max-height:460px)]:h-9 [@media(max-height:460px)]:w-36"
                  role="img"
                  aria-label="КОРТ 3D"
                >
                  <defs>
                    <linearGradient id="rimGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#fb923c" />
                      <stop offset="50%" stopColor="#f97316" />
                      <stop offset="100%" stopColor="#ea580c" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 28 66 Q 140 8 252 66"
                    fill="none"
                    stroke="url(#rimGrad)"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    opacity="0.9"
                  />
                  <circle cx="140" cy="18" r="5" fill="#fbbf24" />
                  <text
                    x="140"
                    y="66"
                    textAnchor="middle"
                    fill="#ffffff"
                    fontFamily="Barlow Condensed, sans-serif"
                    fontWeight="800"
                    fontStyle="italic"
                    fontSize="54"
                    letterSpacing="2"
                  >
                    КОРТ 3D
                  </text>
                </svg>
                <p className="text-[11px] font-semibold tracking-[0.16em] uppercase text-amber-100/85 [@media(max-height:460px)]:hidden">
                  {activeCourt.name} · {JERSEY_KITS[hud.kitId].label} #{hud.jerseyNumber}
                </p>
              </div>

              {/* Mode Cards: 1v1 Match (primary), Arcade 60s (+defender toggle), Practice */}
              <div className="pointer-events-auto grid w-full grid-cols-1 gap-2 [@media(max-height:460px)]:grid-cols-[1.35fr_1fr_0.85fr] sm:grid-cols-[1.35fr_1fr_0.85fr]">
                {/* МАТЧ 1v1 CARD */}
                <div className="flex flex-col justify-between rounded-2xl bg-[#151c2f]/95 border border-amber-400/55 p-2.5 shadow-[0_10px_28px_rgba(234,88,12,0.28)]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Swords className="h-4 w-4 text-amber-400 shrink-0" />
                      <span className="font-display text-xl font-extrabold tracking-wide uppercase leading-none text-white">
                        МАТЧ 1v1
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {([11, 21] as const).map((pts) => (
                        <button
                          key={pts}
                          type="button"
                          data-testid={`btn-target-${pts}`}
                          onClick={() => selectTargetPoints(pts)}
                          aria-pressed={hud.targetPoints === pts}
                          className={`rounded-lg px-2 py-0.5 text-[11px] font-extrabold tabular-nums border transition-colors ${
                            hud.targetPoints === pts
                              ? 'bg-amber-500/25 border-amber-300 text-amber-200'
                              : 'bg-white/6 border-white/15 text-slate-300'
                          }`}
                        >
                          до {pts}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Difficulty selector */}
                  <div className="mt-1.5 grid grid-cols-3 gap-1">
                    {DIFFICULTY_ORDER.map((diff) => {
                      const active = hud.difficulty === diff;
                      return (
                        <button
                          key={diff}
                          type="button"
                          data-testid={`btn-diff-${diff}`}
                          onClick={() => selectDifficulty(diff)}
                          aria-pressed={active}
                          className={`rounded-lg py-1 text-[10px] font-extrabold tracking-wider uppercase border transition-colors ${
                            active
                              ? 'bg-orange-500/28 border-orange-300 text-white'
                              : 'bg-white/5 border-white/12 text-slate-300'
                          }`}
                        >
                          {DIFFICULTY_LABELS[diff]}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    data-start="true"
                    data-testid="btn-start-1v1"
                    onClick={() => startGame('1v1')}
                    className="mt-2 flex w-full items-center justify-between rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f97316] px-3 py-2 text-left text-white shadow-[0_6px_18px_rgba(234,88,12,0.4)] active:scale-[0.98] transition-transform"
                  >
                    <span className="font-display text-lg font-extrabold tracking-wide uppercase leading-none">
                      ИГРАТЬ 1v1
                    </span>
                    <Play className="h-4 w-4 shrink-0 fill-current" />
                  </button>
                </div>

                {/* АРКАДА 60 СЕК CARD */}
                <div className="flex flex-col justify-between rounded-2xl bg-[#141928]/94 border border-white/18 p-2.5 shadow-[0_8px_22px_rgba(0,0,0,0.45)]">
                  <div>
                    <div className="font-display text-lg sm:text-xl font-extrabold tracking-wide uppercase leading-none text-white">
                      АРКАДА 60 СЕК
                    </div>
                    <div className="mt-0.5 text-[11px] font-medium text-orange-100/80">
                      +2с за чистый бросок
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="btn-arcade-defender"
                    onClick={toggleArcadeDefender}
                    aria-pressed={hud.arcadeWithDefender}
                    className={`mt-1.5 flex items-center justify-between rounded-lg px-2 py-1 text-[10px] font-extrabold tracking-wider uppercase border transition-colors ${
                      hud.arcadeWithDefender
                        ? 'bg-sky-500/22 border-sky-300/75 text-sky-100'
                        : 'bg-white/5 border-white/14 text-slate-300'
                    }`}
                  >
                    <span>С защитником</span>
                    <span>{hud.arcadeWithDefender ? 'ВКЛ' : 'ВЫКЛ'}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="btn-start-arcade"
                    onClick={() => startGame('arcade')}
                    className="mt-2 flex w-full items-center justify-between rounded-xl bg-white/12 hover:bg-white/18 px-3 py-2 text-left text-white active:scale-[0.98] transition-transform"
                  >
                    <span className="font-display text-base font-extrabold tracking-wide uppercase leading-none">
                      СТАРТ
                    </span>
                    <Play className="h-4 w-4 shrink-0 fill-current text-amber-300" />
                  </button>
                </div>

                {/* ТРЕНИРОВКА CARD */}
                <button
                  type="button"
                  data-testid="btn-start-practice"
                  onClick={() => startGame('practice')}
                  className="flex flex-col justify-between rounded-2xl bg-[#141928]/92 border border-white/15 p-2.5 text-left text-white shadow-[0_8px_22px_rgba(0,0,0,0.45)] active:scale-[0.98] transition-transform"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display text-lg font-bold tracking-wide uppercase leading-none">
                        ТРЕНИРОВКА
                      </span>
                      <MapPin className="h-4 w-4 shrink-0 text-amber-300" />
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-slate-300">
                      Весь корт · Данки и 3PT
                    </div>
                  </div>
                  <span className="mt-2 text-[10px] font-extrabold tracking-wider uppercase text-amber-300">
                    СВОБОДНЫЙ КОРТ →
                  </span>
                </button>
              </div>

              {/* Compact Bottom Navigation Dock */}
              <div className="pointer-events-auto mt-2 grid w-full grid-cols-4 gap-1.5">
                <button
                  type="button"
                  data-testid="btn-open-locker"
                  onClick={() => {
                    setLockerLockHint(null);
                    setActiveSheet('locker');
                  }}
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#13192b]/95 border border-white/15 px-2 text-[11px] font-extrabold tracking-wide uppercase text-white active:scale-95 transition-transform"
                >
                  <Shirt className="h-4 w-4 shrink-0 text-amber-300" />
                  <span className="truncate">РАЗДЕВАЛКА</span>
                </button>
                <button
                  type="button"
                  data-testid="btn-open-courts"
                  onClick={() => {
                    setLockerLockHint(null);
                    setActiveSheet('courts');
                  }}
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#13192b]/95 border border-white/15 px-2 text-[11px] font-extrabold tracking-wide uppercase text-white active:scale-95 transition-transform"
                >
                  <MapPin className="h-4 w-4 shrink-0 text-sky-300" />
                  <span className="truncate">ПЛОЩАДКИ</span>
                </button>
                <button
                  type="button"
                  data-testid="btn-open-challenges"
                  onClick={() => {
                    setLockerLockHint(null);
                    setActiveSheet('challenges');
                  }}
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#13192b]/95 border border-white/15 px-2 text-[11px] font-extrabold tracking-wide uppercase text-white active:scale-95 transition-transform"
                >
                  <Award className="h-4 w-4 shrink-0 text-emerald-300" />
                  <span className="truncate">ЧЕЛЛЕНДЖИ</span>
                  <span className="rounded-md bg-white/10 px-1 py-0.5 text-[10px] tabular-nums text-emerald-200">
                    {completedChallengeCount}/{CHALLENGES.length}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="btn-open-settings"
                  onClick={() => {
                    setLockerLockHint(null);
                    setActiveSheet('settings');
                  }}
                  className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#13192b]/95 border border-white/15 px-2 text-[11px] font-extrabold tracking-wide uppercase text-white active:scale-95 transition-transform"
                >
                  <SlidersHorizontal className="h-4 w-4 shrink-0 text-slate-300" />
                  <span className="truncate">НАСТРОЙКИ</span>
                </button>
              </div>
            </div>
          )}
        </main>
      )}

      {/* LOCKER ROOM OVERLAY OVER LIVE ORBITING 3D PLAYER */}
      {hud.state === 'title' && activeSheet === 'locker' && (
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Раздевалка"
          data-testid="sheet-locker"
          className="fixed inset-x-0 bottom-0 z-40 flex max-h-[58dvh] flex-col rounded-t-2xl bg-[#111626]/95 border-t border-white/15 shadow-[0_-16px_44px_rgba(0,0,0,0.72)] sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[372px] sm:rounded-none sm:rounded-l-2xl sm:border-t-0 sm:border-l safe-top safe-bottom"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
            <div>
              <h2 className="font-display text-2xl font-extrabold tracking-wide uppercase leading-none text-white">
                РАЗДЕВАЛКА
              </h2>
              <p className="text-[11px] font-semibold text-amber-200/80">
                Живой 3D-обзор · Свой стиль
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveSheet('none');
                setLockerLockHint(null);
              }}
              aria-label="Закрыть раздевалку"
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white active:scale-95 transition-transform"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
            {lockerLockHint && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl bg-amber-500/15 border border-amber-400/50 px-3 py-2 text-xs font-semibold text-amber-200"
              >
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{lockerLockHint}</span>
              </div>
            )}

            {/* 1. Jersey Kits (5) */}
            <div>
              <div className="mb-1.5 text-[11px] font-extrabold tracking-wider uppercase text-slate-400">
                Форма (5 комплектов)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {KIT_ORDER.map((id) => {
                  const kit = JERSEY_KITS[id];
                  const unlocked = isKitUnlocked(challengeState, id);
                  const active = hud.kitId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`locker-kit-${id}`}
                      onClick={() => selectKit(id)}
                      className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-bold border transition-transform active:scale-95 ${
                        active
                          ? 'bg-orange-500/22 border-amber-400 text-white'
                          : unlocked
                            ? 'bg-white/6 border-white/12 text-slate-200'
                            : 'bg-white/3 border-white/8 text-slate-400 opacity-75'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-sm border border-white/30"
                          style={{ backgroundColor: kit.trimPrimary }}
                        />
                        <span className="truncate">{kit.label}</span>
                      </span>
                      {!unlocked && <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300/80" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Jersey Number (0-99) */}
            <div className="flex items-center justify-between gap-3 rounded-xl bg-white/5 border border-white/10 px-3 py-2">
              <div>
                <div className="text-[11px] font-extrabold tracking-wider uppercase text-slate-300">
                  Номер на спине
                </div>
                <div className="text-[10px] font-medium text-slate-400">От 0 до 99</div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="locker-num-dec"
                  onClick={() => updateCustomization({ jerseyNumber: hud.jerseyNumber - 1 })}
                  aria-label="Уменьшить номер"
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 font-display text-xl font-extrabold text-white active:scale-95"
                >
                  −
                </button>
                <input
                  type="number"
                  min={0}
                  max={99}
                  data-testid="locker-num-input"
                  value={hud.jerseyNumber}
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    updateCustomization({
                      jerseyNumber: Number.isNaN(parsed) ? 0 : parsed,
                    });
                  }}
                  aria-label="Номер игрока"
                  className="h-11 w-14 rounded-xl bg-[#0b101d] border border-white/20 text-center font-display text-xl font-extrabold tabular-nums text-amber-300 outline-none"
                />
                <button
                  type="button"
                  data-testid="locker-num-inc"
                  onClick={() => updateCustomization({ jerseyNumber: hud.jerseyNumber + 1 })}
                  aria-label="Увеличить номер"
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 font-display text-xl font-extrabold text-white active:scale-95"
                >
                  +
                </button>
              </div>
            </div>

            {/* 3. Ball Skins (4 PBR) */}
            <div>
              <div className="mb-1.5 text-[11px] font-extrabold tracking-wider uppercase text-slate-400">
                Мяч (PBR-материалы)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {BALL_SKIN_ORDER.map((id) => {
                  const meta = BALL_SKINS[id];
                  const unlocked = isBallUnlocked(challengeState, id);
                  const active = hud.ballSkinId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`locker-ball-${id}`}
                      onClick={() => selectBallSkin(id)}
                      className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-bold border transition-transform active:scale-95 ${
                        active
                          ? 'bg-orange-500/22 border-amber-400 text-white'
                          : unlocked
                            ? 'bg-white/6 border-white/12 text-slate-200'
                            : 'bg-white/3 border-white/8 text-slate-400 opacity-75'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="h-4 w-4 shrink-0 rounded-full border"
                          style={{
                            backgroundColor: meta.swatchColor,
                            borderColor: meta.swatchAccent,
                          }}
                        />
                        <span className="truncate">{meta.label}</span>
                      </span>
                      {!unlocked && <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300/80" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Hairstyles & Headband */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-extrabold tracking-wider uppercase text-slate-400">
                  Причёска и повязка
                </span>
                <button
                  type="button"
                  data-testid="locker-headband-toggle"
                  onClick={() =>
                    updateCustomization({ headbandEnabled: !hud.headbandEnabled })
                  }
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border ${
                    hud.headbandEnabled
                      ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                      : 'bg-white/6 border-white/15 text-slate-300'
                  }`}
                >
                  Повязка: {hud.headbandEnabled ? 'ВКЛ' : 'ВЫКЛ'}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {HAIR_STYLE_ORDER.map((id) => {
                  const unlocked = isHairUnlocked(challengeState, id);
                  const active = hud.hairStyle === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`locker-hair-${id}`}
                      onClick={() => selectHairStyle(id)}
                      className={`flex min-h-11 items-center justify-center gap-1 rounded-xl px-2 py-2 text-xs font-bold border transition-transform active:scale-95 ${
                        active
                          ? 'bg-orange-500/22 border-amber-400 text-white'
                          : unlocked
                            ? 'bg-white/6 border-white/12 text-slate-200'
                            : 'bg-white/3 border-white/8 text-slate-400 opacity-75'
                      }`}
                    >
                      <span>{HAIR_STYLE_LABELS[id]}</span>
                      {!unlocked && <Lock className="h-3 w-3 shrink-0 text-amber-300/80" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Sneakers */}
            <div>
              <div className="mb-1.5 text-[11px] font-extrabold tracking-wider uppercase text-slate-400">
                Кроссовки
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SNEAKER_STYLE_ORDER.map((id) => {
                  const s = SNEAKER_STYLES[id];
                  const unlocked = isSneakerUnlocked(challengeState, id);
                  const active = hud.sneakerStyle === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`locker-sneaker-${id}`}
                      onClick={() => selectSneakerStyle(id)}
                      className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-bold border transition-transform active:scale-95 ${
                        active
                          ? 'bg-orange-500/22 border-amber-400 text-white'
                          : unlocked
                            ? 'bg-white/6 border-white/12 text-slate-200'
                            : 'bg-white/3 border-white/8 text-slate-400 opacity-75'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-sm border"
                          style={{
                            backgroundColor: s.upper,
                            borderColor: s.accent,
                          }}
                        />
                        <span className="truncate">{s.label}</span>
                      </span>
                      {!unlocked && <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300/80" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* COURTS MODAL */}
      {hud.state === 'title' && activeSheet === 'courts' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0d16]/78 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Площадки"
            data-testid="sheet-courts"
            className="flex max-h-[86dvh] w-full max-w-lg flex-col rounded-2xl bg-[#141a2b] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div>
                <h2 className="font-display text-2xl font-extrabold tracking-wide uppercase leading-none text-white">
                  3D ПЛОЩАДКИ
                </h2>
                <p className="text-xs font-medium text-slate-300">
                  Уникальное небо, свет, отражения и покрытие
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveSheet('none');
                  setLockerLockHint(null);
                }}
                aria-label="Закрыть площадки"
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white active:scale-95"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 overflow-y-auto p-4 sm:grid-cols-2">
              {COURT_ORDER.map((id) => {
                const cfg = COURT_CONFIGS[id];
                const unlocked = isCourtUnlocked(challengeState, id);
                const selected = hud.courtId === id;
                const hint = getUnlockHintForCourt(id);
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`court-card-${id}`}
                    onClick={() => selectCourt(id)}
                    className={`flex flex-col justify-between rounded-2xl border p-3 text-left transition-transform active:scale-[0.98] ${
                      selected
                        ? 'bg-[#1c253d] border-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.2)]'
                        : unlocked
                          ? 'bg-[#182034] border-white/15 hover:border-white/30'
                          : 'bg-[#101524] border-white/10 opacity-80'
                    }`}
                  >
                    <div>
                      <div
                        className="mb-2 h-2 w-full rounded-sm"
                        style={{ backgroundColor: cfg.accentHex }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-lg font-extrabold tracking-wide uppercase text-white">
                          {cfg.name}
                        </span>
                        {selected ? (
                          <Check className="h-4 w-4 shrink-0 text-amber-300" />
                        ) : !unlocked ? (
                          <Lock className="h-4 w-4 shrink-0 text-amber-300/80" />
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs font-medium text-slate-300">{cfg.subtitle}</p>
                    </div>
                    <div className="mt-3 text-[11px] font-bold">
                      {selected ? (
                        <span className="text-amber-300 uppercase">Выбрана сейчас</span>
                      ) : unlocked ? (
                        <span className="text-emerald-300 uppercase">Доступна · Выбрать</span>
                      ) : (
                        <span className="text-amber-200/85">{hint}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* CHALLENGES MODAL */}
      {hud.state === 'title' && activeSheet === 'challenges' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0d16]/78 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Челленджи"
            data-testid="sheet-challenges"
            className="flex max-h-[86dvh] w-full max-w-lg flex-col rounded-2xl bg-[#141a2b] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div>
                <h2 className="font-display text-2xl font-extrabold tracking-wide uppercase leading-none text-white">
                  ЧЕЛЛЕНДЖИ ({completedChallengeCount}/{CHALLENGES.length})
                </h2>
                <p className="text-xs font-medium text-slate-300">
                  Открывай площадки, форму, мячи и кроссовки за игру
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSheet('none')}
                aria-label="Закрыть челленджи"
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white active:scale-95"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-4">
              {CHALLENGES.map((def) => {
                const done = challengeState.completed[def.id];
                const cur = challengeState.progress[def.id];
                const pct = Math.min(100, Math.round((cur / def.target) * 100));
                return (
                  <div
                    key={def.id}
                    data-testid={`challenge-row-${def.id}`}
                    className={`rounded-xl border p-3 ${
                      done
                        ? 'bg-emerald-500/12 border-emerald-400/45'
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-display text-base font-extrabold tracking-wide uppercase text-white">
                            {def.title}
                          </span>
                          {done && <Check className="h-4 w-4 text-emerald-300" />}
                        </div>
                        <p className="text-xs font-medium text-slate-300">{def.description}</p>
                      </div>
                      <span className="shrink-0 font-display text-base font-extrabold tabular-nums text-amber-300">
                        {cur}/{def.target}
                      </span>
                    </div>

                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-sm bg-black/40">
                      <div
                        className={`h-full transition-all ${
                          done ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="mt-1.5 text-[11px] font-bold text-amber-200/90">
                      Награда: {def.rewardLabel}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SETTINGS & PWA MODAL */}
      {hud.state === 'title' && activeSheet === 'settings' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0d16]/78 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Настройки"
            data-testid="sheet-settings"
            className="flex max-h-[86dvh] w-full max-w-md flex-col rounded-2xl bg-[#141a2b] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="font-display text-2xl font-extrabold tracking-wide uppercase leading-none text-white">
                НАСТРОЙКИ
              </h2>
              <button
                type="button"
                onClick={() => setActiveSheet('none')}
                aria-label="Закрыть настройки"
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white active:scale-95"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-4">
              {/* Graphics quality */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-extrabold tracking-wider uppercase text-slate-300">
                    Качество графики
                  </span>
                  {hud.autoReducedQuality && (
                    <span className="text-[11px] font-bold text-amber-300">
                      Авто-снижение для 60 FPS
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {GRAPHICS_ORDER.map((q) => {
                    const active = hud.graphicsQuality === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        data-testid={`settings-graphics-${q}`}
                        onClick={() => setGraphicsQuality(q)}
                        className={`min-h-11 rounded-xl px-2 text-xs font-extrabold uppercase border ${
                          active
                            ? 'bg-orange-500/25 border-amber-400 text-white'
                            : 'bg-white/6 border-white/12 text-slate-300'
                        }`}
                      >
                        {GRAPHICS_QUALITY_LABELS[q]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Camera mode */}
              <div>
                <div className="mb-1.5 text-xs font-extrabold tracking-wider uppercase text-slate-300">
                  Камера в игре
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {CAMERA_ORDER.map((cam) => {
                    const active = hud.cameraView === cam;
                    return (
                      <button
                        key={cam}
                        type="button"
                        onClick={() => selectCameraView(cam)}
                        className={`min-h-11 rounded-xl px-2 text-xs font-bold border ${
                          active
                            ? 'bg-orange-500/25 border-amber-400 text-white'
                            : 'bg-white/6 border-white/12 text-slate-300'
                        }`}
                      >
                        {CAMERA_LABELS[cam]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sound & Fullscreen */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/8 border border-white/12 text-xs font-bold text-white"
                >
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  <span>Звук: {muted ? 'ВЫКЛ' : 'ВКЛ'}</span>
                </button>
                {canFullscreen && (
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/8 border border-white/12 text-xs font-bold text-white"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-4 w-4" />
                    ) : (
                      <Maximize2 className="h-4 w-4" />
                    )}
                    <span>{isFullscreen ? 'Оконный' : 'На весь экран'}</span>
                  </button>
                )}
              </div>

              {/* PWA Install Section */}
              <div className="rounded-xl bg-[#0e1320] border border-white/12 p-3">
                <div className="text-xs font-extrabold tracking-wider uppercase text-amber-300">
                  Приложение (PWA · Офлайн)
                </div>
                {canPromptInstall ? (
                  <button
                    type="button"
                    data-testid="btn-install-pwa"
                    onClick={() => {
                      void installPWA();
                    }}
                    className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f97316] px-3 text-xs font-extrabold uppercase text-white active:scale-[0.98]"
                  >
                    <Download className="h-4 w-4" />
                    <span>УСТАНОВИТЬ ПРИЛОЖЕНИЕ</span>
                  </button>
                ) : isInstalled ? (
                  <p className="mt-1.5 text-xs font-semibold text-emerald-300">
                    Приложение установлено ✓
                  </p>
                ) : isIOS ? (
                  <p className="mt-1.5 text-xs font-medium text-slate-300">
                    В Safari нажмите «Поделиться» и выберите «На экран Домой», чтобы запускать КОРТ
                    3D как игру.
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs font-medium text-slate-300">
                    Игра кэшируется для офлайн-работы и может быть установлена через меню браузера.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CINEMATIC INSTANT REPLAY 0.4x OVERLAY BAR */}
      {hud.replayActive && (
        <div
          data-testid="replay-overlay"
          className="fixed inset-x-0 top-0 z-50 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent px-4 py-3 safe-top safe-x"
        >
          <div className="flex items-center gap-2.5 rounded-xl bg-[#111626]/95 border border-white/20 px-3 py-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            <span className="font-display text-lg font-extrabold tracking-wider uppercase text-white">
              ПОВТОР 0.4×
            </span>
            {hud.replayHighlightKind && (
              <span className="text-xs font-bold tracking-wider uppercase text-amber-300">
                · {HIGHLIGHT_LABELS[hud.replayHighlightKind]}
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="btn-close-replay"
            onClick={closeReplay}
            className="flex min-h-11 items-center gap-1.5 rounded-xl bg-[#111626]/95 border border-white/20 px-3.5 text-xs font-extrabold uppercase text-white active:scale-95"
          >
            <X className="h-4 w-4" />
            <span>ЗАКРЫТЬ</span>
          </button>
        </div>
      )}

      {/* HIGHLIGHT CAPTURED CORNER CTA TOAST DURING PLAY */}
      {hud.state === 'playing' && !hud.replayActive && replayToastVisible && hud.replayHighlightKind && (
        <div className="fixed right-4 top-14 z-35 safe-x">
          <button
            type="button"
            data-testid="btn-replay-toast"
            onClick={triggerReplay}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-[#13192b]/95 border border-amber-400/75 px-3 py-1.5 text-left shadow-[0_10px_28px_rgba(0,0,0,0.65)] active:scale-95 transition-transform"
          >
            <Film className="h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <div className="text-[10px] font-extrabold tracking-wider uppercase text-amber-300">
                {HIGHLIGHT_LABELS[hud.replayHighlightKind]}
              </div>
              <div className="text-xs font-bold text-white">Смотреть повтор 0.4×</div>
            </div>
          </button>
        </div>
      )}

      {/* PLAYING TOP HUD */}
      {hud.state === 'playing' && !hud.replayActive && (
        <header className="pointer-events-none fixed inset-x-0 top-0 z-30 safe-top safe-x">
          <div className="mx-auto grid max-w-4xl grid-cols-[1fr_auto_1fr] items-start gap-2 pt-0.5">
            {/* Left: Mode-specific status (Score + Zone / 1v1 Zone + Clear + Contest) */}
            <div className="flex flex-col items-start">
              {hud.mode === '1v1' ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="hud-zone"
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase border ${
                        hud.zonePoints === 3
                          ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                          : 'bg-[#141826]/82 border-white/25 text-white/90'
                      }`}
                    >
                      {hud.zonePoints === 3 ? '3 ОЧКА' : '2 ОЧКА'}
                    </span>

                    {hud.needsClear && (
                      <span
                        data-testid="hud-clear-badge"
                        className="rounded-md bg-emerald-500/25 border border-emerald-300/80 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase text-emerald-200"
                      >
                        ВЫЙДИ ЗА ДУГУ!
                      </span>
                    )}

                    {hud.checkBallActive && (
                      <span className="rounded-md bg-[#141826]/88 border border-amber-300/60 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase text-amber-200">
                        CHECK BALL
                      </span>
                    )}
                  </div>

                  {showContestBadge && (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span
                        data-testid="hud-contest"
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase ${contestClasses}`}
                      >
                        {contestLabel}
                      </span>
                      {hud.ankleBreakerBuff && (
                        <span
                          data-testid="hud-open-shot-buff"
                          className="rounded-md border border-amber-300 bg-amber-500/30 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase text-amber-100"
                        >
                          ОТКРЫТЫЙ БРОСОК
                        </span>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-baseline gap-2 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                    <span
                      data-testid="hud-score"
                      className="font-display text-3xl sm:text-4xl font-extrabold italic tabular-nums leading-none text-white"
                    >
                      {hud.score}
                    </span>
                    <span
                      data-testid="hud-zone"
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase border ${
                        hud.zonePoints === 3
                          ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                          : 'bg-white/12 border-white/25 text-white/90'
                      }`}
                    >
                      {hud.zonePoints === 3 ? '3 ОЧКА' : '2 ОЧКА'}
                    </span>
                  </div>

                  {showContestBadge && (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span
                        data-testid="hud-contest"
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase ${contestClasses}`}
                      >
                        {contestLabel}
                      </span>
                      {hud.ankleBreakerBuff && (
                        <span className="rounded-md border border-amber-300 bg-amber-500/30 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider uppercase text-amber-100">
                          ОТКРЫТЫЙ БРОСОК
                        </span>
                      )}
                    </div>
                  )}

                  {hud.streak >= 2 && (
                    <div
                      data-testid="hud-streak"
                      className={`mt-1 flex items-center gap-1 text-xs font-extrabold tracking-wide uppercase whitespace-nowrap drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                        hud.isLegendary
                          ? 'text-yellow-300'
                          : hud.isOnFire
                            ? 'text-orange-300'
                            : 'text-amber-200'
                      }`}
                    >
                      <Flame className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span>
                        {hud.isLegendary
                          ? `ЛЕГЕНДА x3 · ${hud.streak}`
                          : hud.isOnFire
                            ? `В ОГНЕ x2 · ${hud.streak}`
                            : `СЕРИЯ ${hud.streak}`}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Center: Compact 1v1 Scoreboard OR Arcade Timer OR Practice */}
            <div className="flex flex-col items-center text-center drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
              {hud.mode === '1v1' ? (
                <div
                  data-testid="scoreboard-1v1"
                  className="flex items-center gap-2 rounded-xl bg-[#111626]/88 border border-white/15 px-2.5 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.48)]"
                >
                  <div className="flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${
                        hud.possession === 'player' ? 'bg-orange-400' : 'bg-white/20'
                      }`}
                    />
                    <span className="text-[10px] font-extrabold tracking-wider uppercase text-orange-200">
                      ВЫ
                    </span>
                  </div>

                  <div className="flex items-baseline gap-1 font-display text-2xl sm:text-3xl font-extrabold italic tabular-nums leading-none text-white">
                    <span data-testid="hud-player-score">{hud.playerScore}</span>
                    <span className="text-base text-white/45 not-italic">:</span>
                    <span data-testid="hud-cpu-score" className="text-sky-200">
                      {hud.cpuScore}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-extrabold tracking-wider uppercase text-sky-200">
                      СОП
                    </span>
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${
                        hud.possession === 'cpu' ? 'bg-sky-400' : 'bg-white/20'
                      }`}
                    />
                  </div>

                  <div className="ml-0.5 border-l border-white/15 pl-2 flex flex-col items-center leading-none">
                    <span
                      data-testid="hud-shot-clock"
                      className={`font-display text-lg font-extrabold tabular-nums ${
                        hud.shotClock <= 3 ? 'text-rose-400' : 'text-amber-300'
                      }`}
                    >
                      {hud.shotClock}
                    </span>
                    <span className="text-[8px] font-bold tracking-wider uppercase text-white/60">
                      до {hud.targetPoints}
                    </span>
                  </div>
                </div>
              ) : hud.mode === 'arcade' ? (
                <>
                  <span
                    data-testid="hud-timer"
                    className={`font-display text-3xl sm:text-4xl font-extrabold tabular-nums leading-none transition-transform duration-150 ${
                      timeBonusFlash
                        ? 'scale-115 text-emerald-300'
                        : displaySeconds <= 10
                          ? 'text-rose-400'
                          : 'text-white'
                    }`}
                  >
                    {displaySeconds}
                  </span>
                  <span className="mt-0.5 whitespace-nowrap text-[10px] font-bold tracking-[0.12em] uppercase text-white/75">
                    {hud.arcadeWithDefender ? 'АРКАДА + ИИ' : 'АРКАДА'}
                  </span>
                </>
              ) : (
                <>
                  <span className="whitespace-nowrap font-display text-lg sm:text-xl font-bold tracking-wide uppercase text-white">
                    ТРЕНИРОВКА
                  </span>
                  <span className="whitespace-nowrap text-[10px] font-bold tracking-wider uppercase text-amber-300">
                    {hud.hasBall ? 'С МЯЧОМ' : 'ПОДБОР'}
                  </span>
                </>
              )}
            </div>

            {/* Right: Camera Mode, Audio, Fullscreen, Pause */}
            <div className="pointer-events-auto flex items-center justify-end gap-1.5">
              <button
                type="button"
                data-testid="btn-camera"
                onClick={cycleCameraView}
                aria-label={`Камера: ${CAMERA_LABELS[hud.cameraView]}`}
                title="Сменить камеру (C)"
                className="flex h-8 items-center gap-1 rounded-xl bg-[#141826]/82 px-2 text-[11px] font-bold text-amber-200 border border-white/15 active:scale-95 transition-transform"
              >
                <Camera className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{CAMERA_LABELS[hud.cameraView]}</span>
              </button>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Включить звук' : 'Выключить звук'}
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#141826]/82 text-white/90 border border-white/15 active:scale-95 transition-transform"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              {canFullscreen && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#141826]/82 text-white/90 border border-white/15 active:scale-95 transition-transform"
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={togglePause}
                aria-label="Пауза"
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#141826]/82 text-white/90 border border-white/15 active:scale-95 transition-transform"
              >
                <Pause className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* LEFT FLOATING / ANCHORED VIRTUAL JOYSTICK VISUAL (hidden on wide desktop PC) */}
      {hud.state === 'playing' && !hud.replayActive && (
        <div
          ref={joystickRingRef}
          data-testid="virtual-joystick"
          className="pointer-events-none fixed left-5 bottom-5 z-20 h-28 w-28 rounded-full border-2 border-white/25 bg-[#0f1424]/40 opacity-85 transition-opacity [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:hidden"
        >
          {/* Crosshair ticks */}
          <div className="absolute inset-3 rounded-full border border-white/10" />
          <div
            ref={joystickKnobRef}
            style={{ left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}
            className="absolute h-12 w-12 rounded-full border-2 border-amber-300/80 bg-gradient-to-br from-amber-400/80 to-orange-500/80 shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
          />
        </div>
      )}

      {/* RIGHT ERGONOMIC DUAL-THUMB ACTION CLUSTER (Offense OR Defense, hidden on wide desktop PC) */}
      {hud.state === 'playing' && !hud.replayActive && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-20 flex flex-col items-end gap-2 safe-bottom safe-x [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:hidden">
          {!isDefending && hud.crossoverStyleActive && (
            <span
              data-testid="hud-style-bonus"
              className="rounded-lg bg-[#141826]/85 border border-amber-400/60 px-2 py-0.5 font-display text-xs font-extrabold tracking-wider uppercase text-amber-300 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]"
            >
              СТИЛЬ +1
            </span>
          )}

          <div className="pointer-events-auto relative h-40 w-44">
            {isDefending ? (
              <>
                {/* GUARD hold button (top-right) */}
                <button
                  type="button"
                  data-testid="btn-guard"
                  {...makeTouchBtnHandlers('guard')}
                  aria-label="Опёка (F / Ctrl)"
                  className={`absolute right-1 top-0 flex h-13 w-13 flex-col items-center justify-center rounded-full border-2 shadow-[0_6px_18px_rgba(0,0,0,0.5)] active:scale-90 transition-transform ${
                    guardBtnActive
                      ? 'border-sky-200 bg-sky-600/90 text-white'
                      : 'border-sky-300/65 bg-[#151b2d]/92 text-sky-200'
                  }`}
                >
                  <Shield className="h-4 w-4" />
                  <span className="mt-0.5 text-[9px] font-extrabold tracking-wider uppercase">
                    ОПЁКА
                  </span>
                </button>

                {/* STEAL tap button (upper-left of arc) */}
                <button
                  type="button"
                  data-testid="btn-steal"
                  {...makeTouchBtnHandlers('steal')}
                  aria-label="Перехват (E / ПКМ)"
                  className="absolute left-4 top-5 flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 border-emerald-300/70 bg-[#151b2d]/92 text-emerald-200 shadow-[0_8px_20px_rgba(0,0,0,0.48)] active:scale-90 transition-transform"
                >
                  <Hand className="h-4 w-4" />
                  <span className="mt-0.5 text-[9px] font-extrabold tracking-wider uppercase">
                    ОТБОР
                  </span>
                </button>

                {/* SPRINT button with Stamina Ring (bottom-left of arc) */}
                <button
                  type="button"
                  data-testid="btn-sprint"
                  {...makeTouchBtnHandlers('sprint')}
                  aria-label="Рывок (Shift)"
                  className="absolute left-0 bottom-1 flex h-14 w-14 flex-col items-center justify-center rounded-full bg-[#151b2d]/90 text-white shadow-[0_8px_20px_rgba(0,0,0,0.48)] active:scale-92 transition-transform"
                >
                  <svg
                    viewBox="0 0 58 58"
                    className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                  >
                    <circle
                      cx="29"
                      cy="29"
                      r={STAMINA_RING_R}
                      fill="none"
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth="3.5"
                    />
                    <circle
                      ref={staminaArcRef}
                      cx="29"
                      cy="29"
                      r={STAMINA_RING_R}
                      fill="none"
                      stroke="#34d399"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeDasharray={STAMINA_RING_C}
                      strokeDashoffset="0"
                    />
                  </svg>
                  <Zap className="h-4 w-4 text-emerald-300" />
                  <span className="mt-0.5 text-[9px] font-extrabold tracking-wider uppercase">
                    РЫВОК
                  </span>
                </button>

                {/* PRIMARY BLOCK BUTTON (bottom-right, 74px) */}
                <button
                  type="button"
                  data-testid="btn-block"
                  {...makeTouchBtnHandlers('block')}
                  aria-label="Блок (Space / ЛКМ)"
                  className="absolute right-0 bottom-0 flex h-[74px] w-[74px] flex-col items-center justify-center rounded-full border-2 border-cyan-200/85 bg-gradient-to-br from-sky-600 to-cyan-500 text-white shadow-[0_10px_24px_rgba(14,165,233,0.48)] active:scale-92 transition-transform"
                >
                  <span className="font-display text-lg font-extrabold tracking-wider uppercase leading-none">
                    БЛОК
                  </span>
                  <span className="mt-0.5 text-[9px] font-bold tracking-wider uppercase text-white/85">
                    ПРЫЖОК!
                  </span>
                </button>
              </>
            ) : (
              <>
                {/* Conditional Ball Recall button when ball is loose (non-1v1 or loose rebound) */}
                {!hud.hasBall && hud.mode !== '1v1' && (
                  <button
                    type="button"
                    data-testid="btn-ball"
                    {...makeTouchBtnHandlers('ball')}
                    aria-label="Вернуть мяч (F)"
                    className="absolute right-1 top-0 flex h-13 w-13 flex-col items-center justify-center rounded-full border-2 border-amber-300/85 bg-[#161e32]/92 text-amber-200 shadow-[0_6px_18px_rgba(0,0,0,0.5)] active:scale-90 transition-transform"
                  >
                    <CircleDot className="h-4 w-4" />
                    <span className="mt-0.5 text-[9px] font-extrabold tracking-wider uppercase">
                      МЯЧ
                    </span>
                  </button>
                )}

                {/* FINT button (upper-left of arc) */}
                <button
                  type="button"
                  data-testid="btn-fint"
                  {...makeTouchBtnHandlers('fint')}
                  aria-label="Финт (E / ПКМ)"
                  className={`absolute left-4 top-5 flex h-14 w-14 flex-col items-center justify-center rounded-full border-2 shadow-[0_8px_20px_rgba(0,0,0,0.48)] active:scale-90 transition-transform ${
                    hud.crossoverStyleActive
                      ? 'border-amber-300 bg-orange-600/90 text-white'
                      : 'border-white/25 bg-[#151b2d]/90 text-amber-200'
                  }`}
                >
                  <Sparkles className="h-4 w-4" />
                  <span className="mt-0.5 text-[9px] font-extrabold tracking-wider uppercase">
                    ФИНТ
                  </span>
                </button>

                {/* SPRINT button with live Stamina Ring (bottom-left of arc) */}
                <button
                  type="button"
                  data-testid="btn-sprint"
                  {...makeTouchBtnHandlers('sprint')}
                  aria-label="Рывок (Shift)"
                  className="absolute left-0 bottom-1 flex h-14 w-14 flex-col items-center justify-center rounded-full bg-[#151b2d]/90 text-white shadow-[0_8px_20px_rgba(0,0,0,0.48)] active:scale-92 transition-transform"
                >
                  <svg
                    viewBox="0 0 58 58"
                    className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                  >
                    <circle
                      cx="29"
                      cy="29"
                      r={STAMINA_RING_R}
                      fill="none"
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth="3.5"
                    />
                    <circle
                      ref={staminaArcRef}
                      cx="29"
                      cy="29"
                      r={STAMINA_RING_R}
                      fill="none"
                      stroke="#34d399"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeDasharray={STAMINA_RING_C}
                      strokeDashoffset="0"
                    />
                  </svg>
                  <Zap className="h-4 w-4 text-emerald-300" />
                  <span className="mt-0.5 text-[9px] font-extrabold tracking-wider uppercase">
                    РЫВОК
                  </span>
                </button>

                {/* PRIMARY CONTEXTUAL SHOOT / LAYUP / DUNK BUTTON (bottom-right, 74px) */}
                <button
                  type="button"
                  data-testid="btn-shoot"
                  disabled={!hud.hasBall}
                  {...makeTouchBtnHandlers('shoot', hud.actionKind)}
                  aria-label={primaryLabel}
                  className={`absolute right-0 bottom-0 flex h-[74px] w-[74px] flex-col items-center justify-center rounded-full border-2 bg-gradient-to-br text-white active:scale-92 transition-transform ${
                    !hud.hasBall ? 'opacity-45 grayscale' : ''
                  } ${primaryBtnClasses}`}
                >
                  <span className="font-display text-lg font-extrabold tracking-wider uppercase leading-none">
                    {primaryLabel}
                  </span>
                  <span className="mt-0.5 text-[9px] font-bold tracking-wider uppercase text-white/85">
                    {hud.actionKind === 'shoot' ? 'ТАП=ФЕЙК' : 'АТАКА!'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* First-shot OR First-defense helper hint */}
      {hud.state === 'playing' && !hud.replayActive && isDefending && hud.showDefenseHint ? (
        <div
          data-testid="hud-defense-hint"
          className="pointer-events-none fixed inset-x-0 top-14 z-20 flex justify-center px-4 [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:top-auto [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:bottom-11"
        >
          <div className="rounded-xl bg-[#101524]/88 border border-sky-400/35 px-3 py-1 text-center text-[11px] font-bold tracking-wide text-sky-100 shadow-lg">
            Защита: зажми <span className="text-sky-300">ОПЁКА</span> ·{' '}
            <span className="text-cyan-300">БЛОК</span> в прыжке ·{' '}
            <span className="text-emerald-300">ОТБОР</span> у мяча
          </div>
        </div>
      ) : (
        hud.state === 'playing' &&
        !hud.replayActive &&
        !isDefending &&
        !hud.hasThrownOnce && (
          <div className="pointer-events-none fixed inset-x-0 top-14 z-20 flex justify-center px-4 [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:top-auto [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:bottom-11">
            <div className="rounded-xl bg-[#101524]/86 border border-white/15 px-3 py-1 text-center text-[11px] font-bold tracking-wide text-amber-100 shadow-lg">
              Двигайся по корту и зажми <span className="text-amber-300">БРОСОК</span> до зелёной
              зоны
            </div>
          </div>
        )
      )}

      {/* DESKTOP-ONLY KEYBOARD HINTS (contextual offense vs defense) */}
      {hud.state === 'playing' && !hud.replayActive && (
        <div className="pointer-events-none fixed inset-x-0 bottom-2 z-20 hidden justify-center [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:flex">
          <div className="rounded-xl bg-[#101524]/82 border border-white/12 px-3 py-1 text-[11px] font-medium tracking-wide text-slate-200">
            {isDefending
              ? 'WASD — защита · F / Ctrl — опёка · Space / ЛКМ — блок · E / ПКМ — перехват · Shift — рывок · C — камера'
              : 'WASD — бег · Shift — рывок · Space / ЛКМ — бросок (тап=фейк) · E / ПКМ — финт · F — мяч · C — камера'}
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {hud.state === 'paused' && !hud.replayActive && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0d16]/78 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Пауза"
            className="w-full max-w-xs rounded-2xl bg-[#151a2a] border border-white/15 p-5 text-center shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
          >
            <h2 className="font-display text-3xl font-extrabold tracking-wide uppercase text-white">
              ПАУЗА
            </h2>
            <p className="mt-1 text-xs font-medium text-slate-300">
              {hud.mode === '1v1'
                ? `ВЫ ${hud.playerScore} : ${hud.cpuScore} СОП · до ${hud.targetPoints} (${DIFFICULTY_LABELS[hud.difficulty]})`
                : hud.mode === 'arcade'
                  ? `Счёт: ${hud.score} · Осталось ${displaySeconds}с`
                  : `Счёт: ${hud.score}`}
            </p>

            <div className="mt-3 space-y-2.5 border-y border-white/10 py-3 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tracking-wider uppercase text-slate-400">
                  Камера
                </span>
                <button
                  type="button"
                  onClick={cycleCameraView}
                  className="rounded-lg bg-white/10 px-3 py-1 text-xs font-bold text-amber-300 active:scale-95 transition-transform"
                >
                  {CAMERA_LABELS[hud.cameraView]}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tracking-wider uppercase text-slate-400">
                  Графика
                </span>
                <button
                  type="button"
                  data-testid="pause-btn-graphics"
                  onClick={() => {
                    const nextIdx =
                      (GRAPHICS_ORDER.indexOf(hud.graphicsQuality) + 1) % GRAPHICS_ORDER.length;
                    setGraphicsQuality(GRAPHICS_ORDER[nextIdx]);
                  }}
                  className="rounded-lg bg-white/10 px-3 py-1 text-xs font-bold text-amber-300 active:scale-95 transition-transform"
                >
                  {GRAPHICS_QUALITY_LABELS[hud.graphicsQuality]}
                </button>
              </div>
              <div>
                <div className="mb-1.5 text-[11px] font-bold tracking-wider uppercase text-slate-400">
                  Форма игрока
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {KIT_ORDER.filter((id) => isKitUnlocked(challengeState, id)).map((id) => {
                    const kit = JERSEY_KITS[id];
                    const active = hud.kitId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => selectKit(id)}
                        className={`rounded-lg px-2 py-1.5 text-[11px] font-bold border transition-transform active:scale-95 ${
                          active
                            ? 'bg-orange-500/25 border-amber-400 text-white'
                            : 'bg-white/6 border-white/10 text-slate-300'
                        }`}
                      >
                        {kit.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {hud.replayAvailable && (
                <button
                  type="button"
                  data-testid="pause-btn-replay"
                  onClick={triggerReplay}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500/20 border border-amber-400/55 py-2 font-display text-base font-extrabold tracking-wide uppercase text-amber-200 active:scale-[0.98]"
                >
                  <Film className="h-4 w-4" />
                  <span>ПОВТОР ХАЙЛАЙТА 0.4×</span>
                </button>
              )}
              <button
                type="button"
                onClick={togglePause}
                className="w-full rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f97316] py-2.5 font-display text-xl font-bold tracking-wide uppercase text-white active:scale-[0.98] transition-transform"
              >
                ПРОДОЛЖИТЬ
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => startGame(hud.mode)}
                  className="w-full rounded-xl bg-white/10 py-2 font-display text-base font-bold tracking-wide uppercase text-white hover:bg-white/15 active:scale-[0.98] transition-transform"
                >
                  ЗАНОВО
                </button>
                <button
                  type="button"
                  onClick={goToTitle}
                  className="w-full rounded-xl bg-white/6 py-2 text-xs font-semibold text-slate-300 hover:text-white"
                >
                  В меню
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GAME OVER SUMMARY MODAL (1v1 Match Summary OR Arcade Round Summary) */}
      {hud.state === 'gameover' && !hud.replayActive && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0d16]/82 px-4">
          {hud.mode === '1v1' ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Итог матча"
              data-testid="modal-1v1-summary"
              className="w-full max-w-sm rounded-2xl bg-[#151a2a] border border-white/15 p-5 text-center shadow-[0_24px_60px_rgba(0,0,0,0.72)]"
            >
              <div className="flex items-center justify-center gap-1.5 text-xs font-bold tracking-[0.16em] uppercase">
                <Trophy
                  className={`h-4 w-4 ${
                    hud.matchWinner === 'player' ? 'text-amber-300' : 'text-rose-300'
                  }`}
                />
                <span
                  className={
                    hud.matchWinner === 'player' ? 'text-emerald-300' : 'text-rose-300'
                  }
                >
                  {hud.matchWinner === 'player' ? 'ПОБЕДА В МАТЧЕ!' : 'ПОРАЖЕНИЕ'}
                </span>
              </div>

              <h2 className="mt-1 font-display text-5xl font-extrabold italic tabular-nums leading-none text-white">
                {hud.playerScore} <span className="text-white/40 not-italic">:</span>{' '}
                <span className="text-sky-200">{hud.cpuScore}</span>
              </h2>
              <div className="mt-1 text-xs font-semibold text-slate-300">
                До {hud.targetPoints} · {DIFFICULTY_LABELS[hud.difficulty]}
                {hud.winStreak > 0 && (
                  <span className="ml-2 text-amber-300">· Серия побед: {hud.winStreak}</span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-4 gap-x-2 gap-y-3 border-y border-white/10 py-3">
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-white">
                    {hud.playerScore}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Очки
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-emerald-300">
                    {accuracy}%
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Точность
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-amber-300">
                    {hud.swishes}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Чистые
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-orange-400">
                    {hud.dunks}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Данки
                  </div>
                </div>

                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-cyan-300">
                    {hud.blocks}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Блоки
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-emerald-200">
                    {hud.steals}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Перехваты
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-amber-200">
                    {hud.ankleBreakers}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Лодыжки
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-sky-200">
                    {hud.banks}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    От щита
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                {hud.replayAvailable && (
                  <button
                    type="button"
                    data-testid="btn-summary-replay"
                    onClick={triggerReplay}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500/20 border border-amber-400/60 py-2.5 font-display text-lg font-extrabold tracking-wide uppercase text-amber-200 active:scale-[0.98] transition-transform"
                  >
                    <Film className="h-4 w-4" />
                    <span>ПОВТОР 0.4×</span>
                  </button>
                )}
                <button
                  type="button"
                  data-start="true"
                  data-testid="btn-rematch"
                  onClick={() => startGame('1v1')}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f97316] py-3 font-display text-xl font-extrabold tracking-wide uppercase text-white shadow-[0_10px_28px_rgba(234,88,12,0.38)] active:scale-[0.98] transition-transform"
                >
                  <RotateCcw className="h-5 w-5" />
                  <span>РЕВАНШ</span>
                </button>
                <button
                  type="button"
                  onClick={goToTitle}
                  className="w-full rounded-xl bg-white/8 py-2 text-sm font-semibold text-slate-200 hover:bg-white/12 active:scale-[0.98] transition-transform"
                >
                  В главное меню
                </button>
              </div>
            </div>
          ) : (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Итоги раунда"
              className="w-full max-w-sm rounded-2xl bg-[#151a2a] border border-white/15 p-5 text-center shadow-[0_24px_60px_rgba(0,0,0,0.72)]"
            >
              <div className="text-xs font-bold tracking-[0.16em] uppercase text-amber-300">
                {hud.isNewBest ? 'НОВЫЙ РЕКОРД!' : 'РАУНД ЗАВЕРШЁН'}
              </div>
              <h2 className="mt-0.5 font-display text-5xl sm:text-6xl font-extrabold italic tabular-nums leading-none text-white">
                {hud.score}
              </h2>
              <div className="mt-1 text-xs font-semibold text-slate-300">
                Рекорд: <span className="tabular-nums text-white">{hud.bestScore}</span>
              </div>

              <div className="mt-4 grid grid-cols-4 gap-2 border-y border-white/10 py-3">
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-white">
                    {accuracy}%
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Точность
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-amber-300">
                    {hud.swishes}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Чистые
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-rose-300">
                    {hud.dunks}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Данки
                  </div>
                </div>
                <div>
                  <div className="font-display text-xl font-extrabold tabular-nums text-orange-400">
                    {hud.bestStreak}
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Серия
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                {hud.replayAvailable && (
                  <button
                    type="button"
                    data-testid="btn-arcade-replay"
                    onClick={triggerReplay}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500/20 border border-amber-400/60 py-2.5 font-display text-lg font-extrabold tracking-wide uppercase text-amber-200 active:scale-[0.98] transition-transform"
                  >
                    <Film className="h-4 w-4" />
                    <span>ПОВТОР 0.4×</span>
                  </button>
                )}
                <button
                  type="button"
                  data-start="true"
                  onClick={() => startGame('arcade')}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f97316] py-3 font-display text-xl font-extrabold tracking-wide uppercase text-white shadow-[0_10px_28px_rgba(234,88,12,0.38)] active:scale-[0.98] transition-transform"
                >
                  <RotateCcw className="h-5 w-5" />
                  <span>ЕЩЁ РАЗ</span>
                </button>
                <button
                  type="button"
                  onClick={goToTitle}
                  className="w-full rounded-xl bg-white/8 py-2 text-sm font-semibold text-slate-200 hover:bg-white/12 active:scale-[0.98] transition-transform"
                >
                  В главное меню
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
