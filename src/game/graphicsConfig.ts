import type { GraphicsQuality } from './types';

const GRAPHICS_STORAGE_KEY = 'court3d_graphics_quality_v2';

export function loadGraphicsQuality(): GraphicsQuality {
  try {
    const raw = window.localStorage.getItem(GRAPHICS_STORAGE_KEY);
    if (raw === 'auto' || raw === 'high' || raw === 'balanced') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

export function saveGraphicsQuality(quality: GraphicsQuality): void {
  try {
    window.localStorage.setItem(GRAPHICS_STORAGE_KEY, quality);
  } catch {
    // ignore storage errors
  }
}

export function getNextGraphicsQuality(cur: GraphicsQuality): GraphicsQuality {
  if (cur === 'auto') return 'high';
  if (cur === 'high') return 'balanced';
  return 'auto';
}

export const GRAPHICS_QUALITY_LABELS: Record<GraphicsQuality, string> = {
  auto: 'Авто',
  high: 'Высокое',
  balanced: 'Баланс',
};
