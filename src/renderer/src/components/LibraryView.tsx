import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, SlidersHorizontal } from 'lucide-react'
import type { Game } from '@shared/types'
import { useLibrary } from '@/store/useLibrary'
import { useStore } from '@/store/useStore'
import { GameCard } from './GameCard'
import { WishlistGameCard } from './WishlistGameCard'
import { POSTER_GRID } from './PosterCard'
import { EmptyState } from './EmptyState'
import { menuAt } from './GameMenu'
import { PlayButton } from './PlayButton'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Segmented, Select } from '@/components/ui/controls'
import { collectionNames, matchesQuery, useNotInstalled } from '@/lib/collections'
import { playTime, timeAgo } from '@/lib/format'
import { cn, messageOf } from '@/lib/utils'

type Filter = 'all' | 'installed' | 'wishlist'
type Sort = 'played' | 'name' | 'installed' | 'size'

const ORDER: Record<Sort, (a: Game, b: Game) => number> = {
  played: (a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0),
  name: (a, b) => a.name.localeCompare(b.name),
  installed: (a, b) => b.installedAt - a.installedAt,
  size: (a, b) => b.sizeBytes - a.sizeBytes
}

export function LibraryView() {
  const { games, loading, scan, query, setQuery } = useLibrary()
  const wishlist = useNotInstalled()
  const [collection, setCollection] = useState('all')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('played')
  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState<string | null>(null)

  useEffect(() => {
    // Keep the "not installed" shelf in sync if it changed elsewhere.
    void useStore
      .getState()
      .refreshLibrary()
      .catch(() => {})
  }, [])

  const names = collectionNames(games)
  // The last game may have left the collection being shown.
  const shown = collection.startsWith('collection:') && !names.includes(collection.slice(11)) ? 'all' : collection

  const visibleGames = useMemo(() => games.filter((game) => !game.hidden), [games])
  const installed = useMemo(
    () =>
      games
        .filter((game) => matchesQuery(query, game.name, game.titleId))
        .filter((game) => {
          if (shown === 'hidden') return game.hidden
          if (game.hidden) return false
          if (shown === 'favourites') return game.favorite
          return shown === 'all' || game.collections?.includes(shown.slice(11))
        })
        .sort(ORDER[sort]),
    [games, query, shown, sort]
  )
  const recent = useMemo(
    () =>
      visibleGames
        .filter((game) => game.status === 'ready')
        .sort(ORDER.played)
        .slice(0, 8),
    [visibleGames]
  )
  // Collections only hold installed games.
  const pending =
    shown === 'all' ? wishlist.filter(({ game }) => matchesQuery(query, game.name, game.titleId, game.publisher)) : []

  const showInstalled = filter !== 'wishlist' ? installed : []
  const showPending = filter !== 'installed' ? pending : []
  const visible = showInstalled.length + showPending.length

  const runScan = async (): Promise<void> => {
    setScanning(true)
    setScanMsg(null)
    try {
      const { summary } = await scan()
      const parts: string[] = []
      if (summary.added > 0) parts.push(`${summary.added} new`)
      if (summary.repaired > 0) parts.push(`${summary.repaired} restored`)
      if (summary.missing > 0) parts.push(`${summary.missing} with missing files`)
      setScanMsg(parts.length > 0 ? `Scan finished: ${parts.join(', ')}.` : 'Scan finished. Nothing has changed.')
    } catch (error) {
      setScanMsg(messageOf(error))
    }
    setScanning(false)
  }

  const header = (
    <Header
      installedCount={visibleGames.length}
      wishlistCount={wishlist.length}
      loading={loading}
      collection={shown}
      collections={[
        { value: 'all', label: 'All collections' },
        { value: 'favourites', label: 'Favourites' },
        ...names.map((name) => ({ value: `collection:${name}`, label: name })),
        ...(games.some((game) => game.hidden) ? [{ value: 'hidden', label: 'Hidden games' }] : [])
      ]}
      onCollection={setCollection}
      onScan={runScan}
      scanning={scanning}
      scanMsg={scanMsg}
      filter={filter}
      onFilter={setFilter}
      sort={sort}
      onSort={setSort}
    />
  )

  if (loading) {
    return (
      <div className="page pt-10">
        {header}
        <div className={POSTER_GRID}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-xl" />
          ))}
        </div>
      </div>
    )
  }

  if (games.length === 0 && wishlist.length === 0) {
    return (
      <div className="page pt-10">
        <EmptyState />
      </div>
    )
  }

  return (
    <div>
      {recent.length > 0 && <Stage games={recent} />}
      <div className="page pt-10">
        {header}

        {visible === 0 ? (
          <div className="panel flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {query.trim()
                ? `No games match “${query}”.`
                : shown === 'favourites'
                  ? 'No favourites yet. Right-click a game to add it.'
                  : filter === 'installed'
                    ? 'Nothing installed yet — games you save from the catalog will show here as not installed.'
                    : 'Every game in your library is installed.'}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery('')
                setFilter('all')
                setCollection('all')
              }}
            >
              Show all games
            </Button>
          </div>
        ) : (
          <div className={POSTER_GRID}>
            {showInstalled.map((game) => (
              <GameCard key={game.id} game={game} />
            ))}
            {showPending.map((entry) => (
              <WishlistGameCard key={entry.game.id} entry={entry} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** The games played last. The one picked in the row fills the stage, one click from starting. */
function Stage({ games }: { games: Game[] }) {
  const { select } = useLibrary()
  const [pickedId, setPickedId] = useState<string | null>(null)
  const game = games.find((one) => one.id === pickedId) ?? games[0]
  const art = window.api.artUrl(game, game.hero ?? game.cover)

  return (
    <section aria-label="Recently played" className="relative">
      <div className="absolute inset-0 overflow-hidden">
        {art ? (
          <img
            key={art}
            src={art}
            alt=""
            draggable={false}
            className="h-full w-full object-cover object-[50%_25%] duration-500 animate-in fade-in-0"
          />
        ) : (
          <div className="cover-fallback h-full w-full" />
        )}
        <div className="art-fade absolute inset-0" />
      </div>

      <div className="page relative flex min-h-[min(64vh,600px)] flex-col justify-end pb-2 pt-24">
        <h1 className="max-w-3xl text-balance break-words text-5xl font-bold leading-[1.08] tracking-tight text-white">
          {game.name}
        </h1>
        <p className="mt-3 text-sm text-white/80">
          {game.running
            ? 'Playing now'
            : game.lastPlayedAt
              ? `Last played ${timeAgo(game.lastPlayedAt).toLowerCase()}${
                  game.playTimeSeconds ? `, ${playTime(game.playTimeSeconds).toLowerCase()} in total` : ''
                }`
              : 'Ready to play'}
        </p>
        <div className="mt-6 flex gap-3">
          <PlayButton game={game} />
          <Button size="lg" variant="secondary" onClick={() => select(game.id)}>
            <SlidersHorizontal /> Game page
          </Button>
        </div>

        {games.length > 1 && (
          <div className="no-scrollbar -mx-2 mt-10 flex gap-3 overflow-x-auto p-2">
            {games.map((one) => {
              const cover = window.api.artUrl(one, one.cover)
              const picked = one.id === game.id
              return (
                <button
                  key={one.id}
                  aria-label={`Show ${one.name}`}
                  aria-pressed={picked}
                  title={one.name}
                  onClick={() => setPickedId(one.id)}
                  onContextMenu={menuAt(one.id)}
                  className={cn(
                    'h-24 w-24 shrink-0 overflow-hidden rounded-xl transition',
                    picked ? 'ring-[3px] ring-primary' : 'opacity-60 ring-1 ring-white/15 hover:opacity-100'
                  )}
                >
                  {cover ? (
                    <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />
                  ) : (
                    <span className="cover-fallback flex h-full w-full items-center justify-center p-2 text-xs font-semibold">
                      <span className="line-clamp-3">{one.name}</span>
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}

function Header({
  installedCount,
  wishlistCount,
  loading,
  collection,
  collections,
  onCollection,
  onScan,
  scanning,
  scanMsg,
  filter,
  onFilter,
  sort,
  onSort
}: {
  installedCount: number
  wishlistCount: number
  loading: boolean
  collection: string
  collections: { value: string; label: string }[]
  onCollection: (value: string) => void
  onScan: () => void
  scanning: boolean
  scanMsg: string | null
  filter: Filter
  onFilter: (filter: Filter) => void
  sort: Sort
  onSort: (sort: Sort) => void
}) {
  return (
    <header className="mb-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">All games</h2>
          <p className="text-sm text-muted-foreground">
            {loading
              ? 'Loading your games…'
              : `${installedCount} installed${wishlistCount > 0 ? ` · ${wishlistCount} not installed` : ''}`}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={onScan}
          disabled={scanning}
          title="Look for games added or removed outside the app"
        >
          <RefreshCw className={cn('h-4 w-4', scanning && 'animate-spin')} />
          {scanning ? 'Scanning…' : 'Scan'}
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Show"
          value={filter}
          options={[
            { value: 'all', label: `All ${installedCount + wishlistCount}` },
            { value: 'installed', label: `Installed ${installedCount}` },
            { value: 'wishlist', label: `Not installed ${wishlistCount}` }
          ]}
          onChange={onFilter}
        />
        <div className="flex flex-wrap gap-2">
          <Select label="Collection" value={collection} options={collections} onChange={onCollection} />
          <Select
            label="Sort by"
            value={sort}
            options={[
              { value: 'played', label: 'Recently played' },
              { value: 'installed', label: 'Recently installed' },
              { value: 'name', label: 'Name' },
              { value: 'size', label: 'Size' }
            ]}
            onChange={onSort}
          />
        </div>
      </div>

      {scanMsg && (
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {scanMsg}
        </p>
      )}
    </header>
  )
}
