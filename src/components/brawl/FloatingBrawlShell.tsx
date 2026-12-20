import { useCallback, useEffect, useRef, useState } from 'react';
import { getBotById } from '../../data/chessBots';
import { mapBotStyleToPersonality } from '../../../shared/chessBotCatalog';
import { brawlAnalysisEngine } from '../../engine/brawlAnalysisEngine';
import {
  buildBoardStateKey,
  getNexusFloatingBridge,
  resolveEffectiveFen,
  snapToResponseTimeOption,
  type NativeFloatingBoardPayload,
} from '../../services/brawlLogic';
import {
  pushLastAnalysisToNative,
  updateBrawlSettings,
  useBrawlSettings,
} from '../../services/brawlPreferences';
import {
  resolveBrawlLifecycleState,
  type BrawlScanPhase,
  type BrawlSuggestion,
  type BrawlWhichPlay,
  type DetectedBoardInfo,
} from '../../types/brawl';
import type { ChessBotProfile } from '../../types/chess';
import { BrawlCompactPanel } from './BrawlCompactPanel';

function payloadToDetectedBoard(
  payload: NativeFloatingBoardPayload | null,
  whichPlay: BrawlWhichPlay
): DetectedBoardInfo | null {
  if (!payload || !payload.found || !payload.fen) return null;
  return {
    id: 'android-media-projection-board',
    label: 'Screen Chessboard',
    platform: 'universal_screen',
    source: 'screen_capture',
    context: 'analysis',
    fen: payload.fen,
    orientation: payload.orientation === 'b' ? 'b' : 'w',
    turn: payload.turn === 'b' || payload.turn === 'w' ? payload.turn : whichPlay,
    legalMovesCount: typeof payload.legalMovesCount === 'number' ? payload.legalMovesCount : 0,
    confidence: typeof payload.confidence === 'number' ? payload.confidence : 0,
    clockRemainingSec: null,
    isLivePvpLocked: false,
    fairPlayReason: null,
    rect: payload.rect || null,
  };
}

/**
 * Floating BRAWL Shell — mounted at `/floating-brawl` inside Android's transparent overlay WebView.
 * Runs the EXACT SAME `BrawlCompactPanel`, `brawlAnalysisEngine` (Stockfish 17.1 WASM + sharedCore),
 * 25 official bots (+ INFINIT), `brawlPreferences`, and response-time logic as internal NEXUS BRAWL.
 */
