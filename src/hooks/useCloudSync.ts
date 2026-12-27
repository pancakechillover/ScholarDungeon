import { useState, useCallback, useRef, useEffect } from 'react';
import { AppState } from '../types';
import { GoogleDriveAPI } from '../lib/googleDriveApi';
import { getSyncFingerprint } from '../utils/syncFingerprint';
import { decideCloudSyncAction } from '../utils/syncDecision';
import { resolveAutoSyncMode } from '../utils/syncMode';
import {
  MAX_KEEPALIVE_BYTES,
  clearCachedSyncMeta,
  compressToGzipBase64,
  computeSyncHash,
  decodeSyncResponseSave,
  loadCachedSyncMeta,
  saveCachedSyncMeta,
  type CachedSyncMeta,
  type ServerSaveMeta,
} from '../utils/syncCodec';
import { extractLiveTimerSnapshot, persistAndApplyLiveTimer } from '../utils/liveTimerSync';
import { useTimerStore } from './useTimerStore';

import { getDeviceCode } from '../lib/utils';

export function useCloudSync(
  state: AppState, 
  setState: React.Dispatch<React.SetStateAction<AppState>>,
  setDungeons: React.Dispatch<React.SetStateAction<any[]>>,
  setMajorDungeons: React.Dispatch<React.SetStateAction<any[]>>,
  liveCollectionsRef?: React.MutableRefObject<{ dungeons: any[]; majorDungeons: any[] }>
) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isCooledDown, setIsCooledDown] = useState(false);
  const cooldownEndRef = useRef<number>(0);
  const [syncCheckResult, setSyncCheckResult] = useState<{
    status: 'no_save' | 'cloud_newer' | 'local_newer';
    cloudData?: any;
    meta?: ServerSaveMeta | null;
    code: string;
  } | null>(null);

  const [isInitialSyncCheckDone, setIsInitialSyncCheckDone] = useState(false);
  const activeSyncRequestRef = useRef<number>(0);
  const activeCheckRequestRef = useRef<number>(0);
  const lastSyncedMetaRef = useRef<CachedSyncMeta | null>(loadCachedSyncMeta());

  /**
   * After the user picks a side in a conflict the state changes (account token,
   * syncProvider, secretCode), which re-runs the startup check. That second pass
   * compares a save against a copy of itself taken seconds earlier and can land
   * on "different" by a hair, popping the comparison modal again right after the
   * user just finished resolving it. Suppress automatic checks for a moment.
   */
  const suppressAutoCheckUntilRef = useRef<number>(0);

  const readCollections = useCallback(() => {
    if (liveCollectionsRef?.current) {
      return {
        dungeons: Array.isArray(liveCollectionsRef.current.dungeons) ? liveCollectionsRef.current.dungeons : [],
        majorDungeons: Array.isArray(liveCollectionsRef.current.majorDungeons) ? liveCollectionsRef.current.majorDungeons : [],
      };
    }
    let dungeons: any[] = [];
    let majorDungeons: any[] = [];
    try {
      dungeons = JSON.parse(localStorage.getItem('scholars_dungeon_state_dungeons') || '[]');
    } catch {}
    try {
      majorDungeons = JSON.parse(localStorage.getItem('scholars_dungeon_state_major_dungeons') || '[]');
    } catch {}
    return { dungeons, majorDungeons };
  }, [liveCollectionsRef]);

  const applyCloudSaveLocally = useCallback((cloudData: any, code: string) => {
    try {
      const existingRaw = localStorage.getItem('scholars_dungeon_state');
      if (existingRaw) {
        localStorage.setItem('scholars_dungeon_state__backup_raw', existingRaw);
      }
    } catch {
      // Optional safety backup; never block applying cloud state on quota errors.
    }

    const isSpecialCode = code === 'WebDAV' || code === 'GoogleDrive' || code === 'GoogleDriveAuth' || code.startsWith('usr_') || code === 'Account';
    const localIdentityFields = {
      account: state.account,
      deviceNickname: state.deviceNickname || cloudData.state?.deviceNickname,
      deviceCode: cloudData.state?.deviceCode || cloudData.savedByDeviceCode || getDeviceCode(),
      secretCode: !isSpecialCode
        ? code
        : (state.secretCode || cloudData.state?.secretCode),
      syncProvider: code === 'WebDAV'
        ? 'WebDAV'
        : (code === 'GoogleDrive' || code === 'GoogleDriveAuth')
          ? 'Google Drive'
          : 'Redis',
      googleDriveTokens: state.googleDriveTokens || cloudData.state?.googleDriveTokens,
      googleDriveFileId: state.googleDriveFileId || cloudData.state?.googleDriveFileId,
      webdavSettings: state.webdavSettings || cloudData.state?.webdavSettings,
      isGoogleDriveUnlocked: state.isGoogleDriveUnlocked || cloudData.state?.isGoogleDriveUnlocked,
      isRedisUnlocked: state.isRedisUnlocked || cloudData.state?.isRedisUnlocked,
      sageApiKey: state.sageApiKey || cloudData.state?.sageApiKey,
      sageModels: state.sageModels || cloudData.state?.sageModels,
    };

    if (cloudData.fullLocalStorage) {
      Object.keys(cloudData.fullLocalStorage).forEach(key => {
        if (key === 'scholars_dungeon_state') {
          const cloudStateRaw = cloudData.fullLocalStorage[key];
          const cloudState = JSON.parse(cloudStateRaw);
          const localStateRaw = localStorage.getItem('scholars_dungeon_state');
          const localState = localStateRaw ? JSON.parse(localStateRaw) : state;

          const storedMergedState = {
            ...cloudState,
            account: localState.account || state.account,
            deviceNickname: localState.deviceNickname || cloudState.deviceNickname,
            deviceCode: cloudState.deviceCode || cloudData.savedByDeviceCode || getDeviceCode(),
            secretCode: localState.secretCode || cloudState.secretCode,
            syncProvider: localState.syncProvider || cloudState.syncProvider,
            googleDriveTokens: localState.googleDriveTokens || cloudState.googleDriveTokens,
            googleDriveFileId: localState.googleDriveFileId || cloudState.googleDriveFileId,
            webdavSettings: localState.webdavSettings || cloudState.webdavSettings,
            isGoogleDriveUnlocked: localState.isGoogleDriveUnlocked || cloudState.isGoogleDriveUnlocked,
            isRedisUnlocked: localState.isRedisUnlocked || cloudState.isRedisUnlocked,
            sageApiKey: localState.sageApiKey || cloudState.sageApiKey,
            sageModels: localState.sageModels || cloudState.sageModels,
          };
          localStorage.setItem(key, JSON.stringify(storedMergedState));
        } else if (key !== 'scholars_dungeon_device_code') {
          localStorage.setItem(key, cloudData.fullLocalStorage[key]);
        }
      });
    } else {
      localStorage.setItem('scholars_dungeon_state', JSON.stringify({
        ...cloudData.state,
        account: state.account,
        deviceNickname: state.deviceNickname || cloudData.state?.deviceNickname,
        deviceCode: cloudData.state?.deviceCode || cloudData.savedByDeviceCode || getDeviceCode(),
        secretCode: state.secretCode || cloudData.state?.secretCode,
        syncProvider: state.syncProvider || cloudData.state?.syncProvider,
        googleDriveTokens: state.googleDriveTokens || cloudData.state?.googleDriveTokens,
        webdavSettings: state.webdavSettings || cloudData.state?.webdavSettings,
        sageApiKey: state.sageApiKey || cloudData.state?.sageApiKey,
        sageModels: state.sageModels || cloudData.state?.sageModels,
      }));
      localStorage.setItem('scholars_dungeon_state_dungeons', JSON.stringify(cloudData.dungeons || []));
      localStorage.setItem('scholars_dungeon_state_major_dungeons', JSON.stringify(cloudData.majorDungeons || []));
    }

    const mergedState = {
      ...cloudData.state,
      ...localIdentityFields,
    };

    try {
      localStorage.setItem('scholars_dungeon_unsynced', 'false');
    } catch {}

    setState(mergedState);
    setDungeons(cloudData.dungeons || []);
    setMajorDungeons(cloudData.majorDungeons || []);
    if (cloudData.liveTimer && typeof cloudData.liveTimer === 'object') {
      persistAndApplyLiveTimer(cloudData.liveTimer, localStorage, (snap) => {
        useTimerStore.setState({
          timerMode: snap.timerMode,
          stopwatch: snap.stopwatch,
          runStartTime: snap.runStartTime,
          pausedAt: snap.pausedAt,
          remainingMs: snap.remainingMs,
          timeLeft: snap.timeLeft,
          studyNote: snap.studyNote,
          sessionNotes: snap.sessionNotes,
          pauseReason: snap.pauseReason,
          distractions: snap.distractions,
        });
      });
    }
    return mergedState;
  }, [state, setState, setDungeons, setMajorDungeons]);

  const persistSyncedMeta = useCallback((identity: string, meta?: ServerSaveMeta | null, fallbackHash = '', fallbackLastUpdated = '') => {
    if (!identity) return;
    const lastUpdated = meta?.lastUpdated || fallbackLastUpdated;
    if (!lastUpdated) return;
    const next: CachedSyncMeta = {
      identity,
      rev: typeof meta?.rev === 'number' ? meta.rev : 0,
      hash: meta?.hash || fallbackHash || '',
      lastUpdated,
    };
    lastSyncedMetaRef.current = next;
    saveCachedSyncMeta(next);
  }, []);

  const stripVolatile = useCallback((dataObj: any) => {
    if (!dataObj || !dataObj.state) return dataObj;
    const { 
      lastUpdated, 
      syncHistory, 
      deviceType, 
      deviceNickname,
      deviceCode,
      pushSubscription, 
      secretCode, 
      googleDriveTokens, 
      googleDriveFileId, 
      webdavSettings, 
      syncProvider,
      isGoogleDriveUnlocked,
      isRedisUnlocked,
      account,
      lastTeamData,
      // Bring-your-own model keys. They are bearer credentials for someone
      // else's account: a leaked one costs the owner real money and cannot be
      // revoked by us. sync.ts stores the payload as plain JSON with no
      // encryption, so these never leave the device — same rule already applied
      // to the session token, the WebDAV password and the Drive tokens above.
      sageApiKey,
      sageModels,
      ...restState 
    } = dataObj.state;
    return {
      ...dataObj,
      state: restState
    };
  }, []);

  // Invalidate any ongoing requests when provider/code is cleared (Cross-tab safety)
  useEffect(() => {
    const activeIdentity = state.account?.userId || state.secretCode || '';
    if (lastSyncedMetaRef.current && activeIdentity && lastSyncedMetaRef.current.identity !== activeIdentity) {
      lastSyncedMetaRef.current = null;
      clearCachedSyncMeta();
    }
    if (!state.account?.token && !state.secretCode && !state.syncProvider && !state.googleDriveTokens && !state.webdavSettings) {
      activeSyncRequestRef.current++;
      lastSyncedMetaRef.current = null;
      clearCachedSyncMeta();
    }
  }, [state.account?.token, state.account?.userId, state.secretCode, state.syncProvider, state.googleDriveTokens, state.webdavSettings]);

  const logSyncEvent = useCallback((
    type: 'login' | 'force_sync' | 'local_to_cloud' | 'cloud_to_local' | 'cancel_login' | 'unbind_local' | 'delete_cloud', 
    code: string,
    status: 'success' | 'failed' | 'cancelled' | 'pending' = 'success',
    error?: string,
    syncMethod?: 'Manual' | 'Immediate' | 'Interval polling' | 'Visibility API Active',
    syncProvider?: 'Redis' | 'Google Drive' | 'WebDAV'
  ) => {
    setState(prev => {
      const newHistory = [...(prev.syncHistory || [])];
      newHistory.unshift({ 
        type, 
        code, 
        status,
        error,
        timestamp: new Date().toISOString(), 
        deviceType: prev.deviceType,
        deviceNickname: prev.deviceNickname,
        deviceCode: getDeviceCode(),
        syncMethod,
        syncProvider: syncProvider || (prev.syncProvider as any) || 'Redis'
      });
      if (newHistory.length > 50) newHistory.pop();
      return { ...prev, syncHistory: newHistory };
    });
  }, [setState]);

  const syncToCloud = useCallback(async (
    forceOverwrite = false, 
    specificState?: AppState,
    syncMethod: 'Manual' | 'Immediate' | 'Interval polling' | 'Visibility API Active' = 'Manual',
    options?: { localDirtyAt?: number; onSuccess?: () => void; keepalive?: boolean }
  ) => {
    const currentState = specificState || state;
    
    // Safety lock: DO NOT AUTO-SYNC IF INITIAL CHECK IS PENDING! Let manual overwrites pass to break loops.
    if (!forceOverwrite && (currentState.account?.token || currentState.secretCode || currentState.syncProvider) && !isInitialSyncCheckDone) {
      if (import.meta.env.DEV) console.log(`[Cloud Sync] Blocked background auto-sync before initial sync integrity verified.`);
      return;
    }

    const isGoogleDrive = currentState.syncProvider === 'Google Drive';
    const isWebDav = currentState.syncProvider === 'WebDAV';
    const hasRedisAuth = Boolean(currentState.account?.token && currentState.account?.userId);
    if (!isGoogleDrive && !isWebDav && !hasRedisAuth) return;
    if (isGoogleDrive && !currentState.googleDriveTokens) return;
    if (isWebDav && (!currentState.webdavSettings || !currentState.webdavSettings.url || !currentState.isRedisUnlocked)) return;

    // Prevent overlapping during active verification
    if (isVerifying) return;

    const requestId = ++activeSyncRequestRef.current;
    setIsSyncing(true);
    setSyncError(null);

    // Check cool-down
    if (isCooledDown && Date.now() < cooldownEndRef.current) {
      const remaining = Math.ceil((cooldownEndRef.current - Date.now()) / 1000);
      setSyncError(`Transmissions overtaxed (429). The Astral Archives are cooling down. ${remaining}s left.`);
      setIsSyncing(false);
      return;
    } else if (isCooledDown) {
      setIsCooledDown(false);
    }

    if (!isOnline()) {
      setSyncError("Network unavailable. Please connect to the void to access archives.");
      setIsSyncing(false);
      return;
    }

    try {
      const localIdentity = currentState.deviceNickname || currentState.deviceType;
      const liveCollections = readCollections();
      const liveTimer = extractLiveTimerSnapshot(useTimerStore.getState());
      const startedDirtyAt = options?.localDirtyAt || 0;

      let localData: any = {
        state: currentState,
        savedBy: localIdentity, // Metadata to identify the saving device
        savedByDeviceCode: getDeviceCode(), // Unique device identifier
        dungeons: liveCollections.dungeons,
        majorDungeons: liveCollections.majorDungeons,
        liveTimer,
        lastUpdated: new Date().toISOString()
      };

      const localDataToCompare = stripVolatile({
        state: currentState,
        dungeons: liveCollections.dungeons,
        majorDungeons: liveCollections.majorDungeons,
        liveTimer,
      });

      // Ensure volatile fields are stripped before sync
      localData = stripVolatile(localData);

      if (isWebDav && currentState.webdavSettings) {
        const { url, username, password } = currentState.webdavSettings;
        
        // Ensure parent directory exists for WebDAV (prevent root pollution)
        try {
          const lastSlashIndex = url.lastIndexOf('/');
          if (lastSlashIndex !== -1) {
            const folderUrl = url.substring(0, lastSlashIndex + 1);
            await fetch('/api/webdav/proxy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: folderUrl, username, password, method: 'MKCOL' })
            });
          }
        } catch (e) {
          // Ignore errors, could be folder already exists
          console.warn("WebDAV folder creation check handled:", e);
        }
        
        let oldCloudData = null;
        if (!forceOverwrite) {
          // Check if cloud is newer
          const getResponse = await fetch('/api/webdav/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, username, password, method: 'GET' })
          });
          
          if (!getResponse.ok) {
            throw new Error(await getResponse.text() || 'Failed to read from WebDAV during pre-check');
          }
          
          if (getResponse.ok) {
            const result = await getResponse.json();
            if (result.data) {
              oldCloudData = result.data;
              const cloudDeviceCode = result.data.savedByDeviceCode;
              const identitiesMatch = cloudDeviceCode ? cloudDeviceCode === getDeviceCode() : (!result.data.savedBy || result.data.savedBy === localIdentity);

              const cloudDataToCompare = stripVolatile({
                state: result.data.state || result.data,
                dungeons: result.data.dungeons || [],
                majorDungeons: result.data.majorDungeons || []
              });

              const cloudFingerprint = getSyncFingerprint(cloudDataToCompare);
              const localFingerprint = getSyncFingerprint(localDataToCompare);
              const cloudTime = new Date(result.data.lastUpdated || (result.data.state && result.data.state.lastUpdated) || 0).getTime();
              const stateLastUpdatedTime = new Date(currentState.lastUpdated || 0).getTime();
              const dirtyTime = options?.localDirtyAt || 0;
              const localTime = Math.max(stateLastUpdatedTime, dirtyTime);

              const isAutoSync = syncMethod === 'Immediate' || syncMethod === 'Interval polling' || syncMethod === 'Visibility API Active' || (currentState.autoSyncMode !== 'manual' && syncMethod !== 'Manual');
              const decision = decideCloudSyncAction({
                localFingerprint,
                cloudFingerprint,
                localTime,
                cloudTime,
                cloudExists: true,
                identitiesMatch,
                forceOverwrite,
                isAutoSync
              });

              if (decision === 'block_cloud_newer' || decision === 'device_mismatch_conflict') {
                if (syncMethod === 'Visibility API Active' || isAutoSync) {
                   console.warn("Cloud sync aborted without modal (auto-sync): " + decision);
                   setIsSyncing(false);
                   return;
                }
                setSyncCheckResult({
                    status: cloudTime > localTime ? 'cloud_newer' : 'local_newer',
                    cloudData: oldCloudData,
                    code: 'WebDAV'
                });
                setIsSyncing(false);
                return;
              }

              // Otherwise continue to write to WebDAV
            }
          }
        }
        
        // Backup WebDAV History (Non-blocking)
        if (oldCloudData && oldCloudData.lastUpdated && oldCloudData.lastUpdated !== localData.lastUpdated) {
           setTimeout(async () => {
             try {
                let historyUrl = url;
                if (historyUrl.endsWith('scholars_dungeon_save.json')) {
                    historyUrl = historyUrl.replace('scholars_dungeon_save.json', '');
                }
                if (!historyUrl.endsWith('/')) historyUrl += '/';
                historyUrl += 'scholars_dungeon_save_history.json';
                
                const historyGet = await fetch('/api/webdav/proxy', {
                  method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ url: historyUrl, username, password, method: 'GET' })
                });
                let historyList = [];
                if (historyGet.ok) {
                  const historyRaw = await historyGet.json();
                  historyList = Array.isArray(historyRaw) ? historyRaw : [];
                }
                historyList.unshift(oldCloudData);
                historyList = historyList.slice(0, 3);
                await fetch('/api/webdav/proxy', {
                  method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ url: historyUrl, username, password, method: 'PUT', body: historyList })
                });
             } catch (err) {
                console.error("Failed to backup WebDAV history", err);
             }
           }, 100);
        }

        // Write to WebDAV
        const payloadText = JSON.stringify({ url, username, password, method: 'PUT', body: localData });
        const payloadSize = new Blob([payloadText]).size;
        
        if (payloadSize > 3.5 * 1024 * 1024) {
          throw new Error("WebDAV sync payload is too large. Please export a backup manually or clear old local cache.");
        }

        const putResponse = await fetch('/api/webdav/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payloadText
        });
        
        if (putResponse.status === 429) {
          setIsCooledDown(true);
          cooldownEndRef.current = Date.now() + 60000;
          throw new Error("Transmissions overtaxed (429). The Astral Archives are cooling down. Please wait 60 seconds.");
        }

        if (!putResponse.ok) {
           throw new Error(await putResponse.text() || 'Failed to sync to WebDAV');
        }
        
        setState(prev => ({ 
          ...prev, 
          lastUpdated: localData.lastUpdated 
        }));
        if (requestId === activeSyncRequestRef.current) {
          setSyncCheckResult(null);
        }
        logSyncEvent(forceOverwrite ? 'force_sync' : 'local_to_cloud', 'WebDAV', 'success', undefined, syncMethod, 'WebDAV');
        options?.onSuccess?.();

      } else if (isGoogleDrive && currentState.googleDriveTokens) {
        const drive = new GoogleDriveAPI(currentState.googleDriveTokens.access_token);
        
        let fileId = currentState.googleDriveFileId || await drive.findSaveFile();
        
        let oldCloudData = null;
        if (fileId && !forceOverwrite) {
          // Check if cloud is newer or identity mismatch
          const cloudData = await drive.readSaveFile(fileId);
          if (cloudData) {
            oldCloudData = cloudData;
            const cloudDeviceCode = cloudData.savedByDeviceCode;
            const identitiesMatch = cloudDeviceCode ? cloudDeviceCode === getDeviceCode() : (!cloudData.savedBy || cloudData.savedBy === localIdentity);

            const cloudDataToCompare = stripVolatile({
              state: cloudData.state || cloudData,
              dungeons: cloudData.dungeons || [],
              majorDungeons: cloudData.majorDungeons || []
            });

            const cloudFingerprint = getSyncFingerprint(cloudDataToCompare);
            const localFingerprint = getSyncFingerprint(localDataToCompare);
            const cloudTime = new Date(cloudData.lastUpdated || (cloudData.state && cloudData.state.lastUpdated) || 0).getTime();
            const stateLastUpdatedTime = new Date(currentState.lastUpdated || 0).getTime();
            const dirtyTime = options?.localDirtyAt || 0;
            const localTime = Math.max(stateLastUpdatedTime, dirtyTime);

            const isAutoSync = syncMethod === 'Immediate' || syncMethod === 'Interval polling' || syncMethod === 'Visibility API Active' || (currentState.autoSyncMode !== 'manual' && syncMethod !== 'Manual');
            const decision = decideCloudSyncAction({
              localFingerprint,
              cloudFingerprint,
              localTime,
              cloudTime,
              cloudExists: true,
              identitiesMatch,
              forceOverwrite,
              isAutoSync
            });

            if (decision === 'block_cloud_newer' || decision === 'device_mismatch_conflict') {
              if (syncMethod === 'Visibility API Active' || isAutoSync) {
                console.warn("Cloud sync aborted without modal (auto-sync): " + decision);
                setIsSyncing(false);
                return;
              }
              setSyncCheckResult({
                  status: cloudTime > localTime ? 'cloud_newer' : 'local_newer', 
                  cloudData,
                  code: 'Google Drive Auth'
              });
              setIsSyncing(false);
              return;
            }

            // Otherwise continue to write to Google Drive
          }
        }

        // Backup Drive History (Non-blocking)
        if (oldCloudData && oldCloudData.lastUpdated && oldCloudData.lastUpdated !== localData.lastUpdated) {
          setTimeout(async () => {
            try {
              const historyId = await drive.findFileByName('scholars_dungeon_save_history.json');
              let historyList = [];
              if (historyId) {
                const historyRaw = await drive.readSaveFile(historyId);
                historyList = Array.isArray(historyRaw) ? historyRaw : [];
              }
              historyList.unshift(oldCloudData);
              historyList = historyList.slice(0, 3);
              if (historyId) {
                await drive.updateSaveFile(historyId, historyList);
              } else {
                await drive.createFileByName('scholars_dungeon_save_history.json', historyList);
              }
            } catch (err) {
              console.error("Failed to backup Drive history", err);
            }
          }, 100);
        }

        if (fileId) {
          await drive.updateSaveFile(fileId, localData);
        } else {
          fileId = await drive.createSaveFile(localData);
        }
        
        setState(prev => ({ 
          ...prev, 
          lastUpdated: localData.lastUpdated,
          googleDriveFileId: fileId 
        }));
        if (requestId === activeSyncRequestRef.current) {
          setSyncCheckResult(null);
        }
        logSyncEvent(forceOverwrite ? 'force_sync' : 'local_to_cloud', 'Google Drive', 'success', undefined, syncMethod, 'Google Drive');
        options?.onSuccess?.();

      } else {
        // Redis single-round-trip gzipped upload with optimistic concurrency
        const activeCode = currentState.account?.userId || currentState.secretCode || 'Account';
        const authHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(currentState.account?.token ? { Authorization: `Bearer ${currentState.account.token}` } : {})
        };

        const localFingerprint = getSyncFingerprint(localDataToCompare);
        const localHash = await computeSyncHash(localFingerprint);
        const cachedMeta =
          lastSyncedMetaRef.current && lastSyncedMetaRef.current.identity === activeCode
            ? lastSyncedMetaRef.current
            : null;

        const isAutoSync =
          syncMethod === 'Immediate' ||
          syncMethod === 'Interval polling' ||
          syncMethod === 'Visibility API Active' ||
          (resolveAutoSyncMode(currentState) !== 'manual' && syncMethod !== 'Manual');

        const localDataJson = JSON.stringify(localData);
        const gzPayload = await compressToGzipBase64(localDataJson);

        const requestBodyObj: Record<string, any> = {
          secretCode: currentState.secretCode,
          forceOverwrite,
          acceptEncoding: 'gzip-b64',
          localHash: localHash || undefined,
          baseHash: cachedMeta?.hash || undefined,
          baseRev: cachedMeta && cachedMeta.rev > 0 ? cachedMeta.rev : undefined,
          savedBy: localIdentity,
          savedByDeviceCode: getDeviceCode(),
          ...(gzPayload
            ? { encoding: 'gzip-b64', payload: gzPayload }
            : { localData }),
        };
        const bodyText = JSON.stringify(requestBodyObj);
        const useKeepalive = Boolean(
          options?.keepalive && new Blob([bodyText]).size <= MAX_KEEPALIVE_BYTES
        );

        const response = await fetch('/api/sync/', {
          method: 'POST',
          headers: authHeaders,
          body: bodyText,
          ...(useKeepalive ? { keepalive: true } : {}),
        });

        if (response.status === 429) {
          setIsCooledDown(true);
          cooldownEndRef.current = Date.now() + 60000; // 60s cooldown
          throw new Error("Transmissions overtaxed (429). The Astral Archives are cooling down. Please wait 60 seconds.");
        }

        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
          await response.text();
          throw new Error(`Server returned non-JSON response (${response.status}).`);
        }

        const data = await response.json();

        if (response.status === 409) {
          const conflictCloudData = await decodeSyncResponseSave(data);
          if (requestId === activeSyncRequestRef.current) {
            if (isAutoSync) {
              setSyncError('Cloud has a newer save from another device. Open Sync to resolve.');
              console.warn("Cloud sync aborted without modal (auto-sync): conflict 409");
            } else {
              const cloudTime = new Date(
                data.meta?.lastUpdated ||
                  conflictCloudData?.lastUpdated ||
                  conflictCloudData?.state?.lastUpdated ||
                  0
              ).getTime();
              const stateLastUpdatedTime = new Date(currentState.lastUpdated || 0).getTime();
              const localTime = Math.max(stateLastUpdatedTime, startedDirtyAt);
              setSyncCheckResult({
                status: cloudTime > localTime ? 'cloud_newer' : 'local_newer',
                cloudData: conflictCloudData,
                meta: data.meta || null,
                code: activeCode,
              });
            }
          }
        } else if (!response.ok) {
          throw new Error(data.error || 'Failed to sync');
        } else {
          const syncedLastUpdated =
            data.lastUpdated || data.meta?.lastUpdated || data.cloudData?.lastUpdated || localData.lastUpdated;
          if (requestId === activeSyncRequestRef.current) {
            persistSyncedMeta(activeCode, data.meta, localHash, syncedLastUpdated);
            setSyncCheckResult(null);
            setSyncError(null);
          }
          setState(prev => ({ ...prev, lastUpdated: syncedLastUpdated }));
          if (!data.unchanged) {
            logSyncEvent(forceOverwrite ? 'force_sync' : 'local_to_cloud', activeCode, 'success', undefined, syncMethod, 'Redis');
          }
          options?.onSuccess?.();
        }
      }
    } catch (err: any) {
      if (requestId === activeSyncRequestRef.current) {
        setSyncError(err.message);
        const prov = currentState.syncProvider || 'Redis';
        const code = prov === 'WebDAV' ? 'WebDAV' : (prov === 'Google Drive' ? 'Google Drive' : (currentState.account?.userId || currentState.secretCode || 'Unknown'));
        logSyncEvent(forceOverwrite ? 'force_sync' : 'local_to_cloud', code, 'failed', err.message, syncMethod, prov);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [state, setState, logSyncEvent, isVerifying, stripVolatile, isInitialSyncCheckDone, isCooledDown, persistSyncedMeta, readCollections]);

  const resolveConflict = useCallback(async (useCloud: boolean) => {
    if (!syncCheckResult) return;

    // Cancel anything still in flight. checkNewer pauses ~1.2s before writing
    // syncCheckResult; without bumping the request id, that pending timer fires
    // after this handler has already cleared the result and re-opens the very
    // comparison the user just dismissed.
    activeCheckRequestRef.current++;
    activeSyncRequestRef.current++;

    setIsSyncing(true);
    try {
      if (useCloud && syncCheckResult.cloudData) {
        const isSpecialCode = syncCheckResult.code === 'WebDAV' || syncCheckResult.code === 'GoogleDrive' || syncCheckResult.code === 'GoogleDriveAuth' || syncCheckResult.code.startsWith('usr_') || syncCheckResult.code === 'Account';
        const mergedState = applyCloudSaveLocally(syncCheckResult.cloudData, syncCheckResult.code);
        logSyncEvent('cloud_to_local', syncCheckResult.code, 'success');

        const isRedisTarget =
          syncCheckResult.code !== 'WebDAV' &&
          syncCheckResult.code !== 'GoogleDrive' &&
          syncCheckResult.code !== 'GoogleDriveAuth';

        if (isRedisTarget) {
          // Record the adopted cloud snapshot and claim metadata (~200 B) instead
          // of re-uploading the entire ~800 KB save back to Redis.
          const cloudLastUpdated =
            syncCheckResult.cloudData.lastUpdated ||
            syncCheckResult.cloudData.state?.lastUpdated ||
            new Date().toISOString();
          const mergedFingerprint = getSyncFingerprint(
            stripVolatile({
              state: mergedState,
              dungeons: syncCheckResult.cloudData.dungeons || [],
              majorDungeons: syncCheckResult.cloudData.majorDungeons || [],
              ...(syncCheckResult.cloudData.liveTimer ? { liveTimer: syncCheckResult.cloudData.liveTimer } : {}),
            })
          );
          const mergedHash = await computeSyncHash(mergedFingerprint);
          persistSyncedMeta(syncCheckResult.code, syncCheckResult.meta, mergedHash, cloudLastUpdated);

          fetch('/api/sync/', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {}),
            },
            body: JSON.stringify({
              action: 'claim',
              secretCode: !isSpecialCode ? syncCheckResult.code : state.secretCode,
              expectedLastUpdated: cloudLastUpdated,
              localHash: mergedHash || undefined,
              savedBy: state.deviceNickname || state.deviceType,
              savedByDeviceCode: getDeviceCode(),
            }),
          })
            .then(async (res) => {
              if (!res.ok) return;
              const claimData = await res.json();
              if (claimData?.meta) {
                persistSyncedMeta(syncCheckResult.code, claimData.meta, mergedHash, cloudLastUpdated);
              }
            })
            .catch(() => {
              // Best-effort metadata claim; optimistic baseHash already guards next write.
            });
        } else {
          await syncToCloud(true, mergedState, 'Immediate');
        }
      } else if (!useCloud) {
        const isSpecialCode = syncCheckResult.code === 'WebDAV' || syncCheckResult.code === 'GoogleDrive' || syncCheckResult.code === 'GoogleDriveAuth' || syncCheckResult.code.startsWith('usr_') || syncCheckResult.code === 'Account';
        const newSecretCode = isSpecialCode ? state.secretCode : syncCheckResult.code;
        const newSyncProvider = syncCheckResult.code === 'WebDAV' ? 'WebDAV' : (syncCheckResult.code === 'GoogleDrive' || syncCheckResult.code === 'GoogleDriveAuth' ? 'Google Drive' : 'Redis');
        
        setState(prev => ({ 
          ...prev, 
          secretCode: newSecretCode,
          syncProvider: newSyncProvider
        }));
        await syncToCloud(true, { ...state, secretCode: newSecretCode, syncProvider: newSyncProvider }, 'Manual');
      }
      setSyncCheckResult(null);
      setIsInitialSyncCheckDone(true);
      // Give the state writes above time to settle before any automatic check.
      suppressAutoCheckUntilRef.current = Date.now() + 8000;
    } finally {
      setIsSyncing(false);
    }
  }, [syncCheckResult, setState, syncToCloud, state, logSyncEvent, stripVolatile, persistSyncedMeta, applyCloudSaveLocally]);

  const fetchFromCloud = useCallback(async (code: string) => {
    const requestId = ++activeSyncRequestRef.current;
    setIsSyncing(true);
    setSyncError(null);

    // Check cool-down
    if (isCooledDown && Date.now() < cooldownEndRef.current) {
      const remaining = Math.ceil((cooldownEndRef.current - Date.now()) / 1000);
      setSyncError(`Transmissions overtaxed (429). The Astral Archives are cooling down. ${remaining}s left.`);
      setIsSyncing(false);
      return;
    } else if (isCooledDown) {
      setIsCooledDown(false);
    }

    setIsVerifying(false);
    setSyncCheckResult(null);

    if (!isOnline()) {
      setSyncError("Network unavailable. Please connect to the void to access archives.");
      setIsSyncing(false);
      return;
    }

    try {
      let cloudDataToProcess: any = null;
      let cloudMetaToProcess: ServerSaveMeta | null = null;

      if (code === 'GoogleDrive' && state.googleDriveTokens) {
        const drive = new GoogleDriveAPI(state.googleDriveTokens.access_token);
        const fileId = state.googleDriveFileId || await drive.findSaveFile();
        if (fileId) {
           cloudDataToProcess = await drive.readSaveFile(fileId);
        }
      } else if (code === 'WebDAV' && state.webdavSettings) {
        const { url, username, password } = state.webdavSettings;
        const response = await fetch('/api/webdav/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, username, password, method: 'GET' })
        });
        if (response.ok) {
            const result = await response.json();
            if (!result.is404 && result.data) {
                cloudDataToProcess = result.data;
            }
        }
      } else {
        // Redis
        const response = await fetch('/api/sync/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {})
          },
          body: JSON.stringify({ action: 'fetch', secretCode: code, acceptEncoding: 'gzip-b64' })
        });

        if (response.status === 429) {
          setIsCooledDown(true);
          cooldownEndRef.current = Date.now() + 60000;
          throw new Error("Transmissions overtaxed (429). The Astral Archives are cooling down. Please wait 60 seconds.");
        }

        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
          const text = await response.text();
          console.error('Non-JSON response received:', text);
          throw new Error(`Server returned non-JSON response (${response.status}).`);
        }

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || 'Failed to fetch from cloud');
        }
        cloudDataToProcess = await decodeSyncResponseSave(data);
        cloudMetaToProcess = data.meta || null;
      }

      // Check if request is still active
      if (requestId !== activeSyncRequestRef.current) return;

      setIsVerifying(true);

      if (cloudDataToProcess) {
        logSyncEvent('login', code, 'success', undefined, 'Manual');
        const cloudTime = new Date(cloudDataToProcess.lastUpdated || (cloudDataToProcess.state && cloudDataToProcess.state.lastUpdated) || 0).getTime();
        const localTime = new Date(state.lastUpdated || 0).getTime();

        const localDataToCompare = stripVolatile({
          state: state,
          dungeons: JSON.parse(localStorage.getItem('scholars_dungeon_state_dungeons') || '[]'),
          majorDungeons: JSON.parse(localStorage.getItem('scholars_dungeon_state_major_dungeons') || '[]')
        });
        
        const cloudDataToCompare = stripVolatile({
          state: cloudDataToProcess.state,
          dungeons: cloudDataToProcess.dungeons || [],
          majorDungeons: cloudDataToProcess.majorDungeons || []
        });

        const localIdentity = state.deviceNickname || state.deviceType;
        const cloudDeviceCode = cloudDataToProcess.savedByDeviceCode;
        const identitiesMatch = cloudDeviceCode ? cloudDeviceCode === getDeviceCode() : (!cloudDataToProcess.savedBy || cloudDataToProcess.savedBy === localIdentity);

        const localFingerprint = getSyncFingerprint(localDataToCompare);
        const cloudFingerprint = getSyncFingerprint(cloudDataToCompare);

        const decision = decideCloudSyncAction({
          localFingerprint,
          cloudFingerprint,
          localTime,
          cloudTime,
          cloudExists: true,
          identitiesMatch,
          forceOverwrite: false // it's just check
        });

        if (decision === 'silent_upload') {
          const isSpecialCode = code === 'WebDAV' || code === 'GoogleDrive' || code === 'GoogleDriveAuth' || code.startsWith('usr_') || code === 'Account';
          setState(prev => ({ 
            ...prev, 
            lastUpdated: cloudDataToProcess.lastUpdated, 
            secretCode: !isSpecialCode ? code : prev.secretCode,
            syncProvider: (code === 'WebDAV') ? 'WebDAV' : ((code === 'GoogleDrive' || code === 'GoogleDriveAuth') ? 'Google Drive' : 'Redis')
          }));
          setSyncCheckResult(null);
          setIsVerifying(false); 
          return;
        }

        if (decision === 'block_cloud_newer' || decision === 'device_mismatch_conflict') {
          setSyncCheckResult({ status: cloudTime > localTime ? 'cloud_newer' : 'local_newer', cloudData: cloudDataToProcess, meta: cloudMetaToProcess, code });
        } else {
          // fetchFromCloud is always user-initiated, thus we can show local_newer
          setSyncCheckResult({ status: 'local_newer', cloudData: cloudDataToProcess, meta: cloudMetaToProcess, code });
        }
      } else {
        logSyncEvent('login', code, 'success', undefined, 'Manual');
        setSyncCheckResult({ status: 'no_save', code });
      }
    } catch (err: any) {
      if (requestId === activeSyncRequestRef.current) {
        setSyncError(err.message);
        logSyncEvent('login', code, 'failed', err.message, 'Manual');
      }
    } finally {
      if (requestId === activeSyncRequestRef.current) {
        setIsSyncing(false);
        setIsVerifying(false);
      }
    }
  }, [state, logSyncEvent, stripVolatile, setState, isCooledDown, isInitialSyncCheckDone, isSyncing, isVerifying]);

  /**
   * @param forceModal ask for the comparison even when the caller is not the
   *   user, so conflicts are surfaced instead of resolved silently.
   * @param isStartup this is the launch check; closes the gate that holds
   *   auto-upload back until the cloud copy has been looked at once.
   * @param onUpToDate the cloud copy already matches this device, so nothing is
   *   pending. Lets the caller drop a stale "unsynced" flag that survived a
   *   previous session because the upload that would have cleared it never
   *   reported back (it fired on tab close and was cut off).
   */
  const checkCloudSync = useCallback(async (
    forceModal = false,
    isStartup = false,
    onUpToDate?: () => void,
    onAutoPulled?: (sourceLabel: string) => void
  ) => {
    // A conflict was just resolved; don't immediately re-open the comparison.
    // Explicit user actions (forceModal) still go through.
    if (!forceModal && Date.now() < suppressAutoCheckUntilRef.current) return;

    const isGoogleDrive = state.syncProvider === 'Google Drive';
    const isWebDav = state.syncProvider === 'WebDAV';
    const hasRedisAuth = Boolean(state.account?.token && state.account?.userId);

    if (!isGoogleDrive && !isWebDav && !hasRedisAuth) {
      // Nothing to check against: the gate has to open anyway, or Start of the
      // Day would wait on a check that is never going to run.
      if (isStartup) setIsInitialSyncCheckDone(true);
      return;
    }
    if (isGoogleDrive && !state.googleDriveTokens) {
      if (isStartup) setIsInitialSyncCheckDone(true);
      return;
    }
    if (isWebDav && (!state.webdavSettings || !state.webdavSettings.url || !state.isRedisUnlocked)) {
      if (isStartup) setIsInitialSyncCheckDone(true);
      return;
    }

    // Prevent overlapping sync operations
    if (isSyncing || isVerifying) return;

    const requestId = ++activeCheckRequestRef.current;
    setIsSyncing(true);
    setSyncError(null);

    // Check cool-down
    if (isCooledDown && Date.now() < cooldownEndRef.current) {
      const remaining = Math.ceil((cooldownEndRef.current - Date.now()) / 1000);
      setSyncError(`Transmissions overtaxed (429). The Astral Archives are cooling down. ${remaining}s left.`);
      setIsSyncing(false);
      return;
    } else if (isCooledDown) {
      setIsCooledDown(false);
    }

    setIsVerifying(false);

    if (!isOnline()) {
      // For silent checks, we might want to be less intrusive, but the user requested a reminder.
      setSyncError("Network unavailable. Please connect to the void to access archives.");
      setIsSyncing(false);
      // A check that cannot run has still concluded. Without this the launch
      // gate stayed closed until the next online visit.
      if (isStartup) setIsInitialSyncCheckDone(true);
      return;
    }

    const checkNewer = async (data: any, code: string, meta?: ServerSaveMeta | null) => {
        if (!data) {
            if (forceModal) setSyncCheckResult({ status: 'no_save', code });
            if (isStartup) setIsInitialSyncCheckDone(true);
            return;
        }
        
        const cloudTime = new Date(data.lastUpdated || (data.state && data.state.lastUpdated) || 0).getTime();
        const localTime = new Date(state.lastUpdated || 0).getTime();

        const liveCollections = readCollections();
        const localLiveTimer = extractLiveTimerSnapshot(useTimerStore.getState());
        const localDataToCompare = stripVolatile({
          state: state,
          dungeons: liveCollections.dungeons,
          majorDungeons: liveCollections.majorDungeons,
          liveTimer: localLiveTimer,
        });
        
        const cloudDataToCompare = stripVolatile({
          state: data.state,
          dungeons: data.dungeons || [],
          majorDungeons: data.majorDungeons || [],
          ...(data.liveTimer ? { liveTimer: data.liveTimer } : {}),
        });

        const localIdentity = state.deviceNickname || state.deviceType;
        const cloudDeviceCode = data.savedByDeviceCode;
        const identitiesMatch = cloudDeviceCode ? cloudDeviceCode === getDeviceCode() : (!data.savedBy || data.savedBy === localIdentity);

        const localFingerprint = getSyncFingerprint(localDataToCompare);
        const cloudFingerprint = getSyncFingerprint(cloudDataToCompare);

        const decision = decideCloudSyncAction({
          localFingerprint,
          cloudFingerprint,
          localTime,
          cloudTime,
          cloudExists: true,
          identitiesMatch,
          forceOverwrite: false // it's just check
        });

        // If exact data match, silently refresh metadata and skip comparison modal
        if (localFingerprint === cloudFingerprint) {
          const isSpecialCode = code === 'WebDAV' || code === 'GoogleDrive' || code === 'GoogleDriveAuth' || code.startsWith('usr_') || code === 'Account';
          const cloudLastUpdated = data.lastUpdated || (data.state && data.state.lastUpdated);
          const localHash = await computeSyncHash(localFingerprint);
          if (!isWebDav && !isGoogleDrive) {
            persistSyncedMeta(code, meta, localHash, cloudLastUpdated);
            // Backfill missing meta hash for legacy saves so future checks stay ~200 B.
            if (localHash && !meta?.hash && cloudLastUpdated) {
              fetch('/api/sync/', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {}),
                },
                body: JSON.stringify({
                  action: 'claim',
                  secretCode: !isSpecialCode ? code : state.secretCode,
                  expectedLastUpdated: cloudLastUpdated,
                  localHash,
                  savedBy: localIdentity,
                  savedByDeviceCode: getDeviceCode(),
                }),
              }).catch(() => {});
            }
          }
          setState(prev => ({ 
            ...prev, 
            lastUpdated: cloudLastUpdated, 
            secretCode: !isSpecialCode ? code : prev.secretCode,
            syncProvider: (code === 'WebDAV') ? 'WebDAV' : ((code === 'GoogleDrive' || code === 'GoogleDriveAuth') ? 'Google Drive' : 'Redis')
          }));
          setSyncCheckResult(null);
          setIsVerifying(false);
          setIsSyncing(false);
          onUpToDate?.();
          if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
          return;
        }

        if (requestId !== activeCheckRequestRef.current) return;

        if (decision === 'block_cloud_newer' || decision === 'device_mismatch_conflict') {
          // If silent check (!forceModal) and same device (identitiesMatch), do not interrupt the user with a modal!
          if (!forceModal && identitiesMatch) {
            setSyncCheckResult(null);
            setIsVerifying(false);
            setIsSyncing(false);
            if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
            return;
          }

          // Safe silent auto-pull: when this device has NO unsynced local edits
          // and the cloud copy is strictly newer, adopt it automatically instead
          // of forcing a manual conflict modal click every time you switch devices.
          const hasLocalUnsyncedFlag = localStorage.getItem('scholars_dungeon_unsynced') === 'true';
          if (!forceModal && decision === 'block_cloud_newer' && cloudTime > localTime && !hasLocalUnsyncedFlag) {
            const cloudLastUpdated = data.lastUpdated || (data.state && data.state.lastUpdated) || new Date().toISOString();
            applyCloudSaveLocally(data, code);
            const cloudHash = await computeSyncHash(cloudFingerprint);
            if (!isWebDav && !isGoogleDrive) {
              persistSyncedMeta(code, meta, cloudHash, cloudLastUpdated);
            }
            logSyncEvent('cloud_to_local', code, 'success', undefined, 'Immediate');
            setSyncCheckResult(null);
            setSyncError(null);
            setIsVerifying(false);
            setIsSyncing(false);
            suppressAutoCheckUntilRef.current = Date.now() + 4000;
            onUpToDate?.();
            onAutoPulled?.(data.savedBy || data.state?.deviceNickname || 'another device');
            if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
            return;
          }

          setSyncCheckResult({ status: cloudTime > localTime ? 'cloud_newer' : 'local_newer', cloudData: data, meta: meta || null, code });
        } else if (forceModal) {
          setSyncCheckResult({ status: 'local_newer', cloudData: data, meta: meta || null, code });
        } else {
          setSyncCheckResult(null);
          setIsVerifying(false);
          setIsSyncing(false);
          if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
        }
    };

    try {
      if (isWebDav && state.webdavSettings) {
        const { url, username, password } = state.webdavSettings;
        const response = await fetch('/api/webdav/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, username, password, method: 'GET' })
        });
        if (response.ok) {
            const result = await response.json();
            if (result.is404 || !result.data) {
                if (forceModal) setSyncCheckResult({ status: 'no_save', code: 'WebDAV' });
                if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
            } else {
                await checkNewer(result.data, 'WebDAV');
            }
        } else {
            throw new Error(await response.text() || 'Failed to fetch from WebDAV');
        }
      } else if (isGoogleDrive && state.googleDriveTokens) {
        const drive = new GoogleDriveAPI(state.googleDriveTokens.access_token);
        const fileId = state.googleDriveFileId || await drive.findSaveFile();
        if (fileId) {
            const result = await drive.readSaveFile(fileId);
            await checkNewer(result, 'GoogleDrive');
        } else {
            if (forceModal) setSyncCheckResult({ status: 'no_save', code: 'GoogleDrive' });
            if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
        }
      } else if (state.account?.token && state.account?.userId) {
        // Single-round-trip Redis check: send local SHA-256 hash so the server
        // returns ~180 B { unchanged: true } when in sync, or immediately
        // streams back the gzipped save when another device pushed an update.
        const activeCode = state.account.userId;
        const authHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {})
        };

        const liveCollections = readCollections();
        const localLiveTimer = extractLiveTimerSnapshot(useTimerStore.getState());
        const localDataToCompare = stripVolatile({
          state,
          dungeons: liveCollections.dungeons,
          majorDungeons: liveCollections.majorDungeons,
          liveTimer: localLiveTimer,
        });
        const localHash = await computeSyncHash(getSyncFingerprint(localDataToCompare));

        const response = await fetch('/api/sync/', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              action: 'fetch',
              secretCode: state.secretCode,
              sinceHash: localHash || undefined,
              acceptEncoding: 'gzip-b64',
            })
        });

        if (response.status === 429) {
          setIsCooledDown(true);
          cooldownEndRef.current = Date.now() + 60000;
          throw new Error("Transmissions overtaxed (429). The Astral Archives are cooling down. Please wait 60 seconds.");
        }

        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
            throw new Error(`Server returned non-JSON response (${response.status}).`);
        }
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || 'Failed to fetch from cloud');
        }

        if (data.unchanged && data.meta) {
            const remoteMeta: ServerSaveMeta = data.meta;
            persistSyncedMeta(activeCode, remoteMeta, localHash, remoteMeta.lastUpdated);
            if (state.lastUpdated !== remoteMeta.lastUpdated) {
              setState(prev => ({
                ...prev,
                lastUpdated: remoteMeta.lastUpdated,
                syncProvider: 'Redis',
              }));
            }
            setSyncCheckResult(null);
            setIsVerifying(false);
            setIsSyncing(false);
            onUpToDate?.();
            if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
            return;
        }

        const cloudData = await decodeSyncResponseSave(data);
        if (cloudData) {
            await checkNewer(cloudData, activeCode, data.meta || null);
        } else {
            if (forceModal) setSyncCheckResult({ status: 'no_save', code: activeCode });
            if (isStartup || !forceModal) setIsInitialSyncCheckDone(true);
        }
      }
    } catch (err: any) {
      setSyncError(err.message);
      // The check is over even though it failed; leaving the gate shut would
      // hold Start of the Day hostage to a server that is not answering.
      if (isStartup) setIsInitialSyncCheckDone(true);
      const prov = state.syncProvider || 'Redis';
      const code = prov === 'WebDAV' ? 'WebDAV' : (prov === 'Google Drive' ? 'Google Drive' : (state.account?.userId || state.secretCode || 'Unknown'));
      logSyncEvent('force_sync', code, 'failed', err.message, 'Manual', prov);
    } finally {
      if (requestId === activeCheckRequestRef.current) {
        setIsSyncing(false);
        setIsVerifying(false);
      }
    }
  }, [state, logSyncEvent, setState, stripVolatile, isSyncing, isVerifying, isCooledDown, isInitialSyncCheckDone, persistSyncedMeta, readCollections, applyCloudSaveLocally]);

  const unbindFromCloud = useCallback(() => {
    activeSyncRequestRef.current++; // Invalidate any pending sync requests
    activeCheckRequestRef.current++; // Invalidate any pending check requests
    const provider = state.syncProvider || 'Redis';
    const code = state.account?.userId || state.secretCode || (provider === 'Google Drive' ? 'Google' : 'WebDAV');
    logSyncEvent('unbind_local', code, 'success', undefined, 'Manual', provider);
    
    // Clear ephemeral sync states
    lastSyncedMetaRef.current = null;
    clearCachedSyncMeta();
    setSyncCheckResult(null);
    setSyncError(null);
    setIsSyncing(false);
    setIsVerifying(false);
    setIsInitialSyncCheckDone(true);
    
    // Reminders belong to the account, so there is nothing to cancel once the
    // session is gone.
    if (state.account?.token && state.pushEnabled) {
      fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {})
        },
        body: JSON.stringify({ subscription: null })
      }).catch(err => console.debug("Push cancel skipped or failed:", err));
    }

    setState(prev => {
      const newState = { ...prev };
      delete newState.secretCode;
      delete newState.syncProvider;
      delete newState.googleDriveTokens;
      delete newState.googleDriveFileId;
      delete newState.webdavSettings;
      newState.pushEnabled = false;
      return newState;
    });
  }, [setState, state.account, state.secretCode, state.syncProvider, state.pushEnabled, logSyncEvent]);

  const deleteCloudData = useCallback(async () => {
    if (!state.account?.token && !state.secretCode) return;
    const code = state.account?.userId || state.secretCode || 'Account';
    setIsSyncing(true);
    setSyncError(null);
    try {
      const response = await fetch('/api/sync/', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(state.account?.token ? { Authorization: `Bearer ${state.account.token}` } : {})
        },
        body: JSON.stringify({ secretCode: state.secretCode })
      });

      const contentType = response.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        const text = await response.text();
        console.error('Non-JSON response received:', text);
        throw new Error(`Server returned non-JSON response (${response.status}).`);
      }

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to delete cloud data');
      }
      logSyncEvent('delete_cloud', code, 'success', undefined, 'Manual');
      unbindFromCloud();
    } catch (err: any) {
      setSyncError(err.message);
      logSyncEvent('delete_cloud', code, 'failed', err.message, 'Manual');
    } finally {
      setIsSyncing(false);
    }
  }, [state.account, state.secretCode, unbindFromCloud, logSyncEvent]);

  return {
    isSyncing,
    isVerifying,
    syncError,
    setSyncError,
    syncCheckResult,
    setSyncCheckResult,
    syncToCloud,
    resolveConflict,
    fetchFromCloud,
    unbindFromCloud,
    deleteCloudData,
    logSyncEvent,
    checkCloudSync,
    setIsSyncing,
    setIsVerifying,
    isInitialSyncCheckDone
  };
}

const isOnline = () => {
  return typeof navigator !== 'undefined' && navigator.onLine;
};
