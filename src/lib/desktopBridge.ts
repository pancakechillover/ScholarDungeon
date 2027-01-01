export type DesktopCloseBehavior = 'ask' | 'tray' | 'exit';
export type PipLayoutPreset = 'standard' | 'condensed' | 'strip';
export type PipHudAlign = 'left' | 'center' | 'right';
export type PipHudPlacement = 'above' | 'below';
export type PipHudVisibility = 'hover' | 'always';
export type PipHudSize = 'compact' | 'regular';

export type PipResizeEdge =
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export interface PipPresetDimensions {
  width: number;
  height: number;
}

export interface PipHudPrefs {
  showPresets: boolean;
  showAutoHide: boolean;
  showSettings: boolean;
  showClose: boolean;
  visibility: PipHudVisibility;
  placement: PipHudPlacement;
  align: PipHudAlign;
  offsetY: number;
  size: PipHudSize;
  opacity: number;
  presets: Record<PipLayoutPreset, PipPresetDimensions>;
}

export const PIP_HUD_PREFS_KEY = 'sd_pip_hud_prefs_v1';
const PIP_HUD_PREFS_EVENT = 'sd:pip-hud-prefs';

export const DEFAULT_PIP_HUD_PREFS: PipHudPrefs = {
  showPresets: true,
  showAutoHide: true,
  showSettings: true,
  showClose: true,
  visibility: 'hover',
  placement: 'above',
  align: 'center',
  offsetY: 0,
  size: 'compact',
  opacity: 92,
  presets: {
    standard: { width: 256, height: 288 },
    condensed: { width: 256, height: 176 },
    // Strictly below PipDutyRail's 340px width threshold so the left check-in rail stays hidden.
    strip: { width: 256, height: 86 },
  },
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function normalizePipHudPrefs(raw: unknown): PipHudPrefs {
  const d = DEFAULT_PIP_HUD_PREFS;
  if (!raw || typeof raw !== 'object') {
    return {
      ...d,
      presets: {
        standard: { ...d.presets.standard },
        condensed: { ...d.presets.condensed },
        strip: { ...d.presets.strip },
      },
    };
  }
  const obj = raw as Partial<PipHudPrefs>;
  const pr = (obj.presets && typeof obj.presets === 'object' ? obj.presets : {}) as Partial<
    Record<PipLayoutPreset, Partial<PipPresetDimensions>>
  >;
  const rawStdW = clampInt(pr.standard?.width, 160, 640, d.presets.standard.width);
  const rawStdH = clampInt(pr.standard?.height, 241, 640, d.presets.standard.height);
  const rawCmpW = clampInt(pr.condensed?.width, 160, 640, d.presets.condensed.width);
  const rawCmpH = clampInt(pr.condensed?.height, 166, 240, d.presets.condensed.height);
  const rawStrW = clampInt(pr.strip?.width, 180, 640, d.presets.strip.width);
  const rawStrH = clampInt(pr.strip?.height, 80, 165, d.presets.strip.height);

  // Migrate untouched v2.2.2-v2.2.4 defaults to the refined 256px-wide v2.2.5 proportions.
  const isOldDefault =
    (rawStdW === 240 && rawStdH === 320 &&
      rawCmpW === 248 && rawCmpH === 210 &&
      (rawStrW === 320 || rawStrW === 340) && rawStrH === 96) ||
    (rawStdW === 272 && rawStdH === 296 &&
      rawCmpW === 296 && rawCmpH === 192 &&
      rawStrW === 312 && rawStrH === 86);

  return {
    showPresets: typeof obj.showPresets === 'boolean' ? obj.showPresets : d.showPresets,
    showAutoHide: typeof obj.showAutoHide === 'boolean' ? obj.showAutoHide : d.showAutoHide,
    showSettings: typeof obj.showSettings === 'boolean' ? obj.showSettings : d.showSettings,
    showClose: typeof obj.showClose === 'boolean' ? obj.showClose : d.showClose,
    visibility: obj.visibility === 'always' ? 'always' : 'hover',
    placement: obj.placement === 'below' ? 'below' : 'above',
    align: obj.align === 'left' || obj.align === 'right' ? obj.align : 'center',
    offsetY: clampInt(obj.offsetY, -40, 40, d.offsetY),
    size: obj.size === 'regular' ? 'regular' : 'compact',
    opacity: clampInt(obj.opacity, 40, 100, d.opacity),
    presets: isOldDefault
      ? {
          standard: { ...d.presets.standard },
          condensed: { ...d.presets.condensed },
          strip: { ...d.presets.strip },
        }
      : {
          standard: { width: rawStdW, height: rawStdH },
          condensed: { width: rawCmpW, height: rawCmpH },
          strip: { width: rawStrW, height: rawStrH },
        },
  };
}

export function loadPipHudPrefs(): PipHudPrefs {
  if (typeof window === 'undefined') return normalizePipHudPrefs(null);
  try {
    const raw = localStorage.getItem(PIP_HUD_PREFS_KEY);
    if (!raw) return normalizePipHudPrefs(null);
    return normalizePipHudPrefs(JSON.parse(raw));
  } catch {
    return normalizePipHudPrefs(null);
  }
}

export function savePipHudPrefs(next: PipHudPrefs): PipHudPrefs {
  const normalized = normalizePipHudPrefs(next);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PIP_HUD_PREFS_KEY, JSON.stringify(normalized));
    } catch {}
    try {
      window.dispatchEvent(new CustomEvent(PIP_HUD_PREFS_EVENT, { detail: normalized }));
    } catch {}
    try {
      getDesktopBridge()?.setPipHudPrefs?.(normalized);
    } catch {}
  }
  return normalized;
}