export function FloatingBrawlShell() {
  const settings = useBrawlSettings();
  const [phase, setPhase] = useState<BrawlScanPhase>('idle');
  const [detectedBoard, setDetectedBoard] = useState<DetectedBoardInfo | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<BrawlSuggestion | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const analysisTokenRef = useRef(0);
  const lastSignatureRef = useRef('');
  const lastBoardKeyRef = useRef('');
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const detectedBoardRef = useRef(detectedBoard);
  detectedBoardRef.current = detectedBoard;

  // Force strictly transparent document background when rendered as a floating overlay window
  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    const prevBodyBgColor = document.body.style.backgroundColor;
    const prevBodyBgImg = document.body.style.backgroundImage;
    const prevBodyOverflow = document.body.style.overflow;

    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.body.style.backgroundColor = 'transparent';
    document.body.style.backgroundImage = 'none';
    document.body.style.overflow = 'hidden';

    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
      document.body.style.backgroundColor = prevBodyBgColor;
      document.body.style.backgroundImage = prevBodyBgImg;
      document.body.style.overflow = prevBodyOverflow;
      brawlAnalysisEngine.terminate();
    };
  }, []);

  // Ensure panel state is active inside floating overlay context
  useEffect(() => {
    if (!settings.active || !settings.panelOpen) {
      updateBrawlSettings({ active: true, panelOpen: true }, { fromNative: true });
    }
  }, [settings.active, settings.panelOpen]);

  // Report live panel height to Android WindowManager so touch passes through outside the card
  useEffect(() => {
    const el = shellRef.current;
    const bridge = getNexusFloatingBridge();
    if (!el || !bridge || typeof bridge.onPanelHeightChanged !== 'function') return;

    const sendHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 40) {
        bridge.onPanelHeightChanged?.(h);
      }
    };
    sendHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(sendHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }
    const id = window.setInterval(sendHeight, 300);
    return () => window.clearInterval(id);
  }, [phase, suggestion, analyzing, detectedBoard]);

  const notifyNativeSuggestion = useCallback((next: BrawlSuggestion | null) => {
    const bridge = getNexusFloatingBridge();
    if (!bridge || typeof bridge.onSuggestionUpdated !== 'function') return;
    if (!next) {
      bridge.onSuggestionUpdated('');
      return;
    }
    try {
      bridge.onSuggestionUpdated(
        JSON.stringify({
          fen: next.fen,
          uci: next.uci,
          san: next.san,
          from: next.fromSquare,
          to: next.toSquare,
          evalLabel: next.evalLabel,
          pieceSquareLabel: next.pieceSquareLabel,
          explanation: next.explanation || next.hintText,
          depth: next.depth,
          computeMs: next.computeMs,
          botId: next.botId,
        })
      );
    } catch {
      // ignore bridge errors
    }
  }, []);

  const runAnalysisIfNeeded = useCallback(
    async (board: DetectedBoardInfo | null, force = false) => {
      const cfg = settingsRef.current;
      const effectiveFen = resolveEffectiveFen(board, cfg.whichPlay);
      if (!effectiveFen) {
        analysisTokenRef.current += 1;
        lastSignatureRef.current = '';
        brawlAnalysisEngine.cancelCurrent();
        setAnalyzing(false);
        setSuggestion(null);
        notifyNativeSuggestion(null);
        return;
      }

      const signature = `${effectiveFen}|${cfg.whichPlay}|${cfg.selectedBotId}|${cfg.personality}`;
      if (!force && signature === lastSignatureRef.current) return;

      lastSignatureRef.current = signature;
      const myToken = ++analysisTokenRef.current;
      const bot = getBotById(cfg.selectedBotId) || getBotById('bot_strategist_1800')!;
      const thinkBudget = Math.max(450, Math.min(2500, cfg.timeLoopMs > 400 ? cfg.timeLoopMs - 100 : 450));
      const targetDelayMs = snapToResponseTimeOption(cfg.responseDelayMs);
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
            if (analysisTokenRef.current === myToken && targetDelayMs <= 250) {
              setSuggestion(prov);
            }
          },
        });
        if (analysisTokenRef.current === myToken && res) {
          const elapsed =
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
          const waitMs = Math.max(0, targetDelayMs - elapsed);
          if (waitMs > 0) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, waitMs);
            });
          }
          if (analysisTokenRef.current === myToken) {
            setSuggestion(res);
            pushLastAnalysisToNative(res);
            notifyNativeSuggestion(res);
          }
        }
      } finally {
        if (analysisTokenRef.current === myToken) {
          setAnalyzing(false);
        }
      }
    },
    [notifyNativeSuggestion]
  );

  const applyNativeBoardPayload = useCallback(
    (raw: NativeFloatingBoardPayload | null) => {
      if (!raw) return;

      if (typeof raw.scanning === 'boolean') {
        if (raw.scanning !== settingsRef.current.scanningEnabled) {
          updateBrawlSettings({ scanningEnabled: raw.scanning }, { fromNative: true });
        }
      }

      if (!raw.found) {
        analysisTokenRef.current += 1;
        lastSignatureRef.current = '';
        lastBoardKeyRef.current = '';
        brawlAnalysisEngine.cancelCurrent();
        setAnalyzing(false);
        setDetectedBoard(null);
        setSuggestion(null);
        notifyNativeSuggestion(null);
        setStatusMessage(
          raw.reason || 'No chessboard detected. Open a chessboard and try again.'
        );
        setPhase(raw.scanning ? 'not_found' : 'idle');
        return;
      }

      if (raw.uncertain || !raw.fen) {
        setStatusMessage(
          raw.reason || 'Board detection is uncertain. Align the chessboard clearly and retry.'
        );
        setPhase('uncertain');
        return;
      }

      const nextBoard = payloadToDetectedBoard(raw, settingsRef.current.whichPlay);
      if (!nextBoard) {
        setPhase('not_found');
        setStatusMessage('No chessboard detected. Open a chessboard and try again.');
        return;
      }

      const key = buildBoardStateKey(nextBoard);
      if (key !== lastBoardKeyRef.current || phase !== 'ready') {
        lastBoardKeyRef.current = key;
        setDetectedBoard(nextBoard);
        setStatusMessage(null);
        setPhase('ready');
      }

      void runAnalysisIfNeeded(nextBoard, false);
    },
    [notifyNativeSuggestion, phase, runAnalysisIfNeeded]
  );

  // Pull initial state & subscribe to live native board updates from BrawlOverlayService
  useEffect(() => {
    const syncFromNative = () => {
      const bridge = getNexusFloatingBridge();
      if (!bridge) return;
      if (typeof bridge.getFloatingState === 'function') {
        try {
          const raw = bridge.getFloatingState();
          if (raw) {
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            const patch: Record<string, unknown> = { active: true, panelOpen: true };
            if (typeof parsed.selectedBotId === 'string') patch.selectedBotId = parsed.selectedBotId;
            if (typeof parsed.personality === 'string') patch.personality = parsed.personality;
            if (typeof parsed.whichPlay === 'string') {
              const wp = parsed.whichPlay.toLowerCase();
              if (wp === 'w' || wp === 'white' || wp === 'which_white') patch.whichPlay = 'w';
              else if (wp === 'b' || wp === 'black' || wp === 'which_black') patch.whichPlay = 'b';
            }
            if (typeof parsed.responseDelayMs === 'number') {
              patch.responseDelayMs = snapToResponseTimeOption(parsed.responseDelayMs);
            }
            if (typeof parsed.timeLoopMs === 'number') patch.timeLoopMs = parsed.timeLoopMs;
            if (typeof parsed.scanning === 'boolean') patch.scanningEnabled = parsed.scanning;
            updateBrawlSettings(patch, { fromNative: true });
          }
        } catch {
          // ignore malformed state
        }
      }
      if (typeof bridge.getDetectedBoardState === 'function') {
        try {
          const rawBoard = bridge.getDetectedBoardState();
          if (rawBoard) {
            applyNativeBoardPayload(JSON.parse(rawBoard) as NativeFloatingBoardPayload);
          }
        } catch {
          // ignore malformed board state
        }
      }
    };

    const onBoardEvent = (evt: Event) => {
      const ce = evt as CustomEvent<NativeFloatingBoardPayload>;
      if (ce?.detail) {
        applyNativeBoardPayload(ce.detail);
      } else {
        const bridge = getNexusFloatingBridge();
        if (bridge && typeof bridge.getDetectedBoardState === 'function') {
          try {
            const rawBoard = bridge.getDetectedBoardState();
            if (rawBoard) applyNativeBoardPayload(JSON.parse(rawBoard) as NativeFloatingBoardPayload);
          } catch {
            // ignore
          }
        }
      }
    };

    const onStateEvent = () => syncFromNative();

    window.addEventListener('nexus-floating-board-update', onBoardEvent);
    window.addEventListener('nexus-brawl-native-sync', onStateEvent);
    syncFromNative();

    return () => {
      window.removeEventListener('nexus-floating-board-update', onBoardEvent);
      window.removeEventListener('nexus-brawl-native-sync', onStateEvent);
    };
  }, [applyNativeBoardPayload]);

  // Re-analyze immediately when WHICH PLAY?, bot, or response time changes on a detected board
  useEffect(() => {
    if (phase !== 'ready' || !detectedBoardRef.current) return;
    void runAnalysisIfNeeded(detectedBoardRef.current, true);
  }, [
    settings.whichPlay,
    settings.selectedBotId,
    settings.personality,
    settings.responseDelayMs,
    phase,
    runAnalysisIfNeeded,
  ]);

  const handleScan = useCallback(() => {
    updateBrawlSettings({ scanningEnabled: true });
    setPhase('scanning');
    setStatusMessage(null);
    const bridge = getNexusFloatingBridge();
    if (bridge && typeof bridge.startScreenScan === 'function') {
      bridge.startScreenScan();
    } else {
      // Browser preview fallback when inspecting `/floating-brawl` outside Android
      setPhase('not_found');
      setStatusMessage('No chessboard detected. Open a chessboard and try again.');
    }
  }, []);

  const handleStop = useCallback(() => {
    analysisTokenRef.current += 1;
    lastSignatureRef.current = '';
    lastBoardKeyRef.current = '';
    brawlAnalysisEngine.cancelCurrent();
    setAnalyzing(false);
    setDetectedBoard(null);
    setSuggestion(null);
    setStatusMessage(null);
    setPhase('idle');
    updateBrawlSettings({ scanningEnabled: false });
    notifyNativeSuggestion(null);
    getNexusFloatingBridge()?.stopScreenScan?.();
  }, [notifyNativeSuggestion]);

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
    updateBrawlSettings({ responseDelayMs: snapToResponseTimeOption(ms) });
  }, []);

  const handleWhichPiece = useCallback(() => {
    updateBrawlSettings({ highlightMode: 'which_piece' });
    if (detectedBoardRef.current) {
      void runAnalysisIfNeeded(detectedBoardRef.current, true);
    } else {
      handleScan();
    }
  }, [handleScan, runAnalysisIfNeeded]);

  const handleMinimize = useCallback(() => {
    getNexusFloatingBridge()?.minimizePanel?.();
  }, []);

  const handleNativeHeaderDrag = useCallback((dragPhase: 'start' | 'move' | 'end', rawX: number, rawY: number) => {
    getNexusFloatingBridge()?.onHeaderDrag?.(dragPhase, rawX, rawY);
  }, []);

  const lifecycleState = resolveBrawlLifecycleState({
    active: true,
    panelOpen: true,
    scanningEnabled: settings.scanningEnabled,
    phase,
    analyzing,
  });

  return (
    <div ref={shellRef} className="w-full bg-transparent p-0 m-0">
      <BrawlCompactPanel
        settings={settings}
        phase={phase}
        lifecycleState={lifecycleState}
        detectedBoard={detectedBoard}
        statusMessage={statusMessage}
        suggestion={suggestion}
        analyzing={analyzing}
        embeddedOverlayMode
        onScan={handleScan}
        onStop={handleStop}
        onChangeWhichPlay={handleChangeWhichPlay}
        onSwitchEngine={handleSwitchEngine}
        onChangeTimeLoop={handleChangeTimeLoop}
        onChangeResponseDelay={handleChangeResponseDelay}
        onWhichPiece={handleWhichPiece}
        onMinimize={handleMinimize}
        onNativeHeaderDrag={handleNativeHeaderDrag}
      />
    </div>
  );
}
