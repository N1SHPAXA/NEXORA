import { useCallback, useEffect, useRef, useState } from 'react';
import { getBotById } from '../../data/chessBots';
import { mapBotStyleToPersonality } from '../../../shared/chessBotCatalog';
import { fenToState, generateLegalMoves } from '../../../shared/chessRules';
import { brawlAnalysisEngine } from '../../engine/brawlAnalysisEngine';
import {
  detectBoardFromCanvasFrame,
  getDetectedBoardElement,
} from '../../engine/universalBoardVision';
import { getLiveNexusBoard } from '../../services/brawlBoardAutomation';
import { observeDomBoards, scanDomBoards } from '../../services/brawlBoardDetector';
import { initBrawlExtensionBridge } from '../../services/brawlExtensionBridge';
import {
  pushLastAnalysisToNative,
  updateBrawlSettings,
  useBrawlSettings,
} from '../../services/brawlPreferences';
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

function resolveEffectiveFen(board: DetectedBoardInfo | null, whichPlay: BrawlWhichPlay): string | null {
  if (!board || !board.fen || board.isLivePvpLocked) return null;
  if (board.source === 'nexus_dom') {
    if (board.turn !== whichPlay) return null;
    const st = fenToState(board.fen);
    if (!st || generateLegalMoves(st).length === 0) return null;
    return board.fen;
  }

  // External DOM boards (without authoritative FEN turn) & screen-capture frames honor WHICH PLAY? directly
  const parts = board.fen.trim().split(/\s+/);
  if (parts.length < 4) return null;
  parts[1] = whichPlay;
  const forcedFen = parts.join(' ');
  const st = fenToState(forcedFen);
  if (!st || generateLegalMoves(st).length === 0) return null;
  return forcedFen;
}

function buildBoardStateKey(board: DetectedBoardInfo): string {
  return `${board.id}|${board.fen}|${board.orientation}|${board.turn}|${board.isLivePvpLocked}|${board.legalMovesCount}`;
}

interface BrawlAssistantHostProps {
  onChallengeBot?: (bot: ChessBotProfile, color: 'w' | 'b') => void;
  onLaunchSideMatch?: (side: BrawlSideSelection, bot: ChessBotProfile) => void;
}

const DEACTIVATE_ANIMATION_MS = 420;
const MINI_NOTICE_DURATION_MS = 2500;

