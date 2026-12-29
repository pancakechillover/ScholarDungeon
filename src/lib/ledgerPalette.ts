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
    label: 'Soft',
    desc: 'Original misty muted tones',
    swatches: ['#7ea356', '#5e8fc7', '#c97e55'],
  },
  {
    id: 'tag',
    label: 'Tag',
    desc: 'Native tag colors',
    swatches: ['#a3e635', '#3b82f6', '#f97316'],
  },
  {
    id: 'vivid',
    label: 'Vivid',
    desc: 'Richer jewel same-hue tones',
    swatches: ['#7ed321', '#2f80ed', '#ef6c00'],
  },
];

export const SOFT_PALETTE_TONES: Record<TagColor | 'slate', LedgerPaletteTone> = {
  teal:    { key: 'teal',    bg: '#182e28', border: '#26473d', bar: '#4fa385', accent: '#7bc2a8' },
  sky:     { key: 'sky',     bg: '#1a2a3e', border: '#2a4361', bar: '#5e8fc7', accent: '#8cb3de' },
  rose:    { key: 'rose',    bg: '#331e25', border: '#52303b', bar: '#c96f82', accent: '#de99a8' },
  amber:   { key: 'amber',   bg: '#312619', border: '#4f3e28', bar: '#c7964a', accent: '#deb87a' },
  cyan:    { key: 'cyan',    bg: '#33221a', border: '#52372a', bar: '#c97e55', accent: '#dfa382' },
  violet:  { key: 'violet',  bg: '#252038', border: '#3c3459', bar: '#8c7bc4', accent: '#b0a3db' },
  fuchsia: { key: 'fuchsia', bg: '#2f1f2f', border: '#4d324d', bar: '#b370ac', accent: '#cf9bc9' },
  indigo:  { key: 'indigo',  bg: '#222d1c', border: '#37482d', bar: '#7ea356', accent: '#a4c282' },
  slate:   { key: 'slate',   bg: '#232b36', border: '#384454', bar: '#7d8da1', accent: '#a3b1c2' },
};

export const VIVID_PALETTE_TONES: Record<TagColor | 'slate', LedgerPaletteTone> = {
  teal:    { key: 'teal',    bg: '#0b2d23', border: '#059669', bar: '#10b981', accent: '#6ee7b7' },
  sky:     { key: 'sky',     bg: '#10264a', border: '#2563eb', bar: '#2f80ed', accent: '#93c5fd' },
  rose:    { key: 'rose',    bg: '#3d1221', border: '#e11d48', bar: '#fb3e63', accent: '#fda4af' },
  amber:   { key: 'amber',   bg: '#3b2609', border: '#d97706', bar: '#f59e0b', accent: '#fcd34d' },
  cyan:    { key: 'cyan',    bg: '#3d1d08', border: '#ea580c', bar: '#ef6c00', accent: '#fdba74' },
  violet:  { key: 'violet',  bg: '#28174b', border: '#7c3aed', bar: '#9353ff', accent: '#c4b5fd' },
  fuchsia: { key: 'fuchsia', bg: '#381242', border: '#c026d3', bar: '#e040fb', accent: '#f0abfc' },
  indigo:  { key: 'indigo',  bg: '#1d330c', border: '#65a30d', bar: '#7ed321', accent: '#bef264' },
  slate:   { key: 'slate',   bg: '#1e293b', border: '#475569', bar: '#64748b', accent: '#cbd5e1' },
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

const STORAGE_KEY = 'sd_ledger_palette_v2';

function readInitialMode(): LedgerPaletteMode {
  if (typeof window === 'undefined') return 'tag';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'current' || saved === 'vivid' || saved === 'tag') return saved;
  } catch {}
  return 'tag';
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
    const onSyncedPref = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string; value: string | null }>).detail;
      if (!detail || detail.key !== STORAGE_KEY) return;
      const next: LedgerPaletteMode =
        detail.value === 'current' || detail.value === 'vivid' || detail.value === 'tag'
          ? detail.value
          : 'tag';
      if (next !== activeMode) {
        activeMode = next;
        applyDomAttr(next);
        listeners.forEach((fn) => fn(next));
      }
    };
    window.addEventListener('sd:synced-pref-applied', onSyncedPref);
    return () => {
      listeners.delete(handler);
      window.removeEventListener('sd:synced-pref-applied', onSyncedPref);
    };
  }, []);
  return [mode, setLedgerPaletteMode];
}
