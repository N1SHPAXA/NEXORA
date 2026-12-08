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

export function GameRegistry({ game, onScoreSubmit, multiplayer }: RegistryProps) {
  const wrappedScoreSubmit = (score: number, timeMs?: number) => {
    onScoreSubmit?.(score, timeMs);
    if (multiplayer && game.slug !== 'nexus-chess' && game.slug !== 'nexus-ping-pong') {
      multiplayer.reportScore(score, true);
    }
  };

  switch (game.slug) {
    case 'nexus-ping-pong':
      return <NexusPingPong onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} />;
    case 'nexus-chess':
      return <NexusChess onScoreSubmit={wrappedScoreSubmit} multiplayer={multiplayer} />;
    case 'truck-simulator':
      return <TruckSimulator onScoreSubmit={wrappedScoreSubmit} />;
    case 'car-racing':
      return <CarRacing onScoreSubmit={wrappedScoreSubmit} />;
    case 'stack-tower':
      return <StackTower onScoreSubmit={wrappedScoreSubmit} />;
    case 'game-2048':
      return <Game2048 onScoreSubmit={wrappedScoreSubmit} />;
    case 'snake-arena':
      return <SnakeArena onScoreSubmit={wrappedScoreSubmit} />;
    case 'flappy-challenge':
      return <FlappyChallenge onScoreSubmit={wrappedScoreSubmit} />;
    case 'basketball-hoops':
      return <BasketballHoops onScoreSubmit={wrappedScoreSubmit} />;
    case 'football-penalty':
      return <FootballPenalty onScoreSubmit={wrappedScoreSubmit} />;
    case 'space-shooter':
      return <SpaceShooter onScoreSubmit={wrappedScoreSubmit} />;
    case 'maze-escape':
      return <MazeEscape onScoreSubmit={wrappedScoreSubmit} />;
    case 'car-parking-master':
      return <CarParkingMaster onScoreSubmit={wrappedScoreSubmit} />;
    case 'memory-match':
      return <MemoryMatch onScoreSubmit={wrappedScoreSubmit} />;
    case 'bubble-shooter':
      return <BubbleShooter onScoreSubmit={wrappedScoreSubmit} />;
    default:
      if (game.blueprint) {
        return (
          <CustomBlueprintGame
            blueprint={game.blueprint}
            title={game.title}
            onScoreSubmit={wrappedScoreSubmit}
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