export function subscribePipHudPrefs(fn: (prefs: PipHudPrefs) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<PipHudPrefs>).detail;
    fn(normalizePipHudPrefs(detail));
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === PIP_HUD_PREFS_KEY) {
      fn(loadPipHudPrefs());
    }
  };
  window.addEventListener(PIP_HUD_PREFS_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(PIP_HUD_PREFS_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export interface DesktopThemePayload {
  bgColor: string;
  borderColor: string;
  isDark: boolean;
}

export interface BrowserSaveSourceSummary {
  id: string;
  browser: string;
  profile: string;
  origin: string;
  keyCount: number;
  totalBytes: number;
  lastModified: string;
  level: number | null;
  sessionsCount: number;
  ledgerCount: number;
  dungeonsCount: number;
  journalCount: number;
  hasAuth: boolean;
  hasMainState: boolean;
}

export interface BrowserSaveScanResult {
  sources: BrowserSaveSourceSummary[];
}

export interface BrowserSaveReadResult {
  ok: boolean;
  error: string;
  source?: BrowserSaveSourceSummary | null;
  entries: Record<string, string>;
}

export interface DesktopBackupResult {
  ok: boolean;
  path: string;
}

export interface ShortcutStatusSnapshot {
  desktopExists: boolean;
  startMenuExists: boolean;
  desktopPath: string;
  startMenuPath: string;
  exePath: string;
}

export interface ShortcutActionResult {
  ok: boolean;
  path: string;
  message: string;
  status: ShortcutStatusSnapshot;
}

export interface DesktopConfigSnapshot {
  closeBehavior: DesktopCloseBehavior;
  pipHotkey: string;
  pipHotkeyRegistered: boolean;
  pipHotkeyError: string;
  pipAutoHide?: boolean;
  url?: string;
  themeBgColor?: string;
  themeBorderColor?: string;
  themeIsDark?: boolean;
}

export interface SdDesktopBridge {
  isDesktop: true;
  platform: string;
  version: string;
  getConfig: () => DesktopConfigSnapshot;
  subscribe: (fn: (cfg: DesktopConfigSnapshot) => void) => () => void;
  notifyReady?: () => void;
  setWindowTheme?: (theme: DesktopThemePayload) => void;
  preparePipWindow?: () => void;
  setCloseBehavior: (mode: DesktopCloseBehavior) => void;
  setPipHotkey: (hotkey: string) => void;
  setPipPreset?: (preset: PipLayoutPreset, width?: number, height?: number) => void;
  setPipAutoHide?: (enabled: boolean) => void;
  setPipHudPrefs?: (prefs: PipHudPrefs) => void;
  resetPipBounds: () => void;
  startPipDrag: () => void;
  startPipResize: (edge: PipResizeEdge) => void;
  closePip: () => void;
  togglePip: () => void;
  showMain: () => void;
  quitApp: () => void;
  scanBrowserSaves?: () => Promise<BrowserSaveScanResult>;
  readBrowserSave?: (sourceId: string) => Promise<BrowserSaveReadResult>;
  backupDesktopLocalStorage?: (rawJson: string) => Promise<DesktopBackupResult>;
  getShortcutStatus?: () => Promise<ShortcutStatusSnapshot>;
  createDesktopShortcut?: () => Promise<ShortcutActionResult>;
  createStartMenuShortcut?: () => Promise<ShortcutActionResult>;
  openShortcutFolder?: (which: 'desktop' | 'startMenu') => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    sdDesktop?: SdDesktopBridge;
    __sdTogglePip?: () => void;
    __sdOnPipClosed?: () => void;
    __sdSetPipCollapsed?: (collapsed: boolean, edge: string) => void;
    __sdOpenPipSettings?: () => void;
    __sdSuspendStorageFlush?: boolean;
  }
}

export function getDesktopBridge(): SdDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.sdDesktop;
  return bridge && bridge.isDesktop ? bridge : null;
}

