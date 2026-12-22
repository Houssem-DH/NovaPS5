import { Play, Square } from 'lucide-react'
import type { Game } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useLibrary } from '@/store/useLibrary'

/** Starts a game, and closes it while it runs. */
export function PlayButton({ game }: { game: Game }) {
  const { launch, askStop } = useLibrary()
  if (game.running) {
    return (
      <Button size="lg" onClick={() => askStop(game.id)} className="bg-white text-black hover:bg-white/85">
        <Square fill="currentColor" /> Close game
      </Button>
    )
  }
  return (
    <Button size="lg" variant="play" disabled={game.status === 'error'} onClick={() => void launch(game.id)}>
      <Play fill="currentColor" /> Play
    </Button>
  )
}
