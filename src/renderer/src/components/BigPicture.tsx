import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Gamepad2 } from 'lucide-react'
import { useLibrary } from '@/store/useLibrary'
import { playTime, timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'

type Action = 'left' | 'right' | 'first' | 'last' | 'play' | 'exit'

/** Buttons of the browser's "standard" gamepad layout, which PlayStation and Xbox pads both use. */
const BUTTONS: Record<number, Action> = { 0: 'play', 1: 'exit', 4: 'first', 5: 'last', 14: 'left', 15: 'right' }
const KEYS: Record<string, Action> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Home: 'first',
  End: 'last',
  Enter: 'play',
  Escape: 'exit',
  F11: 'exit'
}
/** Holding a direction repeats it: the first pause is longer, as with a key. */
const REPEAT_AFTER = 420
const REPEAT_EVERY = 130

/** Reports controller and keyboard actions while NovaPS5 is the window in front. */
function useActions(run: (action: Action) => void): void {
  const latest = useRef(run)
  latest.current = run

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const action = KEYS[event.key]
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat || action === 'left' || action === 'right') latest.current(action)
    }
    window.addEventListener('keydown', onKey, true)

    // What was already held when the screen opened must be let go first.
    const held = new Map<Action, number>()
    let primed = false
    let frame = 0
    const poll = (now: number): void => {
      frame = requestAnimationFrame(poll)
      const down = new Set<Action>()
      for (const pad of navigator.getGamepads()) {
        if (!pad) continue
        for (const [index, action] of Object.entries(BUTTONS)) {
          if (pad.buttons[Number(index)]?.pressed) down.add(action)
        }
        if (pad.axes[0] < -0.6) down.add('left')
        if (pad.axes[0] > 0.6) down.add('right')
      }
      for (const action of held.keys()) if (!down.has(action)) held.delete(action)
      // The controller belongs to the game while its window is in front.
      const listening = primed && document.hasFocus()
      for (const action of down) {
        const next = held.get(action)
        if (next === undefined) {
          held.set(action, now + REPEAT_AFTER)
          if (listening) latest.current(action)
        } else if (now >= next && (action === 'left' || action === 'right')) {
          held.set(action, now + REPEAT_EVERY)
          if (listening) latest.current(action)
        }
      }
      primed = true
    }
    frame = requestAnimationFrame(poll)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      cancelAnimationFrame(frame)
    }
  }, [])
}

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 5000)
    return () => clearInterval(timer)
  }, [])
  return <time className="text-2xl font-semibold tabular-nums">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
}

function Hint({ button, children }: { button: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex h-8 min-w-8 items-center justify-center rounded-full border-2 border-white/60 px-2 text-sm font-bold">{button}</span>
      {children}
    </span>
  )
}

/** The library full screen, for a controller and a sofa. */
export function BigPicture() {
  const { games, launch, setBigPicture, launchError } = useLibrary()
  // The order is fixed on opening: starting a game must not move it under the player.
  const [order] = useState(() =>
    games
      .filter((game) => game.status === 'ready' && !game.hidden)
      .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))
      .map((game) => game.id)
  )
  const shown = order.flatMap((id) => games.find((game) => game.id === id) ?? [])
  const [index, setIndex] = useState(0)
  const at = Math.min(index, shown.length - 1)
  const game = shown[at]
  const row = useRef<HTMLUListElement>(null)

  useEffect(() => {
    row.current?.children[at]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }, [at])

  useActions((action) => {
    if (action === 'exit') setBigPicture(false)
    else if (action === 'left') setIndex(Math.max(0, at - 1))
    else if (action === 'right') setIndex(Math.min(shown.length - 1, at + 1))
    else if (action === 'first') setIndex(0)
    else if (action === 'last') setIndex(shown.length - 1)
    else if (game && !game.running) void launch(game.id)
  })

  const art = game && window.api.artUrl(game, game.hero ?? game.cover)

  return (
    <div role="dialog" aria-modal aria-label="Big Picture" className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-background">
      {art && (
        <img key={art} src={art} alt="" className="absolute inset-0 h-full w-full object-cover duration-700 animate-in fade-in-0" />
      )}
      <div className="art-fade absolute inset-0" />

      <header className="relative flex items-center justify-between px-16 pt-10">
        <img src="logo.png" alt="NovaPS5" className="h-7 w-auto" />
        <Clock />
      </header>

      <div className="relative mt-auto">
        {game ? (
          <>
            <div className="px-16" aria-live="polite">
              <h1 className="max-w-5xl text-balance text-6xl font-bold leading-[1.05] tracking-tight xl:text-7xl">{game.name}</h1>
              <p className="mt-4 text-xl text-white/80">
                {game.running
                  ? 'Playing now'
                  : game.lastPlayedAt
                    ? `Last played ${timeAgo(game.lastPlayedAt).toLowerCase()}${game.playTimeSeconds ? `, ${playTime(game.playTimeSeconds).toLowerCase()} in total` : ''}`
                    : 'Ready to play'}
              </p>
            </div>
            <ul ref={row} aria-label="Games" className="no-scrollbar mt-8 flex gap-5 overflow-x-auto px-16 py-6">
              {shown.map((one, position) => {
                const cover = window.api.artUrl(one, one.cover)
                const picked = position === at
                return (
                  <li key={one.id} className="shrink-0">
                    <button
                      tabIndex={-1}
                      aria-label={picked ? `Play ${one.name}` : `Show ${one.name}`}
                      aria-current={picked}
                      onClick={() => (picked ? !one.running && void launch(one.id) : setIndex(position))}
                      className={cn(
                        'block aspect-[3/4] w-44 overflow-hidden rounded-2xl transition duration-200',
                        picked ? 'scale-105 ring-4 ring-primary' : 'opacity-60 ring-1 ring-white/15 hover:opacity-100'
                      )}
                    >
                      {cover ? (
                        <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />
                      ) : (
                        <span className="cover-fallback flex h-full w-full items-center justify-center p-4 text-lg font-semibold">
                          {one.name}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <div className="flex flex-col items-center gap-4 pb-40 text-center">
            <Gamepad2 className="h-14 w-14 text-muted-foreground" />
            <p className="text-2xl font-semibold">No games are ready to play</p>
          </div>
        )}
      </div>

      <footer className="relative flex items-center gap-9 px-16 pb-9 pt-3 text-base">
        <Hint button="✕">Play</Hint>
        <Hint button="○">Back to desktop view</Hint>
        <Hint button="L1">First</Hint>
        <Hint button="R1">Last</Hint>
        {launchError && (
          <p role="alert" className="ml-auto max-w-2xl rounded-xl bg-red-500/20 px-5 py-3 text-red-100">
            {launchError}
          </p>
        )}
      </footer>
    </div>
  )
}