export function isDesktopApp(): boolean {
  return Boolean(getDesktopBridge());
}

/**
 * Converts a browser KeyboardEvent into a Win32-friendly hotkey string such as
 * "Ctrl+Alt+P" or "Ctrl+Shift+Space". Returns null when the event does not
 * contain both a modifier key and a supported main key.
 */
export function formatHotkeyFromKeyboardEvent(e: KeyboardEvent): string | null {
  const rawKey = e.key;
  if (
    rawKey === 'Control' ||
    rawKey === 'Alt' ||
    rawKey === 'Shift' ||
    rawKey === 'Meta' ||
    rawKey === 'OS'
  ) {
    return null;
  }

  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Win');

  if (mods.length === 0) return null;

  let main: string | null = null;
  if (rawKey === ' ') {
    main = 'Space';
  } else if (/^[a-zA-Z0-9]$/.test(rawKey)) {
    main = rawKey.toUpperCase();
  } else if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(rawKey)) {
    main = rawKey.toUpperCase();
  } else {
    const specialMap: Record<string, string> = {
      Enter: 'Enter',
      Tab: 'Tab',
      Escape: 'Esc',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      '`': '`',
      '-': '-',
      '=': '=',
      '[': '[',
      ']': ']',
      '\\': '\\',
      ';': ';',
      "'": "'",
      ',': ',',
      '.': '.',
      '/': '/',
    };
    main = specialMap[rawKey] ?? null;
  }

  if (!main) return null;
  return [...mods, main].join('+');
}

const RESIZE_HANDLES: Array<{ edge: PipResizeEdge; style: string; cursor: string }> = [
  { edge: 'top', style: 'top:0;left:10px;right:10px;height:5px;', cursor: 'ns-resize' },
  { edge: 'bottom', style: 'bottom:0;left:10px;right:10px;height:5px;', cursor: 'ns-resize' },
  { edge: 'left', style: 'left:0;top:10px;bottom:10px;width:5px;', cursor: 'ew-resize' },
  { edge: 'right', style: 'right:0;top:10px;bottom:10px;width:5px;', cursor: 'ew-resize' },
  { edge: 'top-left', style: 'top:0;left:0;width:11px;height:11px;', cursor: 'nwse-resize' },
  { edge: 'top-right', style: 'top:0;right:0;width:11px;height:11px;', cursor: 'nesw-resize' },
  { edge: 'bottom-left', style: 'bottom:0;left:0;width:11px;height:11px;', cursor: 'nesw-resize' },
  { edge: 'bottom-right', style: 'bottom:0;right:0;width:11px;height:11px;', cursor: 'nwse-resize' },
];

/**
 * Installs ONLY non-obtrusive native behaviors inside the PiP timer card:
 * 8-edge Win32 resize handles, subtle corner grip, drag-anywhere on empty space,
 * and the minimal edge-collapsed time pill. The control toolbar itself lives in
 * a separate native WPF window floating OUTSIDE above/below the PiP window.
 */
