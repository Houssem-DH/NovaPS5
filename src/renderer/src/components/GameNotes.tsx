import { useEffect, useRef, useState } from 'react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { messageOf } from '@/lib/utils'

/** Free text about a game, saved while typing pauses and when leaving. */
export function GameNotes({ game }: { game: Game }) {
  const setDetails = useLibrary((state) => state.setDetails)
  const [draft, setDraft] = useState(game.notes ?? '')
  const [state, setState] = useState('')
  const saved = useRef(draft)
  const latest = useRef(draft)
  latest.current = draft

  const save = useRef(async (): Promise<void> => {
    const notes = latest.current
    const before = saved.current
    if (notes === before) return
    // Set first: leaving the field and leaving the page both save, moments apart.
    saved.current = notes
    try {
      await setDetails(game.id, { notes })
      setState('Saved')
    } catch (caught) {
      saved.current = before
      setState(messageOf(caught))
    }
  })
  useEffect(() => {
    const timer = setTimeout(() => void save.current(), 700)
    return () => clearTimeout(timer)
  }, [draft])
  useEffect(() => {
    const flush = save.current
    return () => void flush()
  }, [])

  return (
    <section className="panel flex flex-col p-6">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="font-semibold">Notes</h2>
        <span role="status" className="text-xs text-muted-foreground">
          {state}
        </span>
      </div>
      <textarea
        aria-label={`Notes about ${game.name}`}
        placeholder="Where you left off, settings that work, codes…"
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setState('')
        }}
        onBlur={() => void save.current()}
        className="min-h-28 w-full flex-1 resize-y rounded-lg bg-secondary/60 p-3 text-sm leading-relaxed placeholder:text-muted-foreground"
      />
    </section>
  )
}