export function BrawlAssistantHost(_props: BrawlAssistantHostProps = {}) {
  const settings = useBrawlSettings();
  const [phase, setPhase] = useState<BrawlScanPhase>('idle');
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [detectedBoard, setDetectedBoard] = useState<DetectedBoardInfo | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<BrawlSuggestion | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [miniNotice, setMiniNotice] = useState<BrawlMiniNotice | null>(null);

  const scanTimerRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const loopTimerRef = useRef<number | null>(null);
  const deactivateTimerRef = useRef<number | null>(null);
  const miniNoticeTimerRef = useRef<number | null>(null);

  const lastSignatureRef = useRef<string>('');
  const lastBoardStateKeyRef = useRef<string>('');
  const lastNotifiedMoveKeyRef = useRef<string>('');
  const analysisTokenRef = useRef(0);
  const prevActiveRef = useRef(false);
  const prevScanningRef = useRef(false);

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

  const maybeShowMiniNotice = useCallback(
    (nextSuggestion: BrawlSuggestion | null) => {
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
    },
    []
  );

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
    lastNotifiedMoveKeyRef.current = '';
    brawlAnalysisEngine.cancelCurrent();
    setAnalyzing(false);
    setJustConfirmed(false);
  }, [clearMiniNotice]);

  const teardownAllResources = useCallback(() => {
    clearTimersAndEngine();
    screenCaptureModule.stopScreenCapture();
    brawlAnalysisEngine.terminate();
    getLiveNexusBoard()?.stopAutoPlay();
    setDetectedBoard(null);
    setSuggestion(null);
    setPhase('idle');
    setStatusMessage(null);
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
    notFoundReason: string | null;
  } => {
    // 1. Active screen-capture stream if granted
    if (screenCaptureModule.isActive()) {
      const sample = screenCaptureModule.captureFrame(880);
      if (sample) {
        const vision = detectBoardFromCanvasFrame(
          sample.canvas,
          window.innerWidth,
          window.innerHeight
        );
        if (vision.found && !vision.uncertain && vision.fen) {
          return {
            board: {
              id: 'screen-capture-board',
              label: 'Captured App Board',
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
            notFoundReason: null,
          };
        }
        return {
          board: null,
          notFoundReason:
            vision.reason || 'Ensure the chessboard is unobstructed in the captured window.',
        };
      }
    }

    // 2. Automatic DOM chessboard detection (NEXUS, Chess.com, Lichess, embedded chessboards)
    const boards = scanDomBoards();
    const primary = boards[0] || null;
    if (!primary) {
      return {
        board: null,
        notFoundReason:
          'No supported chessboard detected on this page. Open a NEXUS or supported web board (or enable the BRAWL extension on external chess sites).',
      };
    }
    return { board: primary, notFoundReason: null };
  }, []);

  const runAnalysisIfNeeded = useCallback(
    async (board: DetectedBoardInfo | null, force = false) => {
      const cfg = settingsRef.current;
      if (!cfg.active || !cfg.scanningEnabled) return;

      const effectiveFen = resolveEffectiveFen(board, cfg.whichPlay);
      if (!effectiveFen) {
        analysisTokenRef.current += 1;
        lastSignatureRef.current = '';
        brawlAnalysisEngine.cancelCurrent();
        setAnalyzing(false);
        setSuggestion(null);
        return;
      }

      const signature = `${effectiveFen}|${cfg.whichPlay}|${cfg.selectedBotId}`;
      if (!force && signature === lastSignatureRef.current) {
        return;
      }

      lastSignatureRef.current = signature;
      const myToken = ++analysisTokenRef.current;
      const bot = getBotById(cfg.selectedBotId) || getBotById('bot_strategist_1800')!;
      const thinkBudget = Math.max(
        450,
        Math.min(2500, cfg.timeLoopMs > 400 ? cfg.timeLoopMs - 100 : 450)
      );
      const targetDelayMs = Math.max(250, Math.min(3000, cfg.responseDelayMs ?? 1000));
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

      setAnalyzing(true);
      try {
        const res = await brawlAnalysisEngine.suggestMove({
          fen: effectiveFen,
          botId: bot.id,
          personality: mapBotStyleToPersonality(bot.style),
          timeControlClass: cfg.timeControlClass,
          requestedBudgetMs: thinkBudget,
          remainingClockSec: board?.clockRemainingSec ?? null,
          onProvisional: (prov) => {
            if (analysisTokenRef.current === myToken && targetDelayMs <= 300) {
              setSuggestion(prov);
            }
          },
        });
        if (analysisTokenRef.current === myToken && res) {
          const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
          const waitMs = Math.max(0, targetDelayMs - elapsed);
          if (waitMs > 0) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, waitMs);
            });
          }
          if (analysisTokenRef.current === myToken) {
            setSuggestion(res);
            pushLastAnalysisToNative(res);
            maybeShowMiniNotice(res);
          }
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

      const { board, notFoundReason } = detectCurrentBoard();
      if (!board) {
        if (phaseRef.current !== 'not_found' || detectedBoardRef.current !== null) {
          analysisTokenRef.current += 1;
          lastSignatureRef.current = '';
          lastBoardStateKeyRef.current = '';
          brawlAnalysisEngine.cancelCurrent();
          setDetectedBoard(null);
          setSuggestion(null);
          setAnalyzing(false);
          setStatusMessage(notFoundReason);
          setPhase('not_found');
        }
        return;
      }

      const nextStateKey = buildBoardStateKey(board);
      const nextPhase: BrawlScanPhase = board.isLivePvpLocked ? 'locked_pvp' : 'ready';
      const unchanged =
        nextStateKey === lastBoardStateKeyRef.current && phaseRef.current === nextPhase;

      if (!unchanged) {
        lastBoardStateKeyRef.current = nextStateKey;
        setDetectedBoard(board);
      }

      if (board.isLivePvpLocked) {
        if (!unchanged) {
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

      if (!unchanged) {
        setStatusMessage(null);
        const wasReady = phaseRef.current === 'ready';
        setPhase('ready');
        if (allowConfirmFlash || !wasReady) {
          setJustConfirmed(true);
          if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
          confirmTimerRef.current = window.setTimeout(() => {
            setJustConfirmed(false);
          }, 520);
        }
      }

      void runAnalysisIfNeeded(board);
    },
    [detectCurrentBoard, runAnalysisIfNeeded]
  );

  const startVisualScan = useCallback(() => {
    clearTimersAndEngine();
    setSuggestion(null);
    setStatusMessage(null);
    setPhase('scanning');

    // Sync any immediately visible board geometry so the scanner beam sweeps directly over the board if present
    const { board } = detectCurrentBoard();
    setDetectedBoard(board);

    scanTimerRef.current = window.setTimeout(() => {
      scanTimerRef.current = null;
      performScanTick(true);
    }, 560);
  }, [clearTimersAndEngine, detectCurrentBoard, performScanTick]);

  // Manage active lifecycle, continuous auto-scan observers & TIME LOOP (persists when MINIMIZED)
  useEffect(() => {
    if (!settings.active) {
      prevActiveRef.current = false;
      prevScanningRef.current = false;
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
      setStatusMessage(null);
      setPhase('idle');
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
      if (settingsRef.current.scanningEnabled) {
        performScanTick(false);
      }
    });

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
    }, settings.timeLoopMs);

    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        phaseRef.current !== 'scanning' &&
        settingsRef.current.scanningEnabled
      ) {
        performScanTick(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      stopDom();
      stopEnded();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (loopTimerRef.current !== null) {
        window.clearInterval(loopTimerRef.current);
        loopTimerRef.current = null;
      }
    };
  }, [
    settings.active,
    settings.scanningEnabled,
    settings.timeLoopMs,
    startVisualScan,
    performScanTick,
    clearTimersAndEngine,
    teardownAllResources,
  ]);

  // Automatic minimization when clicking outside the expanded BRAWL panel (preserves ACTIVE + AUTO-SCAN)
  useEffect(() => {
    if (!settings.active || !settings.panelOpen || deactivating) return;

    const onOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-brawl-panel="true"]')) return;
      if (target.closest('[data-brawl-floating-btn="true"]')) return;
      updateBrawlSettings({ panelOpen: false });
    };

    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', onOutsidePointerDown, true);
    };
  }, [settings.active, settings.panelOpen, deactivating]);

  // Re-analyze preserved position immediately when WHICH PLAY? or SWITCH bot changes mid-game
  useEffect(() => {
    if (!settings.active || !settings.scanningEnabled || phase !== 'ready') return;
    void runAnalysisIfNeeded(detectedBoardRef.current, true);
  }, [
    settings.active,
    settings.scanningEnabled,
    settings.whichPlay,
    settings.selectedBotId,
    phase,
    runAnalysisIfNeeded,
  ]);

  // Floating logo click: reopen preserving active scan/analysis if minimized, start scan if paused, or minimize if open
  const handleActivateAndScan = useCallback(() => {
    if (deactivating) return;
    const cur = settingsRef.current;
    if (!cur.panelOpen) {
      if (cur.scanningEnabled) {
        updateBrawlSettings({ panelOpen: true });
      } else {
        updateBrawlSettings({ panelOpen: true, scanningEnabled: true });
      }
    } else if (!cur.scanningEnabled) {
      updateBrawlSettings({ scanningEnabled: true });
    } else {
      updateBrawlSettings({ panelOpen: false });
    }
  }, [deactivating]);

  const handleStopScanning = useCallback(() => {
    updateBrawlSettings({ scanningEnabled: false });
  }, []);

  // 5-second hold deactivation gesture: stop background workers immediately, show confirmation, then disable
  const handleDeactivate = useCallback(() => {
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

  const handleChangeWhichPlay = useCallback((side: BrawlWhichPlay) => {
    updateBrawlSettings({ whichPlay: side });
  }, []);

  const handleSwitchEngine = useCallback((bot: ChessBotProfile) => {
    updateBrawlSettings({
      selectedBotId: bot.id,
      personality: mapBotStyleToPersonality(bot.style),
    });
  }, []);

  const handleChangeTimeLoop = useCallback((ms: number) => {
    updateBrawlSettings({ timeLoopMs: ms });
  }, []);

  const handleChangeResponseDelay = useCallback((ms: number) => {
    updateBrawlSettings({ responseDelayMs: ms });
  }, []);

  const handleWhichPiece = useCallback(() => {
    updateBrawlSettings({ highlightMode: 'which_piece' });
    if (detectedBoardRef.current && settingsRef.current.scanningEnabled) {
      void runAnalysisIfNeeded(detectedBoardRef.current, true);
    }
  }, [runAnalysisIfNeeded]);

  if (!settings.active) return null;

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

  const effectiveFenNow = resolveEffectiveFen(detectedBoard, settings.whichPlay);
  const overlayMove =
    !deactivating &&
    settings.scanningEnabled &&
    phase === 'ready' &&
    detectedBoard &&
    !detectedBoard.isLivePvpLocked &&
    effectiveFenNow &&
    suggestion &&
    suggestion.fen === effectiveFenNow
      ? suggestion.move
      : null;

  return (
    <>
      {/* Fixed-Coordinate 3-Layer Purple Move Visualization & Board Scanner */}
      <FloatingDetectedBoardOverlay
        boardElement={liveBoardElement}
        rect={detectedBoard?.rect || null}
        phase={phase}
        justConfirmed={justConfirmed}
        move={overlayMove}
        orientation={detectedBoard?.orientation || 'w'}
        config={settings.overlay}
        authorized={!deactivating && settings.scanningEnabled}
      />

      {/* Obsidian AI Floating BRAWL Emblem */}
      <BrawlFloatingButton
        settings={settings}
        phase={phase}
        lifecycleState={lifecycleState}
        analyzing={analyzing}
        deactivating={deactivating}
        miniNotice={miniNotice}
        onActivateAndScan={handleActivateAndScan}
        onLongPressDeactivate={handleDeactivate}
      />

      {/* 4-Control Obsidian Glass Panel */}
      {settings.panelOpen && !deactivating && (
        <BrawlCompactPanel
          settings={settings}
          phase={phase}
          lifecycleState={lifecycleState}
          detectedBoard={detectedBoard}
          statusMessage={statusMessage}
          suggestion={suggestion}
          analyzing={analyzing}
          onScan={() => updateBrawlSettings({ scanningEnabled: true })}
          onStop={handleStopScanning}
          onChangeWhichPlay={handleChangeWhichPlay}
          onSwitchEngine={handleSwitchEngine}
          onChangeTimeLoop={handleChangeTimeLoop}
          onChangeResponseDelay={handleChangeResponseDelay}
          onWhichPiece={handleWhichPiece}
        />
      )}
    </>
  );
}