export function installDesktopPipChrome(
  pipDoc: Document,
  bridge: SdDesktopBridge,
  onOpenSettings?: () => void
): () => void {
  const pipWin = pipDoc.defaultView || window;

  bridge.setPipHudPrefs?.(loadPipHudPrefs());
  window.__sdOpenPipSettings = () => {
    onOpenSettings?.();
  };

  const style = pipDoc.createElement('style');
  style.textContent = `
    .sd-pip-desktop-grip {
      position: fixed;
      right: 3px;
      bottom: 3px;
      z-index: 2147483645;
      width: 10px;
      height: 10px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 140ms ease;
      border-right: 1.5px solid rgba(100, 116, 139, 0.45);
      border-bottom: 1.5px solid rgba(100, 116, 139, 0.45);
      border-bottom-right-radius: 3px;
    }
    body:not([data-sd-collapsed="true"]):hover .sd-pip-desktop-grip {
      opacity: 0.9;
    }
    .sd-pip-collapsed-pill {
      display: none;
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 0 8px;
      background: var(--color-slate-950, #020617);
      color: var(--color-slate-100, #f1f5f9);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 16px;
      font-weight: 800;
      letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
      user-select: none;
      cursor: default;
    }
    .sd-pip-collapsed-dot {
      width: 6px;
      height: 6px;
      border-radius: 9999px;
      background: #6366f1;
      flex-shrink: 0;
    }
    body[data-sd-collapsed="true"] .sd-pip-collapsed-pill {
      display: flex;
    }
    body[data-sd-collapsed="true"] .pip-container {
      opacity: 0 !important;
      pointer-events: none !important;
    }
  `;
  pipDoc.head.appendChild(style);

  const createdNodes: HTMLElement[] = [];

  for (const h of RESIZE_HANDLES) {
    const el = pipDoc.createElement('div');
    el.setAttribute('data-sd-pip-resize', h.edge);
    el.setAttribute('style', `position:fixed;z-index:2147483647;background:transparent;cursor:${h.cursor};${h.style}`);
    el.addEventListener('pointerdown', (ev) => {
      if (pipDoc.body.getAttribute('data-sd-collapsed') === 'true') return;
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      bridge.startPipResize(h.edge);
    });
    pipDoc.body.appendChild(el);
    createdNodes.push(el);
  }

  const grip = pipDoc.createElement('div');
  grip.className = 'sd-pip-desktop-grip';
  pipDoc.body.appendChild(grip);
  createdNodes.push(grip);

  const pill = pipDoc.createElement('div');
  pill.className = 'sd-pip-collapsed-pill';
  const dot = pipDoc.createElement('span');
  dot.className = 'sd-pip-collapsed-dot';
  const timeSpan = pipDoc.createElement('span');
  timeSpan.textContent = '00:00';
  pill.appendChild(dot);
  pill.appendChild(timeSpan);
  pipDoc.body.appendChild(pill);
  createdNodes.push(pill);

  const syncCollapsedTime = () => {
    const src = pipDoc.querySelector('.pip-time');
    if (src && src.textContent) {
      timeSpan.textContent = src.textContent.trim();
    }
    const statusText = (pipDoc.querySelector('.pip-status')?.textContent || '').toLowerCase();
    if (statusText.includes('rest') || statusText.includes('overtime')) {
      dot.style.background = '#10b981';
    } else if (statusText.includes('pause')) {
      dot.style.background = '#94a3b8';
    } else {
      dot.style.background = '#6366f1';
    }
  };

  let collapsedTimer: number | null = null;
  const setCollapsed = (collapsed: boolean, edge: string) => {
    if (collapsed) {
      pipDoc.body.setAttribute('data-sd-collapsed', 'true');
      pipDoc.body.setAttribute('data-sd-edge', edge || 'top');
      syncCollapsedTime();
      if (collapsedTimer === null) {
        collapsedTimer = pipWin.setInterval(syncCollapsedTime, 250);
      }
    } else {
      pipDoc.body.removeAttribute('data-sd-collapsed');
      pipDoc.body.removeAttribute('data-sd-edge');
      if (collapsedTimer !== null) {
        pipWin.clearInterval(collapsedTimer);
        collapsedTimer = null;
      }
    }
  };

  window.__sdSetPipCollapsed = setCollapsed;

  const onBodyPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    if (pipDoc.body.getAttribute('data-sd-collapsed') === 'true') return;
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'button, input, textarea, select, a, [role="button"], [data-sd-pip-resize], [data-no-drag]'
      )
    ) {
      return;
    }
    bridge.startPipDrag();
  };
  pipDoc.body.addEventListener('pointerdown', onBodyPointerDown);

  return () => {
    if (collapsedTimer !== null) {
      pipWin.clearInterval(collapsedTimer);
      collapsedTimer = null;
    }
    if (window.__sdSetPipCollapsed === setCollapsed) {
      delete window.__sdSetPipCollapsed;
    }
    delete window.__sdOpenPipSettings;
    pipDoc.body.removeEventListener('pointerdown', onBodyPointerDown);
    style.remove();
    for (const node of createdNodes) node.remove();
  };
}
