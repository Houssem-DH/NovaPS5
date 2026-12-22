import { useState } from 'react'
import { normalizeGameGraphics } from '@shared/types'
import type { Game, GameGraphics } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { Button } from '@/components/ui/button'
import { messageOf } from '@/lib/utils'

/** A game's launch settings. Every change is saved at once and used the next time it starts. */
export function useGraphics(game: Game) {
  const setGraphics = useLibrary((state) => state.setGraphics)
  const [note, setNote] = useState<string | null>(null)

  const run = async (action: () => Promise<string | null>): Promise<void> => {
    try {
      setNote(await action())
    } catch (error) {
      setNote(messageOf(error))
    }
  }
  const save = (patch: Partial<GameGraphics>): void =>
    void run(async () => {
      await setGraphics(game.id, patch)
      return null
    })
  return { graphics: normalizeGameGraphics(game.graphics), save, run, note }
}

export function RunningNotice({ game }: { game: Game }) {
  if (!game.running) return null
  return (
    <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
      The game is running. Changes apply the next time you start it.
    </p>
  )
}

export function SaveFooter({ note, onReset }: { note: string | null; onReset: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 px-1">
      <p className="text-sm text-muted-foreground" role="status">
        {note ?? 'Changes are saved automatically.'}
      </p>
      <Button size="sm" variant="ghost" onClick={onReset}>
        Reset this page
      </Button>
    </div>
  )
}
