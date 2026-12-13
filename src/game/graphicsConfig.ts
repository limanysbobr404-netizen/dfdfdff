import type { GraphicsQuality } from './types';

const GRAPHICS_STORAGE_KEY = 'court3d_graphics_quality_v1';

export function loadGraphicsQuality(): GraphicsQuality {
  try {
    const raw = window.localStorage.getItem(GRAPHICS_STORAGE_KEY);
    if (raw === 'high' || raw === 'balanced') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'high';
}

export function saveGraphicsQuality(quality: GraphicsQuality): void {
  try {
    window.localStorage.setItem(GRAPHICS_STORAGE_KEY, quality);
  } catch {
    // ignore storage errors
  }
}

export function getNextGraphicsQuality(cur: GraphicsQuality): GraphicsQuality {
  return cur === 'high' ? 'balanced' : 'high';
}

export const GRAPHICS_QUALITY_LABELS: Record<GraphicsQuality, string> = {
  high: 'Высокое',
  balanced: 'Баланс',
};
