export type GameState = 'title' | 'playing' | 'paused' | 'gameover';

export type GameMode = '1v1' | 'arcade' | 'practice';

export type DifficultyLevel = 'rookie' | 'street' | 'pro';

export type MatchTargetPoints = 11 | 21;

export type PossessionOwner = 'player' | 'cpu';

export type ContestLevel = 'open' | 'contested' | 'smothered';

export type ShotResultKind = 'swish' | 'bank' | 'rim' | 'dunk' | 'miss';

export type CameraViewMode = 'third_person' | 'close' | 'wide';

export type JerseyKitId = 'sunset' | 'concrete' | 'night';

export type ActionButtonKind = 'shoot' | 'layup' | 'dunk';

export type FintKind =
  | 'crossover'
  | 'behind_the_back'
  | 'between_the_legs'
  | 'step_back'
  | 'spin_move';

export type GraphicsQuality = 'high' | 'balanced';

export type DunkStyle = 'tomahawk' | 'two_hand';

export type ShotTimingGrade = 'early' | 'perfect' | 'late';

export type PlayerAnimState =
  | 'IDLE_DRIBBLE'
  | 'WALK_DRIBBLE'
  | 'JOG_DRIBBLE'
  | 'SPRINT_DRIBBLE'
  | 'HARD_CUT'
  | 'CROSSOVER'
  | 'BEHIND_THE_BACK'
  | 'BETWEEN_THE_LEGS'
  | 'STEP_BACK'
  | 'SPIN_MOVE'
  | 'PUMP_FAKE'
  | 'HOLD_AIM'
  | 'JUMP_SHOT'
  | 'FADEAWAY'
  | 'LAYUP'
  | 'DUNK'
  | 'RIM_HANG'
  | 'DUNK_LAND'
  | 'OFF_BALL_RUN'
  | 'CATCH_REBOUND'
  | 'REACT_MAKE'
  | 'REACT_SWISH'
  | 'REACT_MISS'
  | 'ON_FIRE_POSE'
  | 'DEF_STANCE'
  | 'DEF_SLIDE'
  | 'DEF_REACH'
  | 'DEF_CONTEST'
  | 'DEF_BLOCK'
  | 'ANKLE_BROKEN';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CourtSpot {
  id: string;
  label: string;
  points: 2 | 3;
  ballOrigin: Vec3;
  cameraOffset: Vec3;
}

export interface BallPhysicsState {
  pos: Vec3;
  vel: Vec3;
  spin: Vec3; // angular velocity in rad/s
  active: boolean;
  settled: boolean;
  age: number;
  touchedRim: boolean;
  touchedBackboard: boolean;
  touchedBankSquare: boolean;
  touchedFloor: boolean;
  enteredTop: boolean;
  violatedBelow: boolean;
  scored: boolean;
  resultEmitted: boolean;
  isDunkShot?: boolean;
  result: ShotResultKind | null;
}

export interface PhysicsStepEvent {
  type: 'rim' | 'backboard' | 'floor' | 'score';
  pos: Vec3;
  impactSpeed: number;
  shotResult?: ShotResultKind;
}

export interface HudSnapshot {
  state: GameState;
  mode: GameMode;
  difficulty: DifficultyLevel;
  targetPoints: MatchTargetPoints;
  arcadeWithDefender: boolean;
  score: number;
  bestScore: number;
  playerScore: number;
  cpuScore: number;
  shotClock: number;
  possession: PossessionOwner;
  needsClear: boolean;
  checkBallActive: boolean;
  contestLevel: ContestLevel;
  ankleBreakerBuff: boolean;
  timeLeft: number;
  streak: number;
  bestStreak: number;
  isOnFire: boolean;
  isLegendary: boolean;
  multiplier: number;
  attempts: number;
  makes: number;
  swishes: number;
  banks: number;
  dunks: number;
  blocks: number;
  steals: number;
  ankleBreakers: number;
  winStreak: number;
  matchWinner: PossessionOwner | null;
  showDefenseHint: boolean;
  isNewBest: boolean;
  hasThrownOnce: boolean;
  cameraView: CameraViewMode;
  kitId: JerseyKitId;
  graphicsQuality: GraphicsQuality;
  crossoverStyleActive: boolean;
  zonePoints: 2 | 3;
  stamina: number;
  actionKind: ActionButtonKind;
  hasBall: boolean;
}
