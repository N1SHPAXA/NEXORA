import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FlipVertical2,
  Palette,
  RotateCcw,
  Save,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  applyMove,
  createInitialChessState,
  fenToState,
  generateLegalMoves,
  type ChessState,
  type Color,
  type Move,
} from '../../../shared/chessRules';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { saveChessPreferences, useChessPreferences } from '../../services/chessPreferences';
import { toggleBrawlActive, updateBrawlSettings, useBrawlSettings } from '../../services/brawlPreferences';
import {
  DEFAULT_CHESS_CUSTOMIZATION,
  type BoardOrientationPref,
  type ChessCustomizationConfig,
  type CoordinatesMode,
  type LegalIndicatorStyle,
} from '../../types/chess';
import { useToast } from '../ToastContext';
import { BOARD_BACKGROUND_LIST, BOARD_THEME_LIST } from './BoardThemes';
import { ChessBoardView } from './ChessBoardView';
import { ChessPieceSvg, PIECE_SET_LIST } from './ChessPieceSvg';

interface Props {
  isAuthed: boolean;
  onBackToPlay?: () => void;
}

const TACTICAL_DEMO_FEN = 'r2q1rk1/ppp2ppp/2n1bn2/3pp3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 b - - 2 7';

export function CustomizationStudio({ isAuthed, onBackToPlay }: Props) {
  const { pushToast } = useToast();
  const savedConfig = useChessPreferences();
  const brawlSettings = useBrawlSettings();
  const [draft, setDraft] = useState<ChessCustomizationConfig>(savedConfig);
  const [saving, setSaving] = useState(false);

  // Interactive preview board state
  const [previewState, setPreviewState] = useState<ChessState>(() => createInitialChessState());
  const [previewOrientation, setPreviewOrientation] = useState<Color>('w');
  const [selected, setSelected] = useState<[number, number] | null>([6, 4]);
  const [lastMove, setLastMove] = useState<Move | null>({ fr: 6, fc: 4, tr: 4, tc: 4 });
  const [captureFlash, setCaptureFlash] = useState<[number, number] | null>(null);
  const [voidAmbienceOn, setVoidAmbienceOn] = useState(() => arcadeAudio.voidAmbienceEnabled);

  useEffect(() => {
    setDraft(savedConfig);
  }, [savedConfig]);

  const legalMoves = useMemo(() => generateLegalMoves(previewState), [previewState]);
  const selectedTargets = useMemo(() => {
    if (!selected) return [];
    return legalMoves.filter((m) => m.fr === selected[0] && m.fc === selected[1]);
  }, [legalMoves, selected]);

  const hasUnsavedChanges = JSON.stringify(draft) !== JSON.stringify(savedConfig);

  function loadCheckDemo() {
    // Load a position where Black king is in check and a capture flash fires
    const st = fenToState('r1bqkbnr/pppp1Qpp/2n5/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4');
    if (st) {
      setPreviewState(st);
      setLastMove({ fr: 5, fc: 5, tr: 1, tc: 5 });
      setCaptureFlash([1, 5]);
      setSelected(null);
      if (draft.soundEffects) arcadeAudio.playChessCheck();
    }
  }

  function resetPreviewBoard() {
    const init = fenToState(TACTICAL_DEMO_FEN) || createInitialChessState();
    setPreviewState(init);
    setLastMove({ fr: 7, fc: 5, tr: 4, tc: 2 });
    setCaptureFlash(null);
    setSelected([6, 4]);
    if (draft.soundEffects) arcadeAudio.playClick();
  }

  function handlePreviewSquareClick(r: number, c: number) {
    const match = selectedTargets.find((m) => m.tr === r && m.tc === c);
    if (match) {
      const captured = Boolean(previewState.board[match.tr][match.tc] || match.enPassant);
      const next = applyMove(previewState, match);
      setPreviewState(next);
      setLastMove(match);
      setSelected(null);
      setCaptureFlash(captured ? [match.tr, match.tc] : null);
      if (draft.soundEffects) {
        if (match.castle) arcadeAudio.playChessCastle();
        else if (captured) arcadeAudio.playChessCapture();
        else arcadeAudio.playChessMove();
      }
      return;
    }
    const p = previewState.board[r][c];
    if (p && p.color === previewState.turn) {
      setSelected([r, c]);
    } else {
      setSelected(null);
    }
  }

  async function handleApply() {
    setSaving(true);
    try {
      await saveChessPreferences(draft, isAuthed);
      if (draft.soundEffects) arcadeAudio.playClick();
      pushToast(
        isAuthed
          ? 'Board & piece customization saved to your NEXUS account.'
          : 'Board & piece preferences applied for this browser.',
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save preferences.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleResetDefault() {
    setDraft(DEFAULT_CHESS_CUSTOMIZATION);
    arcadeAudio.playClick();
  }

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#101320] p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Palette className="h-4 w-4" />
            <span>CHESS WORLD · Settings &amp; Visual Studio</span>
          </div>
          <h1 className="font-display text-2xl font-extrabold text-white">
            Chess Settings &amp; Board Customization
          </h1>
          <p className="text-xs text-slate-400">
            Preview every square texture, piece set, animation, and indicator live before saving{' '}
            {isAuthed ? 'across all your NEXUS devices.' : 'locally (sign in to sync across devices).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onBackToPlay && (
            <button
              type="button"
              onClick={onBackToPlay}
              className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-slate-200 whitespace-nowrap"
            >
              Back to Board
            </button>
          )}
          <button
            type="button"
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/25 px-3.5 py-2 text-xs font-semibold text-slate-300 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Default</span>
          </button>
          {hasUnsavedChanges && (
            <button
              type="button"
              onClick={() => setDraft(savedConfig)}
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-200 whitespace-nowrap"
            >
              Discard
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={handleApply}
            className="nexus-cta-primary inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-5 py-2 text-xs font-bold text-white shadow-[0_8px_20px_-6px_rgba(124,58,237,0.75)] disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : hasUnsavedChanges ? 'Apply & Save' : 'Saved'}</span>
          </button>
        </div>
      </div>

      {/* Main Split: Live Interactive Preview + Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,540px)_minmax(0,1fr)] gap-6 items-start">
        {/* Sticky Live Preview Panel */}
        <div className="xl:sticky xl:top-20 rounded-2xl border border-white/10 bg-[#101320] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-white">Live Interactive Preview</h2>
              <p className="text-[11px] text-slate-400">
                Click any piece to test legal highlights, captures &amp; animations
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#070910] hover:border-violet-400/40 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200"
              >
                <FlipVertical2 className="h-3.5 w-3.5" />
                Flip
              </button>
              <button
                type="button"
                onClick={loadCheckDemo}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Check &amp; Capture
              </button>
              <button
                type="button"
                onClick={resetPreviewBoard}
                className="rounded-lg border border-white/15 bg-[#070910] hover:border-white/30 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
              >
                Reset
              </button>
            </div>
          </div>

          <ChessBoardView
            gameState={previewState}
            config={draft}
            orientation={previewOrientation}
            selected={selected}
            legalTargets={selectedTargets}
            lastMove={lastMove}
            captureFlashSquare={captureFlash}
            onSquareClick={handlePreviewSquareClick}
            maxWidthClass="max-w-[490px]"
            boardContext="practice"
            boardLabel="Studio Preview"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#070910] px-3.5 py-2.5 text-xs">
            <span className="text-slate-400">
              Active Preview:{' '}
              <strong className="text-white">
                {BOARD_THEME_LIST.find((t) => t.id === draft.boardTheme)?.name}
              </strong>{' '}
              ·{' '}
              <strong className="text-violet-300">
                {PIECE_SET_LIST.find((p) => p.id === draft.pieceSet)?.name}
              </strong>
            </span>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              Size {draft.pieceSize}%
            </span>
          </div>
        </div>

        {/* Customization Controls */}
        <div className="space-y-6">
          {/* 11 Board Themes */}
          <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-white">
                  Board Themes ({BOARD_THEME_LIST.length})
                </h2>
                <p className="text-xs text-slate-400">
                  Tournament solids, procedural marble &amp; wood textures, glass, metallic, or custom colors
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {BOARD_THEME_LIST.map((theme) => {
                const active = draft.boardTheme === theme.id;
                const lCol = theme.id === 'custom' ? draft.customLightSquare : theme.light;
                const dCol = theme.id === 'custom' ? draft.customDarkSquare : theme.dark;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => {
                      if (draft.soundEffects) arcadeAudio.playClick();
                      setDraft((d) => ({ ...d, boardTheme: theme.id }));
                    }}
                    className={`group rounded-xl border p-2.5 text-left transition-all ${
                      active
                        ? 'border-violet-400 bg-violet-500/15 shadow-[0_0_20px_-6px_rgba(124,58,237,0.65)]'
                        : 'border-white/10 bg-[#070910] hover:border-white/25'
                    }`}
                  >
                    <div className="grid grid-cols-2 grid-rows-2 h-11 w-full rounded-lg overflow-hidden border border-white/10 mb-2">
                      <div style={{ backgroundColor: lCol, backgroundImage: theme.lightPattern }} />
                      <div style={{ backgroundColor: dCol, backgroundImage: theme.darkPattern }} />
                      <div style={{ backgroundColor: dCol, backgroundImage: theme.darkPattern }} />
                      <div style={{ backgroundColor: lCol, backgroundImage: theme.lightPattern }} />
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-white truncate">{theme.name}</span>
                      {active && <Check className="h-3.5 w-3.5 text-violet-300 shrink-0" />}
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-400 line-clamp-1">{theme.description}</p>
                  </button>
                );
              })}
            </div>

            {draft.boardTheme === 'custom' && (
              <div className="rounded-xl border border-violet-400/25 bg-[#070910] p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="space-y-1.5 text-xs">
                  <span className="block font-semibold text-slate-300">Light Squares</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.customLightSquare}
                      onChange={(e) => setDraft((d) => ({ ...d, customLightSquare: e.target.value }))}
                      className="h-9 w-12 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="font-mono text-xs text-slate-300 uppercase">{draft.customLightSquare}</span>
                  </div>
                </label>
                <label className="space-y-1.5 text-xs">
                  <span className="block font-semibold text-slate-300">Dark Squares</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.customDarkSquare}
                      onChange={(e) => setDraft((d) => ({ ...d, customDarkSquare: e.target.value }))}
                      className="h-9 w-12 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="font-mono text-xs text-slate-300 uppercase">{draft.customDarkSquare}</span>
                  </div>
                </label>
                <label className="space-y-1.5 text-xs">
                  <span className="block font-semibold text-slate-300">Highlight Tint</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.customLastMoveColor}
                      onChange={(e) => setDraft((d) => ({ ...d, customLastMoveColor: e.target.value }))}
                      className="h-9 w-12 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="font-mono text-xs text-slate-300 uppercase">{draft.customLastMoveColor}</span>
                  </div>
                </label>
              </div>
            )}
          </section>

          {/* 8 Piece Sets */}
          <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Piece Sets ({PIECE_SET_LIST.length})
              </h2>
              <p className="text-xs text-slate-400">
                Distinct vector geometry, shading &amp; material finishes
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {PIECE_SET_LIST.map((ps) => {
                const active = draft.pieceSet === ps.id;
                return (
                  <button
                    key={ps.id}
                    type="button"
                    onClick={() => {
                      if (draft.soundEffects) arcadeAudio.playClick();
                      setDraft((d) => ({ ...d, pieceSet: ps.id }));
                    }}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-violet-400 bg-violet-500/15 shadow-[0_0_20px_-6px_rgba(124,58,237,0.65)]'
                        : 'border-white/10 bg-[#070910] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1.5 rounded-lg bg-white/5 py-2 mb-2">
                      <ChessPieceSvg color="w" type="n" pieceSet={ps.id} className="w-9 h-9" />
                      <ChessPieceSvg color="b" type="q" pieceSet={ps.id} className="w-9 h-9" />
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-white truncate">{ps.name}</span>
                      {active && <Check className="h-3.5 w-3.5 text-violet-300 shrink-0" />}
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-400 line-clamp-1">{ps.description}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Board Background & Framing */}
          <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-white">Board Frame &amp; Background</h2>
              <p className="text-xs text-slate-400">Customize the outer frame surrounding your 8x8 board</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {BOARD_BACKGROUND_LIST.map((bg) => {
                const active = draft.boardBackground === bg.id;
                return (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, boardBackground: bg.id }))}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${
                      active
                        ? 'border-violet-400 bg-violet-500/15'
                        : 'border-white/10 bg-[#070910] hover:border-white/25'
                    }`}
                  >
                    <span
                      style={{
                        background: bg.id === 'custom' ? draft.customBoardBgColor : bg.frameBg,
                        borderColor: bg.frameBorder,
                      }}
                      className="h-6 w-6 rounded-md border shrink-0"
                    />
                    <span className="text-xs font-semibold text-white truncate">{bg.name}</span>
                  </button>
                );
              })}
            </div>
            {draft.boardBackground === 'custom' && (
              <label className="flex items-center gap-3 text-xs text-slate-300 pt-1">
                <span>Custom Frame Color</span>
                <input
                  type="color"
                  value={draft.customBoardBgColor}
                  onChange={(e) => setDraft((d) => ({ ...d, customBoardBgColor: e.target.value }))}
                  className="h-8 w-12 rounded cursor-pointer bg-transparent border-0"
                />
                <span className="font-mono text-slate-400 uppercase">{draft.customBoardBgColor}</span>
              </label>
            )}
          </section>

          {/* Gameplay & Visual Preferences */}
          <section className="rounded-2xl border border-white/10 bg-[#101320] p-5 space-y-5">
            <h2 className="font-display text-base font-bold text-white">
              Visual Aids, Sizing &amp; Effects
            </h2>

            {/* Piece Size */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Piece Size</span>
                <span className="font-mono text-violet-300 tabular-nums">{draft.pieceSize}%</span>
              </div>
              <input
                type="range"
                min={64}
                max={92}
                step={2}
                value={draft.pieceSize}
                onChange={(e) => setDraft((d) => ({ ...d, pieceSize: Number(e.target.value) }))}
                className="w-full accent-violet-500 cursor-pointer"
              />
            </div>

            {/* Segmented Options */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-300">Coordinates</span>
                <div className="flex rounded-xl border border-white/10 bg-[#070910] p-1">
                  {(['inside', 'outside', 'none'] as CoordinatesMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, coordinates: mode }))}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold capitalize transition-colors ${
                        draft.coordinates === mode
                          ? 'bg-violet-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-300">Legal Move Indicators</span>
                <div className="flex rounded-xl border border-white/10 bg-[#070910] p-1">
                  {(['dots', 'rings', 'subtle', 'none'] as LegalIndicatorStyle[]).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, legalMoveIndicators: style }))}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold capitalize transition-colors ${
                        draft.legalMoveIndicators === style
                          ? 'bg-violet-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-300">Board Orientation</span>
                <div className="flex rounded-xl border border-white/10 bg-[#070910] p-1">
                  {(['auto', 'white', 'black'] as BoardOrientationPref[]).map((ori) => (
                    <button
                      key={ori}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, boardOrientation: ori }))}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold capitalize transition-colors ${
                        draft.boardOrientation === ori
                          ? 'bg-violet-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {ori}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Boolean Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              {[
                { key: 'lastMoveHighlight' as const, label: 'Last-Move Highlight' },
                { key: 'checkHighlight' as const, label: 'Check Highlight' },
                { key: 'moveAnimations' as const, label: 'Move Animations' },
                { key: 'captureEffects' as const, label: 'Capture Effects' },
                { key: 'soundEffects' as const, label: 'Board Sound Effects' },
              ].map((item) => {
                const enabled = draft[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, [item.key]: !d[item.key] }))}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                      enabled
                        ? 'border-violet-400/45 bg-violet-500/12 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-400'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {item.key === 'soundEffects' &&
                        (enabled ? (
                          <Volume2 className="h-3.5 w-3.5 text-violet-300" />
                        ) : (
                          <VolumeX className="h-3.5 w-3.5 text-slate-500" />
                        ))}
                      {item.label}
                    </span>
                    <span
                      className={`h-4 w-7 rounded-full p-0.5 transition-colors flex items-center ${
                        enabled ? 'bg-violet-500 justify-end' : 'bg-slate-700 justify-start'
                      }`}
                    >
                      <span className="h-3 w-3 rounded-full bg-white" />
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  const next = !voidAmbienceOn;
                  arcadeAudio.setVoidAmbience(next);
                  setVoidAmbienceOn(next);
                }}
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                  voidAmbienceOn
                    ? 'border-cyan-400/45 bg-cyan-500/12 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-400'
                }`}
              >
                <span className="flex items-center gap-2">
                  {voidAmbienceOn ? (
                    <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5 text-slate-500" />
                  )}
                  Chess Void Ambience
                </span>
                <span
                  className={`h-4 w-7 rounded-full p-0.5 transition-colors flex items-center ${
                    voidAmbienceOn ? 'bg-cyan-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <span className="h-3 w-3 rounded-full bg-white" />
                </span>
              </button>
            </div>
          </section>

          {/* BRAWL Global Floating Assistant */}
          <section className="rounded-2xl border border-violet-400/35 bg-[#101320] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-white">
                  BRAWL · Universal Screen Chess Intelligence
                </h2>
                <p className="text-xs text-slate-400">
                  Enable the permission-first floating assistant with real-board purple square highlights, compact controls, and 5-second long-press dismissal.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleBrawlActive()}
                  className={`rounded-xl border px-4 py-2 text-xs font-extrabold whitespace-nowrap transition-colors ${
                    brawlSettings.active
                      ? 'border-violet-400 bg-violet-600 text-white shadow-[0_0_20px_-4px_rgba(139,92,246,0.75)]'
                      : 'border-white/15 bg-[#070910] text-slate-300 hover:border-violet-400/50'
                  }`}
                >
                  BRAWL: {brawlSettings.active ? 'ACTIVE' : 'INACTIVE'}
                </button>
                {brawlSettings.active && (
                  <button
                    type="button"
                    onClick={() => updateBrawlSettings({ panelOpen: true })}
                    className="rounded-xl border border-violet-400/40 bg-violet-500/20 hover:bg-violet-500/30 px-3.5 py-2 text-xs font-bold text-violet-100 whitespace-nowrap"
                  >
                    Open Controls
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
