import type { PlayerProgress } from './types';

const STORAGE_KEY = 'neck_starfighter_progress_v1';

const DEFAULT_PROGRESS: PlayerProgress = {
  shipLevel: 1,
  totalClears: 0,
  totalReps: 0,
  totalSeconds: 0,
  highScore: 0,
  preset: 'standard',
  sensitivity: 'normal',
  voiceEnabled: true,
  sfxEnabled: true,
};

export function loadProgress(): PlayerProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROGRESS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PROGRESS,
      ...parsed,
      shipLevel: Math.max(1, Number(parsed.shipLevel) || 1),
    };
  } catch {
    return { ...DEFAULT_PROGRESS };
  }
}

export function saveProgress(progress: PlayerProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // ignore private browsing quota errors
  }
}
