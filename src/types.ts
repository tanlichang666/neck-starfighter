export type ExerciseId =
  | 'down'
  | 'up'
  | 'tilt_left'
  | 'tilt_right'
  | 'turn_left'
  | 'turn_right'
  | 'resist';

export type PresetKey = 'standard' | 'deep' | 'quick';
export type SensitivityKey = 'gentle' | 'normal' | 'deep';

export interface ExerciseSpec {
  id: ExerciseId;
  stageNumber: number;
  name: string;
  weaponName: string;
  shortName: string;
  directionLabel: string;
  instruction: string;
  detailTip: string;
  voiceStart: string;
  voiceCue: string;
  accentColor: string;
  monsterColor: string;
  monsterName: string;
  isBoss?: boolean;
  /** Target position on normalized canvas (0..1) */
  targetPos: { x: number; y: number };
  /** Base hold seconds per rep */
  holdSeconds: number;
  /** Thresholds by sensitivity (degrees) */
  thresholds: Record<SensitivityKey, number>;
}

export interface HeadPose {
  pitch: number; // + down (低头), - up (仰头)
  yaw: number;   // + left (左旋), - right (右旋)
  roll: number;  // + tilt left (左侧屈), - tilt right (右侧屈)
  detected: boolean;
  stability: number; // 0..1 (1 = very steady)
  faceCenter: { x: number; y: number }; // normalized 0..1
  faceScale: number;
  landmarks?: Array<{ x: number; y: number; z: number }>;
}

export interface ShipTier {
  level: number;
  name: string;
  title: string;
  primaryColor: string;
  secondaryColor: string;
  beamColor: string;
  weaponDesc: string;
  cannons: number;
  drones: number;
}

export interface PlayerProgress {
  shipLevel: number;
  totalClears: number;
  totalReps: number;
  totalSeconds: number;
  highScore: number;
  preset: PresetKey;
  sensitivity: SensitivityKey;
  voiceEnabled: boolean;
  sfxEnabled: boolean;
}

export type GamePhase =
  | 'menu'
  | 'calibrating'
  | 'stage_intro'
  | 'playing'
  | 'return_center'
  | 'resting'
  | 'victory';

export interface TutorialChapter {
  id: string;
  title: string;
  short: string;
  start: number;
  duration: number;
}
