import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLibrary } from '@/store/useLibrary'
import { messageOf } from '@/lib/utils'

/** Names a new collection and puts the game in it. */
export function CollectionDialog() {
  const { games, collectingId, askCollection, setDetails } = useLibrary()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const game = games.find((one) => one.id === collectingId)

  useEffect(() => {
    setName('')
    setError(null)
  }, [collectingId])
  if (!game) return null

  return (
    <Dialog open onOpenChange={(open) => !open && askCollection(null)}>
      <DialogContent className="max-w-md">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            setDetails(game.id, { collections: [...(game.collections ?? []), name] }).then(
              () => askCollection(null),
              (caught) => setError(messageOf(caught))
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>New collection</DialogTitle>
            <DialogDescription>{game.name} will be the first game in it.</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            aria-label="Collection name"
            placeholder="Couch co-op"
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
          />
          {error && (
            <p role="alert" className="text-xs text-red-300">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => askCollection(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
