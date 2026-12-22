import { Check, Plus } from 'lucide-react'
import type { StoreGame } from '@shared/types'
import { useStore } from '@/store/useStore'
import { useLibrary } from '@/store/useLibrary'
import { messageOf } from '@/lib/utils'
import { PosterAction, PosterCard } from './PosterCard'

export function StoreGameCard({ game }: { game: StoreGame }) {
  const entry = useStore((state) => state.entries.find((candidate) => candidate.game.id === game.id))
  const addToLibrary = useStore((state) => state.addToLibrary)
  const openGame = useStore((state) => state.openGame)
  const active = useStore((state) => state.progress[game.id])
  const setLaunchError = useLibrary((state) => state.setLaunchError)
  const installed = useLibrary((state) =>
    state.games.some(
      (candidate) =>
        candidate.id === entry?.installedGameId || (!!game.titleId && candidate.titleId === game.titleId)
    )
  )
  const running = active?.status === 'running'

  return (
    <PosterCard
      title={game.name}
      subtitle={game.publisher ?? 'PS5'}
      cover={game.coverUrl}
      percent={running ? active.percent : undefined}
      onOpen={() => openGame(game)}
      badge={
        running ? (
          `Installing ${Math.round(active.percent)}%`
        ) : installed || entry ? (
          <>
            <Check className="h-3 w-3 text-emerald-400" /> {installed ? 'Installed' : 'Saved'}
          </>
        ) : game.downloadUrl ? (
          'Your catalog'
        ) : null
      }
    >
      <PosterAction
        label={`Save ${game.name} to your library`}
        tone="play"
        disabled={installed || !!entry}
        onClick={() => void addToLibrary(game).catch((error) => setLaunchError(messageOf(error)))}
      >
        <Plus />
      </PosterAction>
    </PosterCard>
  )
}
