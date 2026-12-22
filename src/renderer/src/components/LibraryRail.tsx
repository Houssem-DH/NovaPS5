import { useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, ChevronDown, Gamepad2, House, Search } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { collectionNames, matchesQuery, useNotInstalled } from '@/lib/collections'
import { cn } from '@/lib/utils'
import { menuAt } from './GameMenu'

const ROW = 'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors'

function Thumb({ src }: { src: string | null }) {
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary">
      {src ? (
        <img src={src} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <Gamepad2 className="h-3.5 w-3.5 text-muted-foreground" />
      )}
    </span>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section>
      <button
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', !open && '-rotate-90')} />
        <span className="truncate">{title}</span>
        <span className="ml-auto font-normal tabular-nums">{count}</span>
      </button>
      {open && <ul className="mb-3 mt-0.5">{children}</ul>}
    </section>
  )
}

function GameRow({ game }: { game: Game }) {
  const { selectedId, select } = useLibrary()
  return (
    <li>
      <button
        aria-current={selectedId === game.id ? 'page' : undefined}
        title={game.name}
        onClick={() => select(game.id)}
        onContextMenu={menuAt(game.id)}
        onDoubleClick={() => !game.running && game.status !== 'error' && void useLibrary.getState().launch(game.id)}
        className={cn(ROW, selectedId === game.id ? 'bg-accent font-semibold' : 'hover:bg-card')}
      >
        <Thumb src={window.api.artUrl(game, game.cover)} />
        <span className={cn('min-w-0 flex-1 truncate', game.running && 'text-emerald-300')}>{game.name}</span>
        {game.running && <span className="text-xs text-emerald-300">Running</span>}
        {game.status === 'error' && <AlertTriangle aria-label="Needs attention" className="h-3.5 w-3.5 text-amber-300" />}
      </button>
    </li>
  )
}

/** Every game by name, grouped the way the player filed them. */
export function LibraryRail() {
  const { games, selectedId, select, query, setQuery } = useLibrary()
  const openGame = useStore((state) => state.openGame)
  const waiting = useNotInstalled().filter(({ game }) => matchesQuery(query, game.name, game.titleId, game.publisher))
  const listed = games
    .filter((game) => !game.hidden && matchesQuery(query, game.name, game.titleId))
    .sort((a, b) => a.name.localeCompare(b.name))

  const favourites = listed.filter((game) => game.favorite)
  const loose = listed.filter((game) => !game.favorite && !game.collections?.length)
  const groups = [
    { key: 'favourites', title: 'Favourites', games: favourites },
    ...collectionNames(listed).map((name) => ({
      key: `collection:${name}`,
      title: name,
      games: listed.filter((game) => game.collections?.includes(name))
    })),
    { key: 'loose', title: loose.length === listed.length ? 'Games' : 'Other games', games: loose }
  ].filter((group) => group.games.length > 0)

  return (
    <nav aria-label="Games" className="flex w-60 shrink-0 flex-col border-r border-border/50 bg-card/40 xl:w-64">
      <div className="space-y-1 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setQuery('')}
            aria-label="Search your games"
            placeholder="Search your games"
            className="h-9 w-full rounded-lg bg-secondary pl-8 pr-3 text-[13px] placeholder:text-muted-foreground"
          />
        </div>
        <button
          aria-current={selectedId === null ? 'page' : undefined}
          onClick={() => select(null)}
          className={cn(ROW, 'font-semibold', selectedId === null ? 'bg-accent' : 'hover:bg-card')}
        >
          <span className="flex h-7 w-7 items-center justify-center">
            <House className={cn('h-4 w-4', selectedId === null && 'text-primary')} />
          </span>
          Library home
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        {groups.map((group) => (
          <Group key={group.key} title={group.title} count={group.games.length}>
            {group.games.map((game) => (
              <GameRow key={game.id} game={game} />
            ))}
          </Group>
        ))}
        {waiting.length > 0 && (
          <Group title="Not installed" count={waiting.length}>
            {waiting.map(({ game }) => (
              <li key={game.id}>
                <button
                  title={game.name}
                  onClick={() => openGame(game)}
                  className={cn(ROW, 'text-muted-foreground hover:bg-card hover:text-foreground')}
                >
                  <Thumb src={game.coverUrl} />
                  <span className="truncate">{game.name}</span>
                </button>
              </li>
            ))}
          </Group>
        )}
        {groups.length === 0 && waiting.length === 0 && (
          <p className="px-2 py-3 text-[13px] text-muted-foreground">
            {query.trim() ? `No games match “${query}”.` : 'No games yet.'}
          </p>
        )}
      </div>
    </nav>
  )
}
