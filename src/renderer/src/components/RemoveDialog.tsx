import { useState } from 'react'
import { Loader2 } from 'lucide-react'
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
import { formatBytes } from '@/lib/format'
import { messageOf } from '@/lib/utils'

/** Removing a game also deletes its saves, so it always asks first. */
export function RemoveDialog() {
  const { games, removingId, askRemove, remove } = useLibrary()
  const game = games.find((candidate) => candidate.id === removingId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!game) return null

  const close = (): void => {
    if (busy) return
    setError(null)
    askRemove(null)
  }
  const confirm = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await remove(game.id)
      askRemove(null)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">Remove {game.name}?</DialogTitle>
          <DialogDescription className="leading-relaxed">
            This deletes the installed game ({formatBytes(game.sizeBytes)}) and its{' '}
            <strong className="font-semibold text-foreground">save data</strong>. It cannot be undone. Your original dump
            is not touched.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="break-words text-xs text-red-300">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void confirm()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {busy ? 'Removing…' : 'Delete game and saves'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
