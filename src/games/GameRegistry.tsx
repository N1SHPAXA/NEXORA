import { useCallback, useRef } from 'react';
import type { GameRecord } from '../types';
import type { PlayableGameProps } from './GameProps';
import { NexusPingPong } from './NexusPingPong';
import { NexusChess } from './NexusChess';
import { TruckSimulator } from './TruckSimulator';
import { CarRacing } from './CarRacing';
import { StackTower } from './StackTower';
import { Game2048 } from './Game2048';
import { SnakeArena } from './SnakeArena';
import { FlappyChallenge } from './FlappyChallenge';
import { BasketballHoops } from './BasketballHoops';
import { FootballPenalty } from './FootballPenalty';
import { SpaceShooter } from './SpaceShooter';
import { MazeEscape } from './MazeEscape';
import { CarParkingMaster } from './CarParkingMaster';
import { MemoryMatch } from './MemoryMatch';
import { BubbleShooter } from './BubbleShooter';
import { CustomBlueprintGame } from './CustomBlueprintGame';

interface RegistryProps extends PlayableGameProps {
  game: GameRecord;
}

export function GameRegistry({
  game,
  onScoreSubmit,
  multiplayer,
  paused = false,
  onTogglePause,
}: RegistryProps) {
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const slugRef = useRef(game.slug);
  slugRef.current = game.slug;

  const wrappedScoreSubmit = useCallback((score: number, timeMs?: number) => {
    onScoreSubmitRef.current?.(score, timeMs);
    if (
      multiplayerRef.current &&
      slugRef.current !== 'nexus-chess' &&
      slugRef.current !== 'nexus-ping-pong'
    ) {
      multiplayerRef.current.reportScore(score, true);
    }
  }, []);

  switch (game.slug) {
    case 'nexus-ping-pong':
      return (
        <NexusPingPong
          onScoreSubmit={wrappedScoreSubmit}
          multiplayer={multiplayer}
          paused={paused}
          onTogglePause={onTogglePause}
        />
      );
    case 'nexus-chess':
      return (
        <NexusChess
          onScoreSubmit={wrappedScoreSubmit}
          multiplayer={multiplayer}
          paused={paused}
          onTogglePause={onTogglePause}
        />
      );
    case 'truck-simulator':
      return <TruckSimulator onScoreSubmit={wrappedScoreSubmit} paused={paused} onTogglePause={onTogglePause} />;
    case 'car-racing':
      return <CarRacing onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'stack-tower':
      return <StackTower onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'game-2048':
      return <Game2048 onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'snake-arena':
      return <SnakeArena onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'flappy-challenge':
      return <FlappyChallenge onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'basketball-hoops':
      return <BasketballHoops onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'football-penalty':
      return <FootballPenalty onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'space-shooter':
      return <SpaceShooter onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'maze-escape':
      return <MazeEscape onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'car-parking-master':
      return <CarParkingMaster onScoreSubmit={wrappedScoreSubmit} paused={paused} onTogglePause={onTogglePause} />;
    case 'memory-match':
      return <MemoryMatch onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    case 'bubble-shooter':
      return <BubbleShooter onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} paused={paused} onTogglePause={onTogglePause} />;
    default:
      if (game.blueprint) {
        return (
          <CustomBlueprintGame
            blueprint={game.blueprint}
            title={game.title}
            onScoreSubmit={wrappedScoreSubmit}
            multiplayer={multiplayer}
            paused={paused}
            onTogglePause={onTogglePause}
          />
        );
      }
      return (
        <div className="rounded-xl border border-white/10 bg-slate-900 p-8 text-center text-slate-300">
          This arcade title is unavailable.
        </div>
      );
  }
}
