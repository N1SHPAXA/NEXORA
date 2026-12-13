import type { GameRecord } from '../types';
import type { PlayableGameProps } from './GameProps';
import { NexusChess } from './NexusChess';

interface RegistryProps extends PlayableGameProps {
  game: GameRecord;
}

export function GameRegistry({
  onScoreSubmit,
  multiplayer,
  paused = false,
  onTogglePause,
  defaultTimeControlId,
  selectedBot,
  defaultPlayerColor,
  defaultPlayMode,
  autoStartBot,
  isAuthed = false,
  onOpenCustomize,
  onOpenBots,
  onOpenCustomBoard,
  onAnalyzePgn,
  onOpenInfinitAnalysis,
  onSwitchToMultiplayer,
  initialFen,
  isExperimental,
  customSetupLabel,
  voidFocusMode,
  infinitConfig,
  onSelectBot,
}: RegistryProps) {
  return (
    <NexusChess
      onScoreSubmit={onScoreSubmit}
      multiplayer={multiplayer}
      paused={paused}
      onTogglePause={onTogglePause}
      defaultTimeControlId={defaultTimeControlId}
      selectedBot={selectedBot}
      defaultPlayerColor={defaultPlayerColor}
      defaultPlayMode={defaultPlayMode}
      autoStartBot={autoStartBot}
      isAuthed={isAuthed}
      onOpenCustomize={onOpenCustomize}
      onOpenBots={onOpenBots}
      onOpenCustomBoard={onOpenCustomBoard}
      onAnalyzePgn={onAnalyzePgn}
      onOpenInfinitAnalysis={onOpenInfinitAnalysis}
      onSwitchToMultiplayer={onSwitchToMultiplayer}
      initialFen={initialFen}
      isExperimental={isExperimental}
      customSetupLabel={customSetupLabel}
      voidFocusMode={voidFocusMode}
      infinitConfig={infinitConfig}
      onSelectBot={onSelectBot}
    />
  );
}
