import { useCallback, useEffect, useRef, useState } from 'react';
import { CHESS_BOTS, INFINIT_ENTITY } from '../../data/chessBots';
import { brawlAnalysisEngine } from '../../engine/brawlAnalysisEngine';
import { detectBoardFromCanvasFrame } from '../../engine/universalBoardVision';
import { getLiveNexusBoard } from '../../services/brawlBoardAutomation';
import { observeDomBoards, scanDomBoards } from '../../services/brawlBoardDetector';
import { initBrawlExtensionBridge } from '../../services/brawlExtensionBridge';
import { updateBrawlSettings, useBrawlSettings } from '../../services/brawlPreferences';
import { revokeAllScreenPermissions } from '../../services/permissionManager';
import { screenCaptureModule } from '../../services/screenCaptureModule';
import type {
  BrawlHighlightMode,
  BrawlScanPhase,
  BrawlSideSelection,
  BrawlSuggestion,
  DetectedBoardInfo,
} from '../../types/brawl';
import type { ChessBotProfile } from '../../types/chess';
import { BrawlCompactPanel } from './BrawlCompactPanel';
import { BrawlFloatingButton } from './BrawlFloatingButton';
import { FloatingDetectedBoardOverlay } from './PurpleMoveOverlay';

const BOT_CYCLE: ChessBotProfile[] = [...CHESS_BOTS, INFINIT_ENTITY];

interface BrawlAssistantHostProps {
  onChallengeBot?: (bot: ChessBotProfile, color: 'w' | 'b') => void;
  onLaunchSideMatch?: (side: BrawlSideSelection, bot: ChessBotProfile) => void;
}

