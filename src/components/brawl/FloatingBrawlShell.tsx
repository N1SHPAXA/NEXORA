import { useCallback, useEffect, useRef, useState } from 'react';
import { getBotById } from '../../data/chessBots';
import { mapBotStyleToPersonality } from '../../../shared/chessBotCatalog';
import { brawlAnalysisEngine } from '../../engine/brawlAnalysisEngine';
import {
  buildBoardStateKey,
  clampResponseTimeMs,
  getNexusFloatingBridge,
  resolveEffectiveFen,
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

const MIN_BOARD_CONFIDENCE = 75;
const MIN_SCAN_INTERVAL_MS = 250;
const MAX_SCAN_INTERVAL_MS = 15000;
const SCAN_INTERVAL_STEP_MS = 50;
const SCAN_INTERVAL_PRESETS_MS = [250, 500, 1000, 2000, 3000, 5000, 10000, 15000] as const;

function clampScanIntervalMs(raw: number): number {
  if (!Number.isFinite(raw)) return 650;
  const clamped = Math.max(MIN_SCAN_INTERVAL_MS, Math.min(MAX_SCAN_INTERVAL_MS, raw));
  return Math.round(clamped / SCAN_INTERVAL_STEP_MS) * SCAN_INTERVAL_STEP_MS;
}

function formatScanIntervalLabel(ms: number): string {
  const sec = clampScanIntervalMs(ms) / 1000;
  if (Number.isInteger(sec)) return `${sec}s`;
  return `${sec.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}s`;
}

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
 * 25 official bots (+ INFINIT), `brawlPreferences` (single sessionId + updatedAt), and continuous
 * 0.25s–15s response-time engine budget as internal NEXORA BRAWL.
 */
export function FloatingBrawlShell() {
  const settings = useBrawlSettings();
  const [phase, setPhase] = useState<BrawlScanPhase>('idle');
  const [detectedBoard, setDetectedBoard] = useState<DetectedBoardInfo | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<BrawlSuggestion | null>(null);
  const [engineUnavailable, setEngineUnavailable] = useState(false);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const analysisTokenRef = useRef(0);
  const lastSignatureRef = useRef('');
  const lastBoardKeyRef = useRef('');
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const phaseRef = useRef<BrawlScanPhase>(phase);
  phaseRef.current = phase;
  const detectedBoardRef = useRef(detectedBoard);
  detectedBoardRef.current = detectedBoard;

  // Strictly transparent overlay surface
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

  // Report live panel height to Android WindowManager so touch passes through outside the card
  useEffect(() => {
    const el = shellRef.current;
    const bridge = getNexusFloatingBridge();
    if (!el || !bridge || typeof bridge.onPanelHeightChanged !== 'function') return;

    let lastSentHeight = 0;
    let rafId = 0;
    const sendHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 40 && h !== lastSentHeight) {
        lastSentHeight = h;
        bridge.onPanelHeightChanged?.(h);
      }
    };
    const scheduleSendHeight = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        sendHeight();
      });
    };
    sendHeight();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleSendHeight);
      ro.observe(el);
    }
    const mo =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(scheduleSendHeight) : null;
    mo?.observe(el, { childList: true, subtree: true, attributes: true });
    const fallbackId = ro ? 0 : window.setInterval(sendHeight, 500);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      if (fallbackId) window.clearInterval(fallbackId);
    };
  }, []);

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
          sessionId: settingsRef.current.sessionId,
          updatedAt: settingsRef.current.updatedAt,
          fen: next.fen,
          uci: next.uci,
          san: next.san,
          from: next.fromSquare,
          to: next.toSquare,
          piece: next.movedPiece,
          promo: next.promo,
          isCheck: next.isCheck,
          isCheckmate: next.isCheckmate,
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

  const clearCurrentAnalysis = useCallback(() => {
    analysisTokenRef.current += 1;
    lastSignatureRef.current = '';
    lastBoardKeyRef.current = '';
    brawlAnalysisEngine.cancelCurrent();
    setAnalyzing(false);
    setDetectedBoard(null);
    setSuggestion(null);
    notifyNativeSuggestion(null);
  }, [notifyNativeSuggestion]);

  const runAnalysisIfNeeded = useCallback(
    async (board: DetectedBoardInfo | null, force = false) => {
      const cfg = settingsRef.current;
      if (!cfg.scanningEnabled || board?.isLivePvpLocked || board?.context === 'pvp_live') {
        return;
      }
      const effectiveFen = resolveEffectiveFen(board, cfg.whichPlay);
      if (!effectiveFen || (board && board.confidence < MIN_BOARD_CONFIDENCE)) {
        analysisTokenRef.current += 1;
        lastSignatureRef.current = '';
        brawlAnalysisEngine.cancelCurrent();
        setAnalyzing(false);
        setSuggestion(null);
        notifyNativeSuggestion(null);
        return;
      }

      const budgetMs = clampResponseTimeMs(cfg.responseDelayMs);
      const signature = `${effectiveFen}|${cfg.whichPlay}|${cfg.selectedBotId}|${cfg.personality}|${budgetMs}`;
      if (!force && signature === lastSignatureRef.current) return;

      lastSignatureRef.current = signature;
      const myToken = ++analysisTokenRef.current;
      const bot = getBotById(cfg.selectedBotId) || getBotById('bot_strategist_1800')!;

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
            if (analysisTokenRef.current === myToken && settingsRef.current.scanningEnabled) {
              setSuggestion(prov);
              notifyNativeSuggestion(prov);
            }
          },
        });
        if (analysisTokenRef.current === myToken && settingsRef.current.scanningEnabled) {
          if (res) {
            setSuggestion(res);
            setEngineUnavailable(false);
            setUnavailableReason(null);
            pushLastAnalysisToNative(res);
            notifyNativeSuggestion(res);
          } else {
            setSuggestion(null);
            setEngineUnavailable(true);
            setUnavailableReason('Chess engine unavailable. Retry when ready.');
            notifyNativeSuggestion(null);
          }
        }
      } catch {
        if (analysisTokenRef.current === myToken && settingsRef.current.scanningEnabled) {
          setSuggestion(null);
          setEngineUnavailable(true);
          setUnavailableReason('Chess engine unavailable. Retry when ready.');
          notifyNativeSuggestion(null);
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

      if (typeof raw.scanning === 'boolean' && raw.scanning !== settingsRef.current.scanningEnabled) {
        updateBrawlSettings({ scanningEnabled: raw.scanning }, { fromNative: true });
      }

      if (!raw.found) {
        clearCurrentAnalysis();
        setStatusMessage(
          raw.reason || 'No chessboard detected. Open a chessboard and tap Scan.'
        );
        setPhase(raw.scanning ? 'not_found' : 'idle');
        return;
      }

      const confidence = typeof raw.confidence === 'number' ? raw.confidence : 0;
      if (raw.uncertain || !raw.fen || confidence < MIN_BOARD_CONFIDENCE) {
        clearCurrentAnalysis();
        setStatusMessage(
          raw.reason ||
            'Board detection confidence is low. Keep the full 8×8 chessboard clearly visible and scan again.'
        );
        setPhase('uncertain');
        return;
      }

      const nextBoard = payloadToDetectedBoard(raw, settingsRef.current.whichPlay);
      if (!nextBoard) {
        clearCurrentAnalysis();
        setPhase('not_found');
        setStatusMessage('No chessboard detected. Open a chessboard and tap Scan.');
        return;
      }

      const key = buildBoardStateKey(nextBoard);
      if (key !== lastBoardKeyRef.current || phaseRef.current !== 'ready') {
        lastBoardKeyRef.current = key;
        setDetectedBoard(nextBoard);
        setStatusMessage(null);
        setPhase('ready');
      }

      void runAnalysisIfNeeded(nextBoard, false);
    },
    [clearCurrentAnalysis, runAnalysisIfNeeded]
  );

  // Pull initial state & subscribe once to live native board updates from BrawlOverlayService
  useEffect(() => {
    const syncFromNative = () => {
      const bridge = getNexusFloatingBridge();
      if (!bridge) return;
      if (typeof bridge.getFloatingState === 'function') {
        try {
          const raw = bridge.getFloatingState();
          if (raw) {
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            const patch: Record<string, unknown> = {};
            if (typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
              patch.sessionId = parsed.sessionId.trim();
            }
            if (typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)) {
              patch.updatedAt = parsed.updatedAt;
            }
            if (typeof parsed.selectedBotId === 'string') patch.selectedBotId = parsed.selectedBotId;
            if (typeof parsed.personality === 'string') patch.personality = parsed.personality;
            if (typeof parsed.whichPlay === 'string') {
              const wp = parsed.whichPlay.toLowerCase();
              if (wp === 'b' || wp === 'black' || wp === 'which_black') patch.whichPlay = 'b';
              else patch.whichPlay = 'w';
            }
            if (typeof parsed.responseDelayMs === 'number') {
              patch.responseDelayMs = clampResponseTimeMs(parsed.responseDelayMs);
            }
            if (typeof parsed.timeLoopMs === 'number') {
              patch.timeLoopMs = clampScanIntervalMs(parsed.timeLoopMs);
            }
            if (typeof parsed.scanning === 'boolean') {
              patch.scanningEnabled = parsed.scanning;
            }
            if (Object.keys(patch).length > 0) {
              updateBrawlSettings(patch, { fromNative: true });
            }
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

  // Re-analyze immediately when Which Piece?, Bot, Personality, or Response Time changes
  useEffect(() => {
    if (phaseRef.current !== 'ready' || !detectedBoardRef.current) return;
    void runAnalysisIfNeeded(detectedBoardRef.current, true);
  }, [
    settings.whichPlay,
    settings.selectedBotId,
    settings.personality,
    settings.responseDelayMs,
    runAnalysisIfNeeded,
  ]);

  const handleScan = useCallback(() => {
    const bridge = getNexusFloatingBridge();
    if (bridge && typeof bridge.startScreenScan === 'function') {
      updateBrawlSettings({ scanningEnabled: true }, { fromNative: true });
      setPhase('scanning');
      setStatusMessage(null);
      bridge.startScreenScan();
    } else {
      // Browser preview fallback when inspecting `/floating-brawl` outside Android
      setPhase('not_found');
      setStatusMessage('No chessboard detected. Open a chessboard and tap Scan.');
    }
  }, []);

  const handleStop = useCallback(() => {
    clearCurrentAnalysis();
    brawlAnalysisEngine.clearCache();
    setStatusMessage(null);
    setPhase('idle');
    updateBrawlSettings({ scanningEnabled: false }, { fromNative: true });
    getNexusFloatingBridge()?.stopScreenScan?.();
  }, [clearCurrentAnalysis]);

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

  const handleChangeScanInterval = useCallback((ms: number) => {
    updateBrawlSettings({ timeLoopMs: clampScanIntervalMs(ms) });
  }, []);

  const handleMinimize = useCallback(() => {
    getNexusFloatingBridge()?.minimizePanel?.();
  }, []);

  const handleToggleMasterActive = useCallback((nextActive: boolean) => {
    if (!nextActive) {
      getNexusFloatingBridge()?.requestDisableFloating?.();
    }
  }, []);

  const handleNativeHeaderDrag = useCallback((dragPhase: 'start' | 'move' | 'end', deltaX: number, deltaY: number) => {
    getNexusFloatingBridge()?.onHeaderDrag?.(dragPhase, deltaX, deltaY);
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
        engineUnavailable={engineUnavailable}
        unavailableReason={unavailableReason}
        embeddedOverlayMode
        onScan={handleScan}
        onStop={handleStop}
        onChangeWhichPlay={handleChangeWhichPlay}
        onSwitchEngine={handleSwitchEngine}
        onChangeResponseDelay={handleChangeResponseDelay}
        onToggleMasterActive={handleToggleMasterActive}
        onMinimize={handleMinimize}
        onNativeHeaderDrag={handleNativeHeaderDrag}
      />
      <div className="mt-1.5 rounded-xl border border-purple-500/35 bg-[#0b0916]/95 px-3 py-2 shadow-lg backdrop-blur-md">
        <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-purple-200/90">
          <span className="tracking-wide uppercase text-[10px] text-purple-300/80">Scan Interval</span>
          <span className="font-mono text-white">{formatScanIntervalLabel(settings.timeLoopMs)}</span>
        </div>
        <input
          type="range"
          min={MIN_SCAN_INTERVAL_MS}
          max={MAX_SCAN_INTERVAL_MS}
          step={SCAN_INTERVAL_STEP_MS}
          value={clampScanIntervalMs(settings.timeLoopMs)}
          onChange={(e) => handleChangeScanInterval(Number(e.target.value))}
          aria-label="Scan interval seconds"
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-purple-950/90 accent-purple-500"
        />
        <div className="mt-1.5 grid grid-cols-4 gap-1">
          {SCAN_INTERVAL_PRESETS_MS.map((presetMs) => {
            const active = clampScanIntervalMs(settings.timeLoopMs) === presetMs;
            return (
              <button
                key={presetMs}
                type="button"
                onClick={() => handleChangeScanInterval(presetMs)}
                className={`rounded-md border px-1 py-0.5 text-[9.5px] font-mono transition-colors ${
                  active
                    ? 'border-purple-400 bg-purple-600/45 text-white'
                    : 'border-purple-500/25 bg-purple-950/40 text-purple-200/75 hover:border-purple-400/60 hover:text-white'
                }`}
              >
                {formatScanIntervalLabel(presetMs)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
