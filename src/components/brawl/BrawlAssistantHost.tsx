import { useCallback, useEffect, useRef, useState } from 'react';
import { MonitorUp, ShieldAlert } from 'lucide-react';
import { getBotById } from '../../data/chessBots';
import { mapBotStyleToPersonality } from '../../../shared/chessBotCatalog';
import { brawlAnalysisEngine } from '../../engine/brawlAnalysisEngine';
import {
  BRAWL_SCAN_POLL_MS,
  buildBoardGeometryKey,
  buildBoardStateKey,
  clampResponseTimeMs,
  resolveEffectiveFen,
} from '../../services/brawlLogic';
import {
  detectBoardFromCanvasFrame,
  getDetectedBoardElement,
} from '../../engine/universalBoardVision';
import { getLiveNexusBoard } from '../../services/brawlBoardAutomation';
import { observeDomBoards, scanDomBoards } from '../../services/brawlBoardDetector';
import { initBrawlExtensionBridge } from '../../services/brawlExtensionBridge';
import {
  isNativeFloatingOrbActive,
  pushLastAnalysisToNative,
  setBrawlMasterActive,
  updateBrawlSettings,
  useBrawlSettings,
} from '../../services/brawlPreferences';
import {
  publishBrawlLiveSnapshot,
  registerBrawlLiveActions,
  resetBrawlLiveSnapshot,
} from '../../services/brawlLiveStore';
import { screenCaptureModule } from '../../services/screenCaptureModule';
import {
  resolveBrawlLifecycleState,
  type BrawlScanPhase,
  type BrawlSideSelection,
  type BrawlSuggestion,
  type BrawlWhichPlay,
  type DetectedBoardInfo,
} from '../../types/brawl';
import type { ChessBotProfile } from '../../types/chess';
import { BrawlCompactPanel } from './BrawlCompactPanel';
import { BrawlFloatingButton, type BrawlMiniNotice } from './BrawlFloatingButton';
import { FloatingDetectedBoardOverlay } from './PurpleMoveOverlay';

interface BrawlAssistantHostProps {
  onChallengeBot?: (bot: ChessBotProfile, color: 'w' | 'b') => void;
  onLaunchSideMatch?: (side: BrawlSideSelection, bot: ChessBotProfile) => void;
}

const DEACTIVATE_ANIMATION_MS = 380;
const MINI_NOTICE_DURATION_MS = 2400;
const MIN_BOARD_CONFIDENCE = 70;

