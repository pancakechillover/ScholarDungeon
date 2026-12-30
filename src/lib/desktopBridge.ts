export type DesktopCloseBehavior = 'ask' | 'tray' | 'exit';

export type PipResizeEdge =
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export interface DesktopThemePayload {
  bgColor: string;
  borderColor: string;
  isDark: boolean;
}

export interface DesktopConfigSnapshot {
  closeBehavior: DesktopCloseBehavior;
  pipHotkey: string;
  pipHotkeyRegistered: boolean;
  pipHotkeyError: string;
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
  resetPipBounds: () => void;
  startPipDrag: () => void;
  startPipResize: (edge: PipResizeEdge) => void;
  closePip: () => void;
  togglePip: () => void;
  showMain: () => void;
  quitApp: () => void;
}

declare global {
  interface Window {
    sdDesktop?: SdDesktopBridge;
    __sdTogglePip?: () => void;
    __sdOnPipClosed?: () => void;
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
 * Adds native Win32 drag-to-move, 8-edge resize handles, and a subtle
 * theme-adaptive hover-only close button inside the frameless desktop PiP window.
 */
export function installDesktopPipChrome(
  pipDoc: Document,
  bridge: SdDesktopBridge
): () => void {
  const style = pipDoc.createElement('style');
  style.textContent = `
    .sd-pip-desktop-close {
      position: fixed;
      top: 5px;
      right: 5px;
      z-index: 2147483646;
      width: 20px;
      height: 20px;
      border-radius: 9999px;
      border: 1px solid rgba(100, 116, 139, 0.35);
      background: var(--color-slate-900, rgba(15, 23, 42, 0.85));
      color: var(--color-slate-100, #e2e8f0);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      opacity: 0;
      transition: opacity 140ms ease, background 140ms ease, color 140ms ease;
      font-size: 13px;
      line-height: 1;
      padding: 0;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
    }
    body:hover .sd-pip-desktop-close,
    .sd-pip-desktop-close:focus-visible {
      opacity: 0.94;
    }
    .sd-pip-desktop-close:hover {
      background: rgba(239, 68, 68, 0.95);
      border-color: rgba(248, 113, 113, 0.75);
      color: #fff;
    }
    .sd-pip-desktop-grip {
      position: fixed;
      right: 2px;
      bottom: 2px;
      z-index: 2147483645;
      width: 10px;
      height: 10px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 140ms ease;
      background:
        linear-gradient(135deg, transparent 42%, rgba(100, 116, 139, 0.55) 42%, rgba(100, 116, 139, 0.55) 52%, transparent 52%),
        linear-gradient(135deg, transparent 68%, rgba(100, 116, 139, 0.55) 68%, rgba(100, 116, 139, 0.55) 78%, transparent 78%);
    }
    body:hover .sd-pip-desktop-grip {
      opacity: 0.9;
    }
  `;
  pipDoc.head.appendChild(style);

  const createdNodes: HTMLElement[] = [];

  for (const h of RESIZE_HANDLES) {
    const el = pipDoc.createElement('div');
    el.setAttribute('data-sd-pip-resize', h.edge);
    el.setAttribute('style', `position:fixed;z-index:2147483647;background:transparent;cursor:${h.cursor};${h.style}`);
    el.addEventListener('pointerdown', (ev) => {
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

  const closeBtn = pipDoc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'sd-pip-desktop-close';
  closeBtn.title = 'Close PiP';
  closeBtn.setAttribute('aria-label', 'Close PiP');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    bridge.closePip();
  });
  pipDoc.body.appendChild(closeBtn);
  createdNodes.push(closeBtn);

  const onBodyPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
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
    pipDoc.body.removeEventListener('pointerdown', onBodyPointerDown);
    style.remove();
    for (const node of createdNodes) node.remove();
  };
}
