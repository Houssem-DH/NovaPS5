import { Download, Trash2 } from 'lucide-react'
import type { StoreEntry } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { messageOf } from '@/lib/utils'
import { PosterAction, PosterCard } from './PosterCard'

/** A game saved from the catalog that is not installed yet, shown among the installed ones. */
export function WishlistGameCard({ entry }: { entry: StoreEntry }) {
  const openGame = useStore((state) => state.openGame)
  const removeFromLibrary = useStore((state) => state.removeFromLibrary)
  const progress = useStore((state) => state.progress[entry.game.id])
  const setLaunchError = useLibrary((state) => state.setLaunchError)
  const game = entry.game
  const running = progress?.status === 'running'

  return (
    <PosterCard
      title={game.name}
      subtitle={game.publisher ?? 'PS5'}
      cover={game.coverUrl}
      dimmed={!running}
      percent={running ? progress.percent : undefined}
      badge={running ? `Installing ${Math.round(progress.percent)}%` : 'Not installed'}
      onOpen={() => openGame(game)}
    >
      <PosterAction
        label={`Remove ${game.name} from your library`}
        tone="danger"
        disabled={running}
        onClick={() => void removeFromLibrary(game.id).catch((error) => setLaunchError(messageOf(error)))}
      >
        <Trash2 />
      </PosterAction>
      <PosterAction label={`Install ${game.name}`} tone="play" disabled={running} onClick={() => openGame(game)}>
        <Download />
      </PosterAction>
    </PosterCard>
  )
}
