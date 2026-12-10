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
  autoStartBot,
  isAuthed = false,
  onOpenCustomize,
  onOpenBots,
  onAnalyzePgn,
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
      autoStartBot={autoStartBot}
      isAuthed={isAuthed}
      onOpenCustomize={onOpenCustomize}
      onOpenBots={onOpenBots}
      onAnalyzePgn={onAnalyzePgn}
    />
  );
}
