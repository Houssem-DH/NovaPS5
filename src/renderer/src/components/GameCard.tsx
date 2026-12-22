import { AlertTriangle, MoreHorizontal, Play, Square, Star } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { formatBytes, playTime } from '@/lib/format'
import { menuAt } from './GameMenu'
import { PosterAction, PosterCard } from './PosterCard'

export function GameCard({ game }: { game: Game }) {
  const { select, launch, askStop } = useLibrary()
  const blocked = game.status === 'error'

  return (
    <PosterCard
      title={game.name}
      subtitle={game.playTimeSeconds ? `${playTime(game.playTimeSeconds)} played` : formatBytes(game.sizeBytes)}
      cover={window.api.artUrl(game, game.cover)}
      onOpen={() => select(game.id)}
      onMenu={menuAt(game.id)}
      badge={
        blocked ? (
          <>
            <AlertTriangle className="h-3 w-3 text-amber-300" /> Needs attention
          </>
        ) : game.running ? (
          <>
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Running
          </>
        ) : game.favorite ? (
          <Star aria-label="Favourite" className="h-3.5 w-3.5 text-primary" fill="currentColor" />
        ) : null
      }
    >
      <PosterAction label={`More for ${game.name}`} tone="quiet" onClick={menuAt(game.id)}>
        <MoreHorizontal />
      </PosterAction>
      {game.running ? (
        <PosterAction label={`Close ${game.name}`} tone="play" onClick={() => askStop(game.id)}>
          <Square fill="currentColor" />
        </PosterAction>
      ) : (
        <PosterAction label={`Play ${game.name}`} tone="play" disabled={blocked} onClick={() => void launch(game.id)}>
          <Play fill="currentColor" className="translate-x-px" />
        </PosterAction>
      )}
    </PosterCard>
  )
}
