import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useLibrary } from '@/store/useLibrary'

export function StopDialog() {
  const { games, stoppingId, askStop, stop } = useLibrary()
  const game = games.find((one) => one.id === stoppingId && one.running)
  if (!game) return null
  return (
    <Dialog open onOpenChange={(open) => !open && askStop(null)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">Close {game.name}?</DialogTitle>
          <DialogDescription>Progress since your last save in the game is lost.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => askStop(null)}>
            Keep playing
          </Button>
          <Button variant="destructive" onClick={() => void stop(game.id)}>
            Close game
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