export function BrawlAssistantHost({
  onChallengeBot,
  onLaunchSideMatch,
}: BrawlAssistantHostProps = {}) {
  const settings = useBrawlSettings();
  const [phase, setPhase] = useState<BrawlScanPhase>('idle');
  const [detectedBoard, setDetectedBoard] = useState<DetectedBoardInfo | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [preferredBoardId, setPreferredBoardId] = useState<string | null>(null);
  const [confirmedBoardId, setConfirmedBoardId] = useState<string | null>(null);
  const [dismissedBoardId, setDismissedBoardId] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState(false);
  const [suggestion, setSuggestion] = useState<BrawlSuggestion | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisNonce, setAnalysisNonce] = useState(0);
  const [explicitAnalysisRequested, setExplicitAnalysisRequested] = useState(false);

  const debounceRef = useRef<number | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  useEffect(() => initBrawlExtensionBridge(), []);

  const teardownAllResources = useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    screenCaptureModule.stopScreenCapture();
    brawlAnalysisEngine.terminate();
    getLiveNexusBoard()?.stopAutoPlay();
    setDetectedBoard(null);
    setConfirmedBoardId(null);
    setDismissedBoardId(null);
    setSuggestion(null);
    setAnalyzing(false);
    setExplicitAnalysisRequested(false);
    setPickMode(false);
    setPhase('idle');
    setStatusMessage(null);
  }, []);

  useEffect(() => () => teardownAllResources(), [teardownAllResources]);

  const refreshBoards = useCallback(() => {
    if (!settings.active) return;
    if (!settings.permissions.screenReadingGranted) {
      setPhase('awaiting_permission');
      setDetectedBoard(null);
      return;
    }

    // 1. Check active browser Screen Capture stream (external tabs / Facebook / desktop apps)
    if (screenCaptureModule.isActive()) {
      const sample = screenCaptureModule.captureFrame(880);
      if (sample) {
        const vision = detectBoardFromCanvasFrame(
          sample.canvas,
          window.innerWidth,
          window.innerHeight
        );
        if (vision.found) {
          if (vision.uncertain || !vision.fen) {
            setDetectedBoard({
              id: 'screen-capture-board',
              label: 'Screen Capture Board',
              platform: 'universal_screen',
              source: 'screen_capture',
              context: 'analysis',
              fen: '',
              orientation: vision.orientation,
              turn: vision.turn,
              legalMovesCount: 0,
              confidence: vision.confidence,
              clockRemainingSec: null,
              isLivePvpLocked: false,
              fairPlayReason: null,
              rect: vision.rect,
            });
            setStatusMessage(vision.reason);
            setPhase('uncertain');
            return;
          }

          const boardInfo: DetectedBoardInfo = {
            id: 'screen-capture-board',
            label: 'Screen Capture Board',
            platform: 'universal_screen',
            source: 'screen_capture',
            context: 'analysis',
            fen: vision.fen,
            orientation: vision.orientation,
            turn: vision.turn,
            legalMovesCount: vision.legalMovesCount,
            confidence: vision.confidence,
            clockRemainingSec: null,
            isLivePvpLocked: false,
            fairPlayReason: null,
            rect: vision.rect,
          };
          setDetectedBoard(boardInfo);
          setStatusMessage(null);
          if (confirmedBoardId === boardInfo.id) {
            setPhase((p) => (p === 'scanning' ? p : 'ready'));
          } else if (dismissedBoardId !== boardInfo.id) {
            setPhase('discovered');
          }
          return;
        }
      }
    }

    // 2. Universal DOM board scan (Chess.com, Lichess, Facebook, NEXUS, embedded boards)
    if (!settings.autoDetectBoard) {
      setDetectedBoard(null);
      setPhase('idle');
      return;
    }

    const boards = scanDomBoards(preferredBoardId);
    const primary = boards[0] || null;
    setDetectedBoard(primary);

    if (!primary) {
      setStatusMessage(null);
      setPhase('idle');
      return;
    }

    if (primary.isLivePvpLocked) {
      setStatusMessage(primary.fairPlayReason);
      setPhase('locked_pvp');
      return;
    }

    setStatusMessage(null);
    if (confirmedBoardId === primary.id) {
      setPhase((p) => (p === 'scanning' ? p : 'ready'));
    } else if (dismissedBoardId !== primary.id) {
      setPhase('discovered');
    } else {
      setPhase('idle');
    }
  }, [
    settings.active,
    settings.permissions.screenReadingGranted,
    settings.autoDetectBoard,
    preferredBoardId,
    confirmedBoardId,
    dismissedBoardId,
  ]);

  // Attach DOM observers only while active & authorized; detach completely on INACTIVE
  useEffect(() => {
    if (!settings.active) {
      teardownAllResources();
      return;
    }

    refreshBoards();
    const stopDom = settings.permissions.screenReadingGranted
      ? observeDomBoards(refreshBoards)
      : () => {};

    const stopEnded = screenCaptureModule.subscribeEnded(() => {
      refreshBoards();
    });

    const captureInterval =
      settings.permissions.screenReadingGranted && settings.autoSync
        ? window.setInterval(() => {
            if (screenCaptureModule.isActive()) {
              refreshBoards();
            }
          }, 700)
        : null;

    return () => {
      stopDom();
      stopEnded();
      if (captureInterval !== null) window.clearInterval(captureInterval);
    };
  }, [
    settings.active,
    settings.permissions.screenReadingGranted,
    settings.autoSync,
    refreshBoards,
    teardownAllResources,
  ]);

  // Manual click-to-select board handler
  useEffect(() => {
    if (!settings.active || !pickMode) return;
    const handleClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement | null)?.closest(
        '[data-nexus-board="true"], wc-chess-board, chess-board, cg-board, [data-chess-board="true"], [data-fen]'
      ) as HTMLElement | null;
      if (!target || target.dataset.brawlInternal === 'true') return;
      e.preventDefault();
      e.stopPropagation();
      const id = target.dataset.boardId || `picked-${Date.now()}`;
      target.dataset.boardId = id;
      target.dataset.manualPick = 'true';
      setPreferredBoardId(id);
      setConfirmedBoardId(id);
      setDismissedBoardId(null);
      setPickMode(false);
      setPhase('scanning');
      if (scanTimerRef.current !== null) window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = window.setTimeout(() => {
        refreshBoards();
        setPhase('ready');
      }, 650);
    };
    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, [settings.active, pickMode, refreshBoards]);

  const startVisualScan = useCallback(
    (preserveExplicitRequest = false) => {
      if (!detectedBoard || detectedBoard.isLivePvpLocked) return;
      if (!preserveExplicitRequest) {
        setExplicitAnalysisRequested(false);
        setSuggestion(null);
      }
      setDismissedBoardId(null);
      setConfirmedBoardId(detectedBoard.id);
      setPhase('scanning');
      if (scanTimerRef.current !== null) window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = window.setTimeout(() => {
        refreshBoards();
        setPhase((cur) => (cur === 'uncertain' || cur === 'locked_pvp' ? cur : 'ready'));
        updateBrawlSettings({ panelOpen: true });
        setAnalysisNonce((n) => n + 1);
      }, 750);
    },
    [detectedBoard, refreshBoards]
  );

  useEffect(() => {
    setExplicitAnalysisRequested(false);
    setSuggestion(null);
  }, [detectedBoard?.fen]);

  // Progressive Ultra-Fast Chess Engine Analysis ONLY when explicitly requested by the user
  useEffect(() => {
    if (
      !settings.active ||
      !settings.permissions.screenReadingGranted ||
      !explicitAnalysisRequested ||
      settings.highlightMode === 'none'
    ) {
      setSuggestion(null);
      setAnalyzing(false);
      brawlAnalysisEngine.cancelCurrent();
      return;
    }

    if (
      phase !== 'ready' ||
      !detectedBoard ||
      detectedBoard.isLivePvpLocked ||
      !detectedBoard.fen ||
      detectedBoard.legalMovesCount === 0
    ) {
      if (phase !== 'scanning') {
        setSuggestion(null);
        setAnalyzing(false);
        brawlAnalysisEngine.cancelCurrent();
      }
      return;
    }

    let cancelled = false;
    setAnalyzing(true);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);

    debounceRef.current = window.setTimeout(async () => {
      try {
        const res = await brawlAnalysisEngine.suggestMove({
          fen: detectedBoard.fen,
          botId: settings.selectedBotId,
          personality: settings.personality,
          timeControlClass: settings.timeControlClass,
          requestedBudgetMs: settings.responseBudgetMs,
          remainingClockSec: detectedBoard.clockRemainingSec,
          eloOverride: settings.difficultyEloOverride,
          onProvisional: (prov) => {
            if (!cancelled) setSuggestion(prov);
          },
        });
        if (!cancelled && res) {
          setSuggestion(res);
        }
      } finally {
        if (!cancelled) setAnalyzing(false);
      }
    }, 65);

    return () => {
      cancelled = true;
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [
    settings.active,
    settings.permissions.screenReadingGranted,
    settings.highlightMode,
    settings.selectedBotId,
    settings.personality,
    settings.timeControlClass,
    settings.responseBudgetMs,
    settings.difficultyEloOverride,
    explicitAnalysisRequested,
    phase,
    detectedBoard?.fen,
    detectedBoard?.isLivePvpLocked,
    detectedBoard?.legalMovesCount,
    detectedBoard?.clockRemainingSec,
    analysisNonce,
  ]);

  const handleLongPressDeactivate = useCallback(() => {
    teardownAllResources();
    updateBrawlSettings({ active: false, panelOpen: false });
  }, [teardownAllResources]);

  const handleRevokeAll = useCallback(() => {
    teardownAllResources();
    revokeAllScreenPermissions();
    setPhase('awaiting_permission');
  }, [teardownAllResources]);

  const handleSwitchBotQuick = useCallback(() => {
    const idx = BOT_CYCLE.findIndex((b) => b.id === settings.selectedBotId);
    const nextBot = BOT_CYCLE[(idx + 1) % BOT_CYCLE.length] || BOT_CYCLE[0];
    updateBrawlSettings({ selectedBotId: nextBot.id });
    if (explicitAnalysisRequested) {
      setAnalysisNonce((n) => n + 1);
    }
  }, [settings.selectedBotId, explicitAnalysisRequested]);

  const handleSelectFeature = useCallback(
    (mode: BrawlHighlightMode) => {
      updateBrawlSettings({ highlightMode: mode });
      if (mode === 'none') {
        setExplicitAnalysisRequested(false);
        setSuggestion(null);
        return;
      }
      setExplicitAnalysisRequested(true);
      if (phase === 'discovered' && detectedBoard) {
        startVisualScan(true);
      } else {
        setAnalysisNonce((n) => n + 1);
      }
    },
    [phase, detectedBoard, startVisualScan]
  );

  // Completely unmount everything when BRAWL is INACTIVE
  if (!settings.active) return null;

  const overlayMove =
    explicitAnalysisRequested &&
    settings.highlightMode !== 'none' &&
    phase === 'ready' &&
    detectedBoard &&
    !detectedBoard.isLivePvpLocked &&
    suggestion &&
    suggestion.fen === detectedBoard.fen
      ? suggestion.move
      : null;

  return (
    <>
      {pickMode && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[60] rounded-xl border border-violet-400 bg-[#0A0D18]/95 px-4 py-2 text-xs font-semibold text-white shadow-xl">
          Click any chessboard on screen to scan —{' '}
          <button
            type="button"
            onClick={() => setPickMode(false)}
            className="underline text-violet-300 ml-1"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Non-blocking Transparent Purple Overlay directly on the real chessboard */}
      <FloatingDetectedBoardOverlay
        rect={detectedBoard?.rect || null}
        phase={phase}
        move={overlayMove}
        orientation={detectedBoard?.orientation || 'w'}
        config={settings.overlay}
        highlightMode={settings.highlightMode}
        authorized={
          settings.permissions.screenReadingGranted &&
          settings.permissions.overlayDisplayGranted
        }
      />

      {/* Draggable Floating NEXUS Button + 5-second Long Press Dismissal + Discovery Prompt */}
      <BrawlFloatingButton
        settings={settings}
        phase={phase}
        detectedBoard={detectedBoard}
        suggestion={suggestion}
        analyzing={analyzing}
        pickMode={pickMode}
        onConfirmScan={startVisualScan}
        onDismissDiscovery={() => {
          if (detectedBoard) setDismissedBoardId(detectedBoard.id);
          setPhase('idle');
        }}
        onTogglePickMode={() => setPickMode((p) => !p)}
        onDismissNotification={() => updateBrawlSettings({ showNotification: false })}
        onLongPressDeactivate={handleLongPressDeactivate}
      />

      {/* Compact Floating Assistant Controls (ZERO duplicate chessboard) */}
      {settings.panelOpen && (
        <BrawlCompactPanel
          settings={settings}
          phase={phase}
          detectedBoard={detectedBoard}
          statusMessage={statusMessage}
          suggestion={suggestion}
          analyzing={analyzing}
          pickMode={pickMode}
          onConfirmScan={startVisualScan}
          onRescanBoard={() => {
            if (detectedBoard) {
              startVisualScan();
            } else {
              refreshBoards();
            }
          }}
          onRequestScreenCapture={async () => {
            const granted = await screenCaptureModule.requestScreenCapture();
            if (granted) {
              refreshBoards();
            }
          }}
          onTogglePickMode={() => setPickMode((p) => !p)}
          onSelectFeature={handleSelectFeature}
          onSwitchBotQuick={handleSwitchBotQuick}
          onChallengeBot={onChallengeBot}
          onLaunchSideMatch={onLaunchSideMatch}
          onRevokeAll={handleRevokeAll}
        />
      )}
    </>
  );
}