export function BrawlAssistantHost(_props: BrawlAssistantHostProps = {}) {
  const settings = useBrawlSettings();
  const [phase, setPhase] = useState<BrawlScanPhase>('idle');
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [detectedBoard, setDetectedBoard] = useState<DetectedBoardInfo | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<BrawlSuggestion | null>(null);
  const [engineUnavailable, setEngineUnavailable] = useState(false);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [showDisableConfirm, setShowDisableConfirm] = useState(false);
  const [showCapturePermission, setShowCapturePermission] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  const [miniNotice, setMiniNotice] = useState<BrawlMiniNotice | null>(null);
  const [nativeOrbActive, setNativeOrbActive] = useState<boolean>(() => isNativeFloatingOrbActive());

  useEffect(() => {
    const syncNativeOrb = () => {
      setNativeOrbActive(isNativeFloatingOrbActive());
    };
    syncNativeOrb();
    window.addEventListener('nexus-native-status-changed', syncNativeOrb);
    window.addEventListener('focus', syncNativeOrb);
    return () => {
      window.removeEventListener('nexus-native-status-changed', syncNativeOrb);
      window.removeEventListener('focus', syncNativeOrb);
    };
  }, []);

  const effectiveActive = settings.active;
  const showFloatingShell = settings.active && !nativeOrbActive;

  const scanTimerRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const deactivateTimerRef = useRef<number | null>(null);
  const miniNoticeTimerRef = useRef<number | null>(null);

  const lastSignatureRef = useRef<string>('');
  const lastBoardStateKeyRef = useRef<string>('');
  const lastBoardGeoKeyRef = useRef<string>('');
  const lastNotifiedMoveKeyRef = useRef<string>('');
  const pendingStableFenRef = useRef<string>('');
  const pendingStableCountRef = useRef<number>(0);
  const analysisTokenRef = useRef(0);
  const prevActiveRef = useRef(false);
  const prevScanningRef = useRef(false);
  const captureRevokedRef = useRef(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const detectedBoardRef = useRef(detectedBoard);
  detectedBoardRef.current = detectedBoard;

  useEffect(() => initBrawlExtensionBridge(), []);

  const clearMiniNotice = useCallback(() => {
    if (miniNoticeTimerRef.current !== null) {
      window.clearTimeout(miniNoticeTimerRef.current);
      miniNoticeTimerRef.current = null;
    }
    setMiniNotice(null);
  }, []);

  const maybeShowMiniNotice = useCallback((nextSuggestion: BrawlSuggestion | null) => {
    if (!nextSuggestion || nextSuggestion.isProvisional) return;
    const cfg = settingsRef.current;
    if (!cfg.active || cfg.panelOpen || !cfg.scanningEnabled || !cfg.showNotification) return;

    const moveKey = `${nextSuggestion.fen}|${nextSuggestion.uci}|${nextSuggestion.botId}`;
    if (moveKey === lastNotifiedMoveKeyRef.current) return;
    lastNotifiedMoveKeyRef.current = moveKey;

    if (miniNoticeTimerRef.current !== null) {
      window.clearTimeout(miniNoticeTimerRef.current);
    }
    setMiniNotice({
      san: nextSuggestion.san,
      fromSquare: nextSuggestion.fromSquare,
      toSquare: nextSuggestion.toSquare,
      evalLabel: nextSuggestion.evalLabel,
    });
    miniNoticeTimerRef.current = window.setTimeout(() => {
      miniNoticeTimerRef.current = null;
      setMiniNotice(null);
    }, MINI_NOTICE_DURATION_MS);
  }, []);

  useEffect(() => {
    if (settings.panelOpen || !settings.scanningEnabled || !settings.active) {
      clearMiniNotice();
    }
  }, [settings.panelOpen, settings.scanningEnabled, settings.active, clearMiniNotice]);

  const clearTimersAndEngine = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    if (loopTimerRef.current !== null) {
      window.clearInterval(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    clearMiniNotice();
    analysisTokenRef.current += 1;
    lastSignatureRef.current = '';
    lastBoardStateKeyRef.current = '';
    lastBoardGeoKeyRef.current = '';
    lastNotifiedMoveKeyRef.current = '';
    pendingStableFenRef.current = '';
    pendingStableCountRef.current = 0;
    brawlAnalysisEngine.cancelCurrent();
    setAnalyzing(false);
    setJustConfirmed(false);
  }, [clearMiniNotice]);

  const teardownAllResources = useCallback(() => {
    clearTimersAndEngine();
    screenCaptureModule.stopScreenCapture();
    brawlAnalysisEngine.clearCache();
    brawlAnalysisEngine.terminate();
    getLiveNexusBoard()?.stopAutoPlay();
    setDetectedBoard(null);
    setSuggestion(null);
    setEngineUnavailable(false);
    setUnavailableReason(null);
    setPhase('idle');
    setStatusMessage(null);
    resetBrawlLiveSnapshot();
  }, [clearTimersAndEngine]);

  useEffect(() => {
    return () => {
      if (deactivateTimerRef.current !== null) {
        window.clearTimeout(deactivateTimerRef.current);
        deactivateTimerRef.current = null;
      }
      teardownAllResources();
    };
  }, [teardownAllResources]);

  const detectCurrentBoard = useCallback((): {
    board: DetectedBoardInfo | null;
    uncertain: boolean;
    notFoundReason: string | null;
  } => {
    // 1. Active screen-capture stream if user granted OS permission
    if (screenCaptureModule.isActive()) {
      const sample = screenCaptureModule.captureFrame(920);
      if (sample) {
        const vision = detectBoardFromCanvasFrame(
          sample.canvas,
          window.innerWidth,
          window.innerHeight
        );
        if (vision.found && !vision.uncertain && vision.fen && vision.confidence >= MIN_BOARD_CONFIDENCE) {
          const placement = vision.fen.split(/\s+/)[0] || vision.fen;
          const isHighConfidence = vision.confidence >= 88;
          if (!isHighConfidence) {
            if (pendingStableFenRef.current === placement) {
              pendingStableCountRef.current += 1;
            } else {
              pendingStableFenRef.current = placement;
              pendingStableCountRef.current = 1;
            }
            if (pendingStableCountRef.current < 2) {
              return {
                board: null,
                uncertain: true,
                notFoundReason: 'Board detected — verifying pieces across frames...',
              };
            }
          } else {
            pendingStableFenRef.current = placement;
            pendingStableCountRef.current = 2;
          }
          return {
            board: {
              id: 'screen-capture-board',
              label: 'Captured Board',
              platform: 'universal_screen',
              source: 'screen_capture',
              context: 'analysis',
              fen: vision.fen,
              orientation: vision.orientation,
              turn: settingsRef.current.whichPlay,
              legalMovesCount: vision.legalMovesCount,
              confidence: vision.confidence,
              clockRemainingSec: null,
              isLivePvpLocked: false,
              fairPlayReason: null,
              rect: vision.rect,
            },
            uncertain: false,
            notFoundReason: null,
          };
        }
        pendingStableFenRef.current = '';
        pendingStableCountRef.current = 0;
        return {
          board: null,
          uncertain: Boolean(vision.uncertain || (vision.found && vision.confidence < MIN_BOARD_CONFIDENCE)),
          notFoundReason:
            vision.reason ||
            'Some pieces are uncertain — recalibrating. Keep the full 8×8 board clearly visible.',
        };
      }
    }

    // 2. Automatic DOM chessboard detection (NEXORA, Chess.com, Lichess, embedded boards)
    const boards = scanDomBoards();
    const primary = boards[0] || null;
    if (!primary) {
      return {
        board: null,
        uncertain: false,
        notFoundReason:
          'No chessboard detected on this screen. Open a chessboard or allow screen capture to scan another window.',
      };
    }
    return { board: primary, uncertain: false, notFoundReason: null };
  }, []);

  const runAnalysisIfNeeded = useCallback(
    async (board: DetectedBoardInfo | null, force = false) => {
      const cfg = settingsRef.current;
      if (!cfg.active || !cfg.scanningEnabled || board?.isLivePvpLocked || board?.context === 'pvp_live') {
        return;
      }

      const effectiveFen = resolveEffectiveFen(board, cfg.whichPlay);
      if (!effectiveFen || (board && board.confidence < MIN_BOARD_CONFIDENCE)) {
        analysisTokenRef.current += 1;
        lastSignatureRef.current = '';
        brawlAnalysisEngine.cancelCurrent();
        setAnalyzing(false);
        setSuggestion(null);
        return;
      }

      const budgetMs = clampResponseTimeMs(cfg.responseDelayMs);
      const signature = `${effectiveFen}|${cfg.whichPlay}|${cfg.selectedBotId}|${budgetMs}`;
      if (!force && signature === lastSignatureRef.current) {
        return;
      }

      lastSignatureRef.current = signature;
      const myToken = ++analysisTokenRef.current;
      const bot = getBotById(cfg.selectedBotId) || getBotById('bot_strategist_1800')!;

      // Never leave a stale recommendation visible after board or bot changes
      setSuggestion((prev) => (prev && prev.fen === effectiveFen && prev.botId === bot.id ? prev : null));
      setEngineUnavailable(false);
      setUnavailableReason(null);
      setAnalyzing(true);
      try {
        const res = await brawlAnalysisEngine.suggestMove({
          fen: effectiveFen,
          botId: bot.id,
          brawlActive: true,
          boardContext: board?.context || 'analysis',
          personality: mapBotStyleToPersonality(bot.style),
          timeControlClass: cfg.timeControlClass,
          requestedBudgetMs: budgetMs,
          remainingClockSec: board?.clockRemainingSec ?? null,
          onProvisional: (prov) => {
            if (
              analysisTokenRef.current === myToken &&
              settingsRef.current.active &&
              settingsRef.current.scanningEnabled
            ) {
              setSuggestion(prov);
            }
          },
        });
        if (
          analysisTokenRef.current === myToken &&
          settingsRef.current.active &&
          settingsRef.current.scanningEnabled
        ) {
          if (res) {
            setSuggestion(res);
            setEngineUnavailable(false);
            setUnavailableReason(null);
            pushLastAnalysisToNative(res);
            maybeShowMiniNotice(res);
          } else {
            setSuggestion(null);
            setEngineUnavailable(true);
            setUnavailableReason('Chess engine unavailable. Retry when ready.');
          }
        }
      } catch {
        if (
          analysisTokenRef.current === myToken &&
          settingsRef.current.active &&
          settingsRef.current.scanningEnabled
        ) {
          setSuggestion(null);
          setEngineUnavailable(true);
          setUnavailableReason('Chess engine unavailable. Retry when ready.');
        }
      } finally {
        if (analysisTokenRef.current === myToken) {
          setAnalyzing(false);
        }
      }
    },
    [maybeShowMiniNotice]
  );

  const performScanTick = useCallback(
    (allowConfirmFlash = false) => {
      const cfg = settingsRef.current;
      if (!cfg.active || !cfg.scanningEnabled) return;

      const { board, uncertain, notFoundReason } = detectCurrentBoard();
      if (!board) {
        const nextEmptyPhase: BrawlScanPhase = uncertain ? 'uncertain' : 'not_found';
        if (phaseRef.current !== nextEmptyPhase || detectedBoardRef.current !== null) {
          analysisTokenRef.current += 1;
          lastSignatureRef.current = '';
          lastBoardStateKeyRef.current = '';
          lastBoardGeoKeyRef.current = '';
          brawlAnalysisEngine.cancelCurrent();
          setDetectedBoard(null);
          setSuggestion(null);
          setAnalyzing(false);
          setStatusMessage(notFoundReason);
          setPhase(nextEmptyPhase);
        }
        return;
      }

      const nextStateKey = buildBoardStateKey(board);
      const nextGeoKey = buildBoardGeometryKey(board);
      const nextPhase: BrawlScanPhase = board.isLivePvpLocked ? 'locked_pvp' : 'ready';
      const stateUnchanged =
        nextStateKey === lastBoardStateKeyRef.current && phaseRef.current === nextPhase;
      const geoChanged = nextGeoKey !== lastBoardGeoKeyRef.current;

      if (!stateUnchanged || geoChanged) {
        lastBoardStateKeyRef.current = nextStateKey;
        lastBoardGeoKeyRef.current = nextGeoKey;
        setDetectedBoard(board);
      }

      if (board.isLivePvpLocked) {
        if (!stateUnchanged) {
          analysisTokenRef.current += 1;
          lastSignatureRef.current = '';
          brawlAnalysisEngine.cancelCurrent();
          setSuggestion(null);
          setAnalyzing(false);
          setStatusMessage(board.fairPlayReason);
          setPhase('locked_pvp');
        }
        return;
      }

      if (!stateUnchanged) {
        setStatusMessage(null);
        const wasReady = phaseRef.current === 'ready';
        setPhase('ready');
        if (allowConfirmFlash || !wasReady) {
          setJustConfirmed(true);
          if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
          confirmTimerRef.current = window.setTimeout(() => {
            setJustConfirmed(false);
          }, 500);
        }
      }

      void runAnalysisIfNeeded(board);
    },
    [detectCurrentBoard, runAnalysisIfNeeded]
  );

  const startVisualScan = useCallback(() => {
    captureRevokedRef.current = false;
    clearTimersAndEngine();
    setSuggestion(null);
    setStatusMessage(null);
    setPhase('scanning');

    const { board } = detectCurrentBoard();
    if (board) {
      setDetectedBoard(board);
    }

    scanTimerRef.current = window.setTimeout(() => {
      scanTimerRef.current = null;
      performScanTick(true);
    }, 420);
  }, [clearTimersAndEngine, detectCurrentBoard, performScanTick]);

  // Manage active lifecycle, continuous observers & unified scan loop (persists when minimized)
  useEffect(() => {
    if (!effectiveActive) {
      prevActiveRef.current = false;
      prevScanningRef.current = false;
      setShowDisableConfirm(false);
      setShowCapturePermission(false);
      if (deactivateTimerRef.current !== null) {
        window.clearTimeout(deactivateTimerRef.current);
        deactivateTimerRef.current = null;
      }
      setDeactivating(false);
      teardownAllResources();
      return;
    }

    const becameActive = !prevActiveRef.current;
    const becameScanning = !prevScanningRef.current && settings.scanningEnabled;
    prevActiveRef.current = true;
    prevScanningRef.current = settings.scanningEnabled;

    if (!settings.scanningEnabled) {
      clearTimersAndEngine();
      setDetectedBoard(null);
      setSuggestion(null);
      if (!captureRevokedRef.current) {
        setStatusMessage(null);
        setPhase('idle');
      }
      return;
    }

    if (becameActive || becameScanning) {
      startVisualScan();
    }

    const stopDom = observeDomBoards(() => {
      if (phaseRef.current !== 'scanning' && settingsRef.current.scanningEnabled) {
        performScanTick(false);
      }
    });

    const stopEnded = screenCaptureModule.subscribeEnded(() => {
      captureRevokedRef.current = true;
      analysisTokenRef.current += 1;
      lastSignatureRef.current = '';
      lastBoardStateKeyRef.current = '';
      lastBoardGeoKeyRef.current = '';
      brawlAnalysisEngine.cancelCurrent();
      setDetectedBoard(null);
      setSuggestion(null);
      setAnalyzing(false);
      setStatusMessage('Screen capture permission ended. Tap Scan to resume.');
      setPhase('not_found');
      updateBrawlSettings({ scanningEnabled: false });
    });

    const pollMs = screenCaptureModule.isActive() ? 220 : BRAWL_SCAN_POLL_MS;
    loopTimerRef.current = window.setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden' &&
        !screenCaptureModule.isActive()
      ) {
        return;
      }
      if (phaseRef.current !== 'scanning' && settingsRef.current.scanningEnabled) {
        performScanTick(false);
      }
    }, pollMs);

    const onVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      setIsPageVisible(visible);
      if (!visible) {
        // Immediately drop stale board/overlay state when switching away from app/tab
        if (detectedBoardRef.current?.source === 'screen_capture') {
          analysisTokenRef.current += 1;
          lastSignatureRef.current = '';
          lastBoardStateKeyRef.current = '';
          lastBoardGeoKeyRef.current = '';
          brawlAnalysisEngine.cancelCurrent();
          setDetectedBoard(null);
          setSuggestion(null);
          setAnalyzing(false);
        }
        return;
      }
      // Freshly re-recognize board and recalculate coordinates upon return
      lastBoardGeoKeyRef.current = '';
      if (phaseRef.current !== 'scanning' && settingsRef.current.scanningEnabled) {
        performScanTick(false);
      }
    };

    const onOrientationChange = () => {
      // Clear stale geometry and re-recognize immediately at the new orientation
      lastBoardGeoKeyRef.current = '';
      if (detectedBoardRef.current?.source === 'screen_capture') {
        setDetectedBoard(null);
        setSuggestion(null);
      }
      window.requestAnimationFrame(() => {
        if (phaseRef.current !== 'scanning' && settingsRef.current.scanningEnabled) {
          performScanTick(false);
        }
      });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('orientationchange', onOrientationChange, { passive: true });

    return () => {
      stopDom();
      stopEnded();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('orientationchange', onOrientationChange);
      if (loopTimerRef.current !== null) {
        window.clearInterval(loopTimerRef.current);
        loopTimerRef.current = null;
      }
    };
  }, [
    effectiveActive,
    settings.scanningEnabled,
    startVisualScan,
    performScanTick,
    clearTimersAndEngine,
    teardownAllResources,
  ]);

  // Minimize panel when clicking outside (preserves engine + active scan)
  useEffect(() => {
    if (!effectiveActive || !settings.panelOpen || deactivating || showDisableConfirm || showCapturePermission) {
      return;
    }

    const onOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-brawl-panel="true"]')) return;
      if (target.closest('[data-brawl-floating-btn="true"]')) return;
      if (target.closest('[data-brawl-modal="true"]')) return;
      updateBrawlSettings({ panelOpen: false });
    };

    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', onOutsidePointerDown, true);
    };
  }, [effectiveActive, settings.panelOpen, deactivating, showDisableConfirm, showCapturePermission]);

  // Re-analyze immediately when Which Piece?, Bot, or Response Time changes
  useEffect(() => {
    if (!effectiveActive || !settings.scanningEnabled || phase !== 'ready') return;
    void runAnalysisIfNeeded(detectedBoardRef.current, true);
  }, [
    effectiveActive,
    settings.scanningEnabled,
    settings.whichPlay,
    settings.selectedBotId,
    settings.responseDelayMs,
    phase,
    runAnalysisIfNeeded,
  ]);

  // Floating logo tap: toggle menu without terminating engine or scan session
  const handleTogglePanel = useCallback(() => {
    if (deactivating || showDisableConfirm) return;
    const cur = settingsRef.current;
    updateBrawlSettings({ panelOpen: !cur.panelOpen });
  }, [deactivating, showDisableConfirm]);

  const handleRequestScan = useCallback(() => {
    captureRevokedRef.current = false;
    const domBoards = scanDomBoards();
    if (domBoards.length > 0 || screenCaptureModule.isActive()) {
      const wasScanning = settingsRef.current.scanningEnabled;
      updateBrawlSettings({ active: true, scanningEnabled: true });
      if (wasScanning) {
        startVisualScan();
      }
      return;
    }
    if (screenCaptureModule.isSupported()) {
      if (!settingsRef.current.active) {
        updateBrawlSettings({ active: true, panelOpen: true });
      }
      setShowCapturePermission(true);
      return;
    }
    updateBrawlSettings({ active: true, scanningEnabled: true });
    setStatusMessage(
      'No chessboard detected on this screen. Open a NEXORA chess board (Chess Void or Custom Lab) and tap Scan.'
    );
    setPhase('not_found');
  }, [startVisualScan]);

  const handleConfirmScreenCapture = useCallback(async () => {
    setShowCapturePermission(false);
    try {
      const granted = await screenCaptureModule.requestScreenCapture();
      if (granted) {
        captureRevokedRef.current = false;
        updateBrawlSettings({ scanningEnabled: true });
        if (settingsRef.current.scanningEnabled) {
          startVisualScan();
        }
      } else {
        setStatusMessage('Screen capture permission was not granted.');
        setPhase('not_found');
      }
    } catch {
      setStatusMessage('Screen capture permission was declined. Tap Scan to try again.');
      setPhase('not_found');
    }
  }, [startVisualScan]);

  const handleStopScanning = useCallback(() => {
    captureRevokedRef.current = false;
    screenCaptureModule.stopScreenCapture();
    updateBrawlSettings({ scanningEnabled: false });
  }, []);

  // 3-second hold gesture opens minimal confirmation modal (never disables immediately)
  const handleRequestDisable = useCallback(() => {
    if (deactivating) return;
    setShowDisableConfirm(true);
  }, [deactivating]);

  // Confirm disable: stop floating BRAWL cleanly while preserving all user settings
  const handleConfirmDisable = useCallback(() => {
    setShowDisableConfirm(false);
    if (deactivateTimerRef.current !== null) return;
    teardownAllResources();
    updateBrawlSettings({ panelOpen: false, scanningEnabled: false });
    setDeactivating(true);

    deactivateTimerRef.current = window.setTimeout(() => {
      deactivateTimerRef.current = null;
      setDeactivating(false);
      updateBrawlSettings({ active: false, panelOpen: false, scanningEnabled: false });
    }, DEACTIVATE_ANIMATION_MS);
  }, [teardownAllResources]);

  const handleCancelDisable = useCallback(() => {
    setShowDisableConfirm(false);
  }, []);

  const handleChangeWhichPlay = useCallback((side: BrawlWhichPlay) => {
    updateBrawlSettings({ whichPlay: side });
  }, []);

  const handleSwitchEngine = useCallback((bot: ChessBotProfile) => {
    updateBrawlSettings({
      selectedBotId: bot.id,
      personality: mapBotStyleToPersonality(bot.style),
    });
  }, []);

  const handleChangeResponseDelay = useCallback((ms: number) => {
    updateBrawlSettings({ responseDelayMs: clampResponseTimeMs(ms) });
  }, []);

  const handleToggleMasterActive = useCallback((nextActive: boolean) => {
    if (!nextActive) {
      handleRequestDisable();
      return;
    }
    setBrawlMasterActive(true, { openPanel: true, autoScan: true });
  }, [handleRequestDisable]);

  // Publish single unified live state to internal BRAWL Control Hub and below-board purple box
  useEffect(() => {
    publishBrawlLiveSnapshot({
      phase,
      detectedBoard,
      statusMessage,
      suggestion,
      analyzing,
      justConfirmed,
      engineUnavailable,
      unavailableReason,
    });
  }, [phase, detectedBoard, statusMessage, suggestion, analyzing, justConfirmed, engineUnavailable, unavailableReason]);

  // Register unified scan/stop actions so main BRAWL hub triggers this exact controller
  useEffect(() => {
    registerBrawlLiveActions({
      requestScan: handleRequestScan,
      stopScanning: handleStopScanning,
    });
    return () => {
      registerBrawlLiveActions(null);
    };
  }, [handleRequestScan, handleStopScanning]);

  if (!effectiveActive) return null;

  const lifecycleState = resolveBrawlLifecycleState({
    active: settings.active,
    panelOpen: settings.panelOpen,
    scanningEnabled: settings.scanningEnabled,
    phase,
    analyzing,
  });

  const liveBoardElement =
    detectedBoard && detectedBoard.source !== 'screen_capture'
      ? getDetectedBoardElement(detectedBoard.id)
      : null;

  return (
    <>
      {/* Minimal Scanner Lock Border + External Board Universal 3-State Purple Highlight */}
      <FloatingDetectedBoardOverlay
        boardElement={liveBoardElement}
        rect={detectedBoard?.rect || null}
        phase={phase}
        justConfirmed={justConfirmed}
        config={settings.overlay}
        authorized={!deactivating && settings.scanningEnabled && isPageVisible}
        boardFen={detectedBoard?.fen || null}
        orientation={detectedBoard?.orientation || 'w'}
        suggestion={suggestion}
        showMoveHighlight={Boolean(detectedBoard && detectedBoard.source !== 'nexus_dom')}
      />

      {/* Minimal Obsidian & Purple Floating BRAWL Orb */}
      {showFloatingShell && (
        <BrawlFloatingButton
          settings={settings}
          phase={phase}
          lifecycleState={lifecycleState}
          analyzing={analyzing}
          deactivating={deactivating}
          miniNotice={miniNotice}
          onActivateAndScan={handleTogglePanel}
          onLongPressDeactivate={handleRequestDisable}
        />
      )}

      {/* Unified 4-Box Obsidian Glass Control Panel */}
      {showFloatingShell && settings.panelOpen && !deactivating && (
        <BrawlCompactPanel
          settings={settings}
          phase={phase}
          lifecycleState={lifecycleState}
          detectedBoard={detectedBoard}
          statusMessage={statusMessage}
          suggestion={suggestion}
          analyzing={analyzing}
          engineUnavailable={engineUnavailable}
          unavailableReason={unavailableReason}
          onScan={handleRequestScan}
          onStop={handleStopScanning}
          onChangeWhichPlay={handleChangeWhichPlay}
          onSwitchEngine={handleSwitchEngine}
          onChangeResponseDelay={handleChangeResponseDelay}
          onToggleMasterActive={handleToggleMasterActive}
          onMinimize={() => updateBrawlSettings({ panelOpen: false })}
        />
      )}

      {/* 3-Second Long-Press Disable Confirmation Modal (Strict 2-Option Design) */}
      {showDisableConfirm && (
        <div
          data-brawl-modal="true"
          data-brawl-internal="true"
          role="dialog"
          aria-modal="true"
          aria-labelledby="brawl-disable-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-[300px] rounded-2xl border border-purple-400/35 bg-[#07060F]/98 p-5 text-center shadow-[0_24px_64px_-12px_rgba(88,28,135,0.85)]">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-purple-400/40 bg-purple-500/15 text-purple-200">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <h2
              id="brawl-disable-title"
              className="font-display text-sm font-bold tracking-wide text-white"
            >
              Disable Floating BRAWL?
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              All settings, bot selection, and internal BRAWL are preserved. You can re-enable it anytime in NEXORA.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleConfirmDisable}
                className="min-h-[42px] w-full rounded-xl border border-rose-400/50 bg-rose-500/20 px-4 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30"
              >
                Disable Floating BRAWL
              </button>
              <button
                type="button"
                onClick={handleCancelDisable}
                className="min-h-[40px] w-full rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Screen Capture Permission Explanation Modal */}
      {showCapturePermission && (
        <div
          data-brawl-modal="true"
          data-brawl-internal="true"
          role="dialog"
          aria-modal="true"
          aria-labelledby="brawl-capture-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-[320px] rounded-2xl border border-purple-400/35 bg-[#07060F]/98 p-5 text-center shadow-[0_24px_64px_-12px_rgba(88,28,135,0.85)]">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-purple-400/40 bg-purple-500/15 text-purple-200">
              <MonitorUp className="h-5 w-5" />
            </div>
            <h2
              id="brawl-capture-title"
              className="font-display text-sm font-bold tracking-wide text-white"
            >
              Screen Capture Needed
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              No chessboard was detected inside this tab. Allow screen capture so BRAWL can locate a chessboard in another window and track piece moves continuously. Frames stay on your device.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void handleConfirmScreenCapture()}
                className="min-h-[42px] w-full rounded-xl border border-purple-400/65 bg-gradient-to-r from-violet-600 to-purple-600 px-4 text-xs font-semibold text-white transition-colors hover:from-violet-500 hover:to-purple-500"
              >
                Allow Screen Capture
              </button>
              <button
                type="button"
                onClick={() => setShowCapturePermission(false)}
                className="min-h-[40px] w-full rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
