import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageIcon } from 'lucide-react'
import type { Game, Screenshot } from '@shared/types'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { messageOf } from '@/lib/utils'

/** Pictures the player took with F12. */
export function GameScreenshots({ game }: { game: Game }) {
  const [shots, setShots] = useState<Screenshot[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<number | null>(null)

  const load = useCallback(() => {
    window.api.screenshots(game.id).then(setShots, (caught) => setError(messageOf(caught)))
  }, [game.id])
  useEffect(() => {
    load()
    // Coming back from the game is when there are new ones.
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load, game.running])

  if (error) return <p className="text-sm text-red-300">{error}</p>
  if (!shots) return null
  if (shots.length === 0) {
    return (
      <div className="panel flex flex-col items-center gap-2 px-6 py-16 text-center">
        <ImageIcon className="h-8 w-8 text-muted-foreground" />
        <h2 className="mt-2 font-semibold">No screenshots yet</h2>
        <p className="text-sm text-muted-foreground">Press F12 while you play and the picture shows up here.</p>
      </div>
    )
  }

  const shot = open === null ? undefined : shots[open]
  const step = (by: number): void =>
    setOpen((index) => (index === null ? null : (index + by + shots.length) % shots.length))

  return (
    <>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-3">
        {shots.map((one, index) => (
          <button
            key={one.file}
            onClick={() => setOpen(index)}
            aria-label={`Open screenshot from ${new Date(one.takenAt).toLocaleString()}`}
            className="aspect-video overflow-hidden rounded-xl bg-card ring-1 ring-white/10 transition hover:ring-2 hover:ring-primary"
          >
            <img src={window.api.artUrl(game, one.file) ?? ''} alt="" loading="lazy" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      <Dialog open={!!shot} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent
          className="max-w-[88vw] gap-3 p-4"
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') step(1)
            if (event.key === 'ArrowLeft') step(-1)
          }}
        >
          <DialogTitle className="text-sm">{shot && new Date(shot.takenAt).toLocaleString()}</DialogTitle>
          <DialogDescription className="sr-only">Screenshot of {game.name}</DialogDescription>
          {shot && (
            <img src={window.api.artUrl(game, shot.file) ?? ''} alt="" className="max-h-[74vh] w-full rounded-lg object-contain" />
          )}
          {shots.length > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm tabular-nums text-muted-foreground">
              <Button size="icon" variant="ghost" aria-label="Previous" onClick={() => step(-1)}>
                <ChevronLeft />
              </Button>
              {(open ?? 0) + 1} of {shots.length}
              <Button size="icon" variant="ghost" aria-label="Next" onClick={() => step(1)}>
                <ChevronRight />
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
