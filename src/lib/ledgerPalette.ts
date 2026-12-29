import { useEffect, useState } from 'react';
import type { TagColor } from '../types';

export type LedgerPaletteMode = 'current' | 'vivid' | 'tag';

export interface LedgerPaletteTone {
  key: TagColor | 'slate';
  bg: string;
  border: string;
  bar: string;
  accent: string;
}

export interface LedgerPaletteOption {
  id: LedgerPaletteMode;
  label: string;
  desc: string;
  swatches: string[];
}

export const LEDGER_PALETTE_OPTIONS: LedgerPaletteOption[] = [
  {
    id: 'current',
    label: 'Muted',
    desc: 'Calm low-saturation tones',
    swatches: ['#7ea356', '#5e8fc7', '#4fa385', '#c97e55', '#c7964a'],
  },
  {
    id: 'vivid',
    label: 'Vivid',
    desc: 'Site high-saturation accents',
    swatches: ['#6366f1', '#0ea5e9', '#14b8a6', '#06b6d4', '#f59e0b'],
  },
  {
    id: 'tag',
    label: 'Tag Colors',
    desc: 'Match native tag badge hexes',
    swatches: ['#a3e635', '#3b82f6', '#34d399', '#f97316', '#fbbf24'],
  },
];

export const VIVID_PALETTE_TONES: Record<TagColor | 'slate', LedgerPaletteTone> = {
  teal:    { key: 'teal',    bg: '#102e2d', border: '#0d9488', bar: '#14b8a6', accent: '#5eead4' },
  sky:     { key: 'sky',     bg: '#102a3d', border: '#0284c7', bar: '#0ea5e9', accent: '#7dd3fc' },
  rose:    { key: 'rose',    bg: '#381522', border: '#e11d48', bar: '#f43f5e', accent: '#fda4af' },
  amber:   { key: 'amber',   bg: '#33240d', border: '#d97706', bar: '#f59e0b', accent: '#fcd34d' },
  cyan:    { key: 'cyan',    bg: '#0d2c36', border: '#0891b2', bar: '#06b6d4', accent: '#67e8f9' },
  violet:  { key: 'violet',  bg: '#271a45', border: '#7c3aed', bar: '#8b5cf6', accent: '#c4b5fd' },
  fuchsia: { key: 'fuchsia', bg: '#34163a', border: '#c026d3', bar: '#d946ef', accent: '#f0abfc' },
  indigo:  { key: 'indigo',  bg: '#1e1f42', border: '#4338ca', bar: '#6366f1', accent: '#a5b4fc' },
  slate:   { key: 'slate',   bg: '#1e293b', border: '#475569', bar: '#64748b', accent: '#94a3b8' },
};

export const TAG_PALETTE_TONES: Record<TagColor | 'slate', LedgerPaletteTone> = {
  teal:    { key: 'teal',    bg: '#0f2f27', border: '#059669', bar: '#34d399', accent: '#6ee7b7' },
  sky:     { key: 'sky',     bg: '#162647', border: '#2563eb', bar: '#3b82f6', accent: '#93c5fd' },
  rose:    { key: 'rose',    bg: '#381522', border: '#e11d48', bar: '#f43f5e', accent: '#fda4af' },
  amber:   { key: 'amber',   bg: '#36270e', border: '#d97706', bar: '#fbbf24', accent: '#fde68a' },
  cyan:    { key: 'cyan',    bg: '#381f0e', border: '#ea580c', bar: '#f97316', accent: '#fdba74' },
  violet:  { key: 'violet',  bg: '#271a45', border: '#7c3aed', bar: '#8b5cf6', accent: '#c4b5fd' },
  fuchsia: { key: 'fuchsia', bg: '#34163a', border: '#c026d3', bar: '#d946ef', accent: '#f0abfc' },
  indigo:  { key: 'indigo',  bg: '#223310', border: '#65a30d', bar: '#a3e635', accent: '#bef264' },
  slate:   { key: 'slate',   bg: '#1e293b', border: '#475569', bar: '#94a3b8', accent: '#cbd5e1' },
};

const STORAGE_KEY = 'sd_ledger_palette';
const LEGACY_PREVIEW_KEY = 'sd_ledger_palette_preview';

function readInitialMode(): LedgerPaletteMode {
  if (typeof window === 'undefined') return 'current';
  try {
    const saved =
      window.localStorage.getItem(STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_PREVIEW_KEY);
    if (saved === 'current' || saved === 'vivid' || saved === 'tag') return saved;
  } catch {}
  return 'current';
}

let activeMode: LedgerPaletteMode = readInitialMode();
const listeners = new Set<(mode: LedgerPaletteMode) => void>();

function applyDomAttr(mode: LedgerPaletteMode) {
  if (typeof document === 'undefined') return;
  if (mode === 'current') {
    document.documentElement.removeAttribute('data-ledger-palette');
  } else {
    document.documentElement.setAttribute('data-ledger-palette', mode);
  }
}

applyDomAttr(activeMode);

export function getLedgerPaletteMode(): LedgerPaletteMode {
  return activeMode;
}

export function setLedgerPaletteMode(mode: LedgerPaletteMode): void {
  activeMode = mode;
  applyDomAttr(mode);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {}
  }
  listeners.forEach((fn) => fn(mode));
}

export function useLedgerPalette(): [LedgerPaletteMode, (mode: LedgerPaletteMode) => void] {
  const [mode, setMode] = useState<LedgerPaletteMode>(activeMode);
  useEffect(() => {
    const handler = (next: LedgerPaletteMode) => setMode(next);
    listeners.add(handler);
    applyDomAttr(activeMode);
    return () => {
      listeners.delete(handler);
    };
  }, []);
  return [mode, setLedgerPaletteMode];
}
