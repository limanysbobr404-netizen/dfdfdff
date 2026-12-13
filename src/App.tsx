import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Camera,
  CircleDot,
  Flame,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  BasketballScene,
  type SceneControllerHandle,
  type SceneFrameTelemetry,
  type SceneHudPatch,
  type SceneShotOutcome,
} from './game/BasketballScene';
import { courtAudio } from './game/audio';
import {
  GRAPHICS_QUALITY_LABELS,
  getNextGraphicsQuality,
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
import { JERSEY_KITS } from './game/textures';
import type {
  ActionButtonKind,
  CameraViewMode,
  GameMode,
  GameState,
  GraphicsQuality,
  HudSnapshot,
  JerseyKitId,
  ShotTimingGrade,
} from './game/types';

interface FloatingCallout {
  id: number;
  title: string;
  subtitle?: string;
  bonusTime?: string;
  x: number;
  y: number;
  tone: 'swish' | 'bank' | 'fire' | 'legend' | 'dunk' | 'score' | 'green' | 'timing';
}

const KIT_ORDER: JerseyKitId[] = ['sunset', 'concrete', 'night'];
const CAMERA_ORDER: CameraViewMode[] = ['third_person', 'close', 'wide'];
const CAMERA_LABELS: Record<CameraViewMode, string> = {
  third_person: '3-е лицо',
  close: 'Близко',
  wide: 'Обзор',
};

// Arc path geometry constants for Shot Meter SVG & Stamina Ring
const METER_ARC_LEN = 98;
const STAMINA_RING_R = 25;
const STAMINA_RING_C = 2 * Math.PI * STAMINA_RING_R;

function buildSnapshot(
  gameState: GameState,
  engine: ScoreEngineState,
  hasThrownOnce: boolean,
  cameraView: CameraViewMode,
  kitId: JerseyKitId,
  graphicsQuality: GraphicsQuality,
  crossoverStyleActive: boolean,
  zonePoints: 2 | 3,
  stamina: number,
  actionKind: ActionButtonKind,
  hasBall: boolean,
): HudSnapshot {
  return {
    state: gameState,
    mode: engine.mode,
    score: engine.score,
    bestScore: engine.bestScore,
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
    isNewBest: engine.isNewBest,
    hasThrownOnce,
    cameraView,
    kitId,
    graphicsQuality,
    crossoverStyleActive,
    zonePoints,
    stamina,
    actionKind,
    hasBall,
  };
}

export default function App() {
  const initialRecords = useRef(loadBestRecords());
  const autostartRef = useRef(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1',
  );

  const initialMode: GameMode = 'arcade';
  const initialState: GameState = autostartRef.current ? 'playing' : 'title';

  const scoreEngineRef = useRef<ScoreEngineState>(
    createScoreState(initialMode, initialRecords.current.arcadeBest),
  );
  const gameStateRef = useRef<GameState>(initialState);
  const hasThrownRef = useRef<boolean>(false);
  const cameraViewRef = useRef<CameraViewMode>('third_person');
  const kitIdRef = useRef<JerseyKitId>('sunset');
  const graphicsQualityRef = useRef<GraphicsQuality>(loadGraphicsQuality());
  const crossoverStyleRef = useRef<boolean>(false);
  const zonePointsRef = useRef<2 | 3>(2);
  const staminaRef = useRef<number>(1);
  const actionKindRef = useRef<ActionButtonKind>('shoot');
  const hasBallRef = useRef<boolean>(true);

  const sceneHandleRef = useRef<SceneControllerHandle | null>(null);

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
      false,
      'third_person',
      'sunset',
      graphicsQualityRef.current,
      false,
      2,
      1,
      'shoot',
      true,
    ),
  );
  const [muted, setMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [canFullscreen, setCanFullscreen] = useState<boolean>(false);
  const [resetSignal, setResetSignal] = useState<number>(0);
  const [callouts, setCallouts] = useState<FloatingCallout[]>([]);
  const [timeBonusFlash, setTimeBonusFlash] = useState<boolean>(false);

  const calloutSeqRef = useRef<number>(1);
  const lastTimerShownRef = useRef<number>(ARCADE_INITIAL_SECONDS);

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
        hasThrownRef.current,
        cameraViewRef.current,
        kitIdRef.current,
        graphicsQualityRef.current,
        crossoverStyleRef.current,
        zonePointsRef.current,
        staminaRef.current,
        actionKindRef.current,
        hasBallRef.current,
      ),
    );
  }, []);

  const spawnCallout = useCallback((item: Omit<FloatingCallout, 'id'>, durationMs = 1150) => {
    const id = calloutSeqRef.current++;
    const next: FloatingCallout = { id, ...item };
    setCallouts((prev) => [...prev.slice(-3), next]);
    window.setTimeout(() => {
      setCallouts((prev) => prev.filter((c) => c.id !== id));
    }, durationMs);
  }, []);

  const startGame = useCallback(
    (mode: GameMode) => {
      courtAudio.unlock();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      const records = loadBestRecords();
      const best = mode === 'arcade' ? records.arcadeBest : records.practiceBest;
      scoreEngineRef.current = createScoreState(mode, best);
      lastTimerShownRef.current = scoreEngineRef.current.timeLeft;
      crossoverStyleRef.current = false;
      zonePointsRef.current = 2;
      staminaRef.current = 1;
      actionKindRef.current = 'shoot';
      hasBallRef.current = true;
      gameStateRef.current = 'playing';
      setCallouts([]);
      setResetSignal((n) => n + 1);
      syncHud();
    },
    [syncHud],
  );

  const finishArcadeRound = useCallback(() => {
    gameStateRef.current = 'gameover';
    courtAudio.playBuzzer();
    const engine = scoreEngineRef.current;
    const records = loadBestRecords();
    if (engine.score > records.arcadeBest) {
      records.arcadeBest = engine.score;
      saveBestRecords(records);
    }
    syncHud();
  }, [syncHud]);

  const togglePause = useCallback(() => {
    if (gameStateRef.current === 'playing') {
      gameStateRef.current = 'paused';
      syncHud();
    } else if (gameStateRef.current === 'paused') {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      gameStateRef.current = 'playing';
      syncHud();
    }
  }, [syncHud]);

  const goToTitle = useCallback(() => {
    const engine = scoreEngineRef.current;
    const records = loadBestRecords();
    if (engine.mode === 'arcade' && engine.score > records.arcadeBest) {
      records.arcadeBest = engine.score;
      saveBestRecords(records);
    } else if (engine.mode === 'practice' && engine.score > records.practiceBest) {
      records.practiceBest = engine.score;
      saveBestRecords(records);
    }
    gameStateRef.current = 'title';
    scoreEngineRef.current = createScoreState('arcade', records.arcadeBest);
    setCallouts([]);
    setResetSignal((n) => n + 1);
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

  const selectKit = useCallback(
    (kit: JerseyKitId) => {
      courtAudio.unlock();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      kitIdRef.current = kit;
      syncHud();
    },
    [syncHud],
  );

  const toggleGraphicsQuality = useCallback(() => {
    courtAudio.unlock();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const next = getNextGraphicsQuality(graphicsQualityRef.current);
    graphicsQualityRef.current = next;
    saveGraphicsQuality(next);
    syncHud();
  }, [syncHud]);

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

  // Global UI shortcuts (Enter/Space on title, Esc/P pause, M mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (gameStateRef.current === 'title' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        startGame('arcade');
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
  }, [startGame, toggleMute, togglePause]);

  // Arcade 60s countdown loop
  useEffect(() => {
    if (hud.state !== 'playing' || hud.mode !== 'arcade') return;
    let lastTick = performance.now();
    const timerId = window.setInterval(() => {
      if (gameStateRef.current !== 'playing') return;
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
        finishArcadeRound();
      }
    }, 100);
    return () => window.clearInterval(timerId);
  }, [finishArcadeRound, hud.mode, hud.state, syncHud]);

  const handleFirstThrow = useCallback(() => {
    if (!hasThrownRef.current) {
      hasThrownRef.current = true;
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
      syncHud();
    },
    [syncHud],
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
      const scoreOutcome = applyShotResult(
        engine,
        outcome.result,
        outcome.zonePoints,
        outcome.styleBonus ? 1 : 0,
      );

      if (engine.isNewBest) {
        const records = loadBestRecords();
        if (engine.mode === 'arcade') {
          records.arcadeBest = engine.score;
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

        if (scoreOutcome.becameLegendary) {
          subtitle = 'ЛЕГЕНДА! x3';
          tone = 'legend';
        } else if (scoreOutcome.becameOnFire) {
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
        } else if (scoreOutcome.isLegendary) {
          subtitle = 'x3 ЛЕГЕНДА';
          tone = 'legend';
        } else if (scoreOutcome.isOnFire) {
          subtitle = 'x2 ОГОНЬ';
          tone = 'fire';
        }

        if (outcome.styleBonus) {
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
    [spawnCallout, syncHud],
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
      sceneHandleRef.current?.handleTouchButtonUp(btn, e.pointerId);
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      sceneHandleRef.current?.handlePointerCancel(e.pointerId);
    },
    onLostPointerCapture: (e: ReactPointerEvent<HTMLButtonElement>) => {
      sceneHandleRef.current?.handlePointerCancel(e.pointerId);
    },
  });

  const displaySeconds = Math.ceil(hud.timeLeft);
  const accuracy = getAccuracyPercent(hud.attempts, hud.makes);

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

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden select-none">
      {/* 3D WebGL Court Canvas */}
      <BasketballScene
        gameState={hud.state}
        isOnFire={hud.isOnFire}
        isLegendary={hud.isLegendary}
        cameraView={hud.cameraView}
        kitId={hud.kitId}
        graphicsQuality={hud.graphicsQuality}
        resetSignal={resetSignal}
        sceneHandleRef={sceneHandleRef}
        onFirstThrow={handleFirstThrow}
        onHudSync={handleHudSyncFromScene}
        onFrameTelemetry={handleFrameTelemetry}
        onCameraCycleRequest={cycleCameraView}
        onTimingFeedback={handleTimingFeedback}
        onShotResolved={handleShotResolved}
      />

      {/* Warm edge glow vignette when В ОГНЕ or ЛЕГЕНДА is active */}
      {hud.state === 'playing' && hud.isOnFire && (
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
      {hud.state === 'playing' && (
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

      {/* Floating 3D-projected score & timing callouts */}
      {hud.state === 'playing' && (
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
                      : c.tone === 'fire' || c.tone === 'dunk'
                        ? 'text-orange-300'
                        : c.tone === 'green'
                          ? 'text-emerald-300'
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
                      : c.tone === 'green'
                        ? 'text-3xl text-emerald-300'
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
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 bottom-0 -z-10 h-[66%] bg-gradient-to-t from-[#0a0e1a]/94 via-[#0d111d]/65 to-transparent"
          />

          {/* Top bar: Best record & utility */}
          <div className="flex items-center justify-between pt-0.5">
            <div className="flex items-baseline gap-2 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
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

            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                data-testid="btn-graphics"
                onClick={toggleGraphicsQuality}
                aria-label={`Качество графики: ${GRAPHICS_QUALITY_LABELS[hud.graphicsQuality]}`}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-[#141826]/82 px-2.5 text-[11px] font-bold tracking-wide text-amber-200 border border-white/15 active:scale-95 transition-transform"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>{GRAPHICS_QUALITY_LABELS[hud.graphicsQuality]}</span>
              </button>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Включить звук' : 'Выключить звук'}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#141826]/82 text-white/90 border border-white/15 active:scale-95 transition-transform"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              {canFullscreen && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#141826]/82 text-white/90 border border-white/15 active:scale-95 transition-transform"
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
          <div className="mx-auto flex w-full max-w-md flex-col items-center pb-1">
            <div className="mb-2.5 flex flex-col items-center text-center drop-shadow-[0_4px_18px_rgba(0,0,0,0.75)] [@media(max-height:460px)]:mb-1.5">
              <svg
                viewBox="0 0 280 86"
                className="h-16 w-56 sm:h-20 sm:w-64 [@media(max-height:460px)]:h-12 [@media(max-height:460px)]:w-44"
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
              <p className="text-[11px] font-semibold tracking-[0.18em] uppercase text-amber-100/85">
                Свободный 3D стритбол на закате
              </p>
            </div>

            {/* Jersey Kit Selector */}
            <div className="pointer-events-auto mb-2.5 flex items-center justify-center gap-2 [@media(max-height:460px)]:mb-2">
              {KIT_ORDER.map((id) => {
                const kit = JERSEY_KITS[id];
                const active = hud.kitId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectKit(id)}
                    aria-pressed={active}
                    className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-bold tracking-wide transition-transform active:scale-95 border ${
                      active
                        ? 'bg-[#1a2236] border-amber-400 text-white'
                        : 'bg-[#111624]/82 border-white/15 text-slate-300'
                    }`}
                  >
                    <span
                      className="h-3 w-3 rounded-sm border border-white/30"
                      style={{ backgroundColor: kit.trimPrimary }}
                    />
                    <span>{kit.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Two mode CTAs (side-by-side on short landscape phones, stacked on portrait!) */}
            <div className="pointer-events-auto grid w-full grid-cols-1 gap-2 [@media(max-height:460px)]:grid-cols-2">
              <button
                type="button"
                data-start="true"
                onClick={() => startGame('arcade')}
                className="flex w-full items-center justify-between rounded-2xl bg-gradient-to-r from-[#ea580c] to-[#f97316] px-4 py-3 text-left text-white shadow-[0_10px_28px_rgba(234,88,12,0.42)] active:scale-[0.98] transition-transform [@media(max-height:460px)]:py-2.5"
              >
                <div>
                  <div className="font-display text-xl sm:text-2xl font-extrabold tracking-wide uppercase leading-none">
                    АРКАДА 60 СЕК
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-orange-100/95">
                    +2 сек за чистый бросок
                  </div>
                </div>
                <Play className="h-5 w-5 shrink-0 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => startGame('practice')}
                className="flex w-full items-center justify-between rounded-2xl bg-[#141928]/90 border border-white/15 px-4 py-2.5 text-left text-white shadow-[0_8px_22px_rgba(0,0,0,0.45)] active:scale-[0.98] transition-transform"
              >
                <div>
                  <div className="font-display text-lg sm:text-xl font-bold tracking-wide uppercase leading-none">
                    СВОБОДНАЯ ТРЕНИРОВКА
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-slate-300">
                    Весь корт · Данки и 3PT
                  </div>
                </div>
                <MapPin className="h-5 w-5 shrink-0 text-amber-300" />
              </button>
            </div>

            <p className="mt-2 text-center text-[11px] font-medium tracking-wide text-white/75 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
              Джойстик / WASD — корт · Бросок / Space — Shot Meter · Рывок к кольцу — Данк!
            </p>
          </div>
        </main>
      )}

      {/* PLAYING TOP HUD */}
      {hud.state === 'playing' && (
        <header className="pointer-events-none fixed inset-x-0 top-0 z-30 safe-top safe-x">
          <div className="mx-auto grid max-w-4xl grid-cols-[1fr_auto_1fr] items-start gap-2 pt-0.5">
            {/* Left: Score, Zone badge & Streak */}
            <div className="flex flex-col">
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
            </div>

            {/* Center: Timer (Arcade) or Free Practice */}
            <div className="flex flex-col items-center text-center drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
              {hud.mode === 'arcade' ? (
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
                    АРКАДА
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
      {hud.state === 'playing' && (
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

      {/* RIGHT ERGONOMIC DUAL-THUMB ACTION CLUSTER (hidden on wide desktop PC) */}
      {hud.state === 'playing' && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-20 flex flex-col items-end gap-2 safe-bottom safe-x [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:hidden">
          {hud.crossoverStyleActive && (
            <span
              data-testid="hud-style-bonus"
              className="rounded-lg bg-[#141826]/85 border border-amber-400/60 px-2 py-0.5 font-display text-xs font-extrabold tracking-wider uppercase text-amber-300 drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]"
            >
              СТИЛЬ +1
            </span>
          )}

          <div className="pointer-events-auto relative h-40 w-44">
            {/* Conditional Ball Recall button when ball is loose */}
            {!hud.hasBall && (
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
          </div>
        </div>
      )}

      {/* First-shot helper hint (disappears forever after first throw, clear of touch controls on mobile) */}
      {hud.state === 'playing' && !hud.hasThrownOnce && (
        <div className="pointer-events-none fixed inset-x-0 top-14 z-20 flex justify-center px-4 [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:top-auto [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:bottom-11">
          <div className="rounded-xl bg-[#101524]/86 border border-white/15 px-3 py-1 text-center text-[11px] font-bold tracking-wide text-amber-100 shadow-lg">
            Двигайся по корту и зажми <span className="text-amber-300">БРОСОК</span> до зелёной зоны
          </div>
        </div>
      )}

      {/* DESKTOP-ONLY KEYBOARD HINTS (shown on wide desktop PC with fine pointer) */}
      {hud.state === 'playing' && (
        <div className="pointer-events-none fixed inset-x-0 bottom-2 z-20 hidden justify-center [@media(hover:hover)_and_(pointer:fine)_and_(min-width:1024px)]:flex">
          <div className="rounded-xl bg-[#101524]/82 border border-white/12 px-3 py-1 text-[11px] font-medium tracking-wide text-slate-200">
            WASD — бег · Shift — рывок · Space / ЛКМ — бросок (тап=фейк) · E / ПКМ — финт · F — мяч · C — камера
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {hud.state === 'paused' && (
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
              {hud.mode === 'arcade'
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
                  onClick={toggleGraphicsQuality}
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
                  {KIT_ORDER.map((id) => {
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

      {/* GAME OVER SUMMARY MODAL */}
      {hud.state === 'gameover' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0a0d16]/80 px-4">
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
        </div>
      )}
    </div>
  );
}
