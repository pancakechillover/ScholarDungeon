import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  Check,
  FolderOpen,
  Keyboard,
  Monitor,
  PictureInPicture2,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  DEFAULT_PIP_HUD_PREFS,
  formatHotkeyFromKeyboardEvent,
  getDesktopBridge,
  loadPipHudPrefs,
  savePipHudPrefs,
  subscribePipHudPrefs,
  type DesktopConfigSnapshot,
  type PipHudPrefs,
  type PipLayoutPreset,
  type ShortcutStatusSnapshot,
} from '../../lib/desktopBridge';
import { DesktopBrowserImportSection } from './DesktopBrowserImportSection';

interface DesktopSettingsProps {
  state: any;
}

export const DesktopSettings: React.FC<DesktopSettingsProps> = ({ state }) => {
  const desktopBridge = getDesktopBridge();
  const [desktopConfig, setDesktopConfig] = useState<DesktopConfigSnapshot | null>(() =>
    desktopBridge ? desktopBridge.getConfig() : null
  );
  const [pipHudPrefs, setPipHudPrefs] = useState<PipHudPrefs>(() => loadPipHudPrefs());
  const [recordingHotkey, setRecordingHotkey] = useState(false);

  const [shortcutStatus, setShortcutStatus] = useState<ShortcutStatusSnapshot | null>(null);
  const [shortcutBusy, setShortcutBusy] = useState<'desktop' | 'startMenu' | null>(null);
  const [shortcutNotice, setShortcutNotice] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);

  const supportsShortcuts = Boolean(
    desktopBridge &&
      typeof desktopBridge.getShortcutStatus === 'function' &&
      typeof desktopBridge.createDesktopShortcut === 'function' &&
      typeof desktopBridge.createStartMenuShortcut === 'function'
  );

  useEffect(() => {
    if (!desktopBridge) return;
    setDesktopConfig(desktopBridge.getConfig());
    return desktopBridge.subscribe((cfg) => setDesktopConfig(cfg));
  }, [desktopBridge]);

  useEffect(() => {
    if (!desktopBridge) return;
    const current = loadPipHudPrefs();
    setPipHudPrefs(current);
    desktopBridge.setPipHudPrefs?.(current);
    return subscribePipHudPrefs((next) => setPipHudPrefs(next));
  }, [desktopBridge]);

  const refreshShortcutStatus = useCallback(async () => {
    if (!desktopBridge?.getShortcutStatus) return;
    try {
      const status = await desktopBridge.getShortcutStatus();
      setShortcutStatus(status);
    } catch {
      // Ignore polling failure on older binaries
    }
  }, [desktopBridge]);

  useEffect(() => {
    if (supportsShortcuts) {
      void refreshShortcutStatus();
    }
  }, [supportsShortcuts, refreshShortcutStatus]);

  useEffect(() => {
    if (!recordingHotkey || !desktopBridge) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setRecordingHotkey(false);
        return;
      }
      const combo = formatHotkeyFromKeyboardEvent(e);
      if (!combo) return;
      desktopBridge.setPipHotkey(combo);
      setRecordingHotkey(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [desktopBridge, recordingHotkey]);

  const updatePipHudPrefs = (patch: Partial<PipHudPrefs>) => {
    setPipHudPrefs((prev) => savePipHudPrefs({ ...prev, ...patch }));
  };

  const updatePipPresetDim = (
    preset: PipLayoutPreset,
    field: 'width' | 'height',
    rawVal: string
  ) => {
    const parsed = parseInt(rawVal, 10);
    if (!Number.isFinite(parsed)) return;
    setPipHudPrefs((prev) =>
      savePipHudPrefs({
        ...prev,
        presets: {
          ...prev.presets,
          [preset]: {
            ...prev.presets[preset],
            [field]: parsed,
          },
        },
      })
    );
  };

  const handleCreateShortcut = async (which: 'desktop' | 'startMenu') => {
    if (!desktopBridge) return;
    const action =
      which === 'desktop'
        ? desktopBridge.createDesktopShortcut
        : desktopBridge.createStartMenuShortcut;
    if (!action) return;
    setShortcutBusy(which);
    setShortcutNotice(null);
    try {
      const res = await action();
      if (res?.status) setShortcutStatus(res.status);
      setShortcutNotice({
        kind: res?.ok ? 'info' : 'error',
        text:
          res?.message ||
          (res?.ok
            ? which === 'desktop'
              ? 'Desktop shortcut created.'
              : 'Start Menu shortcut created.'
            : 'Failed to create shortcut.'),
      });
    } catch (err) {
      setShortcutNotice({
        kind: 'error',
        text: (err as Error)?.message || 'Failed to create shortcut.',
      });
    } finally {
      setShortcutBusy(null);
    }
  };

  if (!desktopBridge || !desktopConfig) {
    return (
      <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/50 text-sm text-slate-400">
        Desktop App settings are only available when running inside the Scholar&apos;s Dungeon Windows desktop shell.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Window, Tray & Global Hotkey */}
      <div id="setting-desktop-window" className="space-y-2">
        <div className="flex items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2.5 text-indigo-400">
            <Monitor size={20} />
            <h4 className="text-lg font-bold uppercase tracking-widest pr-1">Window &amp; Tray</h4>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            Shell v{desktopBridge.version || '1.0'}
          </span>
        </div>

        <div className="divide-y divide-slate-800/60 border-b border-slate-800/60">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
            <div>
              <div className="text-[13px] font-semibold text-slate-100">Close button action</div>
              <div className="text-[11px] text-slate-500">
                Choose whether closing the window hides it to the system tray or quits completely
              </div>
            </div>
            <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 gap-1">
              {(
                [
                  ['ask', 'Ask Every Time'],
                  ['tray', 'Minimize to Tray'],
                  ['exit', 'Quit Completely'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => desktopBridge.setCloseBehavior(mode)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    desktopConfig.closeBehavior === mode
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Keyboard size={14} className="text-indigo-400 shrink-0" />
                <span className="text-[13px] font-semibold text-slate-100">Global PiP shortcut</span>
                {desktopConfig.pipHotkey && (
                  <span
                    className={cn(
                      'px-1.5 py-0.5 rounded text-[10px] font-bold',
                      desktopConfig.pipHotkeyRegistered
                        ? 'bg-indigo-500/15 text-indigo-400'
                        : 'bg-amber-500/15 text-amber-400'
                    )}
                  >
                    {desktopConfig.pipHotkeyRegistered ? 'Active' : 'Unavailable'}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {recordingHotkey
                  ? 'Press a modifier + key combination (Esc to cancel)'
                  : desktopConfig.pipHotkeyError || 'Toggle the frameless always-on-top PiP timer from any app'}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRecordingHotkey((v) => !v)}
                className={cn(
                  'px-3 py-1.5 rounded-lg border text-xs font-mono font-bold transition-colors cursor-pointer min-w-[120px] text-center',
                  recordingHotkey
                    ? 'bg-indigo-500/15 border-indigo-400 text-indigo-400 animate-pulse'
                    : 'bg-slate-900 border-slate-700 text-slate-100 hover:border-indigo-500/70'
                )}
              >
                {recordingHotkey
                  ? 'Press keys...'
                  : desktopConfig.pipHotkey || 'Disabled'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecordingHotkey(false);
                  desktopBridge.setPipHotkey('');
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-900 text-xs font-semibold text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                title="Disable global shortcut"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecordingHotkey(false);
                  desktopBridge.setPipHotkey('Ctrl+Alt+P');
                }}
                className="p-1.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-400 hover:text-indigo-400 hover:bg-slate-800 transition-colors cursor-pointer"
                title="Reset to Ctrl+Alt+P"
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Windows Shortcuts */}
      <div id="setting-desktop-shortcuts" className="space-y-4 pt-6 border-t border-slate-800">
        <div className="flex items-center gap-2.5 text-indigo-400">
          <AppWindow size={20} />
          <h4 className="text-lg font-bold uppercase tracking-widest pr-1">Windows Shortcuts</h4>
        </div>

        {!supportsShortcuts ? (
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-400">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>
              Shortcut management requires the updated Windows desktop shell binary. Rebuild and relaunch the desktop app to manage Desktop and Start Menu shortcuts.
            </span>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="divide-y divide-slate-800/60 border-b border-slate-800/60">
              {(
                [
                  {
                    key: 'desktop' as const,
                    title: 'Desktop Shortcut',
                    desc: 'Pin a launcher icon directly on your Windows Desktop',
                    exists: Boolean(shortcutStatus?.desktopExists),
                  },
                  {
                    key: 'startMenu' as const,
                    title: 'Start Menu Shortcut',
                    desc: 'Add Scholar\'s Dungeon to the Windows Start Menu & search',
                    exists: Boolean(shortcutStatus?.startMenuExists),
                  },
                ] as const
              ).map((row) => (
                <div key={row.key} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-slate-100">{row.title}</span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold',
                          row.exists
                            ? 'bg-indigo-500/15 text-indigo-400'
                            : 'bg-slate-800 text-slate-400'
                        )}
                      >
                        {row.exists && <Check size={10} />}
                        {row.exists ? 'Created' : 'Not Created'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{row.desc}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={shortcutBusy !== null}
                      onClick={() => void handleCreateShortcut(row.key)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>{row.exists ? 'Recreate' : 'Create'}</span>
                    </button>
                    {desktopBridge.openShortcutFolder && (
                      <button
                        type="button"
                        onClick={() => void desktopBridge.openShortcutFolder?.(row.key)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                        title={`Open ${row.title} folder`}
                      >
                        <FolderOpen size={13} />
                        <span>Folder</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {shortcutNotice && (
              <div
                className={cn(
                  'p-2.5 rounded-lg border text-xs',
                  shortcutNotice.kind === 'error'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                    : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400'
                )}
              >
                {shortcutNotice.text}
              </div>
            )}

            {shortcutStatus?.exePath && (
              <div className="text-[10px] font-mono text-slate-500 truncate" title={shortcutStatus.exePath}>
                Executable: {shortcutStatus.exePath}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Frameless PiP & Hover Toolbar */}
      <div id="setting-pip-hud" className="space-y-4 pt-6 border-t border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-indigo-400">
            <PictureInPicture2 size={20} />
            <h4 className="text-lg font-bold uppercase tracking-widest pr-1">Frameless PiP &amp; Toolbar</h4>
          </div>
          <button
            type="button"
            onClick={() => setPipHudPrefs(savePipHudPrefs(DEFAULT_PIP_HUD_PREFS))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>Reset Defaults</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 py-3.5 border-b border-slate-800/60">
          <div>
            <div className="text-[13px] font-semibold text-slate-100">Frameless PiP window</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Drag empty space to move, drag edges or corners to resize; position &amp; size are saved
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => desktopBridge.togglePip()}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Toggle PiP
            </button>
            <button
              type="button"
              onClick={() => desktopBridge.resetPipBounds()}
              className="px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
            >
              Reset Position
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Visible buttons</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['showPresets', 'Size Presets'],
                  ['showAutoHide', 'Edge Pin'],
                  ['showSettings', 'Settings Gear'],
                  ['showClose', 'Close (×)'],
                ] as const
              ).map(([key, label]) => {
                const active = pipHudPrefs[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => updatePipHudPrefs({ [key]: !active })}
                    className={cn(
                      'px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer',
                      active
                        ? 'bg-indigo-500/15 border-indigo-500/60 text-indigo-400'
                        : 'bg-slate-950/60 border-slate-800 text-slate-500 hover:text-slate-300'
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Visibility &amp; placement</div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-950/70 border border-slate-800 p-0.5 gap-0.5">
                {(
                  [
                    ['hover', 'On Hover'],
                    ['always', 'Always'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updatePipHudPrefs({ visibility: v })}
                    className={cn(
                      'px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors',
                      pipHudPrefs.visibility === v
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-lg bg-slate-950/70 border border-slate-800 p-0.5 gap-0.5">
                {(
                  [
                    ['above', 'Above'],
                    ['below', 'Below'],
                  ] as const
                ).map(([p, label]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => updatePipHudPrefs({ placement: p })}
                    className={cn(
                      'px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors',
                      pipHudPrefs.placement === p
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Alignment &amp; size</div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-950/70 border border-slate-800 p-0.5 gap-0.5">
                {(
                  [
                    ['left', 'Left'],
                    ['center', 'Center'],
                    ['right', 'Right'],
                  ] as const
                ).map(([al, label]) => (
                  <button
                    key={al}
                    type="button"
                    onClick={() => updatePipHudPrefs({ align: al })}
                    className={cn(
                      'px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors',
                      pipHudPrefs.align === al
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-lg bg-slate-950/70 border border-slate-800 p-0.5 gap-0.5">
                {(
                  [
                    ['compact', 'Compact'],
                    ['regular', 'Regular'],
                  ] as const
                ).map(([sz, label]) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => updatePipHudPrefs({ size: sz })}
                    className={cn(
                      'px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors',
                      pipHudPrefs.size === sz
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-300">Vertical offset</span>
              <span className="font-mono text-slate-400">{pipHudPrefs.offsetY}px</span>
            </div>
            <input
              type="range"
              min={-36}
              max={36}
              value={pipHudPrefs.offsetY}
              onChange={(e) => updatePipHudPrefs({ offsetY: parseInt(e.target.value, 10) || 0 })}
              className="w-full accent-indigo-500 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-300">Bar opacity</span>
              <span className="font-mono text-slate-400">{pipHudPrefs.opacity}%</span>
            </div>
            <input
              type="range"
              min={40}
              max={100}
              value={pipHudPrefs.opacity}
              onChange={(e) => updatePipHudPrefs({ opacity: parseInt(e.target.value, 10) || 92 })}
              className="w-full accent-indigo-500 cursor-pointer"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              3 size presets (without left check-in rail)
            </span>
            <span className="text-[10px] text-slate-500">
              Keep width under 340px to keep the left check-in rail hidden
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                ['standard', 'Standard'],
                ['condensed', 'Compact'],
                ['strip', 'Strip'],
              ] as const
            ).map(([presetId, label]) => {
              const dims = pipHudPrefs.presets[presetId];
              return (
                <div
                  key={presetId}
                  className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">{label}</span>
                    <button
                      type="button"
                      onClick={() => desktopBridge.setPipPreset?.(presetId, dims.width, dims.height)}
                      className="text-[10px] font-bold text-indigo-400 hover:underline cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      value={dims.width}
                      min={160}
                      max={640}
                      onChange={(e) => updatePipPresetDim(presetId, 'width', e.target.value)}
                      className="w-full rounded-md bg-slate-900 border border-slate-800 px-2 py-1 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                      aria-label={`${label} width`}
                    />
                    <span className="text-[10px] text-slate-500">×</span>
                    <input
                      type="number"
                      value={dims.height}
                      min={80}
                      max={640}
                      onChange={(e) => updatePipPresetDim(presetId, 'height', e.target.value)}
                      className="w-full rounded-md bg-slate-900 border border-slate-800 px-2 py-1 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-indigo-500"
                      aria-label={`${label} height`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. Browser Save One-Click Import */}
      <DesktopBrowserImportSection
        bridge={desktopBridge}
        desktopDeviceCode={state?.deviceCode || ''}
      />
    </div>
  );
};
